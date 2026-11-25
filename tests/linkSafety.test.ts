import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  extractUnfurlMetadata,
  fetchSafeUrl,
  isBlockedIpAddress,
  resolveSafeUrl,
  UnsafeUrlError,
  validateSafeUrlFormat,
} from '../server/lib/linkSafety';
import { createUnfurlRoutes } from '../server/routes/unfurl';

const authedScope = async (authorization?: string) => {
  if (!authorization) return { ok: false as const, status: 401 as const, error: 'Unauthorized' };
  return {
    ok: true as const,
    scope: {
      actorUserId: 'user_1',
      dataOwnerId: 'user_1',
      workspaceId: 'default',
      claims: { sub: 'user_1' },
    },
  };
};

describe('isBlockedIpAddress', () => {
  test('blocks IPv4 loopback, private, link-local, metadata, 0.0.0.0/8, CGNAT, and multicast', () => {
    for (const ip of [
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '10.255.255.255',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.0.1',
      '192.168.100.25',
      '169.254.169.254',
      '169.254.0.1',
      '0.0.0.0',
      '0.10.20.30',
      '100.64.0.1',
      '224.0.0.1',
      '255.255.255.255',
    ]) {
      expect(isBlockedIpAddress(ip)).toBe(true);
    }
  });

  test('blocks IPv6 loopback, unspecified, link-local, unique-local, zone IDs, and IPv4-mapped private IPs', () => {
    for (const ip of [
      '::1',
      '[::1]',
      '::',
      'fe80::1',
      'fe80::1%lo0',
      'fc00::1',
      'fd12:3456:789a::1',
      'ff02::1',
      '2001:db8::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.5',
      '::ffff:172.16.5.4',
      '::ffff:192.168.1.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
    ]) {
      expect(isBlockedIpAddress(ip)).toBe(true);
    }
  });

  test('allows public IPv4 and IPv6 addresses', () => {
    for (const ip of [
      '93.184.216.34',
      '8.8.8.8',
      '1.1.1.1',
      '172.15.255.254',
      '172.32.0.1',
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
    ]) {
      expect(isBlockedIpAddress(ip)).toBe(false);
    }
  });
});

describe('validateSafeUrlFormat and resolveSafeUrl', () => {
  test('rejects non-http schemes, credentials, custom ports, and internal hostnames', () => {
    for (const bad of [
      'ftp://example.com/file',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://user:pass@example.com/',
      'https://example.com:8080/api',
      'http://localhost/admin',
      'http://sub.localhost/',
      'https://printer.local/',
      'http://redis.internal/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://127.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
    ]) {
      expect(() => validateSafeUrlFormat(bad)).toThrow(UnsafeUrlError);
    }
  });

  test('verifies ALL resolved DNS IPs are public (blocks dual-record DNS rebinding)', async () => {
    await expect(
      resolveSafeUrl('https://example.com/article', async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]),
    ).rejects.toThrow(UnsafeUrlError);

    const safe = await resolveSafeUrl('https://example.com/article', async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    expect(safe.addresses).toEqual(['93.184.216.34', '2606:4700:4700::1111']);
  });
});

describe('fetchSafeUrl and POST /links/unfurl', () => {
  test('re-validates every redirect hop and blocks redirects to private hosts/IPs', async () => {
    await expect(
      fetchSafeUrl('https://example.com/go', {
        lookupFn: async () => ['93.184.216.34'],
        fetchFn: (async () =>
          new Response(null, {
            status: 302,
            headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
          })) as unknown as typeof fetch,
      }),
    ).rejects.toThrow(UnsafeUrlError);
  });

  test('enforces max 3 redirects', async () => {
    let calls = 0;
    await expect(
      fetchSafeUrl('https://example.com/hop0', {
        lookupFn: async () => ['93.184.216.34'],
        fetchFn: (async () => {
          calls += 1;
          return new Response(null, {
            status: 302,
            headers: { Location: `https://example.com/hop${calls}` },
          });
        }) as unknown as typeof fetch,
      }),
    ).rejects.toThrow('Too many redirects');
    expect(calls).toBe(4);
  });

  test('extracts OpenGraph metadata, resolves relative URLs, and extracts readableMarkdown', async () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Fallback Title</title>
          <meta property="og:title" content="Architecture &amp; Design Guide" />
          <meta name="description" content="Deep dive into distributed systems." />
          <meta property="og:site_name" content="Engineering Blog" />
          <meta property="og:image" content="/images/cover.png" />
          <link rel="icon" href="/assets/icon.svg" />
        </head>
        <body>
          <nav>Ignore nav</nav>
          <article>
            <h1>System Overview</h1>
            <p>Read the <a href="/docs/spec">full spec</a> for details.</p>
          </article>
          <script>window.evil = 1;</script>
        </body>
      </html>
    `;

    const meta = extractUnfurlMetadata(html, 'https://blog.example.com/posts/arch', {
      extractArticle: true,
    });

    expect(meta).toEqual({
      url: 'https://blog.example.com/posts/arch',
      title: 'Architecture & Design Guide',
      description: 'Deep dive into distributed systems.',
      siteName: 'Engineering Blog',
      faviconUrl: 'https://blog.example.com/assets/icon.svg',
      imageUrl: 'https://blog.example.com/images/cover.png',
      readableMarkdown: '# System Overview\n\nRead the [full spec](https://blog.example.com/docs/spec) for details.',
    });
  });

  test('route requires authentication, blocks SSRF URLs, caps byte stream, and returns metadata', async () => {
    const app = new Hono();
    const oversizedTail = 'x'.repeat(600 * 1024);
    app.route(
      '/',
      createUnfurlRoutes({
        authenticate: authedScope,
        lookupFn: async () => ['93.184.216.34'],
        fetchFn: (async () =>
          new Response(
            `<html><head><title>Capped Page</title><meta property="og:description" content="Summary here"/></head><body><main><p>Hello world</p><p>${oversizedTail}</p></main></body></html>`,
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          )) as unknown as typeof fetch,
      }),
    );

    const unauth = await app.request('/links/unfurl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com' }),
    });
    expect(unauth.status).toBe(401);

    const ssrfAttempt = await app.request('/links/unfurl', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: 'http://127.0.0.1:3000/secret' }),
    });
    expect(ssrfAttempt.status).toBe(400);

    const okRes = await app.request('/links/unfurl', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: 'https://example.com/post', extractArticle: true }),
    });
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as { title: string; description: string; readableMarkdown?: string };
    expect(data.title).toBe('Capped Page');
    expect(data.description).toBe('Summary here');
    expect(data.readableMarkdown?.startsWith('Hello world')).toBe(true);
  });
});
