import { describe, expect, test } from 'bun:test';
import { canApplyRewrite, mapRewriteRange } from '../src/features/articles/articleStats';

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
