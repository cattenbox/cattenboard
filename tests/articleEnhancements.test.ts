import { describe, expect, test } from 'bun:test';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { looksLikeMarkdown, textToArticleBlocks } from '../src/features/articles/articleContent';
import { articleJsonToMarkdown } from '../src/features/articles/articleMarkdown';
import { findTextMatchesInDoc, replaceMatchesInTransaction } from '../src/features/articles/articleSearch';
import { estimateReadingMinutes } from '../src/features/articles/articleStats';
import { filterSlashCommands } from '../src/features/articles/slashCommands';
import type { SlashCommand } from '../src/features/articles/articleEditorConfig';

describe('Feishu-style article blocks & markdown round-trip', () => {
  test('detects and round-trips task lists (- [ ] / - [x])', () => {
    const md = '- [ ] Draft architecture spec\n- [x] Ship single-service Railway';
    expect(looksLikeMarkdown(md)).toBe(true);

    const blocks = textToArticleBlocks(md);
    expect(blocks).toEqual([
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft architecture spec' }] }],
          },
          {
            type: 'taskItem',
            attrs: { checked: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ship single-service Railway' }] }],
          },
        ],
      },
    ]);

    expect(articleJsonToMarkdown({ type: 'doc', content: blocks })).toBe(md);
  });

  test('preserves fenced code block language on import and export', () => {
    const md = '```typescript\nconst count: number = 42;\n```';
    const blocks = textToArticleBlocks(md);
    expect(blocks[0]).toEqual({
      type: 'codeBlock',
      attrs: { language: 'typescript' },
      content: [{ type: 'text', text: 'const count: number = 42;' }],
    });
    expect(articleJsonToMarkdown({ type: 'doc', content: blocks })).toBe(md);
  });

  test('serializes multi-tone emoji callout, toggleBlock, and columns cleanly', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { emoji: '🚀', tone: 'success' },
          content: [{ type: 'text', text: 'Launch verified' }],
        },
        {
          type: 'toggleBlock',
          attrs: { summary: 'FAQ Details', open: true },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hidden answer.' }] }],
        },
        {
          type: 'columns',
          content: [
            {
              type: 'column',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Left column' }] }],
            },
            {
              type: 'column',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Right column' }] }],
            },
          ],
        },
      ],
    });

    expect(markdown).toBe(
      '> 🚀 Launch verified\n\n<details>\n<summary>FAQ Details</summary>\n\nHidden answer.\n</details>\n\nLeft column\n\nRight column',
    );
  });

  test('new slash commands filter by English shorthands and Chinese labels', () => {
    const commands: Array<{ id: SlashCommand; label: string; description: string }> = [
      { id: 'task', label: '待办列表', description: '创建可勾选的任务清单' },
      { id: 'toggle', label: '折叠块', description: '创建可展开收起的折叠详情区' },
      { id: 'columns', label: '分栏布局 (双栏)', description: '将内容并排多栏编排混排' },
    ];

    expect(filterSlashCommands(commands, 'todo').map((c) => c.id)).toEqual(['task']);
    expect(filterSlashCommands(commands, 'fold').map((c) => c.id)).toEqual(['toggle']);
    expect(filterSlashCommands(commands, 'col').map((c) => c.id)).toEqual(['columns']);
    expect(filterSlashCommands(commands, '分栏').map((c) => c.id)).toEqual(['columns']);
  });

  test('estimateReadingMinutes scales at ~260 words/min with a 1-minute floor', () => {
    expect(estimateReadingMinutes(0)).toBe(1);
    expect(estimateReadingMinutes(180)).toBe(1);
    expect(estimateReadingMinutes(520)).toBe(2);
    expect(estimateReadingMinutes(521)).toBe(3);
  });
});

describe('findTextMatchesInDoc & replaceMatchesInTransaction', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*' },
      hardBreak: { inline: true, group: 'inline', selectable: false },
      text: { group: 'inline' },
    },
  });

  test('finds case-insensitive matches without crossing hardBreak boundaries and replaces all atomically', () => {
    const doc = schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('Feishu docs and feishu blocks'),
        schema.node('hardBreak'),
        schema.text('More FEISHU notes'),
      ]),
    ]);

    const state = EditorState.create({ doc });
    const matches = findTextMatchesInDoc(state.doc, 'feishu');
    expect(matches).toHaveLength(3);
    expect(matches.map((m) => state.doc.textBetween(m.from, m.to))).toEqual(['Feishu', 'feishu', 'FEISHU']);

    const nextState = state.apply(replaceMatchesInTransaction(state.tr, matches, 'Cattenbox'));
    expect(nextState.doc.textContent).toBe('Cattenbox docs and Cattenbox blocksMore Cattenbox notes');
  });
});
