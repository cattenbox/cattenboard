import { describe, expect, test } from 'bun:test';
import { readFormatState, toggleButtonState } from '../src/features/articles/articleFormatState';

// Fake editor: active entries are mark/node names, or `heading2` for heading level 2.
const fakeEditor = (active: string[]) => ({
  isActive: (name: string, attributes?: Record<string, unknown>) =>
    active.includes(attributes && typeof attributes.level === 'number' ? `${name}${attributes.level}` : name),
});

describe('readFormatState', () => {
  test('plain paragraph has nothing active', () => {
    expect(readFormatState(fakeEditor([]))).toEqual({
      block: 'paragraph',
      bold: false,
      italic: false,
      bulletList: false,
      orderedList: false,
      blockquote: false,
      link: false,
    });
  });

  test('reports marks, lists, quote and link', () => {
    const state = readFormatState(fakeEditor(['bold', 'italic', 'bulletList', 'blockquote', 'link']));
    expect(state.bold).toBe(true);
    expect(state.italic).toBe(true);
    expect(state.bulletList).toBe(true);
    expect(state.orderedList).toBe(false);
    expect(state.blockquote).toBe(true);
    expect(state.link).toBe(true);
  });

  test('maps heading levels to block types', () => {
    expect(readFormatState(fakeEditor(['heading1'])).block).toBe('h1');
    expect(readFormatState(fakeEditor(['heading2'])).block).toBe('h2');
    expect(readFormatState(fakeEditor(['heading3'])).block).toBe('h3');
  });
});

describe('toggleButtonState', () => {
  test('active buttons get the active class and aria-pressed', () => {
    expect(toggleButtonState(true)).toEqual({ className: 'active', 'aria-pressed': true });
    expect(toggleButtonState(false)).toEqual({ className: '', 'aria-pressed': false });
  });
});
