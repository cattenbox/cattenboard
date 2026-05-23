import { SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Color from '@tiptap/extension-color';
import FontFamily from '@tiptap/extension-font-family';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { Table } from '@tiptap/extension-table';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableRow } from '@tiptap/extension-table-row';
import { TextStyle } from '@tiptap/extension-text-style';
import { mergeAttributes, Node } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import {
  ArrowLeft,
  Bold,
  Code2,
  ImagePlus,
  Link as LinkIcon,
  Palette,
  FilePlus2,
  FolderOpen,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List as ListIcon,
  ListOrdered,
  MessageSquare,
  Minus,
  Pilcrow,
  Quote,
  RefreshCw,
  Save,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { HomeViewMode } from './BoardHome';
import { AuthPanel } from './AuthPanel';
import { ImageInsertModal } from './ImageInsertModal';
import { LanguageToggle } from './LanguageToggle';
import { ThemeToggle } from './ThemeToggle';
import type { JSONContent } from '@tiptap/core';
import type { Messages } from '../i18n';
import type { ArticleDocument, ArticleSummary, BoardSummary, Language } from '../types';

type ArticleLibraryProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  articleId?: string;
  language: Language;
  t: Messages;
  onBack: () => void;
  onNotify?: (message: string) => void;
  onLanguageChange: (language: Language) => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string) => void;
};

const emptyContent: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
    },
  ],
};

type SlashCommand = 'ai' | 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'ordered' | 'quote' | 'code' | 'divider' | 'callout' | 'image' | 'table' | 'board';

type SlashMenuState = {
  open: boolean;
  from: number;
  query: string;
  x: number;
  y: number;
};

const AUTOSAVE_DELAY_MS = 1400;
const slashMenuWidth = 280;
const slashMenuMaxHeight = 360;

const textColors = [
  '#0f172a', '#334155', '#64748b', '#94a3b8',
  '#991b1b', '#dc2626', '#f97316', '#d97706',
  '#a16207', '#65a30d', '#16a34a', '#059669',
  '#0891b2', '#0284c7', '#2563eb', '#4f46e5',
  '#7c3aed', '#9333ea', '#c026d3', '#db2777',
  '#111827', '#ffffff', '#f8fafc', '#e2e8f0',
];
const highlightColors = [
  '#fef3c7', '#fde68a', '#fed7aa', '#fecaca',
  '#fbcfe8', '#e9d5ff', '#ddd6fe', '#dbeafe',
  '#bfdbfe', '#cffafe', '#ccfbf1', '#bbf7d0',
  '#dcfce7', '#ecfccb', '#fef9c3', '#f1f5f9',
  '#e2e8f0', '#cbd5e1', '#fee2e2', '#ffedd5',
  '#fefce8', '#dcfce7', '#e0f2fe', '#ede9fe',
];
const fontFamilies = [
  { label: 'Sans', value: 'Inter, ui-sans-serif, system-ui' },
  { label: 'Serif', value: 'Georgia, ui-serif, serif' },
  { label: 'Mono', value: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

const closedSlashMenu: SlashMenuState = {
  open: false,
  from: 0,
  query: '',
  x: 0,
  y: 0,
};

function createArticleId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `article-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}

function applyMark(nodes: JSONContent[], mark: NonNullable<JSONContent['marks']>[number]): JSONContent[] {
  return nodes.map((node) => {
    if (node.type !== 'text') return node;
    return {
      ...node,
      marks: [...(node.marks ?? []), mark],
    };
  });
}

function parseInlineMarkdown(value: string): JSONContent[] {
  const nodes: JSONContent[] = [];
  let index = 0;

  const pushText = (text: string, marks?: JSONContent['marks']) => {
    if (!text) return;
    nodes.push(marks?.length ? { type: 'text', text, marks } : { type: 'text', text });
  };

  const findNext = (source: string) => {
    const patterns = [
      { type: 'link', regex: /\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+|#[^)\s]+|\/[^)\s]+)\)/ },
      { type: 'code', regex: /`([^`]+)`/ },
      { type: 'bold', regex: /\*\*([^*]+)\*\*/ },
      { type: 'bold', regex: /__([^_]+)__/ },
      { type: 'italic', regex: /(?<!\*)\*([^*\s][^*]*?)\*(?!\*)/ },
      { type: 'italic', regex: /(?<!_)_([^_\s][^_]*?)_(?!_)/ },
    ] as const;

    return patterns
      .map((pattern) => {
        const match = pattern.regex.exec(source);
        return match ? { ...pattern, match, at: match.index } : null;
      })
      .filter((match): match is NonNullable<typeof match> => Boolean(match))
      .sort((a, b) => a.at - b.at || b.match[0].length - a.match[0].length)[0];
  };

  while (index < value.length) {
    const next = findNext(value.slice(index));
    if (!next) {
      pushText(value.slice(index));
      break;
    }

    pushText(value.slice(index, index + next.at));
    const content = next.match[1];

    if (next.type === 'link') {
      nodes.push(
        ...applyMark(parseInlineMarkdown(content), {
          type: 'link',
          attrs: { href: next.match[2] },
        }),
      );
    } else if (next.type === 'code') {
      pushText(content, [{ type: 'code' }]);
    } else {
      nodes.push(
        ...applyMark(parseInlineMarkdown(content), {
          type: next.type,
        }),
      );
    }

    index += next.at + next.match[0].length;
  }

  return nodes;
}

