import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, isSpaDocumentNavigation } from '../server/app';
import { renderPublicArticleHtml, renderPublicBoardHtml } from '../server/seo';

describe('single-service Railway routing & SEO', () => {
  let tempDist = '';

  beforeAll(() => {
    tempDist = mkdtempSync(join(tmpdir(), 'cattenbox-dist-'));
    mkdirSync(join(tempDist, 'assets'), { recursive: true });
    writeFileSync(
      join(tempDist, 'index.html'),
      '<!doctype html><html><head><title>Cattenbox</title></head><body><div id="root">SPA_SHELL</div></body></html>',
    );
    writeFileSync(join(tempDist, 'assets', 'index-AbCd1234.js'), 'console.log("bundle");');
    writeFileSync(join(tempDist, 'assets', 'cattenbox-icon.png'), 'png-bytes');
  });

  afterAll(() => {
    if (tempDist) rmSync(tempDist, { recursive: true, force: true });
  });

  test('isSpaDocumentNavigation distinguishes browser HTML loads from API calls', () => {
    const makeReq = (method: string, path: string, headers: Record<string, string> = {}) => ({
      method,
      path,
      header: (name: string) => headers[name.toLowerCase()],
    });

    // Browser F5 refresh on overlapping SPA paths -> true
    expect(isSpaDocumentNavigation(makeReq('GET', '/boards/b-123', { accept: 'text/html,application/xhtml+xml' }))).toBe(true);
    expect(isSpaDocumentNavigation(makeReq('GET', '/articles/a-456', { 'sec-fetch-mode': 'navigate' }))).toBe(true);
    expect(isSpaDocumentNavigation(makeReq('GET', '/agents/ag-1', { accept: 'text/html' }))).toBe(true);
    expect(isSpaDocumentNavigation(makeReq('GET', '/assets', { accept: 'text/html' }))).toBe(true);

    // Same-origin /api/* calls -> false
    expect(isSpaDocumentNavigation(makeReq('GET', '/api/boards/b-123', { accept: 'text/html' }))).toBe(false);
    expect(isSpaDocumentNavigation(makeReq('GET', '/api/articles', { accept: '*/*' }))).toBe(false);

    // Authenticated root API calls or non-HTML fetches -> false
    expect(
      isSpaDocumentNavigation(
        makeReq('GET', '/boards/b-123', { accept: 'text/html', authorization: 'Bearer cbx_token' }),
      ),
    ).toBe(false);
    expect(isSpaDocumentNavigation(makeReq('GET', '/boards/b-123', { accept: 'application/json' }))).toBe(false);
    expect(isSpaDocumentNavigation(makeReq('POST', '/mcp', { accept: 'text/html' }))).toBe(false);
    expect(isSpaDocumentNavigation(makeReq('GET', '/health', { accept: 'text/html' }))).toBe(false);
    expect(isSpaDocumentNavigation(makeReq('GET', '/board-files/user_1/abcd', { accept: 'text/html' }))).toBe(false);
    expect(isSpaDocumentNavigation(makeReq('GET', '/public/boards/sh1/meta', { accept: 'text/html' }))).toBe(false);
  });

  test('serves SPA index.html on browser refresh for /boards/:id, /articles/:id, and /assets while /api/* returns JSON', async () => {
    const testApp = createApp({
      distDir: tempDist,
      findPublicArticle: async (shareId) =>
        shareId === 'art-share'
          ? { title: 'Deep Dive <Architecture>', excerpt: 'System & scale', publicShareId: shareId }
          : null,
      findPublicBoard: async (shareId) =>
        shareId === 'board-share' ? { name: 'Q4 Roadmap & Flow', publicShareId: shareId } : null,
    });

    // 1. Browser refresh on /boards/my-board returns 200 SPA HTML (NOT 401 JSON!)
    const spaBoardRes = await testApp.request('https://app.cattenbox.com/boards/my-board', {
      headers: { Accept: 'text/html,application/xhtml+xml', 'Sec-Fetch-Mode': 'navigate' },
    });
    expect(spaBoardRes.status).toBe(200);
    expect(spaBoardRes.headers.get('content-type')).toContain('text/html');
    expect(spaBoardRes.headers.get('cache-control')).toBe('no-cache');
    expect(await spaBoardRes.text()).toContain('SPA_SHELL');

    // 2. Browser refresh on /articles/art-1 and /assets returns 200 SPA HTML
    const spaArticleRes = await testApp.request('https://app.cattenbox.com/articles/art-1', {
      headers: { Accept: 'text/html' },
    });
    expect(spaArticleRes.status).toBe(200);
    expect(await spaArticleRes.text()).toContain('SPA_SHELL');

    const spaAssetsRes = await testApp.request('https://app.cattenbox.com/assets', {
      headers: { Accept: 'text/html' },
    });
    expect(spaAssetsRes.status).toBe(200);
    expect(await spaAssetsRes.text()).toContain('SPA_SHELL');

    // 3. API fetch to /api/boards/my-board without auth hits API router -> 401 JSON
    const apiBoardRes = await testApp.request('https://app.cattenbox.com/api/boards/my-board', {
      headers: { Accept: 'application/json' },
    });
    expect(apiBoardRes.status).toBe(401);
    expect(await apiBoardRes.json()).toEqual({ error: 'Unauthorized' });

    // 4. Health check works at both /health and /api/health
    const healthRes = await testApp.request('https://app.cattenbox.com/health');
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });

    const apiHealthRes = await testApp.request('https://app.cattenbox.com/api/health');
    expect(apiHealthRes.status).toBe(200);
    expect(await apiHealthRes.json()).toEqual({ ok: true });

    // 5. Dynamic OG meta tags for public articles and public boards
    const ogArticleRes = await testApp.request('https://app.cattenbox.com/public/articles/art-share', {
      headers: { Accept: 'text/html' },
    });
    expect(ogArticleRes.status).toBe(200);
    const ogArticleHtml = await ogArticleRes.text();
    expect(ogArticleHtml).toContain('property="og:title" content="Deep Dive &lt;Architecture&gt;"');
    expect(ogArticleHtml).toContain('property="og:description" content="System &amp; scale"');

    const ogBoardRes = await testApp.request('https://app.cattenbox.com/public/boards/board-share', {
      headers: { Accept: 'text/html' },
    });
    expect(ogBoardRes.status).toBe(200);
    const ogBoardHtml = await ogBoardRes.text();
    expect(ogBoardHtml).toContain('property="og:title" content="Q4 Roadmap &amp; Flow"');
    expect(ogBoardHtml).toContain('<title>Q4 Roadmap &amp; Flow — Cattenbox</title>');

    // 6. Static asset cache headers & CSP worker/media/frame directives
    const hashedAssetRes = await testApp.request('https://app.cattenbox.com/assets/index-AbCd1234.js');
    expect(hashedAssetRes.status).toBe(200);
    expect(hashedAssetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const csp = hashedAssetRes.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("media-src 'self' data: blob: https:");
    expect(csp).toContain('https://www.youtube.com');

    const brandIconRes = await testApp.request('https://app.cattenbox.com/assets/cattenbox-icon.png');
    expect(brandIconRes.status).toBe(200);
    expect(brandIconRes.headers.get('cache-control')).toBe('public, max-age=86400');

    // 7. Same-origin CORS works automatically on arbitrary Railway domains without CORS_ORIGINS config
    const corsPreflight = await testApp.request('https://cattenbox-production.up.railway.app/api/boards', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://cattenbox-production.up.railway.app',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(corsPreflight.headers.get('access-control-allow-origin')).toBe(
      'https://cattenbox-production.up.railway.app',
    );
  });

  test('renderPublicArticleHtml and renderPublicBoardHtml escape HTML entities safely', () => {
    const base = '<html><head><title>Cattenbox</title></head><body></body></html>';
    const artHtml = renderPublicArticleHtml(base, {
      title: 'A "quote" & <script>',
      excerpt: 'Line <1>',
      publicShareId: 's1',
    });
    expect(artHtml).not.toContain('<script>');
    expect(artHtml).toContain('&quot;quote&quot; &amp; &lt;script&gt;');

    const boardHtml = renderPublicBoardHtml(base, {
      name: 'Board <X>',
      publicShareId: 's2',
    });
    expect(boardHtml).toContain('<title>Board &lt;X&gt; — Cattenbox</title>');
  });
});
