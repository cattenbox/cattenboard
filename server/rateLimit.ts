import type { Context, MiddlewareHandler } from 'hono';
import { getConnInfo } from 'hono/bun';

interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Override how the client is identified. Defaults to the proxy-aware client IP. */
  keyGenerator?: (c: Context) => string;
}

/**
 * Number of reverse proxies between the internet and this server.
 * Each trusted proxy appends the address it saw to X-Forwarded-For, so the
 * real client is the Nth entry from the right. Anything further left was
 * supplied by the client and can be forged.
 *   0 = no proxy, use the socket address
 *   1 = one proxy (Dokploy/Traefik, Railway) — the default
 *   2 = e.g. Cloudflare in front of Traefik
 */
export function readTrustedProxyHops(raw = process.env.TRUSTED_PROXY_HOPS): number {
  if (raw === undefined || raw.trim() === '') return 1;
  const hops = Number(raw);
  return Number.isInteger(hops) && hops >= 0 ? hops : 1;
}

export function resolveClientIp(
  forwardedFor: string | undefined,
  socketAddress: string | undefined,
  trustedHops: number,
): string {
  if (trustedHops > 0 && forwardedFor) {
    const chain = forwardedFor
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    // A chain shorter than the trusted hop count did not come through our
    // proxies, so none of it can be trusted — fall back to the socket.
    if (chain.length >= trustedHops) {
      return chain[chain.length - trustedHops];
    }
  }

  return socketAddress || 'unknown';
}

function readSocketAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    // No Bun server bound to the request (e.g. app.request() in tests).
    return undefined;
  }
}

export function getClientIp(c: Context, trustedHops = readTrustedProxyHops()): string {
  return resolveClientIp(c.req.header('x-forwarded-for'), readSocketAddress(c), trustedHops);
}

export function rateLimit(options: RateLimitOptions): MiddlewareHandler {
  const { windowMs, max } = options;
  const keyGenerator = options.keyGenerator ?? ((c: Context) => getClientIp(c));
  const hits = new Map<string, { count: number; resetAt: number }>();

  // Cleanup expired entries every minute
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt < now) hits.delete(key);
    }
  }, 60_000);
  cleanup.unref?.();

  return async (c, next) => {
    const key = keyGenerator(c);
    const now = Date.now();
    const entry = hits.get(key);

    if (!entry || entry.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      c.header('X-RateLimit-Limit', String(max));
      c.header('X-RateLimit-Remaining', String(max - 1));
      await next();
      return;
    }

    entry.count++;

    if (entry.count > max) {
      c.header('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return c.json({ error: 'Too many requests' }, 429);
    }

    c.header('X-RateLimit-Limit', String(max));
    c.header('X-RateLimit-Remaining', String(max - entry.count));
    await next();
  };
}
