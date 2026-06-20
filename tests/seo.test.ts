import { describe, expect, test, afterEach } from 'bun:test';
import { siteUrl, escapeHtml } from '../server/seo';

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
