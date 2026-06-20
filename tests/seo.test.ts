import { describe, expect, test, afterEach } from 'bun:test';
import { siteUrl, escapeHtml, injectMeta } from '../server/seo';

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
