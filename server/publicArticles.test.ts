import { describe, expect, test } from 'bun:test';
import { buildPublicArticlePath, createPublicShareId } from './publicArticles';

describe('public article sharing', () => {
  test('creates a URL-safe public share id', () => {
    const shareId = createPublicShareId();

    expect(shareId).toMatch(/^article_[a-f0-9]{32}$/);
  });

  test('builds public article paths with encoded share ids', () => {
    expect(buildPublicArticlePath('article_id with spaces')).toBe('/public/articles/article_id%20with%20spaces');
  });
});
