import type { MiddlewareHandler } from 'hono';

function extraSources(raw: string | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .join(' ');
  return cleaned ? ` ${cleaned}` : '';
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  const extraScript = extraSources(process.env.CSP_EXTRA_SCRIPT_SRC);
  const extraConnect = extraSources(process.env.CSP_EXTRA_CONNECT_SRC);

  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('X-XSS-Protection', '0');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  c.header(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' https://clerk.com https://*.clerk.accounts.dev https://*.clerk.com https://challenges.cloudflare.com https://*.cattenbox.com${extraScript}`,
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "frame-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com https://www.loom.com",
      `connect-src 'self' https://clerk.com https://*.clerk.accounts.dev https://*.clerk.com https://api.clerk.com https://clerk-telemetry.com https://*.cattenbox.com https://*.ingest.us.sentry.io https://*.ingest.sentry.io${extraConnect}`,
      "frame-ancestors 'none'",
    ].join('; '),
  );
};
