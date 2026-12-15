import { useProjectList } from '@/features/home/useProjectList';
import { LoadMore } from '@/features/home/components/LoadMore';
import { scheduleRevokeObjectUrl } from '@/features/board/pngExport';
import { isChangeOrigin } from '@tiptap/extension-collaboration';
import { EditorContent, useEditor } from '@tiptap/react';
import {
  ArrowLeft,
  Check,
  ClipboardCopy,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  ListTree,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Link2,
  Plus,
  Save,
  Search,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { DocumentTarget } from '@/features/resources/ResourcePanel';
import { useResources } from '@/features/resources/storage';
import { rememberVisit } from '@/features/resources/recent';
import { ReferenceActions } from '@/features/resources/ReferenceNode';
import type { JSONContent } from '@tiptap/core';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { ImageInsertModal } from '@/features/assets/components/ImageInsertModal';
import { useAppContext } from '@/AppContext';
import type { BoardSummary } from '@/types';
import { emptyContent } from '../articleContent';
import { extractArticleHeadings } from '../articleHeadings';
import { articleJsonToMarkdown } from '../articleMarkdown';
import { closedSlashMenu, highlightColors, textColors } from '../articleEditorConfig';
import { countArticleWords, estimateReadingMinutes } from '../articleStats';
import type { ArticleLibraryProps, ArticleEditorProps } from '../types';
import { useDismiss } from '../useDismiss';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import { ArticleBlockHandle } from './ArticleBlockHandle';
import { ArticleBubbleMenu } from './ArticleBubbleMenu';
import { ArticleFindReplaceBar } from './ArticleFindReplaceBar';
import { ArticleLinkPopover, articleLinkPopoverWidth } from './ArticleLinkPopover';
import { ArticleOutlineDrawer, ArticleOutlinePanel } from './ArticleOutlinePanel';
import { ArticleRewritePreview } from './ArticleRewritePreview';
import { ArticleEditorSkeleton } from './ArticleSkeletons';
import { ArticleTableToolbar } from './ArticleTableToolbar';
import {
  ArticleTouchKeyboardBar,
  computeKeyboardAvoidingCardStyle,
  shouldUseTouchArticleWriting,
} from './ArticleTouchKeyboardBar';
import { useArticleAssistant } from '../useArticleAssistant';
import { useArticleDocument } from '../useArticleDocument';
import { useArticleSlashMenu } from '../useArticleSlashMenu';
import { createArticleExtensions, articleEditorSurfaceClassName } from '../articleEditorSetup';

const articleCommandItemClassName =
  'h-auto min-h-12 w-full items-start justify-start gap-2.5 whitespace-normal px-2 py-2 text-left leading-snug';

const articleCommandIconClassName = 'mt-0.5 shrink-0';
const articleCommandCopyClassName = 'grid min-w-0 flex-1 gap-0.5';
const articleCommandTitleClassName = 'block truncate text-sm font-semibold leading-5 text-slate-900';
const articleCommandDescriptionClassName = 'block truncate text-xs leading-4 text-slate-500';

const ResourcePanel = lazy(() => import('@/features/resources/ResourcePanel'));

function BoardPickerItems({ apiEndpoint, workspaceId, projectId, articleId, onInsert, t }: {
  apiEndpoint?: string;
  workspaceId: string;
  projectId: string;
  articleId: string;
  onInsert: (board: BoardSummary) => void;
  t: ArticleLibraryProps['t'];
}) {
  const { items: availableBoards, query } = useProjectList('boards', {
    apiEndpoint, workspaceId, projectId, excludeReferenceTo: articleId,
  });

  return (
    <div className="grid max-h-[min(60dvh,420px)] gap-1 overflow-y-auto">
      {query.isPending ? <div className="p-3">{t.loading}</div> : null}
      {query.isError && !query.isFetchNextPageError ? (
        <div className="flex items-center justify-between gap-2 p-3">
          {t.loadFailed}
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>{t.refresh}</Button>
        </div>
      ) : null}
      {query.isSuccess && !availableBoards.length ? <div className="p-3">{t.noAvailableBoards}</div> : null}
      {availableBoards.map((board) => (
        <Button key={board.boardId} type="button" variant="ghost" className={articleCommandItemClassName} onClick={() => onInsert(board)}>
          <FolderOpen size={16} className={articleCommandIconClassName} />
          <span className={articleCommandCopyClassName}>
            <strong className={articleCommandTitleClassName}>{board.name}</strong>
            <small className={articleCommandDescriptionClassName}>{new Date(board.updatedAt).toLocaleString()}</small>
          </span>
        </Button>
      ))}
      <LoadMore query={query} t={t} />
    </div>
  );
}

export type { ArticleEditorExtraProps } from '../types';

export function ArticleEditor(props: ArticleEditorProps) {
  const {
    authEnabled, apiEndpoint, onNotify, t, onUsageLimitExceeded, compactMode = false,
    phoneCompactHeader, phoneStandaloneHeader,
    onSendSelectionToCanvas, onConvertSelectionToDiagram, collabHandle, collabReadOnly = false, collabUser,
  } = props;
  const { registerArticleImageInserter } = useAppContext();
  const viewport = useWorkspaceViewport();
  const isTouchWriting = shouldUseTouchArticleWriting(viewport);
  const [editorFocused, setEditorFocused] = useState(false);
  const [outlineDrawerOpen, setOutlineDrawerOpen] = useState(false);
  const isCollabMode = Boolean(collabHandle);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const [resource, setResource] = useState<DocumentTarget | null>(null);
  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [colorMenuOpen, setColorMenuOpen] = useState<'text' | 'highlight' | null>(null);
  const [linkPopover, setLinkPopover] = useState<{ url: string; hasLink: boolean; x: number; y: number } | null>(null);
  const boardPickerRef = useRef<HTMLDivElement>(null);
  useDismiss(boardPickerOpen, () => setBoardPickerOpen(false), boardPickerRef);

  const extensions = useMemo(
    () => createArticleExtensions(t.articlePlaceholder, collabHandle, collabUser),
    [t.articlePlaceholder, collabHandle, collabUser?.name, collabUser?.color],
  );
  const editor = useEditor({
    // A lazy route can suspend before commit. Create TipTap only once mounted
    // so a discarded render cannot hand draft effects a destroyed editor.
    immediatelyRender: false,
    editable: !collabReadOnly,
    extensions,
    ...(isCollabMode ? {} : { content: emptyContent }),
    editorProps: {
      attributes: {
        class: articleEditorSurfaceClassName,
      },
      handleKeyDown: (_view, event) => {
        if (slashKeyHandlerRef.current(event)) return true;
        if (event.key === 'Escape') {
          setSlashMenu(closedSlashMenu);
          setBoardPickerOpen(false);
          setAiPromptOpen(false);
          setColorMenuOpen(null);
          setLinkPopover(null);
          if (rewritePreviewOpenRef.current) {
            clearRewrite();
          }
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
          void openBoard(node.attrs.boardId);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: currentEditor, transaction }) => {
      updateSlashMenu(currentEditor);
      if (!transaction.docChanged || isChangeOrigin(transaction)) return;
      if (isCollabMode && articleChangeVersion === 0 && currentEditor.isEmpty && !title.trim()) {
        return;
      }
      markArticleDirty();
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      updateSlashMenu(currentEditor);
    },
    onFocus: () => {
      setEditorFocused(true);
    },
    onBlur: () => {
      setEditorFocused(false);
    },
  });

  const {
    optimizing, generatingContent, aiPromptOpen, setAiPromptOpen, aiInstruction, setAiInstruction,
    aiPromptRef, generateContent, optimizeSelection, handleAiRewriteBlock, rewritePreview,
    rewritePreviewOpenRef, clearRewrite, acceptRewrite, insertRewriteBelow, regenerateRewrite, discardRewrite,
  } = useArticleAssistant(editor, props, isTouchWriting);
  const {
    title, updateTitle, linkedBoardId, openBoard, boardNavigationDisabled,
    markArticleDirty, articleChangeVersion, currentArticleId, articleWorkspaceId,
    articleProjectId, orgId, canSyncRemote, articleLoading, saving, saveArticle, saveStatusLabel,
    dirty, articleSaveFailed,
    sharing, shareConfirmOpen, setShareConfirmOpen, shareArticle, publicArticleUrl,
    copyPublicArticleUrl, copyArticleMarkdown,
  } = useArticleDocument(editor, props, optimizing || generatingContent);
  const {
    slashMenu, setSlashMenu, slashMenuRef, slashKeyHandlerRef, setSlashActiveIndex,
    visibleSlashCommands, activeSlashIndex, openSlashMenuFromToolbar, runSlashCommand, updateSlashMenu,
  } = useArticleSlashMenu(editor, t, { setAiPromptOpen, setImageInsertOpen, setBoardPickerOpen, setResource });
  useEffect(() => setResource(null), [currentArticleId]);
  const {scope:libraryScope} = useResources(false);
  useEffect(()=>{
    if (currentArticleId && !articleLoading) rememberVisit(libraryScope,{kind:'article',id:currentArticleId});
  }, [libraryScope,currentArticleId,articleLoading]);

  const activeTextColor = (editor?.getAttributes('textStyle').color as string | undefined) ?? textColors[0];
  const activeHighlightColor = (editor?.getAttributes('highlight').color as string | undefined) ?? highlightColors[0];

  const insertArticleImage = (src: string, name: string) => {
    if (!editor) return;

    editor.chain().focus().setImage({ src, alt: name, title: name }).run();
  };

  const insertArticleImageRef = useRef(insertArticleImage);
  insertArticleImageRef.current = insertArticleImage;

  // Register this mounted editable ArticleEditor so async `asset-generate-image` jobs
  // initiated from this article auto-insert ONLY while this exact article remains open.
  useEffect(() => {
    if (collabReadOnly || !currentArticleId) return;
    return registerArticleImageInserter(currentArticleId, (src, name) => {
      insertArticleImageRef.current(src, name);
    });
  }, [collabReadOnly, currentArticleId, registerArticleImageInserter]);

  const setSelectedLink = () => {
    if (!editor) return;

    const { from, to } = editor.state.selection;
    const start = editor.view.coordsAtPos(from);
    const end = editor.view.coordsAtPos(to);
    const margin = 12;
    setLinkPopover({
      url: (editor.getAttributes('link').href as string | undefined) ?? '',
      hasLink: editor.isActive('link'),
      x: Math.min(Math.max(start.left, margin), window.innerWidth - articleLinkPopoverWidth - margin),
      y: Math.min(end.bottom + 8, window.innerHeight - 140),
    });
  };

  const applySelectedLink = (href: string) => {
    editor?.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setLinkPopover(null);
  };

  const removeSelectedLink = () => {
    editor?.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinkPopover(null);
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

  const dismissTouchKeyboard = () => {
    setSlashMenu(closedSlashMenu);
    setLinkPopover(null);
    clearRewrite();
    editor?.commands.blur();
    setEditorFocused(false);
  };

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!collabReadOnly);
  }, [collabReadOnly, editor]);

  useEffect(() => {
    if (!editor || !isCollabMode || !collabUser) return;
    editor.commands.updateUser(collabUser);
  }, [collabUser?.color, collabUser?.name, editor, isCollabMode]);

  const toolbarDisabled = !editor || collabReadOnly || articleLoading || saving || sharing || optimizing || generatingContent || rewritePreview !== null;

  // articleChangeVersion bumps on every edit; loading toggles and currentArticleId changes when content is replaced without an update event.
  const wordCount = useMemo(
    () => (editor && !articleLoading ? countArticleWords(editor.getText()) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [articleChangeVersion, articleLoading, currentArticleId, editor],
  );

  useEffect(() => {
    const titleInput = titleInputRef.current;
    if (!titleInput || articleLoading) return;

    titleInput.style.height = 'auto';
    titleInput.style.height = `${titleInput.scrollHeight}px`;
  }, [articleLoading, title]);

  const surfaceWrapperRef = useRef<HTMLDivElement>(null);
  const [findReplaceOpen, setFindReplaceOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(() => {
    try {
      return localStorage.getItem('whiteboard-article-outline-open') !== 'false';
    } catch {
      return true;
    }
  });
  const [widePage, setWidePage] = useState(() => {
    try {
      return localStorage.getItem('whiteboard-article-wide-page') === 'true';
    } catch {
      return false;
    }
  });

  const toggleOutlineOpen = () => {
    setOutlineOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('whiteboard-article-outline-open', String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const toggleWidePage = () => {
    setWidePage((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('whiteboard-article-wide-page', String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && (event.key === 'h' || event.key === 'H')) {
        if (collabReadOnly) return;
        event.preventDefault();
        setFindReplaceOpen((prev) => !prev);
      } else if ((event.metaKey || event.ctrlKey) && (event.key === 'f' || event.key === 'F')) {
        event.preventDefault();
        setFindReplaceOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [collabReadOnly]);

  const headings = useMemo(
    () => (editor && !articleLoading ? extractArticleHeadings(editor.getJSON()) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [articleChangeVersion, articleLoading, currentArticleId, editor],
  );
  const readingMinutes = useMemo(() => estimateReadingMinutes(wordCount), [wordCount]);

  const scrollToEditorHeading = (index: number) => {
    if (!editor) return;
    const nodes = editor.view.dom.querySelectorAll('h1, h2, h3');
    nodes[index]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const downloadArticleMarkdown = () => {
    if (!editor) return;
    const md = `# ${title.trim() || t.untitledArticle}\n\n${articleJsonToMarkdown(editor.getJSON())}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = (title.trim() || 'article').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60);
    link.href = url;
    link.download = `${safeName || 'article'}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    scheduleRevokeObjectUrl(url);
    onNotify?.(t.exported, 'success');
  };

  const handleSendSelectionToCanvas = () => {
    if (!editor || !onSendSelectionToCanvas) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) {
      onNotify?.(t.noTextSelection, 'warning');
      return;
    }
    const slice = editor.state.doc.slice(from, to);
    const jsonBlocks = (slice.content.toJSON() as JSONContent[] | null) ?? [];
    const plainText = editor.state.doc.textBetween(from, to, '\n').trim();
    onSendSelectionToCanvas(jsonBlocks, plainText);
  };

  const handleConvertSelectionToDiagram = () => {
    if (!editor || !onConvertSelectionToDiagram) return;
    const { from, to, empty } = editor.state.selection;
    const plainText = empty ? editor.getText().trim() : editor.state.doc.textBetween(from, to, '\n').trim();
    if (!plainText) {
      onNotify?.(t.noTextSelection, 'warning');
      return;
    }
    onConvertSelectionToDiagram(plainText);
  };

  const keyboardAvoidingPopovers =
    viewport.isCompactWorkspace || (viewport.isTouch && (viewport.isKeyboardOpen || editorFocused));
  const showTouchKeyboardBar = Boolean(
    editor && !articleLoading && isTouchWriting && editorFocused && !collabReadOnly,
  );
  const slashMenuStyle = computeKeyboardAvoidingCardStyle(keyboardAvoidingPopovers, {
    x: slashMenu.x,
    y: slashMenu.y,
    width: 280,
    maxHeight: 360,
  });

  const fullPageGridClass = widePage
    ? 'grid min-h-[calc(100vh-150px)] w-full grid-cols-[auto_minmax(0,1180px)_192px] items-start justify-center gap-4 p-0 max-[1280px]:grid-cols-[minmax(0,1180px)_192px] max-[1100px]:grid-cols-1'
    : 'grid min-h-[calc(100vh-150px)] w-full grid-cols-[auto_minmax(0,860px)_192px] items-start justify-center gap-4 p-0 max-[1280px]:grid-cols-[minmax(0,860px)_192px] max-[1100px]:grid-cols-1';

  const isPhoneCompactArticle = viewport.isPhone;
  const statusDotClassName = articleSaveFailed
    ? 'bg-rose-500'
    : dirty || saving
      ? 'bg-amber-500'
      : 'bg-emerald-500';
  const showInlineBodyMeta = isPhoneCompactArticle && Boolean(phoneCompactHeader) && !articleLoading;

  return (
    <section
      className={
        isPhoneCompactArticle
          ? 'flex flex-col p-0'
          : compactMode
            ? 'flex flex-col gap-3 p-0'
            : fullPageGridClass
      }
      style={
        showTouchKeyboardBar
          ? { paddingBottom: 'calc(var(--keyboard-inset, 0px) + var(--kb-accessory-h, 44px) + 28px)' }
          : undefined
      }
    >
      {!compactMode ? (
        <ArticleOutlinePanel
          headings={headings}
          wordCount={wordCount}
          open={outlineOpen}
          drawerOpen={outlineDrawerOpen}
          onToggleOpen={toggleOutlineOpen}
          onDrawerOpenChange={setOutlineDrawerOpen}
          onSelectHeading={scrollToEditorHeading}
          t={t}
        />
      ) : (
        <ArticleOutlineDrawer
          headings={headings}
          wordCount={wordCount}
          open={outlineDrawerOpen}
          onClose={() => setOutlineDrawerOpen(false)}
          onSelectHeading={scrollToEditorHeading}
          t={t}
        />
      )}

      <div
        className={
          isPhoneCompactArticle
            ? 'w-full bg-[color:var(--surface)] px-4 pb-5 pt-2.5'
            : compactMode
              ? 'w-full rounded-xl border border-slate-200/80 bg-white/95 p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900'
              : 'mx-auto w-full rounded-lg border border-slate-200 bg-white p-10 shadow-sm max-[680px]:p-5 dark:border-slate-800 dark:bg-slate-900'
        }
        aria-busy={articleLoading}
      >
        {articleLoading ? <ArticleEditorSkeleton /> : null}
        <div
          ref={surfaceWrapperRef}
          className={
            articleLoading
              ? 'hidden'
              : `relative ${isTouchWriting ? 'pl-8' : compactMode ? '' : 'min-[681px]:pl-12'}`
          }
        >
          {showInlineBodyMeta ? (
            <div
              data-slot="phone-article-meta"
              className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[color:var(--muted-soft)]"
            >
              <span className={`inline-block size-1.5 shrink-0 rounded-full ${statusDotClassName}`} aria-hidden="true" />
              <span className="truncate">
                {saveStatusLabel ? `${saveStatusLabel} · ` : ''}
                {`${t.wordCount(wordCount)} · ${t.readingMinutes(readingMinutes)}`}
              </span>
            </div>
          ) : null}
          {isPhoneCompactArticle && publicArticleUrl && !articleLoading ? (
            <div className="mb-3 grid grid-cols-[minmax(0,1fr)_44px] items-center gap-2 rounded-lg border border-[color:var(--line)] bg-[color:var(--surface-subtle)] p-1.5">
              <input
                className="min-w-0 bg-transparent px-1.5 text-xs text-[color:var(--muted-soft)] outline-none"
                readOnly
                value={publicArticleUrl}
                aria-label={t.publicLink}
              />
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="size-11"
                aria-label={t.copyLink}
                title={t.copyLink}
                onClick={() =>
                  void copyPublicArticleUrl(publicArticleUrl).then(
                    (copied) => copied && onNotify?.(t.linkCopied, 'success'),
                  )
                }
              >
                <Copy size={15} />
              </Button>
            </div>
          ) : null}
          {editor && findReplaceOpen && !articleLoading ? (
            <ArticleFindReplaceBar
              editor={editor}
              docVersion={articleChangeVersion}
              readOnly={collabReadOnly}
              onClose={() => setFindReplaceOpen(false)}
              t={t}
            />
          ) : null}
          {editor && !articleLoading ? (
            <ArticleTableToolbar editor={editor} disabled={toolbarDisabled} t={t} />
          ) : null}
          <Textarea
            ref={titleInputRef}
            className={`${
              isPhoneCompactArticle ? 'mb-3 text-2xl leading-[1.18]' : 'mb-6 text-3xl leading-[1.08] md:text-5xl max-[680px]:text-3xl'
            } w-full resize-none border-0 bg-transparent p-0 font-black text-slate-950 shadow-none outline-none focus-visible:ring-0 dark:text-slate-50`}
            value={title}
            rows={1}
            readOnly={collabReadOnly}
            aria-label={t.articleTitle}
            placeholder={t.untitledArticle}
            onChange={event => updateTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter' || event.key === 'ArrowDown') {
                event.preventDefault();
                editor?.commands.focus('start');
              }
            }}
          />
          {editor && (!compactMode || isTouchWriting) && !articleLoading ? (
            <ArticleBlockHandle
              editor={editor}
              surfaceWrapperRef={surfaceWrapperRef}
              disabled={toolbarDisabled}
              onAiRewriteBlock={handleAiRewriteBlock}
              t={t}
            />
          ) : null}
          {editor ? (
            <ReferenceActions.Provider value={{
              open: setResource,
              editable: !toolbarDisabled,
              send: !toolbarDisabled && onSendSelectionToCanvas
                ? ref => onSendSelectionToCanvas([{ type: 'resourceEmbed', attrs: ref }], '')
                : undefined,
            }}>
              <EditorContent editor={editor} />
            </ReferenceActions.Provider>
          ) : null}
        </div>
        {editor && !articleLoading && !isTouchWriting ? (
          <ArticleBubbleMenu
            activeHighlightColor={activeHighlightColor}
            activeTextColor={activeTextColor}
            colorMenuOpen={colorMenuOpen}
            editor={editor}
            t={t}
            toolbarDisabled={toolbarDisabled}
            onOptimizeSelection={() => void optimizeSelection()}
            onSetSelectedLink={setSelectedLink}
            onSendSelectionToCanvas={onSendSelectionToCanvas ? handleSendSelectionToCanvas : undefined}
            onConvertSelectionToDiagram={onConvertSelectionToDiagram ? handleConvertSelectionToDiagram : undefined}
            setColorMenuOpen={setColorMenuOpen}
            setImageInsertOpen={setImageInsertOpen}
          />
        ) : null}
        {editor && showTouchKeyboardBar ? (
          <ArticleTouchKeyboardBar
            editor={editor}
            visible={showTouchKeyboardBar}
            disabled={toolbarDisabled}
            t={t}
            onOpenSlashMenu={openSlashMenuFromToolbar}
            onAiRewrite={() => void optimizeSelection()}
            onOpenImageInsert={() => setImageInsertOpen(true)}
            onOpenLinkPopover={setSelectedLink}
            onDismissKeyboard={dismissTouchKeyboard}
          />
        ) : null}
        {linkPopover && !articleLoading ? (
          <ArticleLinkPopover
            initialUrl={linkPopover.url}
            hasLink={linkPopover.hasLink}
            x={linkPopover.x}
            y={linkPopover.y}
            keyboardAvoiding={keyboardAvoidingPopovers}
            t={t}
            onApply={applySelectedLink}
            onRemove={removeSelectedLink}
            onClose={(reason) => {
              setLinkPopover(null);
              // Outside clicks keep the focus target the user chose; Esc and Cancel return to the editor.
              if (reason !== 'outside' && editor && !editor.isDestroyed) editor.commands.focus();
            }}
          />
        ) : null}
        {rewritePreview && !articleLoading ? (
          <ArticleRewritePreview
            original={rewritePreview.original}
            suggestion={rewritePreview.text}
            x={rewritePreview.x}
            y={rewritePreview.y}
            keyboardAvoiding={keyboardAvoidingPopovers}
            regenerating={optimizing}
            t={t}
            onAccept={acceptRewrite}
            onInsertBelow={insertRewriteBelow}
            onRegenerate={regenerateRewrite}
            onDiscard={discardRewrite}
          />
        ) : null}
        {aiPromptOpen && !articleLoading ? (
          <div ref={aiPromptRef} className="fixed left-1/2 top-28 z-[120] grid w-[min(520px,calc(100vw-24px))] -translate-x-1/2 gap-2 rounded-xl border border-[color:var(--line-strong)] bg-[color:var(--surface)] p-4 shadow-xl" role="dialog" aria-label={t.commandAiWrite}>
            <div className="flex items-center gap-2 text-sm font-extrabold text-[color:var(--ink)]">
              <Sparkles size={16} className="text-[color:var(--theme)]" />
              <strong>{t.commandAiWrite}</strong>
            </div>
            <Textarea
              value={aiInstruction}
              placeholder={t.aiInstructionPlaceholder}
              autoFocus
              className="text-base"
              onChange={(event) => setAiInstruction(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void generateContent();
                }
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="outline" className={isTouchWriting ? 'min-h-11 min-w-11' : undefined} disabled={generatingContent} onClick={() => setAiPromptOpen(false)}>
                {t.close}
              </Button>
              <Button type="button" className={isTouchWriting ? 'min-h-11 min-w-11' : undefined} disabled={generatingContent} onClick={() => void generateContent()}>
                <Sparkles size={16} />
                {generatingContent ? t.generatingContent : t.generateContent}
              </Button>
            </div>
          </div>
        ) : null}
        {boardPickerOpen && !articleLoading ? (
          <div
            ref={boardPickerRef}
            role="dialog"
            aria-label={t.insertBoard}
            className="fixed left-1/2 top-28 z-[120] grid w-[min(520px,calc(100vw-24px))] -translate-x-1/2 gap-2 rounded-xl border border-[color:var(--line-strong)] bg-[color:var(--surface)] p-2 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2 px-2 pt-1">
              <strong className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.insertBoard}</strong>
              <Button type="button" variant="ghost" size="icon-sm" className={isTouchWriting ? 'size-11' : undefined} aria-label={t.close} title={t.close} onClick={() => setBoardPickerOpen(false)}>
                <X size={14} />
              </Button>
            </div>
            {canSyncRemote ? (
              <BoardPickerItems
                apiEndpoint={apiEndpoint}
                workspaceId={orgId || 'default'}
                projectId={articleWorkspaceId === (orgId || 'default') ? articleProjectId : 'default'}
                articleId={currentArticleId}
                onInsert={insertBoardEmbed}
                t={t}
              />
            ) : <div className="p-3">{t.noAvailableBoards}</div>}
          </div>
        ) : null}
        {slashMenu.open && !articleLoading ? (
          <div
            ref={slashMenuRef}
            data-slot="article-slash-menu"
            data-keyboard-avoiding={keyboardAvoidingPopovers ? 'true' : 'false'}
            className="fixed z-[120] grid gap-1.5 overflow-y-auto rounded-[14px] glass-strong border border-[color:var(--line-strong)] p-2 shadow-[0_8px_28px_rgba(15,23,42,0.12)]"
            style={slashMenuStyle}
            role="listbox"
            aria-label={t.slashCommands}
          >
            <div className="px-2 pt-0.5 text-xs font-semibold text-[color:var(--muted-soft)]">{t.slashCommands}</div>
            {visibleSlashCommands.length === 0 ? <div className="px-2 py-3 text-sm text-[color:var(--muted-soft)]">{t.slashNoResults}</div> : null}
            {visibleSlashCommands.map((command, index) => {
              const Icon = command.icon;
              const active = index === activeSlashIndex;
              return (
                <Button
                  key={command.id}
                  type="button"
                  variant="ghost"
                  role="option"
                  aria-selected={active}
                  className={active ? `${articleCommandItemClassName} min-h-11 bg-[color:var(--theme-soft)]` : `${articleCommandItemClassName} min-h-11`}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setSlashActiveIndex(index)}
                  onClick={() => runSlashCommand(command.id)}
                >
                  <Icon size={16} className={articleCommandIconClassName} />
                  <span className={articleCommandCopyClassName}>
                    <strong className={articleCommandTitleClassName}>{command.label}</strong>
                    <small className={articleCommandDescriptionClassName}>{command.description}</small>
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
            insertTarget={{ surface: 'article', articleId: currentArticleId }}
            onClose={() => setImageInsertOpen(false)}
            onInsert={insertArticleImage}
            onUsageLimitExceeded={onUsageLimitExceeded}
          />
        ) : null}
      </div>

      {isPhoneCompactArticle ? (
        <aside
          data-slot="phone-article-compact-header"
          style={
            phoneStandaloneHeader
              ? { paddingTop: 'env(safe-area-inset-top, 0px)' }
              : undefined
          }
          className={
            phoneStandaloneHeader
              ? 'sticky top-0 z-[60] order-first flex min-h-[52px] w-full shrink-0 flex-nowrap items-center gap-1 border-b border-[color:var(--line)] bg-[color:var(--glass-bg-strong)] px-1.5 backdrop-blur-md'
              : 'order-first flex h-12 w-full shrink-0 flex-nowrap items-center gap-1.5 border-b border-[color:var(--line)] bg-[color:var(--surface)] px-2'
          }
          aria-label={t.articleActions}
        >
          {phoneStandaloneHeader ? (
            <button
              type="button"
              data-slot="phone-article-back-button"
              title={t.backToBoards}
              aria-label={t.backToBoards}
              onClick={phoneStandaloneHeader.onBack}
              className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)]"
            >
              <ArrowLeft size={19} />
            </button>
          ) : null}

          {phoneCompactHeader ? (
            <select
              aria-label={t.articles}
              data-slot="phone-article-selector"
              value={phoneCompactHeader.articleId}
              onChange={(event) => phoneCompactHeader.onSelectArticle(event.target.value)}
              className="h-11 min-w-0 flex-1 truncate rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-2.5 text-base font-bold text-[color:var(--ink)] outline-none focus:border-[color:var(--theme)]"
            >
              {phoneCompactHeader.options.map((opt) => (
                <option key={opt.articleId} value={opt.articleId}>
                  {opt.title || t.untitledArticle}
                </option>
              ))}
            </select>
          ) : (
            <div
              data-slot="phone-article-header-status"
              className="flex min-w-0 flex-1 items-center gap-1.5 px-0.5 text-[11px] font-semibold text-[color:var(--muted-soft)]"
            >
              <span className={`inline-block size-2 shrink-0 rounded-full ${statusDotClassName}`} aria-hidden="true" />
              <span className="truncate" aria-live="polite">
                {saveStatusLabel ? `${saveStatusLabel} · ` : ''}
                {!articleLoading ? t.wordCount(wordCount) : t.loading}
              </span>
            </div>
          )}

          {!phoneCompactHeader && !isCollabMode && !collabReadOnly ? (
            <button
              type="button"
              data-slot="phone-article-save-button"
              disabled={articleLoading || saving || sharing}
              title={t.save}
              aria-label={t.save}
              onClick={() => void saveArticle('manual')}
              className={`flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] transition-transform active:scale-95 disabled:opacity-40 ${
                dirty
                  ? 'bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
                  : 'text-[color:var(--ink)] hover:bg-[color:var(--surface-hover)]'
              }`}
            >
              <Save size={18} />
            </button>
          ) : null}

          {phoneCompactHeader?.onCreateArticle || phoneStandaloneHeader?.onCreateArticle ? (
            <button
              type="button"
              data-slot="phone-article-new-button"
              title={t.newArticle}
              aria-label={t.newArticle}
              onClick={phoneCompactHeader?.onCreateArticle ?? phoneStandaloneHeader?.onCreateArticle}
              className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)]"
            >
              <Plus size={18} />
            </button>
          ) : null}

          <button
            type="button"
            data-slot="article-outline-drawer-trigger"
            title={t.articleOutlineDrawer}
            aria-label={t.articleOutlineDrawer}
            aria-expanded={outlineDrawerOpen}
            onClick={() => setOutlineDrawerOpen((prev) => !prev)}
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--theme)]"
          >
            <ListTree size={18} />
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-slot="phone-article-share-export-trigger"
                disabled={articleLoading}
                title={phoneStandaloneHeader ? t.articleActions : t.shareArticle}
                aria-label={phoneStandaloneHeader ? t.articleActions : t.shareArticle}
                className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)] disabled:opacity-40"
              >
                {phoneStandaloneHeader ? <MoreHorizontal size={18} /> : <Share2 size={17} />}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="min-w-52 p-1.5">
              {!collabReadOnly ? (
                <DropdownMenuItem
                  className="min-h-11 gap-2 px-3 text-sm font-semibold"
                  disabled={articleLoading || saving || sharing}
                  onSelect={() => setShareConfirmOpen(true)}
                >
                  <Share2 size={16} />
                  {t.shareArticle}
                </DropdownMenuItem>
              ) : null}
              {!isCollabMode && !collabReadOnly ? (
                <DropdownMenuItem
                  className="min-h-11 gap-2 px-3 text-sm font-semibold"
                  disabled={articleLoading || saving || sharing}
                  onSelect={() => void saveArticle('manual')}
                >
                  <Save size={16} />
                  {t.save}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                className="min-h-11 gap-2 px-3 text-sm font-semibold"
                disabled={articleLoading}
                onSelect={() => void copyArticleMarkdown()}
              >
                <ClipboardCopy size={16} />
                {t.copyMarkdown}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="min-h-11 gap-2 px-3 text-sm font-semibold"
                disabled={articleLoading}
                onSelect={downloadArticleMarkdown}
              >
                <Download size={16} />
                {t.downloadMarkdown}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="min-h-11 gap-2 px-3 text-sm font-semibold"
                disabled={articleLoading}
                onSelect={() => setFindReplaceOpen((prev) => !prev)}
              >
                <Search size={16} />
                {t.articleFindReplace}
              </DropdownMenuItem>
              {linkedBoardId ? (
                <DropdownMenuItem
                  className="min-h-11 gap-2 px-3 text-sm font-semibold"
                  disabled={boardNavigationDisabled}
                  onSelect={() => void openBoard(linkedBoardId)}
                >
                  <ExternalLink size={16} />
                  {t.openLinkedBoard}
                </DropdownMenuItem>
              ) : null}
              {phoneCompactHeader?.onOpenFullPage ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="min-h-11 gap-2 px-3 text-sm font-semibold"
                    onSelect={phoneCompactHeader.onOpenFullPage}
                  >
                    <ExternalLink size={16} />
                    {t.openInFullPage}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </aside>
      ) : (
        <aside
          className={
            compactMode
              ? 'order-first flex flex-nowrap items-center justify-between gap-2 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-3 py-1.5'
              : 'sticky top-6 z-[20] grid w-48 grid-cols-1 gap-3 rounded-lg glass-subtle p-3 max-[1100px]:static max-[1100px]:order-first max-[1100px]:mx-auto max-[1100px]:flex max-[1100px]:w-[min(860px,100%)] max-[1100px]:flex-wrap max-[1100px]:items-center max-[1100px]:gap-2'
          }
          aria-label={t.articleActions}
        >
        {compactMode ? (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2 text-xs font-semibold text-[color:var(--muted-soft)]">
              <span className="inline-block size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
              <span className="truncate">
                {saveStatusLabel ? `${saveStatusLabel} · ` : ''}
                {!articleLoading ? `${t.wordCount(wordCount)} · ${t.readingMinutes(readingMinutes)}` : t.loading}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-slot="article-outline-drawer-trigger"
                title={t.articleOutlineDrawer}
                aria-label={t.articleOutlineDrawer}
                aria-expanded={outlineDrawerOpen}
                onClick={() => setOutlineDrawerOpen((prev) => !prev)}
                className={`flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] transition-transform active:scale-95 hover:border-[color:var(--theme)] hover:text-[color:var(--theme)] ${
                  isTouchWriting ? 'size-11' : 'size-8'
                }`}
              >
                <ListTree size={16} />
              </button>
              {!isCollabMode ? (
                <button
                  type="button"
                  disabled={collabReadOnly || articleLoading || saving || sharing}
                  title={`${t.save} (⌘S / Ctrl+S)`}
                  aria-label={t.save}
                  onClick={() => void saveArticle('manual')}
                  className={`flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-40 ${
                    isTouchWriting ? 'size-11' : 'size-8'
                  }`}
                >
                  <Save size={16} />
                </button>
              ) : null}
              {!collabReadOnly ? (
                <button
                  type="button"
                  disabled={articleLoading || saving || sharing}
                  title={t.shareArticle}
                  aria-label={t.shareArticle}
                  onClick={() => setShareConfirmOpen(true)}
                  className={`flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-40 ${
                    isTouchWriting ? 'size-11' : 'size-8'
                  }`}
                >
                  <Share2 size={16} />
                </button>
              ) : null}
              <button
                type="button"
                disabled={articleLoading}
                title={t.copyMarkdown}
                aria-label={t.copyMarkdown}
                onClick={() => void copyArticleMarkdown()}
                className={`flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-40 ${
                  isTouchWriting ? 'size-11' : 'size-8'
                }`}
              >
                <ClipboardCopy size={16} />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2 max-[1100px]:mr-auto max-[1100px]:items-center">
              <div className="grid gap-1 max-[1100px]:flex max-[1100px]:items-center max-[1100px]:gap-2">
                <span className="text-xs font-black uppercase tracking-[0.16em] text-slate-500 max-[1100px]:hidden">{t.articleActions}</span>
                <span className="min-h-4 text-xs font-semibold text-slate-500" aria-live="polite">
                  {saveStatusLabel}
                </span>
                {!articleLoading ? (
                  <span className="text-xs text-slate-500">
                    {t.wordCount(wordCount)} · {t.readingMinutes(readingMinutes)}
                  </span>
                ) : null}
              </div>
              {!viewport.isDesktop ? (
                <button
                  type="button"
                  data-slot="article-outline-drawer-trigger"
                  title={t.articleOutlineDrawer}
                  aria-label={t.articleOutlineDrawer}
                  aria-expanded={outlineDrawerOpen}
                  onClick={() => setOutlineDrawerOpen((prev) => !prev)}
                  className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)] transition-transform active:scale-95 hover:border-[color:var(--theme)] hover:text-[color:var(--theme)]"
                >
                  <ListTree size={18} />
                </button>
              ) : null}
            </div>
            {linkedBoardId ? (
              <Button
                type="button"
                variant="outline"
                className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:min-h-11"
                disabled={boardNavigationDisabled}
                onClick={() => void openBoard(linkedBoardId)}
              >
                <ExternalLink size={16} />
                {t.openLinkedBoard}
              </Button>
            ) : null}
            {!isCollabMode ? (
              <Button type="button" className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:min-h-11" disabled={collabReadOnly || articleLoading || saving || sharing} title={`${t.save} (⌘S / Ctrl+S)`} onClick={() => void saveArticle('manual')}>
                <Save size={16} />
                {articleLoading || saving ? t.loading : t.save}
              </Button>
            ) : null}
            {!collabReadOnly ? (
              <Button type="button" className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:min-h-11" variant="outline" disabled={articleLoading || saving || sharing} onClick={() => setShareConfirmOpen(true)}>
                <Share2 size={16} />
                {sharing ? t.sharingArticle : t.shareArticle}
              </Button>
            ) : null}
            {!collabReadOnly && <>
              <Button type="button" className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:min-h-11" variant="outline" disabled={toolbarDisabled} onClick={() => setResource('all')}>
                <Link2 size={16} />{t.insertReference}
              </Button>
            </>}
            <Button type="button" className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:min-h-11" variant="outline" disabled={articleLoading} title={t.copyMarkdown} aria-label={t.copyMarkdown} onClick={() => void copyArticleMarkdown()}>
              <ClipboardCopy size={16} />
              {t.copyMarkdown}
            </Button>
            <Button type="button" className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:min-h-11" variant="outline" disabled={articleLoading} title={t.downloadMarkdown} onClick={downloadArticleMarkdown}>
              <Download size={16} />
              {t.downloadMarkdown}
            </Button>
            <Button
              type="button"
              className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:min-h-11"
              variant={findReplaceOpen ? 'secondary' : 'outline'}
              disabled={articleLoading}
              title={`${t.articleFindReplace} (⌘H / Ctrl+H)`}
              onClick={() => setFindReplaceOpen((prev) => !prev)}
            >
              <Search size={16} />
              {t.articleFindReplace}
            </Button>
            <Button type="button" className="min-[1101px]:w-full min-[1101px]:justify-start max-[1100px]:hidden" variant="outline" disabled={articleLoading} onClick={toggleWidePage}>
              {widePage ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              {widePage ? t.articlePageWidthStandard : t.articlePageWidthWide}
            </Button>
          </>
        )}
        {publicArticleUrl ? (
          <div className="grid gap-2 max-[1100px]:col-span-3 max-[680px]:col-span-1">
            <span className="text-xs font-semibold text-slate-500">{t.publicLink}</span>
            <div className="grid grid-cols-[minmax(0,1fr)_36px] gap-2">
              <input className="min-w-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-2 text-xs text-slate-600 outline-none" readOnly value={publicArticleUrl} aria-label={t.publicLink} />
              <Button type="button" size="icon" variant="outline" aria-label={t.copyLink} title={t.copyLink} onClick={() => void copyPublicArticleUrl(publicArticleUrl).then((copied) => copied && onNotify?.(t.linkCopied, 'success'))}>
                <Copy size={15} />
              </Button>
            </div>
          </div>
        ) : null}
        </aside>
      )}

      {shareConfirmOpen ? (
        <div className="fixed inset-0 z-[140] grid place-items-center bg-slate-950/40 p-5" role="presentation" onMouseDown={() => !sharing && setShareConfirmOpen(false)}>
          <div className="grid w-[min(420px,100%)] gap-4 rounded-lg border border-slate-200 bg-white p-5 shadow-xl" role="dialog" aria-modal="true" aria-labelledby="share-article-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="grid gap-2">
              <div className="grid size-10 place-items-center rounded-full bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]">
                <Share2 size={18} />
              </div>
              <h2 id="share-article-title" className="text-lg font-black text-slate-950">{t.shareArticleConfirmTitle}</h2>
              <p className="text-sm leading-6 text-slate-600">{t.shareArticleConfirmDescription}</p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="outline" disabled={sharing} onClick={() => setShareConfirmOpen(false)}>
                {t.cancel}
              </Button>
              <Button type="button" disabled={sharing} onClick={() => void shareArticle()}>
                <Check size={16} />
                {sharing ? t.sharingArticle : t.confirmShareArticle}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {resource && <Suspense fallback={null}>
        <ResourcePanel key={currentArticleId} target={resource} host={{kind:'article',id:currentArticleId,title}} close={() => setResource(null)}
          readOnly={collabReadOnly || articleLoading || !!rewritePreview}
          insert={ref => {
            setResource(null);
            if (editor?.isEditable && !editor.isDestroyed && !collabReadOnly)
              editor.chain().focus().insertContent([{ type: 'resourceEmbed', attrs: ref }, { type: 'paragraph' }]).run();
          }}
        />
      </Suspense>}
    </section>
  );
}
