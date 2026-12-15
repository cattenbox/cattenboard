import { ResourceEmbed } from '../resources/ReferenceNode';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import Color from '@tiptap/extension-color';
import FontFamily from '@tiptap/extension-font-family';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import { Table } from '@tiptap/extension-table';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableRow } from '@tiptap/extension-table-row';
import { TextStyle } from '@tiptap/extension-text-style';
import StarterKit from '@tiptap/starter-kit';
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { textToArticleBlocks } from './articleContent';
import { normalizePastedRichHtml, shouldParseClipboardAsMarkdown } from './articlePaste';
import {
  BoardEmbedNode,
  CalloutNode,
  ColumnNode,
  ColumnsNode,
  EnhancedCodeBlockNode,
  TaskItemNode,
  TaskListNode,
  ToggleBlockNode,
} from './articleEditorExtensions';
import type { ArticleEditorExtraProps } from './types';

export const articleEditorSurfaceClassName = [
  'min-h-[420px] max-[680px]:min-h-[280px] text-base leading-7 text-slate-800 dark:text-slate-200 outline-none',
  '[&_h1]:mb-3 [&_h1]:mt-6 [&_h1]:text-3xl [&_h1]:font-black [&_h1]:text-slate-950 dark:[&_h1]:text-slate-50',
  '[&_h2]:mb-3 [&_h2]:mt-6 [&_h2]:text-2xl [&_h2]:font-black [&_h2]:text-slate-950 dark:[&_h2]:text-slate-50',
  '[&_h3]:mb-3 [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-black [&_h3]:text-slate-950 dark:[&_h3]:text-slate-50',
  '[&_h4]:mb-2 [&_h4]:mt-5 [&_h4]:text-lg [&_h4]:font-extrabold [&_h4]:text-slate-950 dark:[&_h4]:text-slate-50',
  '[&_h5]:mb-2 [&_h5]:mt-4 [&_h5]:text-base [&_h5]:font-extrabold [&_h5]:text-slate-950 dark:[&_h5]:text-slate-50',
  '[&_h6]:mb-2 [&_h6]:mt-4 [&_h6]:text-sm [&_h6]:font-bold [&_h6]:uppercase [&_h6]:tracking-wide [&_h6]:text-slate-700 dark:[&_h6]:text-slate-300',
  '[&_p]:my-3 [&_a]:text-slate-950 [&_a]:underline [&_a]:decoration-slate-300 [&_a]:underline-offset-4',
  '[&_ul:not([data-task-list])]:my-3 [&_ul:not([data-task-list])]:list-disc [&_ul:not([data-task-list])]:pl-6',
  '[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6',
  '[&_li>p]:my-1',
  '[&_.article-task-list]:my-3 [&_.article-task-list]:grid [&_.article-task-list]:gap-1 [&_.article-task-list]:list-none [&_.article-task-list]:pl-0',
  '[&_[data-task-item]_.article-task-list]:!mt-1 [&_[data-task-item]_.article-task-list]:!mb-0',
  '[&_img]:my-5 [&_img]:block [&_img]:max-h-[520px] [&_img]:max-w-full [&_img]:rounded-lg [&_img]:shadow-lg',
  '[&_table]:my-5 [&_table]:w-full [&_table]:table-fixed [&_table]:overflow-hidden [&_table]:rounded-lg [&_table]:border [&_table]:border-slate-300',
  '[&_td]:relative [&_td]:min-w-[72px] [&_td]:border [&_td]:border-slate-300 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
  '[&_th]:relative [&_th]:min-w-[72px] [&_th]:border [&_th]:border-slate-300 [&_th]:bg-slate-50 [&_th]:px-3 [&_th]:py-2 [&_th]:align-top [&_th]:font-bold [&_th]:text-slate-950',
  '[&_blockquote]:my-4 [&_blockquote]:border-l-4 [&_blockquote]:border-slate-300 [&_blockquote]:pl-4 [&_blockquote]:text-slate-600',
  '[&_pre]:my-4 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-slate-950 [&_pre]:p-4 [&_pre]:text-sm [&_pre]:text-slate-50',
  '[&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-sm [&_code]:text-slate-900 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-slate-50',
  '[&_.article-callout]:my-4 [&_.article-callout]:flex [&_.article-callout]:gap-3 [&_.article-callout]:rounded-lg [&_.article-callout]:border [&_.article-callout]:border-[rgba(var(--theme-rgb),0.16)] [&_.article-callout]:bg-[rgba(var(--theme-rgb),0.06)] [&_.article-callout]:p-4',
  '[&_.article-callout-icon]:grid [&_.article-callout-icon]:size-6 [&_.article-callout-icon]:shrink-0 [&_.article-callout-icon]:place-items-center [&_.article-callout-icon]:rounded-full [&_.article-callout-icon]:bg-[color:var(--theme)] [&_.article-callout-icon]:text-sm [&_.article-callout-icon]:font-bold [&_.article-callout-icon]:text-white',
  '[&_.article-board-embed]:my-4 [&_.article-board-embed]:grid [&_.article-board-embed]:cursor-pointer [&_.article-board-embed]:grid-cols-[120px_minmax(0,1fr)] [&_.article-board-embed]:gap-4 [&_.article-board-embed]:rounded-lg [&_.article-board-embed]:border [&_.article-board-embed]:border-slate-200 [&_.article-board-embed]:bg-white [&_.article-board-embed]:p-3 [&_.article-board-embed]:shadow-sm',
  '[&_.article-board-embed-preview]:h-20 [&_.article-board-embed-preview]:rounded-lg [&_.article-board-embed-preview]:bg-slate-100 [&_.article-board-embed-content]:grid [&_.article-board-embed-content]:content-center [&_.article-board-embed-content]:gap-1',
].join(' ');