function textToArticleBlocks(text: string): JSONContent[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: JSONContent[] = [];
  let paragraph: string[] = [];
  let bulletItems: string[] = [];
  let orderedItems: string[] = [];
  let codeLines: string[] = [];
  let inCode = false;

  const textNode = (value: string): JSONContent[] => (value ? parseInlineMarkdown(value) : []);
  const rawTextNode = (value: string): JSONContent[] => (value ? [{ type: 'text', text: value }] : []);
  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push({
      type: 'paragraph',
      content: textNode(paragraph.join(' ').trim()),
    });
    paragraph = [];
  };
  const flushBulletList = () => {
    if (!bulletItems.length) return;
    blocks.push({
      type: 'bulletList',
      content: bulletItems.map((item) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: textNode(item) }],
      })),
    });
    bulletItems = [];
  };
  const flushOrderedList = () => {
    if (!orderedItems.length) return;
    blocks.push({
      type: 'orderedList',
      content: orderedItems.map((item) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: textNode(item) }],
      })),
    });
    orderedItems = [];
  };
  const flushLooseBlocks = () => {
    flushParagraph();
    flushBulletList();
    flushOrderedList();
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      if (inCode) {
        blocks.push({
          type: 'codeBlock',
          content: rawTextNode(codeLines.join('\n')),
        });
        codeLines = [];
        inCode = false;
      } else {
        flushLooseBlocks();
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!trimmed) {
      flushLooseBlocks();
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      flushLooseBlocks();
      blocks.push({ type: 'horizontalRule' });
      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushLooseBlocks();
      blocks.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: textNode(heading[2].trim()),
      });
      continue;
    }

    const quote = trimmed.match(/^>\s+(.+)$/);
    if (quote) {
      flushLooseBlocks();
      blocks.push({
        type: 'blockquote',
        content: [{ type: 'paragraph', content: textNode(quote[1].trim()) }],
      });
      continue;
    }

    const unordered = trimmed.match(/^[-*+]\s+(.+)$/);
    if (unordered) {
      flushParagraph();
      flushOrderedList();
      bulletItems.push(unordered[1].trim());
      continue;
    }

    const ordered = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      flushBulletList();
      orderedItems.push(ordered[1].trim());
      continue;
    }

    flushBulletList();
    flushOrderedList();
    paragraph.push(trimmed);
  }

  if (inCode) {
    blocks.push({
      type: 'codeBlock',
      content: rawTextNode(codeLines.join('\n')),
    });
  }
  flushLooseBlocks();

  return blocks.length ? blocks : [{ type: 'paragraph' }];
}

function ArticleCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  return (
    <>
      {Array.from({ length: viewMode === 'cards' ? 3 : 4 }).map((_, index) => (
        <article key={index} className="article-card skeleton-card" aria-hidden="true">
          {viewMode === 'cards' ? <div className="skeleton-media" /> : null}
          <div className="article-card-content">
            <span className="skeleton-line title" />
            <span className="skeleton-line" />
          </div>
          <div className={viewMode === 'cards' ? 'card-actions' : undefined}>
            <span className="skeleton-button" />
            <span className="skeleton-icon" />
          </div>
        </article>
      ))}
    </>
  );
}

function ArticleEditorSkeleton() {
  return (
    <div className="article-document-skeleton" aria-hidden="true">
      <span className="article-skeleton-title" />
      <div className="article-skeleton-block">
        <span className="article-skeleton-line wide" />
        <span className="article-skeleton-line" />
        <span className="article-skeleton-line short" />
      </div>
      <div className="article-skeleton-block compact">
        <span className="article-skeleton-line medium" />
        <span className="article-skeleton-line wide" />
        <span className="article-skeleton-line" />
      </div>
      <div className="article-skeleton-block">
        <span className="article-skeleton-line short" />
        <span className="article-skeleton-line wide" />
      </div>
    </div>
  );
}

function extractEmbeddedBoardIds(content: JSONContent) {
  const boardIds = new Set<string>();

  const visit = (node: JSONContent) => {
    if (node.type === 'boardEmbed' && typeof node.attrs?.boardId === 'string') {
      boardIds.add(node.attrs.boardId);
    }

    node.content?.forEach(visit);
  };

  visit(content);
  return Array.from(boardIds);
}

