import { InputRule, mergeAttributes, Node, textblockTypeInputRule } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { BoardEmbedNodeView } from './components/BoardEmbedNodeView';
import {
  CalloutNodeView,
  CodeBlockNodeView,
  ColumnsNodeView,
  TaskItemNodeView,
  ToggleBlockNodeView,
} from './components/ArticleCustomNodeViews';

export const BoardEmbedNode = Node.create({
  name: 'boardEmbed',
  group: 'block',
  atom: true,
  selectable: true,

  addNodeView() {
    return ReactNodeViewRenderer(BoardEmbedNodeView);
  },

  addAttributes() {
    return {
      boardId: { default: '' },
      name: { default: '' },
      updatedAt: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'section[data-board-embed]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const name = HTMLAttributes.name || 'Untitled board';
    const updatedAt = HTMLAttributes.updatedAt || '';

    return [
      'section',
      mergeAttributes(HTMLAttributes, {
        'data-board-embed': '',
        class: 'article-board-embed',
      }),
      ['div', { class: 'article-board-embed-preview' }, ['span'], ['span'], ['span']],
      [
        'div',
        { class: 'article-board-embed-content' },
        ['strong', name],
        ['small', updatedAt],
      ],
    ];
  },
});

export const CalloutNode = Node.create({
  name: 'callout',
  group: 'block',
  content: 'inline*',
  defining: true,

  addAttributes() {
    return {
      emoji: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-emoji') || '',
        renderHTML: (attrs) => (attrs.emoji ? { 'data-emoji': attrs.emoji } : {}),
      },
      tone: {
        default: 'info',
        parseHTML: (element) => element.getAttribute('data-tone') || 'info',
        renderHTML: (attrs) => ({ 'data-tone': attrs.tone || 'info' }),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutNodeView);
  },

  parseHTML() {
    return [{ tag: 'aside[data-callout]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const icon = typeof node.attrs.emoji === 'string' && node.attrs.emoji ? node.attrs.emoji : '💡';
    return [
      'aside',
      mergeAttributes(HTMLAttributes, {
        'data-callout': '',
        class: 'article-callout',
      }),
      ['span', { class: 'article-callout-icon', contenteditable: 'false' }, icon],
      ['p', { class: 'article-callout-content' }, 0],
    ];
  },
});

export const TaskListNode = Node.create({
  name: 'taskList',
  group: 'block list',
  content: 'taskItem+',

  parseHTML() {
    return [{ tag: 'ul[data-task-list]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['ul', mergeAttributes(HTMLAttributes, { 'data-task-list': '', class: 'article-task-list' }), 0];
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^\s*\[([ xX])\]\s$/,
        handler: ({ state, range, match }) => {
          const checked = match[1]?.toLowerCase() === 'x';
          const taskListType = state.schema.nodes.taskList;
          const taskItemType = state.schema.nodes.taskItem;
          const paragraphType = state.schema.nodes.paragraph;
          if (!taskListType || !taskItemType || !paragraphType) return null;

          const tr = state.tr.delete(range.from, range.to);
          const $from = tr.doc.resolve(range.from);
          const blockRange = $from.blockRange();
          if (!blockRange) return null;

          const itemNode = taskItemType.create({ checked }, paragraphType.create());
          const listNode = taskListType.create(null, itemNode);
          tr.replaceRangeWith(blockRange.start, blockRange.end, listNode);
        },
      }),
    ];
  },
});

export const TaskItemNode = Node.create({
  name: 'taskItem',
  content: 'paragraph block*',
  defining: true,

  addAttributes() {
    return {
      checked: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-checked') === 'true',
        renderHTML: (attrs) => ({ 'data-checked': String(Boolean(attrs.checked)) }),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(TaskItemNodeView, {
      as: 'li',
      className: 'list-none',
    });
  },

  parseHTML() {
    return [{ tag: 'li[data-task-item]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const checked = Boolean(node.attrs.checked);
    return [
      'li',
      mergeAttributes(HTMLAttributes, {
        'data-task-item': '',
        'data-checked': String(checked),
        class: 'article-task-item',
      }),
      ['span', { class: 'article-task-checkbox', 'aria-hidden': 'true' }, checked ? '✓' : ''],
      ['div', { class: 'article-task-body' }, 0],
    ];
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      Tab: () => this.editor.commands.sinkListItem(this.name),
      'Shift-Tab': () => this.editor.commands.liftListItem(this.name),
    };
  },
});

export const ToggleBlockNode = Node.create({
  name: 'toggleBlock',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      summary: {
        default: '',
        parseHTML: (element) => element.querySelector('summary')?.textContent ?? '',
      },
      open: {
        default: true,
        parseHTML: (element) => element.hasAttribute('open'),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleBlockNodeView);
  },

  parseHTML() {
    return [{ tag: 'details.article-toggle' }, { tag: 'div[data-toggle-block]' }];
  },

  renderHTML({ node }) {
    const summaryText = typeof node.attrs.summary === 'string' && node.attrs.summary.trim() ? node.attrs.summary.trim() : 'Details';
    return [
      'details',
      { class: 'article-toggle', ...(node.attrs.open !== false ? { open: '' } : {}) },
      ['summary', { class: 'article-toggle-summary' }, summaryText],
      ['div', { class: 'article-toggle-body' }, 0],
    ];
  },
});

export const ColumnNode = Node.create({
  name: 'column',
  content: 'block+',
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-column]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-column': '', class: 'article-column' }), 0];
  },
});

export const ColumnsNode = Node.create({
  name: 'columns',
  group: 'block',
  content: 'column{2,4}',
  defining: true,
  isolating: true,

  addNodeView() {
    return ReactNodeViewRenderer(ColumnsNodeView);
  },

  parseHTML() {
    return [{ tag: 'div[data-columns]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-columns': '',
        'data-col-count': String(node.childCount || 2),
        class: 'article-columns',
      }),
      0,
    ];
  },
});

