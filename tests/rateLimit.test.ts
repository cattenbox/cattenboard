import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { rateLimit, readTrustedProxyHops, resolveClientIp } from '../server/rateLimit';

describe('resolveClientIp', () => {
  test('uses the address appended by the single trusted proxy', () => {
    expect(resolveClientIp('203.0.113.7', undefined, 1)).toBe('203.0.113.7');
  });

  test('ignores entries a client forged in front of the proxy-appended one', () => {
    expect(resolveClientIp('1.1.1.1, 2.2.2.2, 203.0.113.7', undefined, 1)).toBe('203.0.113.7');
  });

  test('counts back one entry per trusted proxy', () => {
    expect(resolveClientIp('1.1.1.1, 203.0.113.7, 172.16.0.5', undefined, 2)).toBe('203.0.113.7');
  });

  test('ignores the header entirely when no proxy is trusted', () => {
    expect(resolveClientIp('1.1.1.1', '198.51.100.4', 0)).toBe('198.51.100.4');
  });

  test('falls back to the socket when the chain is shorter than the trusted hops', () => {
    expect(resolveClientIp('1.1.1.1', '198.51.100.4', 2)).toBe('198.51.100.4');
  });

  test('falls back to the socket address when the header is missing', () => {
    expect(resolveClientIp(undefined, '198.51.100.4', 1)).toBe('198.51.100.4');
    expect(resolveClientIp('  ,  ', '198.51.100.4', 1)).toBe('198.51.100.4');
  });

  test('only reports unknown when there is no address at all', () => {
    expect(resolveClientIp(undefined, undefined, 1)).toBe('unknown');
  });
});

describe('readTrustedProxyHops', () => {
  test('defaults to one proxy', () => {
    expect(readTrustedProxyHops(undefined)).toBe(1);
    expect(readTrustedProxyHops('')).toBe(1);
  });

  test('accepts non-negative integers', () => {
    expect(readTrustedProxyHops('0')).toBe(0);
    expect(readTrustedProxyHops('2')).toBe(2);
  });

  test('ignores invalid values', () => {
    expect(readTrustedProxyHops('-1')).toBe(1);
    expect(readTrustedProxyHops('1.5')).toBe(1);
    expect(readTrustedProxyHops('many')).toBe(1);
  });
});

describe('rateLimit middleware', () => {
  function createApp(max: number) {
    const app = new Hono();
    app.use('*', rateLimit({ windowMs: 60_000, max }));
    app.get('/', (c) => c.json({ ok: true }));
    return app;
  }

  const from = (forwardedFor: string) => ({ headers: { 'x-forwarded-for': forwardedFor } });

  test('allows requests up to the limit and then returns 429', async () => {
    const app = createApp(2);

    expect((await app.request('/', from('203.0.113.7'))).status).toBe(200);
    const second = await app.request('/', from('203.0.113.7'));
    expect(second.status).toBe(200);
    expect(second.headers.get('X-RateLimit-Remaining')).toBe('0');

    const blocked = await app.request('/', from('203.0.113.7'));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  test('tracks each client separately', async () => {
    const app = createApp(1);

    expect((await app.request('/', from('203.0.113.7'))).status).toBe(200);
    expect((await app.request('/', from('203.0.113.8'))).status).toBe(200);
    expect((await app.request('/', from('203.0.113.7'))).status).toBe(429);
  });

  test('cannot be bypassed by forging X-Forwarded-For entries', async () => {
    const app = createApp(1);

    expect((await app.request('/', from('1.1.1.1, 203.0.113.7'))).status).toBe(200);
    expect((await app.request('/', from('2.2.2.2, 203.0.113.7'))).status).toBe(429);
    expect((await app.request('/', from('3.3.3.3, 9.9.9.9, 203.0.113.7'))).status).toBe(429);
  });

  test('supports a custom key generator', async () => {
    const app = new Hono();
    app.use('*', rateLimit({ windowMs: 60_000, max: 1, keyGenerator: (c) => c.req.header('x-user') ?? 'anon' }));
    app.get('/', (c) => c.json({ ok: true }));

    expect((await app.request('/', { headers: { 'x-user': 'a' } })).status).toBe(200);
    expect((await app.request('/', { headers: { 'x-user': 'b' } })).status).toBe(200);
    expect((await app.request('/', { headers: { 'x-user': 'a' } })).status).toBe(429);
  });
});
