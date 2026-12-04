import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  buildContentSecurityPolicy,
  DEFAULT_TRIGGER_API_ORIGIN,
  DEFAULT_TRIGGER_WS_ORIGIN,
  parseSafeTriggerApiOrigin,
  securityHeaders,
} from '../server/securityHeaders';

function getConnectSrcTokens(csp: string): string[] {
  const connectSrc = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('connect-src '));
  expect(connectSrc).toBeDefined();
  return connectSrc!.split(/\s+/).slice(1);
}

describe('security headers', () => {
  test('applies required security headers and CSP connect-src allowing WebSockets and Trigger.dev', async () => {
    const app = new Hono();
    app.use('*', securityHeaders);
    app.get('/ping', (c) => c.text('ok'));

    const res = await app.request('/ping');
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('X-XSS-Protection')).toBe('0');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()');

    const csp = res.headers.get('Content-Security-Policy') ?? '';
    const tokens = getConnectSrcTokens(csp);
    expect(tokens).toContain('wss:');
    expect(tokens).toContain(DEFAULT_TRIGGER_API_ORIGIN);
    expect(tokens).toContain(DEFAULT_TRIGGER_WS_ORIGIN);
  });

  test('production CSP allows wss: without plaintext ws:, while dev/test allows both', () => {
    const prodCsp = buildContentSecurityPolicy({ NODE_ENV: 'production' });
    const prodTokens = getConnectSrcTokens(prodCsp);
    expect(prodTokens).toContain('wss:');
    expect(prodTokens).not.toContain('ws:');
    expect(prodTokens).toContain('https://api.trigger.dev');
    expect(prodTokens).toContain('wss://api.trigger.dev');

    const devCsp = buildContentSecurityPolicy({ NODE_ENV: 'development' });
    const devTokens = getConnectSrcTokens(devCsp);
    expect(devTokens).toContain('wss:');
    expect(devTokens).toContain('ws:');
    expect(devTokens).toContain('https://api.trigger.dev');
  });

  test('dynamically includes valid custom TRIGGER_API_URL origin without duplicates', () => {
    const customCsp = buildContentSecurityPolicy({
      NODE_ENV: 'production',
      TRIGGER_API_URL: 'https://trigger.cattenbox.internal:8443/api/v1?ignored=1',
    });
    const customTokens = getConnectSrcTokens(customCsp);
    expect(customTokens).toContain('https://api.trigger.dev');
    expect(customTokens).toContain('https://trigger.cattenbox.internal:8443');
    // Preserves existing Clerk and Sentry sources
    expect(customTokens).toContain('https://clerk.com');
    expect(customTokens).toContain('https://*.clerk.accounts.dev');
    expect(customTokens).toContain('https://api.clerk.com');
    expect(customTokens).toContain('https://*.ingest.us.sentry.io');
    expect(customTokens).toContain('https://*.ingest.sentry.io');

    // Http localhost Trigger.dev dev server origin is also accepted
    const localCsp = buildContentSecurityPolicy({
      NODE_ENV: 'development',
      TRIGGER_API_URL: 'http://localhost:3030/api',
    });
    expect(getConnectSrcTokens(localCsp)).toContain('http://localhost:3030');

    // Deduplicates when TRIGGER_API_URL matches default or CSP_EXTRA_CONNECT_SRC
    const dedupCsp = buildContentSecurityPolicy({
      NODE_ENV: 'production',
      TRIGGER_API_URL: 'https://api.trigger.dev/v4',
      CSP_EXTRA_CONNECT_SRC: 'https://api.trigger.dev https://extra.example.com',
    });
    const dedupTokens = getConnectSrcTokens(dedupCsp);
    expect(dedupTokens.filter((token) => token === 'https://api.trigger.dev')).toHaveLength(1);
    expect(dedupTokens).toContain('https://extra.example.com');
  });

  test('safely ignores malformed, injected, or non-HTTP(S) TRIGGER_API_URL values', () => {
    const invalidInputs = [
      '',
      '   ',
      'not-a-url',
      'javascript:alert(1)',
      'ftp://trigger.example.com',
      'data:text/plain,hello',
      'https://user:pass@trigger.example.com',
      'https://trigger.example.com; script-src *',
      "https://trigger.example.com 'unsafe-eval'",
    ];

    const baselineCsp = buildContentSecurityPolicy({ NODE_ENV: 'production' });
    for (const raw of invalidInputs) {
      expect(parseSafeTriggerApiOrigin(raw)).toBeNull();
      expect(
        buildContentSecurityPolicy({ NODE_ENV: 'production', TRIGGER_API_URL: raw }),
      ).toBe(baselineCsp);
    }
  });

  test('preserves all existing CSP directives intact', () => {
    const csp = buildContentSecurityPolicy({
      NODE_ENV: 'production',
      CSP_EXTRA_SCRIPT_SRC: 'https://scripts.example.com',
    });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data: blob: https:");
    expect(csp).toContain("media-src 'self' data: blob: https:");
    expect(csp).toContain("font-src 'self' data:");
    expect(csp).toContain(
      "frame-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com https://www.loom.com",
    );
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('https://scripts.example.com');
  });
});
