import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { buildContentSecurityPolicy, securityHeaders } from '../server/securityHeaders';

describe('security headers', () => {
  test('applies required security headers and CSP connect-src allowing WebSockets', async () => {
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
    const connectSrc = csp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('connect-src '));
    expect(connectSrc).toBeDefined();
    expect(connectSrc).toContain('wss:');
  });

  test('production CSP allows wss: without plaintext ws:, while dev/test allows both', () => {
    const prodCsp = buildContentSecurityPolicy({ NODE_ENV: 'production' });
    const prodConnect = prodCsp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('connect-src '))!;
    expect(prodConnect.split(/\s+/)).toContain('wss:');
    expect(prodConnect.split(/\s+/)).not.toContain('ws:');

    const devCsp = buildContentSecurityPolicy({ NODE_ENV: 'development' });
    const devConnect = devCsp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('connect-src '))!;
    expect(devConnect.split(/\s+/)).toContain('wss:');
    expect(devConnect.split(/\s+/)).toContain('ws:');
  });
});
