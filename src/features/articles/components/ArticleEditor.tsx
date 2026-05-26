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
          <Button type="button" className="primary-button" disabled={articleLoading || saving} onClick={() => void saveArticle('manual')}>
            <Save size={16} />
            {articleLoading || saving ? t.loading : t.save}
          </Button>
          {articleSaveStatus ? <span className="save-status">{articleSaveStatus}</span> : null}
        </div>
      </div>

      <div className="article-page" aria-busy={articleLoading}>
        {articleLoading ? (
          <ArticleEditorSkeleton />
        ) : (
          <>
            <Textarea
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
          <div className="article-ai-command" role="dialog" aria-label={t.commandAiWrite}>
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
            <div className="article-ai-command-actions">
              <Button type="button" variant="outline" className="ghost-button" disabled={generatingContent} onClick={() => setAiPromptOpen(false)}>
                {t.close}
              </Button>
              <Button type="button" className="primary-button" disabled={generatingContent} onClick={() => void generateContent()}>
                <Sparkles size={16} />
                {generatingContent ? t.generatingContent : t.generateContent}
              </Button>
            </div>
          </div>
        ) : null}
        {boardPickerOpen && !articleLoading ? (
          <div className="article-board-picker floating">
            {availableBoards.length === 0 ? <div className="empty-state compact">{t.noAvailableBoards}</div> : null}
            {availableBoards.map((board) => (
              <Button key={board.boardId} type="button" variant="ghost" onClick={() => insertBoardEmbed(board)}>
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
          <div className="slash-command-menu" style={{ left: slashMenu.x, top: slashMenu.y }}>
            <div className="slash-command-menu-title">{t.slashCommands}</div>
            {(visibleSlashCommands.length ? visibleSlashCommands : slashCommands).map((command) => {
              const Icon = command.icon;
              return (
                <Button key={command.id} type="button" variant="ghost" onMouseDown={(event) => event.preventDefault()} onClick={() => runSlashCommand(command.id)}>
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
