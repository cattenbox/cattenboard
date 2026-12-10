import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../server/app';
import {
  buildRobots,
  buildSitemap,
  DEFAULT_OG_IMAGE_PATH,
  escapeHtml,
  injectArticleContent,
  injectMeta,
  renderLandingMeta,
  siteUrl,
} from '../server/seo';

const ORIGINAL = {
  PUBLIC_SITE_URL: process.env.PUBLIC_SITE_URL,
  PUBLIC_APP_URL: process.env.PUBLIC_APP_URL,
  RAILWAY_PUBLIC_DOMAIN: process.env.RAILWAY_PUBLIC_DOMAIN,
  OPENROUTER_SITE_URL: process.env.OPENROUTER_SITE_URL,
  NODE_ENV: process.env.NODE_ENV,
};

function restoreEnv(key: keyof typeof ORIGINAL) {
  const val = ORIGINAL[key];
  if (val === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = val;
  }
}

afterEach(() => {
  restoreEnv('PUBLIC_SITE_URL');
  restoreEnv('PUBLIC_APP_URL');
  restoreEnv('RAILWAY_PUBLIC_DOMAIN');
  restoreEnv('OPENROUTER_SITE_URL');
  restoreEnv('NODE_ENV');
});

describe('siteUrl', () => {
  test('prefers PUBLIC_SITE_URL and strips trailing slash', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com/';
    expect(siteUrl()).toBe('https://cattenbox.com');
  });

  test('falls back to PUBLIC_APP_URL, then OPENROUTER_SITE_URL', () => {
    delete process.env.PUBLIC_SITE_URL;
    delete process.env.RAILWAY_PUBLIC_DOMAIN;
    process.env.PUBLIC_APP_URL = 'https://app.cattenbox.com/';
    expect(siteUrl()).toBe('https://app.cattenbox.com');

    delete process.env.PUBLIC_APP_URL;
    process.env.OPENROUTER_SITE_URL = 'https://example.com';
    expect(siteUrl()).toBe('https://example.com');
  });

  test('falls back to cattenbox.com in production and localhost otherwise', () => {
    delete process.env.PUBLIC_SITE_URL;
    delete process.env.PUBLIC_APP_URL;
    delete process.env.RAILWAY_PUBLIC_DOMAIN;
    delete process.env.OPENROUTER_SITE_URL;

    process.env.NODE_ENV = 'test';
    expect(siteUrl()).toBe('http://localhost:5173');

    process.env.NODE_ENV = 'production';
    expect(siteUrl()).toBe('https://cattenbox.com');
  });
});

describe('escapeHtml', () => {
  test('escapes angle brackets, quotes, and ampersands', () => {
    expect(escapeHtml('<script>"x" & y</script>')).toBe(
      '&lt;script&gt;&quot;x&quot; &amp; y&lt;/script&gt;',
    );
  });
});

const BASE_HTML =
  '<!doctype html><html><head><title>Cattenbox</title></head><body><div id="root"></div></body></html>';

describe('injectMeta', () => {
  test('replaces title and injects canonical + og tags without duplicating existing static tags', () => {
    const realIndexHtml = readFileSync(resolve(import.meta.dir, '../index.html'), 'utf-8');
    const out = injectMeta(realIndexHtml, {
      title: 'My Post',
      description: 'A short summary',
      canonical: 'https://cattenbox.com/public/articles/article_x',
      ogType: 'article',
      ogImage: `https://cattenbox.com${DEFAULT_OG_IMAGE_PATH}`,
    });
    expect(out).toContain('<title>My Post</title>');
    expect(out).toContain(
      '<link rel="canonical" href="https://cattenbox.com/public/articles/article_x" />',
    );
    expect(out).toContain('<meta property="og:title" content="My Post" />');
    expect(out).toContain('<meta property="og:type" content="article" />');
    expect(out).toContain('<meta property="og:image:width" content="1200" />');
    expect(out).toContain('<meta property="og:image:height" content="630" />');
    expect(out).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(out).not.toContain('<title>Cattenbox</title>');
    expect(out.match(/property="og:title"/g)?.length).toBe(1);
    expect(out.match(/property="og:image"/g)?.length).toBe(1);
    expect(out.match(/name="twitter:card"/g)?.length).toBe(1);
    expect(out.match(/name="description"/g)?.length).toBe(1);
  });

  test('defaults ogType to website and twitter card to summary without image', () => {
    const out = injectMeta(BASE_HTML, {
      title: 'Home',
      description: 'desc',
      canonical: 'https://cattenbox.com',
    });
    expect(out).toContain('<meta property="og:type" content="website" />');
    expect(out).toContain('<meta name="twitter:card" content="summary" />');
  });

  test('escapes dynamic values', () => {
    const out = injectMeta(BASE_HTML, {
      title: '<x>"a"&b',
      description: 'd',
      canonical: 'https://cattenbox.com',
    });
    expect(out).toContain('<title>&lt;x&gt;&quot;a&quot;&amp;b</title>');
    expect(out).not.toContain('<title><x>');
  });
});

