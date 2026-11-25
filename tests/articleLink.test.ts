import { describe, expect, test } from 'bun:test';
import { normalizeLinkUrl } from '../src/features/articles/articleLink';

describe('normalizeLinkUrl', () => {
  test('blank input removes the link', () => {
    expect(normalizeLinkUrl('')).toEqual({ kind: 'remove' });
    expect(normalizeLinkUrl('   ')).toEqual({ kind: 'remove' });
  });

  test('keeps explicit http(s) and mailto links', () => {
    expect(normalizeLinkUrl(' https://example.com ')).toEqual({ kind: 'set', href: 'https://example.com' });
    expect(normalizeLinkUrl('mailto:hi@example.com')).toEqual({ kind: 'set', href: 'mailto:hi@example.com' });
  });

  test('adds https to bare domains, including ones with a port', () => {
    expect(normalizeLinkUrl('example.com/docs')).toEqual({ kind: 'set', href: 'https://example.com/docs' });
    expect(normalizeLinkUrl('example.com:8080/x')).toEqual({ kind: 'set', href: 'https://example.com:8080/x' });
  });

  test('rejects unsafe schemes and junk', () => {
    expect(normalizeLinkUrl('javascript:alert(1)')).toEqual({ kind: 'invalid' });
    expect(normalizeLinkUrl('data:text/html,hi')).toEqual({ kind: 'invalid' });
    expect(normalizeLinkUrl('not a url')).toEqual({ kind: 'invalid' });
    expect(normalizeLinkUrl('word')).toEqual({ kind: 'invalid' });
  });
});
