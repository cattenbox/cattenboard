import type { Context, MiddlewareHandler } from 'hono';

/**
 * AI usage is charged before the upstream model call so concurrent requests
 * cannot overspend. This tracker gives the charge back when the request then
 * fails on our side (any 5xx), so users don't pay for generations they never got.
 *
 * Streaming responses that break after the 200 headers are sent are not refunded.
 */
export function createAiUsageRefund(
  refund: (userId: string) => Promise<void>,
  onRefundError: (error: unknown) => void = () => {},
) {
  const charged = new WeakMap<Request, string>();

  const markCharged = (c: Context, userId: string) => {
    charged.set(c.req.raw, userId);
  };

  const refundOnFailure: MiddlewareHandler = async (c, next) => {
    await next();

    const userId = charged.get(c.req.raw);
    if (!userId || c.res.status < 500) return;

    charged.delete(c.req.raw);
    try {
      await refund(userId);
    } catch (error) {
      onRefundError(error);
    }
  };

  return { markCharged, refundOnFailure };
}
