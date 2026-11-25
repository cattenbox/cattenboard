import { describe, expect, test } from 'bun:test';
import type { SlashCommand } from '../src/features/articles/articleEditorConfig';
import { filterSlashCommands, nextSlashIndex, slashCommandKeywords, slashMenuKeyAction } from '../src/features/articles/slashCommands';

const zhCommands: Array<{ id: SlashCommand; label: string; description: string }> = [
  { id: 'paragraph', label: '正文', description: '普通段落文本' },
  { id: 'heading1', label: '一级标题', description: '大号章节标题' },
  { id: 'heading2', label: '二级标题', description: '中号章节标题' },
  { id: 'bullet', label: '无序列表', description: '创建项目符号列表' },
  { id: 'divider', label: '分割线', description: '插入水平分隔线' },
  { id: 'board', label: '画板', description: '嵌入已保存画板' },
];

const ids = (list: Array<{ id: SlashCommand }>) => list.map((item) => item.id);

describe('filterSlashCommands', () => {
  test('empty query keeps every command in order', () => {
    expect(ids(filterSlashCommands(zhCommands, ''))).toEqual(ids(zhCommands));
  });

  test('english shorthand matches localized labels', () => {
    expect(ids(filterSlashCommands(zhCommands, 'h1'))).toEqual(['heading1']);
    expect(ids(filterSlashCommands(zhCommands, 'H2'))).toEqual(['heading2']);
    expect(ids(filterSlashCommands(zhCommands, 'list'))).toEqual(['bullet']);
    expect(ids(filterSlashCommands(zhCommands, 'canvas'))).toEqual(['board']);
  });

  test('localized label and description still match', () => {
    expect(ids(filterSlashCommands(zhCommands, '标题'))).toEqual(['heading1', 'heading2']);
    expect(ids(filterSlashCommands(zhCommands, '分隔'))).toEqual(['divider']);
  });

  test('no match returns an empty list instead of everything', () => {
    expect(filterSlashCommands(zhCommands, 'zzz')).toEqual([]);
  });

  test('every command has lowercase ascii keywords', () => {
    for (const keywords of Object.values(slashCommandKeywords)) {
      expect(keywords.length).toBeGreaterThan(0);
      for (const keyword of keywords) expect(keyword).toMatch(/^[a-z0-9]+$/);
    }
  });
});

describe('slash menu keyboard', () => {
  test('nextSlashIndex wraps in both directions', () => {
    expect(nextSlashIndex(0, 1, 3)).toBe(1);
    expect(nextSlashIndex(2, 1, 3)).toBe(0);
    expect(nextSlashIndex(0, -1, 3)).toBe(2);
    expect(nextSlashIndex(5, 1, 0)).toBe(0);
  });

  test('maps arrow and enter keys', () => {
    expect(slashMenuKeyAction({ key: 'ArrowDown' })).toBe('next');
    expect(slashMenuKeyAction({ key: 'ArrowUp' })).toBe('prev');
    expect(slashMenuKeyAction({ key: 'Enter' })).toBe('run');
    expect(slashMenuKeyAction({ key: 'a' })).toBeNull();
  });

  test('ignores IME composition and modified keys', () => {
    expect(slashMenuKeyAction({ key: 'Enter', isComposing: true })).toBeNull();
    expect(slashMenuKeyAction({ key: 'Enter', shiftKey: true })).toBeNull();
    expect(slashMenuKeyAction({ key: 'Enter', metaKey: true })).toBeNull();
    expect(slashMenuKeyAction({ key: 'ArrowDown', ctrlKey: true })).toBeNull();
  });
});
