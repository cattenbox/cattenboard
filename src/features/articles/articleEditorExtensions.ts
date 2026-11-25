import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { BoardEmbedNodeView } from './components/BoardEmbedNodeView';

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
      boardId: {
        default: '',
      },
      name: {
        default: '',
      },
      updatedAt: {
        default: '',
      },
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

  parseHTML() {
    return [{ tag: 'aside[data-callout]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'aside',
      mergeAttributes(HTMLAttributes, {
        'data-callout': '',
        class: 'article-callout',
      }),
      ['span', { class: 'article-callout-icon', contenteditable: 'false' }, 'i'],
      ['p', { class: 'article-callout-content' }, 0],
    ];
  },
});
