import { describe, expect, test } from 'bun:test';
import { canApplyRewrite } from '../src/features/articles/articleStats';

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
