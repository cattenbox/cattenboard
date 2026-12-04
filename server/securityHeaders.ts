import type { MiddlewareHandler } from 'hono';

export const DEFAULT_TRIGGER_API_ORIGIN = 'https://api.trigger.dev';
export const DEFAULT_TRIGGER_WS_ORIGIN = 'wss://api.trigger.dev';

function parseExtraSourceList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function extraSources(raw: string | undefined): string {
  const cleaned = parseExtraSourceList(raw).join(' ');
  return cleaned ? ` ${cleaned}` : '';
}

/**
 * Validates `TRIGGER_API_URL` and extracts a safe `http://` or `https://` origin
 * for CSP `connect-src`. Rejects malformed URLs, credentials, non-HTTP(S) schemes,
 * or CSP delimiter characters (`;`, `,`, whitespace, quotes).
 */
export function parseSafeTriggerApiOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s;,'"`]/.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || !parsed.origin || parsed.origin === 'null') return null;
    if (parsed.username || parsed.password) return null;
    if (/[\s;,'"`]/.test(parsed.origin)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function uniqueSources(sources: readonly (string | null | undefined)[]): string {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const source of sources) {
    if (!source) continue;
    if (!seen.has(source)) {
      seen.add(source);
      ordered.push(source);
    }
  }
  return ordered.join(' ');
}

export function buildContentSecurityPolicy(env: Record<string, string | undefined> = process.env): string {
  const extraScript = extraSources(env.CSP_EXTRA_SCRIPT_SRC);
  const extraConnectList = parseExtraSourceList(env.CSP_EXTRA_CONNECT_SRC);
  const isProduction = env.NODE_ENV === 'production';
  const wsConnectSources = isProduction ? ['wss:'] : ['wss:', 'ws:'];
  const customTriggerOrigin = parseSafeTriggerApiOrigin(env.TRIGGER_API_URL);

  const connectSrc = uniqueSources([
    "'self'",
    ...wsConnectSources,
    'https://clerk.com',
    'https://*.clerk.accounts.dev',
    'https://*.clerk.com',
    'https://api.clerk.com',
    'https://clerk-telemetry.com',
    'https://*.cattenbox.com',
    'https://*.ingest.us.sentry.io',
    'https://*.ingest.sentry.io',
    DEFAULT_TRIGGER_API_ORIGIN,
    DEFAULT_TRIGGER_WS_ORIGIN,
    customTriggerOrigin,
    ...extraConnectList,
  ]);

  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' https://clerk.com https://*.clerk.accounts.dev https://*.clerk.com https://challenges.cloudflare.com https://*.cattenbox.com${extraScript}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "frame-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com https://www.loom.com",
    `connect-src ${connectSrc}`,
    "frame-ancestors 'none'",
  ].join('; ');
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();

  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('X-XSS-Protection', '0');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  c.header('Content-Security-Policy', buildContentSecurityPolicy());
};
