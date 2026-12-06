import type { Context, MiddlewareHandler } from 'hono';

/**
 * AI usage is charged before the upstream model call so concurrent requests
 * cannot overspend. This tracker gives the charge back only when the model
 * provider itself failed (network error or non-2xx), i.e. the user got nothing
 * and we were not billed for a completed generation.
 *
 * Failures after a completed generation (unparseable output, storage errors)
 * are deliberately not refunded: the upstream cost was already incurred, and
 * refunding them would let a crafted prompt generate for free indefinitely.
 * Streaming responses that break after the 200 headers are not refunded either.
 */
export function createAiUsageRefund(
  refund: (userId: string) => Promise<void>,
  onRefundError: (error: unknown) => void = () => {},
) {
  const charged = new WeakMap<Request, string>();
  const upstreamFailed = new WeakSet<Request>();

  const markCharged = (c: Context, userId: string) => {
    charged.set(c.req.raw, userId);
  };

  const markUpstreamFailed = (c: Context) => {
    upstreamFailed.add(c.req.raw);
  };

  const refundOnFailure: MiddlewareHandler = async (c, next) => {
    await next();

    const userId = charged.get(c.req.raw);
    if (!userId || !upstreamFailed.has(c.req.raw) || c.res.status < 400) return;

    charged.delete(c.req.raw);
    try {
      await refund(userId);
    } catch (error) {
      onRefundError(error);
    }
  };

  return { markCharged, markUpstreamFailed, refundOnFailure };
}
