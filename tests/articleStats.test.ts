import { describe, expect, test } from 'bun:test';
import { StepMap } from '@tiptap/pm/transform';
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
  const mapWith = (map: StepMap) => (pos: number, assoc: -1 | 1) => map.map(pos, assoc);

  test('shifts the range when text is inserted before it', () => {
    expect(mapRewriteRange({ from: 5, to: 9 }, mapWith(new StepMap([2, 0, 3])))).toEqual({ from: 8, to: 12 });
  });

  test('an insertion exactly at from shifts the range instead of growing it', () => {
    expect(mapRewriteRange({ from: 5, to: 9 }, mapWith(new StepMap([5, 0, 3])))).toEqual({ from: 8, to: 12 });
  });

  test('an insertion exactly at to does not grow the range', () => {
    expect(mapRewriteRange({ from: 5, to: 9 }, mapWith(new StepMap([9, 0, 3])))).toEqual({ from: 5, to: 9 });
  });

  test('returns null when a deletion collapses the range', () => {
    expect(mapRewriteRange({ from: 5, to: 9 }, mapWith(new StepMap([4, 6, 0])))).toBeNull();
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