const BoardEmbedNode = Node.create({
  name: 'boardEmbed',
  group: 'block',
  atom: true,
  selectable: true,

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

const CalloutNode = Node.create({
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

export function ArticleEditor({
  articleId,
  authEnabled,
  apiEndpoint,
  language,
  onNotify,
  t,
  onOpenBoard,
}: Pick<ArticleLibraryProps, 'articleId' | 'authEnabled' | 'apiEndpoint' | 'language' | 'onNotify' | 't' | 'onOpenBoard'>) {
  const { getToken } = useAuth();
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [currentArticleId, setCurrentArticleId] = useState(articleId || createArticleId());
  const [articleWorkspaceId, setArticleWorkspaceId] = useState('default');
  const [articleProjectId, setArticleProjectId] = useState('default');
  const [title, setTitle] = useState<string>(t.untitledArticle);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [articleLoading, setArticleLoading] = useState(Boolean(articleId));
  const [saving, setSaving] = useState(false);
  const [articleSaveStatus, setArticleSaveStatus] = useState('');
  const [articleChangeVersion, setArticleChangeVersion] = useState(0);
  const [optimizing, setOptimizing] = useState(false);
  const [generatingContent, setGeneratingContent] = useState(false);
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [slashMenu, setSlashMenu] = useState<SlashMenuState>(closedSlashMenu);
  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [colorMenuOpen, setColorMenuOpen] = useState<'text' | 'highlight' | null>(null);
  const articleChangeVersionRef = useRef(0);
  const lastSavedArticleVersionRef = useRef(0);
  const articleLoadingRef = useRef(Boolean(articleId));

  const markArticleDirty = useCallback(() => {
    if (articleLoadingRef.current) return;

    articleChangeVersionRef.current += 1;
    setArticleChangeVersion(articleChangeVersionRef.current);
  }, []);

  const markArticleClean = useCallback((version = articleChangeVersionRef.current) => {
    lastSavedArticleVersionRef.current = version;
  }, []);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({
        openOnClick: false,
      }),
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
        placeholder: t.articlePlaceholder,
      }),
      BoardEmbedNode,
      CalloutNode,
    ],
    content: emptyContent,
    editorProps: {
      attributes: {
        class: 'article-editor-surface',
      },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Escape') {
          setSlashMenu(closedSlashMenu);
          setBoardPickerOpen(false);
          setAiPromptOpen(false);
          setColorMenuOpen(null);
          return true;
        }
        if (event.key === 'ArrowUp') {
          const { empty, from } = _view.state.selection;
          if (empty && from <= 1) {
            event.preventDefault();
            titleInputRef.current?.focus();
            titleInputRef.current?.setSelectionRange(title.length, title.length);
            return true;
          }
        }
        return false;
      },
      handleClickOn: (_view, _pos, node) => {
        if (node.type.name === 'boardEmbed' && typeof node.attrs.boardId === 'string') {
          onOpenBoard(node.attrs.boardId);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      updateSlashMenu(currentEditor);
      markArticleDirty();
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      updateSlashMenu(currentEditor);
    },
  });

  const updateSlashMenu = (currentEditor = editor) => {
    if (!currentEditor || !currentEditor.isFocused) {
      setSlashMenu(closedSlashMenu);
      return;
    }

    const { from, empty } = currentEditor.state.selection;
    if (!empty) {
      setSlashMenu(closedSlashMenu);
      return;
    }

    const $from = currentEditor.state.selection.$from;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
    const match = textBefore.match(/(?:^|\s)\/([^\s/]*)$/);
    if (!match) {
      setSlashMenu(closedSlashMenu);
      return;
    }

    const query = match[1].toLowerCase();
    const slashFrom = from - query.length - 1;
    const coords = currentEditor.view.coordsAtPos(from);
    const margin = 12;
    const nextX = Math.min(Math.max(coords.left, margin), window.innerWidth - slashMenuWidth - margin);
    const opensUp = coords.bottom + margin + slashMenuMaxHeight > window.innerHeight;
    const nextY = opensUp ? Math.max(margin, coords.top - slashMenuMaxHeight - 8) : Math.min(coords.bottom + 8, window.innerHeight - margin);

    setSlashMenu({
      open: true,
      from: slashFrom,
      query,
      x: nextX,
      y: nextY,
    });
  };

  const runSlashCommand = (command: SlashCommand) => {
    if (!editor || !slashMenu.open) return;

    const to = editor.state.selection.from;
    let chain = editor.chain().focus().deleteRange({ from: slashMenu.from, to });

    if (command === 'ai') {
      chain.run();
      setSlashMenu(closedSlashMenu);
      setAiPromptOpen(true);
      return;
    }
    if (command === 'paragraph') {
      chain = chain.setParagraph();
    }
    if (command === 'heading1') {
      chain = chain.setHeading({ level: 1 });
    }
    if (command === 'heading2') {
      chain = chain.setHeading({ level: 2 });
    }
    if (command === 'heading3') {
      chain = chain.setHeading({ level: 3 });
    }
    if (command === 'bullet') {
      chain = chain.toggleBulletList();
    }
    if (command === 'ordered') {
      chain = chain.toggleOrderedList();
    }
    if (command === 'quote') {
      chain = chain.toggleBlockquote();
    }
    if (command === 'code') {
      chain = chain.setCodeBlock();
    }
    if (command === 'divider') {
      chain = chain.setHorizontalRule();
    }
    if (command === 'callout') {
      chain = chain.insertContent({
        type: 'callout',
        content: [
          {
            type: 'text',
            text: t.calloutPlaceholder,
          },
        ],
      });
    }
    if (command === 'image') {
      chain.run();
      setSlashMenu(closedSlashMenu);
      setImageInsertOpen(true);
      return;
    }
    if (command === 'table') {
      chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true });
    }
    if (command === 'board') {
      chain.run();
      setSlashMenu(closedSlashMenu);
      setBoardPickerOpen(true);
      return;
    }

    chain.run();
    setSlashMenu(closedSlashMenu);
  };

  const slashCommands: Array<{ id: SlashCommand; label: string; description: string; icon: typeof Heading2 }> = [
    { id: 'ai', label: t.commandAiWrite, description: t.commandAiWriteDescription, icon: Sparkles },
    { id: 'paragraph', label: t.commandParagraph, description: t.commandParagraphDescription, icon: Pilcrow },
    { id: 'heading1', label: t.commandHeading1, description: t.commandHeading1Description, icon: Heading1 },
    { id: 'heading2', label: t.commandHeading2, description: t.commandHeading2Description, icon: Heading2 },
    { id: 'heading3', label: t.commandHeading3, description: t.commandHeading3Description, icon: Heading3 },
    { id: 'bullet', label: t.commandBulletedList, description: t.commandBulletedListDescription, icon: ListIcon },
    { id: 'ordered', label: t.commandNumberedList, description: t.commandNumberedListDescription, icon: ListOrdered },
    { id: 'quote', label: t.commandQuote, description: t.commandQuoteDescription, icon: Quote },
    { id: 'code', label: t.commandCode, description: t.commandCodeDescription, icon: Code2 },
    { id: 'divider', label: t.commandDivider, description: t.commandDividerDescription, icon: Minus },
    { id: 'callout', label: t.commandCallout, description: t.commandCalloutDescription, icon: MessageSquare },
    { id: 'image', label: t.commandImage, description: t.commandImageDescription, icon: ImagePlus },
    { id: 'table', label: t.commandTable, description: t.commandTableDescription, icon: Table2 },
    { id: 'board', label: t.commandBoard, description: t.commandBoardDescription, icon: FolderOpen },
  ];

  const visibleSlashCommands = slashCommands.filter((command) => command.label.toLowerCase().includes(slashMenu.query) || command.description.toLowerCase().includes(slashMenu.query));
  const availableBoards = boards.filter((board) => !board.referencedArticleIds?.includes(currentArticleId));
  const activeTextColor = (editor?.getAttributes('textStyle').color as string | undefined) ?? textColors[0];
  const activeHighlightColor = (editor?.getAttributes('highlight').color as string | undefined) ?? highlightColors[0];

  const insertArticleImage = (src: string, name: string) => {
    if (!editor) return;

    editor.chain().focus().setImage({ src, alt: name, title: name }).run();
  };

  const setSelectedLink = () => {
    if (!editor) return;

    const previousUrl = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt(t.linkPrompt, previousUrl ?? '');
    if (url === null) return;

    if (!url.trim()) {
      editor.chain().focus().unsetLink().run();
      return;
    }

    editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
  };

  const generateContent = async () => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase);
      return;
    }

    const instruction = aiInstruction.trim();
    if (!instruction) {
      onNotify?.(t.aiInstructionRequired);
      return;
    }

    setGeneratingContent(true);
    onNotify?.(t.generatingContent);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles/generate-content`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          instruction,
          context: editor.getText(),
          language,
        }),
      });
      if (!response.ok) throw new Error('Failed to generate content');
      let generatedText = '';
      const insertFrom = editor.state.selection.from;
      let renderedTo = insertFrom;

      const renderGeneratedText = () => {
        if (!generatedText.trim()) return;

        editor
          .chain()
          .focus()
          .deleteRange({ from: insertFrom, to: renderedTo })
          .insertContent(textToArticleBlocks(generatedText))
          .run();
        renderedTo = editor.state.selection.from;
      };

      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const data = (await response.json()) as { text?: unknown };
        generatedText = typeof data.text === 'string' ? data.text : '';
        renderGeneratedText();
      } else {
        if (!response.body) throw new Error('Missing generated stream');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          if (!chunk) continue;

          generatedText += chunk;
          renderGeneratedText();
        }

        const remaining = decoder.decode();
        if (remaining) {
          generatedText += remaining;
          renderGeneratedText();
        }
      }

      if (!generatedText.trim()) throw new Error('Missing generated text');
      setAiInstruction('');
      setAiPromptOpen(false);
      onNotify?.(t.contentGenerated);
    } catch {
      onNotify?.(t.contentGenerateFailed);
    } finally {
      setGeneratingContent(false);
    }
  };

  const insertBoardEmbed = (board: BoardSummary) => {
    if (!editor) return;

    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: 'boardEmbed',
          attrs: {
            boardId: board.boardId,
            name: board.name,
            updatedAt: new Date(board.updatedAt).toLocaleString(),
          },
        },
        {
          type: 'paragraph',
        },
      ])
      .run();
    setBoardPickerOpen(false);
  };

  const loadBoards = async () => {
    if (!endpoint) return;

    const token = await getToken();
    const response = await fetch(`${endpoint}/boards`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) return;

    const data = (await response.json()) as { boards?: BoardSummary[] };
    setBoards(data.boards ?? []);
  };

  const loadArticle = async (nextArticleId: string) => {
    if (!endpoint || !editor) {
      setArticleLoading(false);
      return;
    }

    setArticleLoading(true);
    setArticleSaveStatus('');
    articleLoadingRef.current = true;
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(nextArticleId)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (response.status === 404) {
        setCurrentArticleId(nextArticleId);
        setTitle(t.untitledArticle);
        editor.commands.setContent(emptyContent, { emitUpdate: false });
        markArticleClean();
        return;
      }
      if (!response.ok) throw new Error('Failed to load article');

      const data = (await response.json()) as { article?: ArticleDocument };
      if (!data.article) throw new Error('Missing article');

      setCurrentArticleId(data.article.articleId);
      setArticleWorkspaceId(data.article.workspaceId || 'default');
      setArticleProjectId(data.article.projectId || 'default');
      setTitle(data.article.title);
      editor.commands.setContent(data.article.content as JSONContent, { emitUpdate: false });
      markArticleClean();
    } catch {
      setCurrentArticleId(nextArticleId);
      setTitle(t.untitledArticle);
      editor.commands.setContent(emptyContent, { emitUpdate: false });
      markArticleClean();
      onNotify?.(t.articleLoadFailed);
    } finally {
      articleLoadingRef.current = false;
      setArticleLoading(false);
    }
  };

  const saveArticle = useCallback(async (mode: 'manual' | 'auto' = 'manual') => {
    if (!endpoint || !editor) {
      if (mode === 'manual') onNotify?.(t.noDatabase);
      return;
    }

    const saveVersion = articleChangeVersionRef.current;
    setSaving(true);
    setArticleSaveStatus(mode === 'auto' ? t.autosaving : t.saving);
    try {
      const token = await getToken();
      const content = editor.getJSON();
      const embeddedBoardIds = extractEmbeddedBoardIds(content);
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(currentArticleId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          article: {
            title: title.trim() || t.untitledArticle,
            excerpt: makeExcerpt(editor.getText()),
            content,
            html: editor.getHTML(),
            boardId: embeddedBoardIds[0],
            workspaceId: articleWorkspaceId,
            projectId: articleProjectId,
          },
        }),
      });
      if (!response.ok) throw new Error('Failed to save article');
      lastSavedArticleVersionRef.current = saveVersion;
      if (articleChangeVersionRef.current === saveVersion) {
        setArticleSaveStatus(mode === 'auto' ? t.autosaved : t.saved);
      }
      if (mode === 'manual') onNotify?.(t.saved);
    } catch {
      setArticleSaveStatus(t.articleSaveFailed);
      if (mode === 'manual') onNotify?.(t.articleSaveFailed);
    } finally {
      setSaving(false);
    }
  }, [
    articleProjectId,
    articleWorkspaceId,
    currentArticleId,
    editor,
    endpoint,
    getToken,
    onNotify,
    t.articleSaveFailed,
    t.autosaved,
    t.autosaving,
    t.noDatabase,
    t.saved,
    t.saving,
    t.untitledArticle,
    title,
  ]);

  const optimizeSelection = async () => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase);
      return;
    }

    const { from, to, empty } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, '\n').trim();

    if (empty || !selectedText) {
      onNotify?.(t.noTextSelection);
      return;
    }

    setOptimizing(true);
    onNotify?.(t.optimizingText);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles/optimize-selection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          text: selectedText,
          language,
        }),
      });
      if (!response.ok) throw new Error('Failed to optimize selected text');

      const data = (await response.json()) as { text?: string };
      if (!data.text) throw new Error('Missing optimized text');

      editor.chain().focus().insertContent(data.text).run();
      onNotify?.(t.textOptimized);
    } catch {
      onNotify?.(t.textOptimizeFailed);
    } finally {
      setOptimizing(false);
    }
  };

  useEffect(() => {
    void loadBoards();
  }, []);

  useEffect(() => {
    articleLoadingRef.current = articleLoading;
  }, [articleLoading]);

  useEffect(() => {
    if (articleId && editor) {
      void loadArticle(articleId);
    } else if (editor) {
      articleLoadingRef.current = true;
      setArticleLoading(false);
      setArticleSaveStatus('');
      setCurrentArticleId(createArticleId());
      setTitle(t.untitledArticle);
      editor.commands.setContent(emptyContent, { emitUpdate: false });
      markArticleClean();
      articleLoadingRef.current = false;
    }
  }, [articleId, editor]);

  const toolbarDisabled = !editor || articleLoading || saving || optimizing || generatingContent;

  useEffect(() => {
    const titleInput = titleInputRef.current;
    if (!titleInput || articleLoading) return;

    titleInput.style.height = 'auto';
    titleInput.style.height = `${titleInput.scrollHeight}px`;
  }, [articleLoading, title]);

  useEffect(() => {
    if (!editor || articleLoading || optimizing || generatingContent) return undefined;
    if (articleChangeVersion <= lastSavedArticleVersionRef.current) return undefined;

    const timer = window.setTimeout(() => {
      void saveArticle('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [articleChangeVersion, articleLoading, editor, generatingContent, optimizing, saveArticle]);

  return (
    <section className="article-workspace">
      <div className="article-page-chrome">
        <div className="article-page-actions">
          <button type="button" className="primary-button" disabled={articleLoading || saving} onClick={() => void saveArticle('manual')}>
            <Save size={16} />
            {articleLoading || saving ? t.loading : t.save}
          </button>
          {articleSaveStatus ? <span className="save-status">{articleSaveStatus}</span> : null}
        </div>
      </div>

      <div className="article-page" aria-busy={articleLoading}>
        {articleLoading ? (
          <ArticleEditorSkeleton />
        ) : (
          <>
            <textarea
              ref={titleInputRef}
              className="article-page-title"
              value={title}
              rows={1}
              aria-label={t.articleTitle}
              placeholder={t.untitledArticle}
              onChange={(event) => {
                setTitle(event.target.value);
                markArticleDirty();
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  editor?.commands.focus('start');
                }
              }}
            />
            {editor ? <EditorContent editor={editor} /> : null}
          </>
        )}
        {editor && !articleLoading ? (
          <BubbleMenu editor={editor} options={{ placement: 'top', offset: 8 }} className="article-bubble-menu">
            <select value={editor.isActive('heading', { level: 1 }) ? 'h1' : editor.isActive('heading', { level: 2 }) ? 'h2' : editor.isActive('heading', { level: 3 }) ? 'h3' : 'paragraph'} disabled={toolbarDisabled} onChange={(event) => {
              const value = event.target.value;
              if (value === 'h1') editor.chain().focus().toggleHeading({ level: 1 }).run();
              if (value === 'h2') editor.chain().focus().toggleHeading({ level: 2 }).run();
              if (value === 'h3') editor.chain().focus().toggleHeading({ level: 3 }).run();
              if (value === 'paragraph') editor.chain().focus().setParagraph().run();
            }}>
              <option value="paragraph">P</option>
              <option value="h1">H1</option>
              <option value="h2">H2</option>
              <option value="h3">H3</option>
            </select>
            <select value={(editor.getAttributes('textStyle').fontFamily as string | undefined) ?? fontFamilies[0].value} disabled={toolbarDisabled} title={t.fontFamily} onChange={(event) => editor.chain().focus().setFontFamily(event.target.value).run()}>
              {fontFamilies.map((font) => (
                <option key={font.value} value={font.value}>
                  {font.label}
                </option>
              ))}
            </select>
            <span className="article-toolbar-separator" />
            <button type="button" title="Bold" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBold().run()}>
              <Bold size={14} />
            </button>
            <button type="button" title="Italic" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleItalic().run()}>
              <Italic size={14} />
            </button>
            <span className="article-toolbar-separator" />
            <button type="button" title="Bullet list" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBulletList().run()}>
              <ListIcon size={14} />
            </button>
            <button type="button" title="Numbered list" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
              <ListOrdered size={14} />
            </button>
            <button type="button" title="Quote" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
              <Quote size={14} />
            </button>
            <span className="article-toolbar-separator" />
            <button type="button" title={t.setLink} disabled={toolbarDisabled} onClick={setSelectedLink}>
              <LinkIcon size={14} />
            </button>
            <button type="button" title={t.removeLink} disabled={toolbarDisabled || !editor.isActive('link')} onClick={() => editor.chain().focus().unsetLink().run()}>
              <Minus size={14} />
            </button>
            <button type="button" title={t.commandImage} disabled={toolbarDisabled} onClick={() => setImageInsertOpen(true)}>
              <ImagePlus size={14} />
            </button>
            <button type="button" title={t.commandTable} disabled={toolbarDisabled} onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
              <Table2 size={14} />
            </button>
            <span className="article-toolbar-separator" />
            <div className="article-color-control">
              <button
                type="button"
                className={colorMenuOpen === 'text' ? 'active' : ''}
                title={t.textColor}
                disabled={toolbarDisabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setColorMenuOpen((current) => (current === 'text' ? null : 'text'))}
              >
                <Palette size={14} />
                <span className="article-current-color" style={{ background: activeTextColor }} />
              </button>
              {colorMenuOpen === 'text' ? (
                <div className="article-color-popover" role="menu" aria-label={t.textColor}>
                  {textColors.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={color === activeTextColor ? 'article-color-swatch selected' : 'article-color-swatch'}
                      style={{ background: color }}
                      disabled={toolbarDisabled}
                      aria-label={`${t.textColor} ${color}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        editor.chain().focus().setColor(color).run();
                        setColorMenuOpen(null);
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className="article-color-clear"
                    disabled={toolbarDisabled}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().unsetColor().run();
                      setColorMenuOpen(null);
                    }}
                  >
                    {t.clearColor}
                  </button>
                </div>
              ) : null}
            </div>
            <div className="article-color-control">
              <button
                type="button"
                className={colorMenuOpen === 'highlight' ? 'active' : ''}
                title={t.highlightColor}
                disabled={toolbarDisabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setColorMenuOpen((current) => (current === 'highlight' ? null : 'highlight'))}
              >
                <span className="article-highlight-icon">A</span>
                <span className="article-current-color" style={{ background: activeHighlightColor }} />
              </button>
              {colorMenuOpen === 'highlight' ? (
                <div className="article-color-popover" role="menu" aria-label={t.highlightColor}>
                  {highlightColors.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={color === activeHighlightColor ? 'article-color-swatch selected' : 'article-color-swatch'}
                      style={{ background: color }}
                      disabled={toolbarDisabled}
                      aria-label={`${t.highlightColor} ${color}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        editor.chain().focus().toggleHighlight({ color }).run();
                        setColorMenuOpen(null);
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className="article-color-clear"
                    disabled={toolbarDisabled}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().unsetHighlight().run();
                      setColorMenuOpen(null);
                    }}
                  >
                    {t.clearColor}
                  </button>
                </div>
              ) : null}
            </div>
            <button type="button" className="article-ai-button" disabled={toolbarDisabled} onClick={optimizeSelection}>
              <Sparkles size={14} />
            </button>
          </BubbleMenu>
        ) : null}
        {aiPromptOpen && !articleLoading ? (
          <div className="article-ai-command" role="dialog" aria-label={t.commandAiWrite}>
            <div>
              <Sparkles size={16} />
              <strong>{t.commandAiWrite}</strong>
            </div>
            <textarea
              value={aiInstruction}
              placeholder={t.aiInstructionPlaceholder}
              autoFocus
              onChange={(event) => setAiInstruction(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void generateContent();
                }
              }}
            />
            <div className="article-ai-command-actions">
              <button type="button" className="ghost-button" disabled={generatingContent} onClick={() => setAiPromptOpen(false)}>
                {t.close}
              </button>
              <button type="button" className="primary-button" disabled={generatingContent} onClick={() => void generateContent()}>
                <Sparkles size={16} />
                {generatingContent ? t.generatingContent : t.generateContent}
              </button>
            </div>
          </div>
        ) : null}
        {boardPickerOpen && !articleLoading ? (
          <div className="article-board-picker floating">
            {availableBoards.length === 0 ? <div className="empty-state compact">{t.noAvailableBoards}</div> : null}
            {availableBoards.map((board) => (
              <button key={board.boardId} type="button" onClick={() => insertBoardEmbed(board)}>
                <FolderOpen size={16} />
                <span>
                  <strong>{board.name}</strong>
                  <small>{new Date(board.updatedAt).toLocaleString()}</small>
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {slashMenu.open && !articleLoading ? (
          <div className="slash-command-menu" style={{ left: slashMenu.x, top: slashMenu.y }}>
            <div className="slash-command-menu-title">{t.slashCommands}</div>
            {(visibleSlashCommands.length ? visibleSlashCommands : slashCommands).map((command) => {
              const Icon = command.icon;
              return (
                <button key={command.id} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => runSlashCommand(command.id)}>
                  <Icon size={16} />
                  <span>
                    <strong>{command.label}</strong>
                    <small>{command.description}</small>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        {imageInsertOpen && !articleLoading ? (
          <ImageInsertModal
            authEnabled={authEnabled}
            apiEndpoint={apiEndpoint}
            t={t}
            onClose={() => setImageInsertOpen(false)}
            onInsert={insertArticleImage}
          />
        ) : null}
      </div>
    </section>
  );
}

export function ArticleList({
  apiEndpoint,
  t,
  onOpenArticle,
  viewMode = 'cards',
  viewToggle,
  workspaceId = 'default',
  projectId = 'default',
}: Pick<ArticleLibraryProps, 'apiEndpoint' | 't' | 'onOpenArticle'> & { viewMode?: HomeViewMode; viewToggle?: ReactNode; workspaceId?: string; projectId?: string }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [status, setStatus] = useState('');
  const getArticleToken = () => (workspaceId && workspaceId !== 'default' ? getToken({ organizationId: workspaceId, skipCache: true }) : getToken());

  const articlesQuery = useQuery({
    queryKey: ['articles', endpoint, workspaceId, projectId],
    enabled: Boolean(endpoint),
    queryFn: async () => {
      if (!endpoint) return [];
      const token = await getArticleToken();
      const query = `workspaceId=${encodeURIComponent(workspaceId)}&projectId=${encodeURIComponent(projectId)}`;
      const response = await fetch(`${endpoint}/articles?${query}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load articles');
      const data = (await response.json()) as { articles?: ArticleSummary[] };
      return data.articles ?? [];
    },
  });

  const articles = articlesQuery.data ?? [];
  const loading = articlesQuery.isPending || articlesQuery.isFetching;

  const loadArticles = () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
      return;
    }
    setStatus('');
    void articlesQuery.refetch();
  };

  const deleteArticleMutation = useMutation({
    mutationFn: async (articleId: string) => {
      if (!endpoint) throw new Error('Missing endpoint');
      const token = await getArticleToken();
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(articleId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to delete article');
    },
    onSuccess: () => {
      setStatus(t.deleted);
      void queryClient.invalidateQueries({ queryKey: ['articles'] });
    },
    onError: () => {
      setStatus(t.articleDeleteFailed);
    },
  });

  const deleteArticle = (articleId: string) => {
    deleteArticleMutation.mutate(articleId);
  };

  const showSkeleton = articlesQuery.isPending;
  const isBusy = loading || deleteArticleMutation.isPending;

  return (
    <section className="board-home-section article-list-section">
      <div className="board-home-section-header">
        <h2>{t.articles}</h2>
        <div className="board-home-actions">
          {viewToggle}
          <button type="button" className="primary-button" onClick={() => onOpenArticle(createArticleId())}>
            <FilePlus2 size={16} />
            {t.newArticle}
          </button>
          <button type="button" className="ghost-button" disabled={isBusy} onClick={loadArticles}>
            <RefreshCw size={16} />
            {t.refresh}
          </button>
        </div>
      </div>
      {status ? <p className="board-home-status">{status}</p> : null}
      <div className={viewMode === 'cards' ? 'article-list cards' : 'article-list'}>
        {articlesQuery.isError ? <div className="empty-state">{t.articleLoadFailed}</div> : null}
        {showSkeleton ? <ArticleCardSkeleton viewMode={viewMode} /> : null}
        {articles.length === 0 && !loading && !articlesQuery.isError ? <div className="empty-state">{t.noArticles}</div> : null}
        {articles.map((article) => (
          <article
            key={article.articleId}
            className="article-card"
            role="button"
            tabIndex={0}
            onClick={() => onOpenArticle(article.articleId)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpenArticle(article.articleId);
              }
            }}
          >
            {viewMode === 'cards' ? (
              <>
                <div className="article-card-preview" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                <div className="article-card-content">
                  <strong>{article.title}</strong>
                  <span>{article.excerpt || t.emptyArticle}</span>
                </div>
                <div className="card-actions">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenArticle(article.articleId);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openArticle}
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    title={t.deleteArticle}
                    aria-label={t.deleteArticle}
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      deleteArticle(article.articleId);
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="article-card-content">
                  <strong>{article.title}</strong>
                  <span>{article.excerpt || t.emptyArticle}</span>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  title={t.deleteArticle}
                  aria-label={t.deleteArticle}
                  disabled={isBusy}
                  onClick={(event) => {
                    event.stopPropagation();
                    deleteArticle(article.articleId);
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function ArticleLibrary(props: ArticleLibraryProps) {
  const { authEnabled, language, onBack, onLanguageChange, t } = props;

  return (
    <main className="board-home">
      <header className="board-home-header">
        <div className="board-home-left">
          <button type="button" className="nav-button" title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
            <ArrowLeft size={16} />
            <span>{t.backToBoards}</span>
          </button>
          <div className="brand">
            <div className="mark" />
            <div>
              <h1 className="board-home-title">{t.articleLibrary}</h1>
              <p>{t.articleLibrarySubtitle}</p>
            </div>
          </div>
        </div>
        <div className="board-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
          {authEnabled ? <UserButton /> : null}
        </div>
      </header>

      {!authEnabled ? <section className="board-home-section"><p className="board-home-status">{t.authSetupRequired}</p></section> : null}

      {authEnabled ? (
        <>
          <SignedOut>
            <AuthPanel t={t} />
          </SignedOut>
          <SignedIn>
            <div className="article-editor-page">
              <ArticleEditor
                articleId={props.articleId || createArticleId()}
                authEnabled={props.authEnabled}
                apiEndpoint={props.apiEndpoint}
                language={props.language}
                onNotify={props.onNotify}
                t={props.t}
                onOpenBoard={props.onOpenBoard}
              />
            </div>
          </SignedIn>
        </>
      ) : null}
    </main>
  );
}