const MarkdownPaste = Extension.create({
  name: 'markdownPaste',
  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        props: {
          transformPastedHTML: (html) => normalizePastedRichHtml(html),
          handlePaste: (_view, event) => {
            const text = event.clipboardData?.getData('text/plain') ?? '';
            const html = event.clipboardData?.getData('text/html') ?? '';
            if (!shouldParseClipboardAsMarkdown(text, html)) return false;

            const blocks = textToArticleBlocks(text);
            const singleInlineParagraph =
              !text.includes('\n') &&
              blocks.length === 1 &&
              blocks[0]?.type === 'paragraph' &&
              Array.isArray(blocks[0].content);

            event.preventDefault();
            editor
              .chain()
              .focus()
              .insertContent(singleInlineParagraph ? blocks[0].content! : blocks)
              .run();
            return true;
          },
        },
      }),
    ];
  },
});

export function createArticleExtensions(
  placeholder: string,
  collabHandle: ArticleEditorExtraProps['collabHandle'],
  collabUser: ArticleEditorExtraProps['collabUser'],
) {
  return [
    StarterKit.configure({
      codeBlock: false,
      link: { openOnClick: false },
      ...(collabHandle ? { undoRedo: false } : {}),
    }),
    EnhancedCodeBlockNode,
    TextStyle,
    Color,
    FontFamily,
    Highlight.configure({
      multicolor: true,
    }),
    Image.configure({
      inline: false,
      allowBase64: true,
    }),
    Table.configure({
      resizable: true,
    }),
    TableRow,
    TableHeader,
    TableCell,
    Placeholder.configure({
      placeholder,
    }),
    MarkdownPaste,
    ResourceEmbed,
    BoardEmbedNode,
    CalloutNode,
    TaskListNode,
    TaskItemNode,
    ToggleBlockNode,
    ColumnNode,
    ColumnsNode,
    ...(collabHandle
      ? [
          Collaboration.configure({
            document: collabHandle.doc,
            field: 'default',
          }),
          CollaborationCaret.configure({
            provider: { awareness: collabHandle.awareness },
            user: collabUser ?? { name: 'Collaborator', color: '#2563EB' },
          }),
        ]
      : []),
  ];
}
