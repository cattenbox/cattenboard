import { useAuth } from '@clerk/clerk-react';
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
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Code2, FolderOpen, Heading1, Heading2, Heading3, ImagePlus, List as ListIcon, ListOrdered, MessageSquare, Minus, Pilcrow, Quote, Save, Sparkles, Table2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Extension, type JSONContent } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ImageInsertModal } from '@/features/assets/components/ImageInsertModal';
import type { ArticleDocument, BoardSummary } from '@/types';
import { emptyContent, createArticleId, extractEmbeddedBoardIds, makeExcerpt, textToArticleBlocks } from '../articleContent';
import { AUTOSAVE_DELAY_MS, closedSlashMenu, highlightColors, slashMenuMaxHeight, slashMenuWidth, textColors } from '../articleEditorConfig';
import type { SlashCommand, SlashMenuState } from '../articleEditorConfig';
import { BoardEmbedNode, CalloutNode } from '../articleEditorExtensions';
import type { ArticleLibraryProps } from '../types';
import { ArticleBubbleMenu } from './ArticleBubbleMenu';
import { ArticleEditorSkeleton } from './ArticleSkeletons';

const articleEditorSurfaceClassName = [
  'min-h-[420px] text-base leading-7 text-slate-800 outline-none',
  '[&_h1]:mb-3 [&_h1]:mt-6 [&_h1]:text-3xl [&_h1]:font-black [&_h1]:text-slate-950',
  '[&_h2]:mb-3 [&_h2]:mt-6 [&_h2]:text-2xl [&_h2]:font-black [&_h2]:text-slate-950',
  '[&_h3]:mb-3 [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-black [&_h3]:text-slate-950',
  '[&_p]:my-3 [&_a]:text-[color:var(--theme)] [&_a]:underline [&_a]:underline-offset-4',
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

function hasTableBlock(nodes: JSONContent[]) {
  const visit = (node: JSONContent): boolean => node.type === 'table' || Boolean(node.content?.some(visit));
  return nodes.some(visit);
}

const MarkdownTablePaste = Extension.create({
  name: 'markdownTablePaste',
  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        props: {
          handlePaste: (_view, event) => {
            const text = event.clipboardData?.getData('text/plain') ?? '';
            if (!text.includes('|')) return false;

            const blocks = textToArticleBlocks(text);
            if (!hasTableBlock(blocks)) return false;

            event.preventDefault();
            editor.chain().focus().insertContent(blocks).run();
            return true;
          },
        },
      }),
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
      MarkdownTablePaste,
      BoardEmbedNode,
      CalloutNode,
    ],
    content: emptyContent,
    editorProps: {
      attributes: {
        class: articleEditorSurfaceClassName,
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
    <section className="grid min-h-[calc(100vh-150px)] w-full items-start justify-center p-0">
      <div className="mb-3 flex w-full justify-end">
        <div className="flex items-center gap-2">
          <Button type="button" disabled={articleLoading || saving} onClick={() => void saveArticle('manual')}>
            <Save size={16} />
            {articleLoading || saving ? t.loading : t.save}
          </Button>
          {articleSaveStatus ? <span className="m-0 text-sm text-slate-500">{articleSaveStatus}</span> : null}
        </div>
      </div>

      <div className="mx-auto w-[min(860px,calc(100vw-104px))] rounded-lg border border-slate-200 bg-white p-10 shadow-sm max-[680px]:w-full max-[680px]:p-5" aria-busy={articleLoading}>
        {articleLoading ? (
          <ArticleEditorSkeleton />
        ) : (
          <>
            <Textarea
              ref={titleInputRef}
              className="mb-5 w-full resize-none border-0 bg-transparent p-0 text-4xl font-black leading-tight text-slate-950 shadow-none outline-none focus-visible:ring-0 max-[680px]:text-3xl"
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
          <ArticleBubbleMenu
            activeHighlightColor={activeHighlightColor}
            activeTextColor={activeTextColor}
            colorMenuOpen={colorMenuOpen}
            editor={editor}
            t={t}
            toolbarDisabled={toolbarDisabled}
            onOptimizeSelection={optimizeSelection}
            onSetSelectedLink={setSelectedLink}
            setColorMenuOpen={setColorMenuOpen}
            setImageInsertOpen={setImageInsertOpen}
          />
        ) : null}
        {aiPromptOpen && !articleLoading ? (
          <div className="fixed left-1/2 top-28 z-[130] grid w-[min(520px,calc(100vw-40px))] -translate-x-1/2 gap-2 rounded-lg border border-slate-200 bg-white p-4 shadow-xl" role="dialog" aria-label={t.commandAiWrite}>
            <div>
              <Sparkles size={16} />
              <strong>{t.commandAiWrite}</strong>
            </div>
            <Textarea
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
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" disabled={generatingContent} onClick={() => setAiPromptOpen(false)}>
                {t.close}
              </Button>
              <Button type="button" disabled={generatingContent} onClick={() => void generateContent()}>
                <Sparkles size={16} />
                {generatingContent ? t.generatingContent : t.generateContent}
              </Button>
            </div>
          </div>
        ) : null}
        {boardPickerOpen && !articleLoading ? (
          <div className="fixed left-1/2 top-28 z-[130] grid w-[min(520px,calc(100vw-40px))] -translate-x-1/2 gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow-xl">
            {availableBoards.length === 0 ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">{t.noAvailableBoards}</div> : null}
            {availableBoards.map((board) => (
              <Button key={board.boardId} type="button" variant="ghost" className="w-full justify-start text-left" onClick={() => insertBoardEmbed(board)}>
                <FolderOpen size={16} />
                <span>
                  <strong>{board.name}</strong>
                  <small>{new Date(board.updatedAt).toLocaleString()}</small>
                </span>
              </Button>
            ))}
          </div>
        ) : null}
        {slashMenu.open && !articleLoading ? (
          <div className="fixed z-[130] grid max-h-[360px] w-[280px] gap-2 overflow-auto rounded-lg border border-slate-200 bg-white p-2 shadow-xl" style={{ left: slashMenu.x, top: slashMenu.y }}>
            <div className="text-xs font-semibold text-slate-500">{t.slashCommands}</div>
            {(visibleSlashCommands.length ? visibleSlashCommands : slashCommands).map((command) => {
              const Icon = command.icon;
              return (
                <Button key={command.id} type="button" variant="ghost" className="w-full justify-start text-left" onMouseDown={(event) => event.preventDefault()} onClick={() => runSlashCommand(command.id)}>
                  <Icon size={16} />
                  <span>
                    <strong>{command.label}</strong>
                    <small>{command.description}</small>
                  </span>
                </Button>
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