describe('injectArticleContent', () => {
  const article = {
    title: 'Infinite Canvas Guide',
    excerpt: 'How to use the infinite canvas',
    html: '<h1>Infinite Canvas Guide</h1><p>Body text here.</p>',
    publicShareId: 'article_' + 'a'.repeat(32),
    publishedAt: new Date('2026-06-01T00:00:00Z'),
    updatedAt: new Date('2026-06-10T00:00:00Z'),
  };

  test('injects body html into #root and sanitizes dangerous script/event payloads', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, {
      ...article,
      html: '<h1>Infinite Canvas Guide</h1><p>Body text here.</p><script>alert(1)</script><img src="x" onerror="alert(2)" />',
    });
    expect(out).toContain('<p>Body text here.</p>');
    expect(out).toContain('<article>');
    expect(out).not.toContain('<div id="root"></div>');
    expect(out).not.toContain('<script>alert(1)</script>');
    expect(out).not.toContain('onerror=');
  });

  test('adds Article JSON-LD with dates, canonical, and 1200x630 OG card', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, article);
    expect(out).toContain('"@type":"Article"');
    expect(out).toContain('"headline":"Infinite Canvas Guide"');
    expect(out).toContain('"datePublished":"2026-06-01T00:00:00.000Z"');
    expect(out).toContain(`https://cattenbox.com${DEFAULT_OG_IMAGE_PATH}`);
    expect(out).toContain(
      'https://cattenbox.com/public/articles/article_' + 'a'.repeat(32),
    );
  });

  test('falls back to escaped excerpt when html empty', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, { ...article, html: '' });
    expect(out).toContain('How to use the infinite canvas');
  });
});

describe('renderLandingMeta', () => {
  test('injects homepage title, 1200x630 OG card, and SoftwareApplication JSON-LD', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = renderLandingMeta(BASE_HTML);
    expect(out).toContain('<title>Cattenbox — Infinite Whiteboard for Creative Thinking</title>');
    expect(out).toContain('"@type":"SoftwareApplication"');
    expect(out).toContain('"applicationCategory":"DesignApplication"');
    expect(out).toContain(`<meta property="og:image" content="https://cattenbox.com${DEFAULT_OG_IMAGE_PATH}" />`);
    expect(out).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(out).toContain('<link rel="canonical" href="https://cattenbox.com" />');
  });
});

describe('buildSitemap & buildRobots', () => {
  test('includes homepage and one url per article with lastmod', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const xml = buildSitemap([
      { publicShareId: 'article_' + 'b'.repeat(32), updatedAt: new Date('2026-05-01T00:00:00Z') },
    ]);
    expect(xml.startsWith('<?xml')).toBe(true);
    expect(xml).toContain('<loc>https://cattenbox.com</loc>');
    expect(xml).toContain(
      '<loc>https://cattenbox.com/public/articles/article_' + 'b'.repeat(32) + '</loc>',
    );
    expect(xml).toContain('<lastmod>2026-05-01T00:00:00.000Z</lastmod>');
  });

  test('omits lastmod when updatedAt is null', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const xml = buildSitemap([{ publicShareId: 'article_' + 'c'.repeat(32), updatedAt: null }]);
    const urlBlocks = xml.split('<url>').length - 1;
    expect(urlBlocks).toBe(2);
  });

  test('allows root, disallows app routes, points to sitemap', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const txt = buildRobots();
    expect(txt).toContain('User-agent: *');
    expect(txt).toContain('Allow: /');
    expect(txt).toContain('Disallow: /board');
    expect(txt).toContain('Disallow: /boards');
    expect(txt).toContain('Disallow: /app');
    expect(txt).toContain('Sitemap: https://cattenbox.com/sitemap.xml');
  });
});

describe('Hono app SEO routes (/ , /sitemap.xml , /robots.txt , /public/articles/:shareId)', () => {
  let tempDist = '';

  beforeAll(() => {
    tempDist = mkdtempSync(join(tmpdir(), 'cattenbox-seo-dist-'));
    writeFileSync(
      join(tempDist, 'index.html'),
      readFileSync(resolve(import.meta.dir, '../index.html'), 'utf-8'),
    );
  });

  afterAll(() => {
    if (tempDist) rmSync(tempDist, { recursive: true, force: true });
  });

  test('serves landing meta, sitemap.xml, robots.txt, and SSR article body even under browser Accept: text/html navigation', async () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const shareId = 'article_' + 'd'.repeat(32);

    const app = createApp({
      distDir: tempDist,
      findPublicArticle: async (id) =>
        id === shareId
          ? {
              title: 'Agent Whiteboard Workflow',
              excerpt: 'Draft, verify, and merge.',
              html: '<h2>Draft First</h2><p>Agents draw in an isolated draft.</p>',
              publicShareId: shareId,
              publishedAt: new Date('2026-12-01T00:00:00Z'),
              updatedAt: new Date('2026-12-09T00:00:00Z'),
            }
          : null,
      listSitemapArticles: async () => [
        { publicShareId: shareId, updatedAt: new Date('2026-12-09T00:00:00Z') },
      ],
    });

    const homeRes = await app.request('https://cattenbox.com/', {
      headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate' },
    });
    expect(homeRes.status).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain('"@type":"SoftwareApplication"');
    expect(homeHtml).toContain('https://cattenbox.com/assets/cattenbox-og.png');

    const sitemapRes = await app.request('https://cattenbox.com/sitemap.xml', {
      headers: { Accept: 'text/html,application/xml', 'Sec-Fetch-Mode': 'navigate' },
    });
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get('content-type')).toContain('application/xml');
    expect(await sitemapRes.text()).toContain(`https://cattenbox.com/public/articles/${shareId}`);

    const robotsRes = await app.request('https://cattenbox.com/robots.txt', {
      headers: { Accept: 'text/html,text/plain', 'Sec-Fetch-Mode': 'navigate' },
    });
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.headers.get('content-type')).toContain('text/plain');
    expect(await robotsRes.text()).toContain('Sitemap: https://cattenbox.com/sitemap.xml');

    const artRes = await app.request(`https://cattenbox.com/public/articles/${shareId}`, {
      headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate' },
    });
    expect(artRes.status).toBe(200);
    const artHtml = await artRes.text();
    expect(artHtml).toContain('<article><h2>Draft First</h2><p>Agents draw in an isolated draft.</p></article>');
    expect(artHtml).toContain('"@type":"Article"');
  });
});
