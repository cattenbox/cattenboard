import { describe, expect, test } from 'bun:test';
import { canApplyRewrite, countArticleWords, mapRewriteRange } from '../src/features/articles/articleStats';

describe('canApplyRewrite', () => {
  test('applies when the range still holds the original text', () => {
    expect(canApplyRewrite('Hello world', 'Hello world')).toBe(true);
    expect(canApplyRewrite('  Hello world\n', 'Hello world')).toBe(true);
  });

  test('refuses when the text changed or was empty', () => {
    expect(canApplyRewrite('Hello there', 'Hello world')).toBe(false);
    expect(canApplyRewrite('', '')).toBe(false);
  });
});

describe('mapRewriteRange', () => {
  // Mimics inserting 3 characters at position 2: positions at or after it shift by 3.
  const insertAt2 = (pos: number) => (pos >= 2 ? pos + 3 : pos);

  test('shifts the range when text is inserted before it', () => {
    expect(mapRewriteRange({ from: 5, to: 9 }, insertAt2)).toEqual({ from: 8, to: 12 });
  });

  test('returns null when the range collapses', () => {
    expect(mapRewriteRange({ from: 5, to: 9 }, () => 4)).toBeNull();
  });
});

describe('countArticleWords', () => {
  test('empty and whitespace-only text count zero', () => {
    expect(countArticleWords('')).toBe(0);
    expect(countArticleWords('  \n\t ')).toBe(0);
  });

  test('latin text counts words, keeping contractions and hyphens together', () => {
    expect(countArticleWords('Hello world')).toBe(2);
    expect(countArticleWords("don't stop-me now")).toBe(3);
  });

  test('CJK characters count one each', () => {
    expect(countArticleWords('你好世界')).toBe(4);
    expect(countArticleWords('こんにちは')).toBe(5);
  });

  test('mixed text adds both', () => {
    expect(countArticleWords('React 19 很好用')).toBe(5);
  });
});