export const EnhancedCodeBlockNode = Node.create({
  name: 'codeBlock',
  content: 'text*',
  marks: '',
  group: 'block',
  code: true,
  defining: true,

  addAttributes() {
    return {
      language: {
        default: '',
        parseHTML: (element) => {
          const direct = element.getAttribute('data-language')?.trim();
          if (direct) return direct.toLowerCase();
          const codeEl = element.querySelector('code');
          const combinedClass = `${element.className || ''} ${codeEl?.className || ''}`;
          const match = combinedClass.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+#.-]+)/i);
          return match ? match[1].toLowerCase() : '';
        },
        renderHTML: (attrs) => (attrs.language ? { 'data-language': attrs.language } : {}),
      },
      wrap: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-wrap') === 'true',
        renderHTML: (attrs) => (attrs.wrap ? { 'data-wrap': 'true' } : {}),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView);
  },

  parseHTML() {
    return [{ tag: 'pre', preserveWhitespace: 'full' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['pre', mergeAttributes(HTMLAttributes), ['code', {}, 0]];
  },

  addCommands() {
    return {
      setCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.setNode(this.name, attributes),
      toggleCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.toggleNode(this.name, 'paragraph', attributes),
    };
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Alt-c': () => this.editor.commands.toggleCodeBlock(),
      Backspace: () => {
        const { empty, $anchor } = this.editor.state.selection;
        const isAtStart = $anchor.pos === 1;
        if (!empty || $anchor.parent.type.name !== this.name) return false;
        if (isAtStart || !$anchor.parent.textContent.length) {
          return this.editor.commands.clearNodes();
        }
        return false;
      },
    };
  },

  addInputRules() {
    return [
      textblockTypeInputRule({
        find: /^```([a-zA-Z0-9_-]+)?[\s\n]$/,
        type: this.type,
        getAttributes: (match) => ({ language: (match[1] ?? '').toLowerCase() }),
      }),
    ];
  },
});
