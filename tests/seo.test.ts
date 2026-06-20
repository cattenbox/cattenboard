import { describe, expect, test, afterEach } from 'bun:test';
import { siteUrl, escapeHtml, injectMeta, injectArticleContent, renderLandingMeta, buildSitemap, buildRobots } from '../server/seo';

const ORIGINAL = {
  PUBLIC_SITE_URL: process.env.PUBLIC_SITE_URL,
  OPENROUTER_SITE_URL: process.env.OPENROUTER_SITE_URL,
};

afterEach(() => {
  process.env.PUBLIC_SITE_URL = ORIGINAL.PUBLIC_SITE_URL;
  process.env.OPENROUTER_SITE_URL = ORIGINAL.OPENROUTER_SITE_URL;
});

describe('siteUrl', () => {
  test('prefers PUBLIC_SITE_URL and strips trailing slash', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com/';
    expect(siteUrl()).toBe('https://cattenbox.com');
  });

  test('falls back to OPENROUTER_SITE_URL', () => {
    delete process.env.PUBLIC_SITE_URL;
    process.env.OPENROUTER_SITE_URL = 'https://example.com';
    expect(siteUrl()).toBe('https://example.com');
  });

  test('falls back to localhost when unset', () => {
    delete process.env.PUBLIC_SITE_URL;
    delete process.env.OPENROUTER_SITE_URL;
    expect(siteUrl()).toBe('http://localhost:5173');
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
  test('replaces title and injects canonical + og tags', () => {
    const out = injectMeta(BASE_HTML, {
      title: 'My Post',
      description: 'A short summary',
      canonical: 'https://cattenbox.com/public/articles/article_x',
      ogType: 'article',
      ogImage: 'https://cattenbox.com/assets/og.png',
    });
    expect(out).toContain('<title>My Post</title>');
    expect(out).toContain(
      '<link rel="canonical" href="https://cattenbox.com/public/articles/article_x" />',
    );
    expect(out).toContain('<meta property="og:title" content="My Post" />');
    expect(out).toContain('<meta property="og:type" content="article" />');
    expect(out).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(out).not.toContain('<title>Cattenbox</title>');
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

  test('injects body html into #root', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, article);
    expect(out).toContain('<p>Body text here.</p>');
    expect(out).toContain('<article>');
    expect(out).not.toContain('<div id="root"></div>');
  });

  test('adds Article JSON-LD with dates and canonical', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = injectArticleContent(BASE_HTML, article);
    expect(out).toContain('"@type":"Article"');
    expect(out).toContain('"headline":"Infinite Canvas Guide"');
    expect(out).toContain('"datePublished":"2026-06-01T00:00:00.000Z"');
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
  test('injects homepage title and SoftwareApplication JSON-LD', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const out = renderLandingMeta(BASE_HTML);
    expect(out).toContain('<title>Cattenbox — Infinite Whiteboard for Creative Thinking</title>');
    expect(out).toContain('"@type":"SoftwareApplication"');
    expect(out).toContain('"applicationCategory":"DesignApplication"');
    expect(out).toContain('<link rel="canonical" href="https://cattenbox.com" />');
  });
});

describe('buildSitemap', () => {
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
    expect(urlBlocks).toBe(2); // homepage + 1 article
  });
});

describe('buildRobots', () => {
  test('allows root, disallows app routes, points to sitemap', () => {
    process.env.PUBLIC_SITE_URL = 'https://cattenbox.com';
    const txt = buildRobots();
    expect(txt).toContain('User-agent: *');
    expect(txt).toContain('Allow: /');
    expect(txt).toContain('Disallow: /board');
    expect(txt).toContain('Sitemap: https://cattenbox.com/sitemap.xml');
  });
});
