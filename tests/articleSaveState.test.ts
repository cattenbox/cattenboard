import { describe, expect, test } from 'bun:test';
import { hasUnsavedChanges, isSaveShortcut, resolveSaveStatusLabel } from '../src/features/articles/articleSaveState';

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

const labels = { unsavedLabel: 'Unsaved changes', failedLabel: 'Article save failed' };

describe('isSaveShortcut', () => {
  test('Cmd+S and Ctrl+S save', () => {
    expect(isSaveShortcut(key('s', { metaKey: true }))).toBe(true);
    expect(isSaveShortcut(key('S', { ctrlKey: true }))).toBe(true);
  });

  test('plain or extra-modifier S does not save', () => {
    expect(isSaveShortcut(key('s'))).toBe(false);
    expect(isSaveShortcut(key('s', { metaKey: true, shiftKey: true }))).toBe(false);
    expect(isSaveShortcut(key('s', { ctrlKey: true, altKey: true }))).toBe(false);
  });
});

describe('save status', () => {
  test('hasUnsavedChanges compares change and saved versions', () => {
    expect(hasUnsavedChanges(3, 2)).toBe(true);
    expect(hasUnsavedChanges(2, 2)).toBe(false);
    expect(hasUnsavedChanges(0, 0)).toBe(false);
  });

  test('saving keeps the in-progress label', () => {
    expect(resolveSaveStatusLabel({ ...labels, dirty: true, saving: true, status: 'Saving...' })).toBe('Saving...');
  });

  test('a failure stays visible even with new edits', () => {
    expect(resolveSaveStatusLabel({ ...labels, dirty: true, saving: false, status: 'Article save failed' })).toBe('Article save failed');
  });

  test('dirty shows unsaved, clean shows the last status', () => {
    expect(resolveSaveStatusLabel({ ...labels, dirty: true, saving: false, status: 'Saved' })).toBe('Unsaved changes');
    expect(resolveSaveStatusLabel({ ...labels, dirty: false, saving: false, status: 'Saved' })).toBe('Saved');
    expect(resolveSaveStatusLabel({ ...labels, dirty: false, saving: false, status: '' })).toBe('');
  });
});
