import { SignedIn, SignedOut, SignInButton, SignUpButton, UserButton, useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { mergeAttributes, Node } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import {
  ArrowLeft,
  Bold,
  Code2,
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
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HomeViewMode } from './BoardHome';
import type { JSONContent } from '@tiptap/core';
import type { Messages } from '../i18n';
import type { ArticleDocument, ArticleSummary, BoardSummary, Language } from '../types';

type ArticleLibraryProps = {
  authEnabled: boolean;
  databaseEndpoint?: string;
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

type SlashCommand = 'ai' | 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'ordered' | 'quote' | 'code' | 'divider' | 'callout' | 'board';

type SlashMenuState = {
  open: boolean;
  from: number;
  query: string;
  x: number;
  y: number;
};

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

function textToArticleBlocks(text: string): JSONContent[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: JSONContent[] = [];
  let paragraph: string[] = [];
  let bulletItems: string[] = [];
  let orderedItems: string[] = [];
  let codeLines: string[] = [];
  let inCode = false;

  const textNode = (value: string): JSONContent[] => (value ? [{ type: 'text', text: value }] : []);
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
          content: textNode(codeLines.join('\n')),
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
      content: textNode(codeLines.join('\n')),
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
  databaseEndpoint,
  language,
  onNotify,
  t,
  onOpenBoard,
}: Pick<ArticleLibraryProps, 'articleId' | 'databaseEndpoint' | 'language' | 'onNotify' | 't' | 'onOpenBoard'>) {
  const { getToken } = useAuth();
  const endpoint = databaseEndpoint?.replace(/\/$/, '');
  const [currentArticleId, setCurrentArticleId] = useState(articleId || createArticleId());
  const [title, setTitle] = useState<string>(t.untitledArticle);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [generatingContent, setGeneratingContent] = useState(false);
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [slashMenu, setSlashMenu] = useState<SlashMenuState>(closedSlashMenu);
  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({
        openOnClick: false,
      }),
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
          return true;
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
    setSlashMenu({
      open: true,
      from: slashFrom,
      query,
      x: coords.left,
      y: coords.bottom + 8,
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
    { id: 'board', label: t.commandBoard, description: t.commandBoardDescription, icon: FolderOpen },
  ];

  const visibleSlashCommands = slashCommands.filter((command) => command.label.toLowerCase().includes(slashMenu.query) || command.description.toLowerCase().includes(slashMenu.query));
  const availableBoards = boards.filter((board) => !board.referencedArticleIds?.includes(currentArticleId));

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

      const data = (await response.json()) as { text?: string };
      if (!data.text) throw new Error('Missing generated text');

      editor.chain().focus().insertContent(textToArticleBlocks(data.text)).run();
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
    if (!endpoint || !editor) return;

    setLoading(true);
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
        editor.commands.setContent(emptyContent);
        return;
      }
      if (!response.ok) throw new Error('Failed to load article');

      const data = (await response.json()) as { article?: ArticleDocument };
      if (!data.article) throw new Error('Missing article');

      setCurrentArticleId(data.article.articleId);
      setTitle(data.article.title);
      editor.commands.setContent(data.article.content as JSONContent);
    } catch {
      onNotify?.(t.articleLoadFailed);
    } finally {
      setLoading(false);
    }
  };

  const saveArticle = async () => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase);
      return;
    }

    setLoading(true);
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
          },
        }),
      });
      if (!response.ok) throw new Error('Failed to save article');
      onNotify?.(t.saved);
    } catch {
      onNotify?.(t.articleSaveFailed);
    } finally {
      setLoading(false);
    }
  };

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
    if (articleId && editor) {
      void loadArticle(articleId);
    } else if (editor) {
      setCurrentArticleId(createArticleId());
      setTitle(t.untitledArticle);
      editor.commands.setContent(emptyContent);
    }
  }, [articleId, editor]);

  const toolbarDisabled = !editor || loading || optimizing || generatingContent;

  return (
    <section className="article-workspace">
      <div className="article-page-chrome">
        <div className="article-page-actions">
          <button type="button" className="primary-button" disabled={loading} onClick={saveArticle}>
            <Save size={16} />
            {loading ? t.loading : t.save}
          </button>
        </div>
      </div>

      <div className="article-page">
        <input className="article-page-title" value={title} aria-label={t.articleTitle} placeholder={t.untitledArticle} onChange={(event) => setTitle(event.target.value)} />
        {editor ? (
          <BubbleMenu editor={editor} options={{ placement: 'top', offset: 8 }} className="article-bubble-menu">
            <button type="button" title="Bold" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBold().run()}>
              <Bold size={14} />
            </button>
            <button type="button" title="Italic" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleItalic().run()}>
              <Italic size={14} />
            </button>
            <button type="button" title="Heading" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
              <Heading2 size={14} />
            </button>
            <button type="button" title="Bullet list" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBulletList().run()}>
              <ListIcon size={14} />
            </button>
            <button type="button" title="Numbered list" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
              <ListOrdered size={14} />
            </button>
            <button type="button" title="Quote" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
              <Quote size={14} />
            </button>
            <button type="button" className="article-ai-button" disabled={toolbarDisabled} onClick={optimizeSelection}>
              <Sparkles size={14} />
              <span>{optimizing ? t.optimizingText : t.optimizeSelectedText}</span>
            </button>
          </BubbleMenu>
        ) : null}
        <EditorContent editor={editor} />
        {aiPromptOpen ? (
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
        {boardPickerOpen ? (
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
        {slashMenu.open ? (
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
      </div>
    </section>
  );
}

export function ArticleList({
  databaseEndpoint,
  t,
  onOpenArticle,
  viewMode = 'cards',
}: Pick<ArticleLibraryProps, 'databaseEndpoint' | 't' | 'onOpenArticle'> & { viewMode?: HomeViewMode }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const endpoint = databaseEndpoint?.replace(/\/$/, '');
  const [status, setStatus] = useState('');

  const articlesQuery = useQuery({
    queryKey: ['articles', endpoint],
    enabled: Boolean(endpoint),
    queryFn: async () => {
      if (!endpoint) return [];
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles`, {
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
      const token = await getToken();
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
          <label className="language-select">
            <span>{t.language}</span>
            <select value={language} onChange={(event) => onLanguageChange(event.target.value as Language)}>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </label>
          {authEnabled ? <UserButton /> : null}
        </div>
      </header>

      {!authEnabled ? <section className="board-home-section"><p className="board-home-status">{t.authSetupRequired}</p></section> : null}

      {authEnabled ? (
        <>
          <SignedOut>
            <section className="board-home-section">
              <p className="board-home-status">{t.authSetupRequired}</p>
              <div className="board-home-actions left">
                <SignInButton mode="modal">
                  <button type="button" className="primary-button">
                    {t.signIn}
                  </button>
                </SignInButton>
                <SignUpButton mode="modal">
                  <button type="button" className="ghost-button">
                    {t.signUp}
                  </button>
                </SignUpButton>
              </div>
            </section>
          </SignedOut>
          <SignedIn>
            <div className="article-editor-page">
              <ArticleEditor
                articleId={props.articleId || createArticleId()}
                databaseEndpoint={props.databaseEndpoint}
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
