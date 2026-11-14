import { describe, expect, test } from 'bun:test';
import { TOOL_SHORTCUTS, commandForKey, toolForKey } from '../src/features/board/canvasShortcuts';

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe('tool shortcuts', () => {
  test('every tool has its own single key', () => {
    const keys = Object.values(TOOL_SHORTCUTS);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[A-Z]$/);
  });

  test('keys resolve to tools regardless of case', () => {
    expect(toolForKey('v')).toBe('select');
    expect(toolForKey('R')).toBe('rectangle');
    expect(toolForKey('l')).toBe('connector');
    expect(toolForKey('q')).toBeUndefined();
  });
});

describe('commandForKey', () => {
  test('undo and redo on both Cmd and Ctrl', () => {
    expect(commandForKey(key('z', { metaKey: true }))).toBe('undo');
    expect(commandForKey(key('z', { ctrlKey: true }))).toBe('undo');
    expect(commandForKey(key('Z', { metaKey: true, shiftKey: true }))).toBe('redo');
    expect(commandForKey(key('y', { ctrlKey: true }))).toBe('redo');
  });

  test('clipboard commands', () => {
    expect(commandForKey(key('c', { metaKey: true }))).toBe('copy');
    expect(commandForKey(key('x', { ctrlKey: true }))).toBe('cut');
    expect(commandForKey(key('v', { metaKey: true }))).toBe('paste');
    expect(commandForKey(key('d', { metaKey: true }))).toBe('duplicate');
  });

  test('plain keys and unrelated combinations are not commands', () => {
    expect(commandForKey(key('z'))).toBeUndefined();
    expect(commandForKey(key('c'))).toBeUndefined();
    // Leave the browser's own shortcuts alone (paste without formatting, dev tools, ...).
    expect(commandForKey(key('v', { metaKey: true, shiftKey: true }))).toBeUndefined();
    expect(commandForKey(key('c', { metaKey: true, altKey: true }))).toBeUndefined();
    expect(commandForKey(key('s', { metaKey: true }))).toBeUndefined();
  });

  test('zoom commands', () => {
    expect(commandForKey(key('=', { metaKey: true }))).toBe('zoomIn');
    expect(commandForKey(key('+', { ctrlKey: true, shiftKey: true }))).toBe('zoomIn');
    expect(commandForKey(key('-', { metaKey: true }))).toBe('zoomOut');
    expect(commandForKey(key('0', { metaKey: true }))).toBe('zoomReset');
    expect(commandForKey({ ...key('!', { shiftKey: true }), code: 'Digit1' })).toBe('zoomToFit');
    expect(commandForKey({ ...key('@', { shiftKey: true }), code: 'Digit2' })).toBe('zoomToSelection');
    expect(commandForKey({ ...key('1'), code: 'Digit1' })).toBeUndefined();
  });
});
