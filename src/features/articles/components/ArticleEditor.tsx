import { useProjectList } from '@/features/home/useProjectList';
import { LoadMore } from '@/features/home/components/LoadMore';
import { dismissLoadingToast } from '@/lib/notifications';
import { scheduleRevokeObjectUrl } from '@/features/board/pngExport';
import { useAppAuth } from '@/lib/appAuth';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import Color from '@tiptap/extension-color';
import { flushBoard, type ArticleCollaborationHandle } from '@/features/collaboration';
import {
  applyMinimalYTextDiff,
  shouldSeedCollabInitialDraft,
} from '../articleCollabHelpers';
import FontFamily from '@tiptap/extension-font-family';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import { Table } from '@tiptap/extension-table';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableRow } from '@tiptap/extension-table-row';
import { TextStyle } from '@tiptap/extension-text-style';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Check, CheckSquare, ChevronRight, ClipboardCopy, Code2, Columns2, Copy, Download, ExternalLink, FolderOpen, Heading1, Heading2, Heading3, ImagePlus, List as ListIcon, ListOrdered, ListTree, Maximize2, MessageSquare, Minimize2, Minus, Pilcrow, Plus, Quote, Save, Search, Share2, Sparkles, Table2, X } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Extension, type JSONContent } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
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
import { readAiErrorMessage } from '@/lib/apiErrors';
import { useAppContext } from '@/AppContext';
import type { ArticleDocument, BoardSummary } from '@/types';
import { emptyContent, createArticleId, extractEmbeddedBoardIds, looksLikeMarkdown, makeExcerpt, textToArticleBlocks } from '../articleContent';
import { extractArticleHeadings } from '../articleHeadings';
import { articleJsonToMarkdown } from '../articleMarkdown';
import { hasUnsavedChanges, isSaveShortcut, resolveSaveStatusLabel } from '../articleSaveState';
import { AUTOSAVE_DELAY_MS, closedSlashMenu, highlightColors, slashMenuMaxHeight, slashMenuWidth, textColors } from '../articleEditorConfig';
import type { SlashCommand, SlashMenuState } from '../articleEditorConfig';
import { BoardEmbedNode, CalloutNode, ColumnNode, ColumnsNode, EnhancedCodeBlockNode, TaskItemNode, TaskListNode, ToggleBlockNode } from '../articleEditorExtensions';
import { canApplyRewrite, countArticleWords, estimateReadingMinutes, mapRewriteRange } from '../articleStats';
import { filterSlashCommands, nextSlashIndex, slashMenuKeyAction } from '../slashCommands';
import type { ArticleLibraryProps } from '../types';
import { useDismiss } from '../useDismiss';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import { ArticleBlockHandle, resolveFocusedTopLevelBlockIndex, resolveTopLevelBlockAtIndex } from './ArticleBlockHandle';
import { ArticleBubbleMenu } from './ArticleBubbleMenu';
import { ArticleFindReplaceBar } from './ArticleFindReplaceBar';
import { ArticleLinkPopover, articleLinkPopoverWidth } from './ArticleLinkPopover';
import { ArticleOutlineDrawer, ArticleOutlinePanel } from './ArticleOutlinePanel';
import { ArticleRewritePreview, articleRewritePreviewMaxHeight, articleRewritePreviewWidth } from './ArticleRewritePreview';
import { ArticleEditorSkeleton } from './ArticleSkeletons';
import { ArticleTableToolbar } from './ArticleTableToolbar';
import {
  ArticleTouchKeyboardBar,
  computeKeyboardAvoidingCardStyle,
  shouldUseTouchArticleWriting,
} from './ArticleTouchKeyboardBar';

const articleEditorSurfaceClassName = [
  'min-h-[420px] text-base leading-7 text-slate-800 outline-none',
  '[&_h1]:mb-3 [&_h1]:mt-6 [&_h1]:text-3xl [&_h1]:font-black [&_h1]:text-slate-950',
  '[&_h2]:mb-3 [&_h2]:mt-6 [&_h2]:text-2xl [&_h2]:font-black [&_h2]:text-slate-950',
  '[&_h3]:mb-3 [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-black [&_h3]:text-slate-950',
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

const articleCommandItemClassName =
  'h-auto min-h-12 w-full items-start justify-start gap-2.5 whitespace-normal px-2 py-2 text-left leading-snug';

const articleCommandIconClassName = 'mt-0.5 shrink-0';
const articleCommandCopyClassName = 'grid min-w-0 flex-1 gap-0.5';
const articleCommandTitleClassName = 'block truncate text-sm font-semibold leading-5 text-slate-900';
const articleCommandDescriptionClassName = 'block truncate text-xs leading-4 text-slate-500';

function buildPublicArticleUrl(publicShareId: string) {
  return `${window.location.origin}/public/articles/${encodeURIComponent(publicShareId)}`;
}

const MarkdownPaste = Extension.create({
  name: 'markdownPaste',
  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        props: {
          handlePaste: (_view, event) => {
            // Rich-text clipboards (copied from web pages) keep the default
            // HTML paste path; only raw plain text gets the markdown parse.
            if (event.clipboardData?.getData('text/html')) return false;

            const text = event.clipboardData?.getData('text/plain') ?? '';
            if (!looksLikeMarkdown(text)) return false;

            event.preventDefault();
            editor.chain().focus().insertContent(textToArticleBlocks(text)).run();
            return true;
          },
        },
      }),
    ];
  },
});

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

export type ArticleEditorExtraProps = {
  compactMode?: boolean;
  phoneCompactHeader?: {
    articleId: string;
    options: readonly { articleId: string; title: string }[];
    onSelectArticle: (articleId: string) => void;
    onCreateArticle?: () => void;
    onOpenFullPage?: () => void;
  };
  boardId?: string;
  boardOwnerId?: string;
  shareToken?: string;
  initialDraft?: { title: string; content: JSONContent } | null;
  pendingAppendBlocks?: { id: string; blocks: JSONContent[] } | null;
  onConsumedAppendBlocks?: (id: string) => void;
  onSendSelectionToCanvas?: (blocks: JSONContent[], plainText: string) => void;
  onConvertSelectionToDiagram?: (plainText: string) => void;
  onArticleMetaChange?: (meta: { articleId: string; title: string; excerpt: string }) => void;
  collabHandle?: ArticleCollaborationHandle | null;
  collabReadOnly?: boolean;
  collabUser?: { name: string; color: string };
};

export function ArticleEditor({
  articleId,
  authEnabled,
  apiEndpoint,
  language,
  onNotify,
  t,
  onOpenBoard,
  onUsageLimitExceeded,
  compactMode = false,
  phoneCompactHeader,
  boardId,
  boardOwnerId,
  shareToken,
  initialDraft,
  pendingAppendBlocks,
  onConsumedAppendBlocks,
  onSendSelectionToCanvas,
  onConvertSelectionToDiagram,
  onArticleMetaChange,
  collabHandle = null,
  collabReadOnly = false,
  collabUser,
}: Pick<ArticleLibraryProps, 'articleId' | 'authEnabled' | 'apiEndpoint' | 'language' | 'onNotify' | 't' | 'onOpenBoard' | 'onUsageLimitExceeded'> & ArticleEditorExtraProps) {
  const { getToken, isSignedIn, orgId } = useAppAuth();
  const {
    workspaceId: globalWorkspaceId, projectId: globalProjectId, registerArticleImageInserter, rememberLocalSplitDraft,
  } = useAppContext();
  const viewport = useWorkspaceViewport();
  const isTouchWriting = shouldUseTouchArticleWriting(viewport);
  const [editorFocused, setEditorFocused] = useState(false);
  const [outlineDrawerOpen, setOutlineDrawerOpen] = useState(false);
  const isCollabMode = Boolean(collabHandle);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const seededDraftKeyRef = useRef<string | null>(null);
  const [collabHasUnsyncedEdits, setCollabHasUnsyncedEdits] = useState(() =>
    Boolean(collabHandle?.hasUnsyncedEdits()),
  );
  const getArticleToken = useCallback(
    () => (orgId && orgId !== 'default' ? getToken({ organizationId: orgId, skipCache: true }) : getToken()),
    [getToken, orgId],
  );
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const canSyncRemote = Boolean(endpoint && authEnabled && isSignedIn);
  const [currentArticleId, setCurrentArticleId] = useState(articleId || createArticleId());
  const [articleWorkspaceId, setArticleWorkspaceId] = useState(globalWorkspaceId);
  const [articleProjectId, setArticleProjectId] = useState(globalProjectId);
  const [title, setTitle] = useState(() => (collabHandle ? collabHandle.doc.getText('title').toString() : ''));

  // Sync workspace when global org changes (e.g. user switches or creates organization)
  useEffect(() => {
    setArticleWorkspaceId(globalWorkspaceId);
  }, [globalWorkspaceId]);
  const [articleLoading, setArticleLoading] = useState(
    isCollabMode ? Boolean(collabHandle && !collabHandle.isSynced()) : Boolean(articleId && canSyncRemote),
  );
  const [saving, setSaving] = useState(false);
  const [articleSaveStatus, setArticleSaveStatus] = useState('');
  const [articleChangeVersion, setArticleChangeVersion] = useState(0);
  const [publicArticleUrl, setPublicArticleUrl] = useState('');
  const [shareConfirmOpen, setShareConfirmOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [generatingContent, setGeneratingContent] = useState(false);
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [slashMenu, setSlashMenu] = useState<SlashMenuState>(closedSlashMenu);
  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [colorMenuOpen, setColorMenuOpen] = useState<'text' | 'highlight' | null>(null);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  // The ref keeps the key handler independent of when TipTap refreshes its options.
  const slashKeyHandlerRef = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const [linkPopover, setLinkPopover] = useState<{ url: string; hasLink: boolean; x: number; y: number } | null>(null);
  const [rewritePreview, setRewritePreview] = useState<{ original: string; text: string; x: number; y: number } | null>(null);
  // The range the pending AI rewrite targets, kept attached to its text across edits. Null when stale.
  const rewriteRangeRef = useRef<{ from: number; to: number } | null>(null);
  const rewritePreviewOpenRef = useRef(false);
  // Bumped whenever a pending rewrite must be abandoned (new request, article switch).
  const rewriteRequestRef = useRef(0);
  const boardPickerRef = useRef<HTMLDivElement>(null);
  const aiPromptRef = useRef<HTMLDivElement>(null);
  useDismiss(boardPickerOpen, () => setBoardPickerOpen(false), boardPickerRef);
  useDismiss(aiPromptOpen && !generatingContent, () => setAiPromptOpen(false), aiPromptRef);
  const articleChangeVersionRef = useRef(0);
  const lastSavedArticleVersionRef = useRef(0);
  const articleLoadingRef = useRef(
    isCollabMode ? Boolean(collabHandle && !collabHandle.isSynced()) : Boolean(articleId && canSyncRemote),
  );

  const markArticleDirty = useCallback(() => {
    if (articleLoadingRef.current) return;

    articleChangeVersionRef.current += 1;
    setArticleChangeVersion(articleChangeVersionRef.current);
  }, []);

  const markArticleClean = useCallback((version = articleChangeVersionRef.current) => {
    lastSavedArticleVersionRef.current = version;
  }, []);

  const editor = useEditor({
    // A lazy route can suspend before commit. Create TipTap only once mounted
    // so a discarded render cannot hand draft effects a destroyed editor.
    immediatelyRender: false,
    editable: !collabReadOnly,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        link: { openOnClick: false },
        ...(isCollabMode ? { undoRedo: false } : {}),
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
        placeholder: t.articlePlaceholder,
      }),
      MarkdownPaste,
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
    ],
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
            rewriteRangeRef.current = null;
            setRewritePreview(null);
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
    onFocus: () => {
      setEditorFocused(true);
    },
    onBlur: () => {
      setEditorFocused(false);
    },
  });

  // Capture once on unmount, including edits made inside the autosave delay.
  const preserveLocalDraft = useEffectEvent(() => {
    if (authEnabled || !boardId || boardOwnerId || shareToken || isCollabMode) return;
    if (!editor || editor.isDestroyed || (!title && editor.isEmpty && !initialDraft)) return;
    rememberLocalSplitDraft(boardId, currentArticleId, { title, content: editor.getJSON() });
  });
  useLayoutEffect(() => () => preserveLocalDraft(), []);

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

  const openSlashMenuFromToolbar = () => {
    if (!editor) return;
    if (slashMenu.open) {
      setSlashMenu(closedSlashMenu);
      return;
    }
    const { from } = editor.state.selection;
    let nextX = 12;
    let nextY = 80;
    try {
      const coords = editor.view.coordsAtPos(from);
      const margin = 12;
      nextX = Math.min(Math.max(coords.left, margin), window.innerWidth - slashMenuWidth - margin);
      const opensUp = coords.bottom + margin + slashMenuMaxHeight > window.innerHeight;
      nextY = opensUp
        ? Math.max(margin, coords.top - slashMenuMaxHeight - 8)
        : Math.min(coords.bottom + 8, window.innerHeight - margin);
    } catch {
      // Fallback to default coordinates
    }
    setSlashMenu({
      open: true,
      from,
      query: '',
      x: nextX,
      y: nextY,
    });
  };

  const runSlashCommand = (command: SlashCommand) => {
    if (!editor || !slashMenu.open) return;

    const to = editor.state.selection.from;
    let chain = editor.chain().focus();
    if (slashMenu.from < to) {
      chain = chain.deleteRange({ from: slashMenu.from, to });
    }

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
    if (command === 'task') {
      chain = chain.insertContent({
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph' }],
          },
        ],
      });
    }
    if (command === 'toggle') {
      chain = chain.insertContent({
        type: 'toggleBlock',
        attrs: { summary: '', open: true },
        content: [{ type: 'paragraph' }],
      });
    }
    if (command === 'columns') {
      chain = chain.insertContent({
        type: 'columns',
        content: [
          { type: 'column', content: [{ type: 'paragraph' }] },
          { type: 'column', content: [{ type: 'paragraph' }] },
        ],
      });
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
        attrs: { emoji: '💡', tone: 'info' },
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
    { id: 'task', label: t.commandTaskList, description: t.commandTaskListDescription, icon: CheckSquare },
    { id: 'toggle', label: t.commandToggleBlock, description: t.commandToggleBlockDescription, icon: ChevronRight },
    { id: 'columns', label: t.commandColumns, description: t.commandColumnsDescription, icon: Columns2 },
    { id: 'quote', label: t.commandQuote, description: t.commandQuoteDescription, icon: Quote },
    { id: 'code', label: t.commandCode, description: t.commandCodeDescription, icon: Code2 },
    { id: 'divider', label: t.commandDivider, description: t.commandDividerDescription, icon: Minus },
    { id: 'callout', label: t.commandCallout, description: t.commandCalloutDescription, icon: MessageSquare },
    { id: 'image', label: t.commandImage, description: t.commandImageDescription, icon: ImagePlus },
    { id: 'table', label: t.commandTable, description: t.commandTableDescription, icon: Table2 },
    { id: 'board', label: t.commandBoard, description: t.commandBoardDescription, icon: FolderOpen },
  ];

  const visibleSlashCommands = filterSlashCommands(slashCommands, slashMenu.query);
  const activeSlashIndex = Math.min(slashActiveIndex, Math.max(visibleSlashCommands.length - 1, 0));

  slashKeyHandlerRef.current = (event) => {
    if (!slashMenu.open) return false;
    const action = slashMenuKeyAction(event);
    if (!action) return false;
    if (action === 'run') {
      const command = visibleSlashCommands[activeSlashIndex];
      // With no match, let Enter insert a normal line break.
      if (!command) return false;
      event.preventDefault();
      runSlashCommand(command.id);
      return true;
    }
    event.preventDefault();
    setSlashActiveIndex(nextSlashIndex(activeSlashIndex, action === 'next' ? 1 : -1, visibleSlashCommands.length));
    return true;
  };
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

  const generateContent = async () => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase, 'error');
      return;
    }

    const instruction = aiInstruction.trim();
    if (!instruction) {
      onNotify?.(t.aiInstructionRequired, 'warning');
      return;
    }

    setGeneratingContent(true);
    onNotify?.(t.generatingContent, 'loading');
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
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Failed to generate content', t, onUsageLimitExceeded);
        throw new Error(errMsg);
      }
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
      onNotify?.(t.contentGenerated, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : t.contentGenerateFailed, 'error');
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

  const loadArticle = async (nextArticleId: string, signal: AbortSignal) => {
    if ((!canSyncRemote && !shareToken) || !endpoint || !editor) {
      articleLoadingRef.current = false;
      setArticleLoading(false);
      return;
    }

    setArticleLoading(true);
    setArticleSaveStatus('');
    articleLoadingRef.current = true;
    try {
      const token = isSignedIn ? await getArticleToken() : null;
      const params = new URLSearchParams();
      if (boardId) params.set('boardId', boardId);
      if (boardOwnerId) params.set('owner', boardOwnerId);
      if (shareToken) params.set('share', shareToken);
      const query = params.toString() ? `?${params.toString()}` : '';
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (shareToken) headers['X-Share-Token'] = shareToken;
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(nextArticleId)}${query}`, {
        headers, signal,
      });
      if (signal.aborted || editor.isDestroyed) return;
      if (response.status === 404) {
        setCurrentArticleId(nextArticleId);
        setArticleWorkspaceId(globalWorkspaceId);
        setArticleProjectId(globalProjectId);
        setTitle('');
        setPublicArticleUrl('');
        editor.commands.setContent(emptyContent, { emitUpdate: false });
        markArticleClean();
        return;
      }
      if (!response.ok) throw new Error('Failed to load article');

      const data = (await response.json()) as { article?: ArticleDocument };
      if (signal.aborted || editor.isDestroyed) return;
      if (!data.article) throw new Error('Missing article');

      setCurrentArticleId(data.article.articleId);
      setArticleWorkspaceId(data.article.workspaceId || 'default');
      setArticleProjectId(data.article.projectId || 'default');
      setTitle(data.article.title);
      setPublicArticleUrl(data.article.publicShareId ? buildPublicArticleUrl(data.article.publicShareId) : '');
      editor.commands.setContent(data.article.content as JSONContent, { emitUpdate: false });
      markArticleClean();
    } catch {
      if (signal.aborted || editor.isDestroyed) return;
      setCurrentArticleId(nextArticleId);
      setTitle('');
      setPublicArticleUrl('');
      editor.commands.setContent(emptyContent, { emitUpdate: false });
      markArticleClean();
      onNotify?.(t.articleLoadFailed, 'error');
    } finally {
      if (!signal.aborted) {
        articleLoadingRef.current = false;
        setArticleLoading(false);
      }
    }
  };

  const saveArticle = useCallback(async (mode: 'manual' | 'auto' | 'share' = 'manual') => {
    // In real-time collaboration mode, Y.Doc over WS is authoritative — NEVER call legacy REST PUT /articles/:id!
    if (isCollabMode && collabHandle) {
      if (collabReadOnly) {
        return false;
      }
      if (endpoint && boardId) {
        const safeCallerWorkspaceId =
          isSignedIn && orgId ? orgId : articleWorkspaceId === 'default' ? 'default' : undefined;
        try {
          await flushBoard(
            { apiEndpoint: endpoint, getToken: getArticleToken },
            boardId,
            {
              workspaceId: safeCallerWorkspaceId,
              boardOwnerId,
              shareToken,
            },
          );
        } catch (error) {
          const status =
            error && typeof error === 'object' && 'status' in error
              ? (error as { status?: number }).status
              : undefined;
          if (status !== 404) {
            setArticleSaveStatus(t.articleSaveFailed);
            onNotify?.(t.articleSaveFailed, 'error');
            return false;
          }
        }
      }
      lastSavedArticleVersionRef.current = articleChangeVersionRef.current;
      if (editor) {
        onArticleMetaChange?.({
          articleId: currentArticleId,
          title: title.trim() || t.untitledArticle,
          excerpt: makeExcerpt(editor.getText()),
        });
      }
      if (mode === 'manual') {
        setArticleSaveStatus(t.saved);
        onNotify?.(t.saved, 'success');
      }
      return true;
    }

    if (!canSyncRemote || !endpoint || !editor) {
      if (mode === 'auto') {
        if (editor) {
          lastSavedArticleVersionRef.current = articleChangeVersionRef.current;
          onArticleMetaChange?.({
            articleId: currentArticleId,
            title: title.trim() || t.untitledArticle,
            excerpt: makeExcerpt(editor.getText()),
          });
        }
        return false;
      }
      onNotify?.(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
      return false;
    }

    const saveVersion = articleChangeVersionRef.current;
    setSaving(true);
    setArticleSaveStatus(mode === 'auto' ? t.autosaving : t.saving);
    try {
      const token = isSignedIn ? await getArticleToken() : null;
      const content = editor.getJSON();
      const embeddedBoardIds = extractEmbeddedBoardIds(content);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (shareToken) headers['X-Share-Token'] = shareToken;
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(currentArticleId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ...(boardId ? { boardId } : {}),
          ...(boardOwnerId ? { boardOwnerId } : {}),
          ...(shareToken ? { shareToken } : {}),
          article: {
            title: title.trim() || t.untitledArticle,
            excerpt: makeExcerpt(editor.getText()),
            content,
            html: editor.getHTML(),
            boardId: boardId ?? embeddedBoardIds[0],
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
      onArticleMetaChange?.({
        articleId: currentArticleId,
        title: title.trim() || t.untitledArticle,
        excerpt: makeExcerpt(editor.getText()),
      });
      if (mode === 'manual') onNotify?.(t.saved, 'success');
      return true;
    } catch {
      setArticleSaveStatus(t.articleSaveFailed);
      onNotify?.(t.articleSaveFailed, 'error');
      return false;
    } finally {
      setSaving(false);
    }
  }, [
    articleProjectId,
    articleWorkspaceId,
    authEnabled,
    boardId,
    boardOwnerId,
    canSyncRemote,
    collabHandle,
    collabReadOnly,
    currentArticleId,
    editor,
    endpoint,
    getArticleToken,
    isCollabMode,
    onArticleMetaChange,
    onNotify,
    shareToken,
    t.articleSaveFailed,
    t.authSetupRequired,
    t.autosaved,
    t.autosaving,
    t.noDatabase,
    t.saved,
    t.saving,
    t.untitledArticle,
    title,
  ]);

  const copyPublicArticleUrl = useCallback(async (url: string) => {
    if (!url) return false;
    if (!navigator.clipboard) return false;

    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      return false;
    }
  }, []);

  const copyArticleMarkdown = useCallback(async () => {
    if (!editor || !navigator.clipboard) {
      onNotify?.(t.markdownCopyFailed, 'error');
      return;
    }

    try {
      await navigator.clipboard.writeText(articleJsonToMarkdown(editor.getJSON()));
      onNotify?.(t.markdownCopied, 'success');
    } catch {
      onNotify?.(t.markdownCopyFailed, 'error');
    }
  }, [editor, onNotify, t.markdownCopied, t.markdownCopyFailed]);

  const shareArticle = useCallback(async () => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase, 'error');
      return;
    }

    setSharing(true);
    setArticleSaveStatus(t.sharingArticle);
    try {
      const saved = await saveArticle('share');
      if (!saved) return;

      const token = await getArticleToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (shareToken) headers['X-Share-Token'] = shareToken;
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(currentArticleId)}/share`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          workspaceId: articleWorkspaceId,
          projectId: articleProjectId,
          ...(boardId ? { boardId } : {}),
          ...(boardOwnerId ? { boardOwnerId } : {}),
          ...(shareToken ? { shareToken } : {}),
        }),
      });
      if (!response.ok) throw new Error('Failed to share article');

      const data = (await response.json()) as { publicShareId?: string; publicPath?: string };
      if (!data.publicShareId) throw new Error('Missing public share id');

      const nextUrl = data.publicPath ? `${window.location.origin}${data.publicPath}` : buildPublicArticleUrl(data.publicShareId);
      setPublicArticleUrl(nextUrl);
      setArticleSaveStatus(t.articleShared);
      setShareConfirmOpen(false);

      const copied = await copyPublicArticleUrl(nextUrl);
      onNotify?.(copied ? t.linkCopied : t.articleShared, 'success');
    } catch {
      setArticleSaveStatus(t.articleShareFailed);
      onNotify?.(t.articleShareFailed, 'error');
    } finally {
      setSharing(false);
    }
  }, [
    articleProjectId,
    articleWorkspaceId,
    boardId,
    boardOwnerId,
    copyPublicArticleUrl,
    currentArticleId,
    editor,
    endpoint,
    getArticleToken,
    onNotify,
    saveArticle,
    shareToken,
    t.articleShareFailed,
    t.articleShared,
    t.linkCopied,
    t.noDatabase,
    t.sharingArticle,
  ]);

  const readRangeText = (from: number, to: number) => {
    if (!editor || to > editor.state.doc.content.size) return '';
    return editor.state.doc.textBetween(from, to, '\n');
  };

  const optimizeSelection = async (explicitRange?: { from: number; to: number }) => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase, 'error');
      return;
    }

    let from = explicitRange?.from ?? editor.state.selection.from;
    let to = explicitRange?.to ?? editor.state.selection.to;
    let selectedText = editor.state.doc.textBetween(from, to, '\n').trim();

    // In touch writing mode, allow rewriting the focused paragraph block with zero manual drag-selection
    if ((!selectedText || from === to) && !explicitRange && isTouchWriting) {
      const blockIdx = resolveFocusedTopLevelBlockIndex(editor);
      const blockRange = blockIdx >= 0 ? resolveTopLevelBlockAtIndex(editor, blockIdx) : null;
      if (blockRange && blockRange.nodeSize >= 2) {
        const blockFrom = blockRange.pos + 1;
        const blockTo = blockRange.pos + blockRange.nodeSize - 1;
        const blockText = editor.state.doc.textBetween(blockFrom, blockTo, '\n').trim();
        if (blockText) {
          from = blockFrom;
          to = blockTo;
          selectedText = blockText;
        }
      }
    }

    if (from >= to || !selectedText) {
      onNotify?.(t.noTextSelection, 'warning');
      return;
    }

    const requestId = ++rewriteRequestRef.current;
    rewriteRangeRef.current = { from, to };
    setRewritePreview(null);
    setOptimizing(true);
    onNotify?.(t.optimizingText, 'loading');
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
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Failed to optimize selected text', t, onUsageLimitExceeded);
        throw new Error(errMsg);
      }

      const data = (await response.json()) as { text?: string };
      if (!data.text) throw new Error('Missing optimized text');

      // The article changed while the request was running: drop the result.
      if (requestId !== rewriteRequestRef.current) {
        dismissLoadingToast();
        return;
      }
      // The user may have edited the document while the request was running.
      const range = rewriteRangeRef.current;
      if (!range || !canApplyRewrite(readRangeText(range.from, range.to), selectedText)) throw new Error(t.rewriteSelectionChanged);
      const { from: rangeFrom, to: rangeTo } = range;

      const start = editor.view.coordsAtPos(rangeFrom);
      const end = editor.view.coordsAtPos(rangeTo);
      const margin = 12;
      const opensUp = end.bottom + 8 + articleRewritePreviewMaxHeight > window.innerHeight;
      setRewritePreview({
        original: selectedText,
        text: data.text,
        x: Math.min(Math.max(start.left, margin), window.innerWidth - articleRewritePreviewWidth - margin),
        y: opensUp ? Math.max(margin, start.top - articleRewritePreviewMaxHeight - 8) : end.bottom + 8,
      });
      onNotify?.(t.rewriteReady, 'success');
    } catch (err) {
      if (requestId !== rewriteRequestRef.current) dismissLoadingToast();
      else onNotify?.(err instanceof Error ? err.message : t.textOptimizeFailed, 'error');
    } finally {
      setOptimizing(false);
    }
  };

  const handleAiRewriteBlock = (blockIndex: number) => {
    if (!editor) return;
    const blockRange = resolveTopLevelBlockAtIndex(editor, blockIndex);
    if (!blockRange || blockRange.nodeSize < 2) return;
    void optimizeSelection({
      from: blockRange.pos + 1,
      to: blockRange.pos + blockRange.nodeSize - 1,
    });
  };

  const acceptRewrite = () => {
    if (!editor || !rewritePreview) return;

    const { original, text } = rewritePreview;
    const range = rewriteRangeRef.current;
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    if (!range || !canApplyRewrite(readRangeText(range.from, range.to), original)) {
      onNotify?.(t.rewriteSelectionChanged, 'warning');
      return;
    }
    editor.chain().focus().insertContentAt(range, text.includes('\n') ? textToArticleBlocks(text) : { type: 'text', text }).run();
    onNotify?.(t.textOptimized, 'success');
  };

  const insertRewriteBelow = () => {
    if (!editor || !rewritePreview) return;
    const { text } = rewritePreview;
    const range = rewriteRangeRef.current;
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    const insertPos = range ? Math.min(range.to + 1, editor.state.doc.content.size) : editor.state.doc.content.size;
    editor
      .chain()
      .focus()
      .insertContentAt(
        insertPos,
        text.includes('\n')
          ? textToArticleBlocks(text)
          : { type: 'paragraph', content: [{ type: 'text', text }] },
      )
      .run();
    onNotify?.(t.textOptimized, 'success');
  };

  const regenerateRewrite = () => {
    const range = rewriteRangeRef.current;
    if (!range) return;
    void optimizeSelection(range);
  };

  const discardRewrite = () => {
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    editor?.commands.focus();
  };

  const dismissTouchKeyboard = () => {
    setSlashMenu(closedSlashMenu);
    setLinkPopover(null);
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    editor?.commands.blur();
    setEditorFocused(false);
  };

  useEffect(() => {
    setSlashActiveIndex(0);
  }, [slashMenu.open, slashMenu.query]);

  useEffect(() => {
    slashMenuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeSlashIndex, slashMenu.open]);

  useEffect(() => {
    rewritePreviewOpenRef.current = rewritePreview !== null;
  }, [rewritePreview]);

  useEffect(() => {
    articleLoadingRef.current = articleLoading;
  }, [articleLoading]);

  useEffect(() => {
    if (!editor) return;
    const followEdits = ({ transaction }: { transaction: { docChanged: boolean; mapping: { map: (pos: number, assoc?: number) => number } } }) => {
      const range = rewriteRangeRef.current;
      if (!range || !transaction.docChanged) return;
      rewriteRangeRef.current = mapRewriteRange(range, (pos, assoc) => transaction.mapping.map(pos, assoc));
    };
    editor.on('transaction', followEdits);
    return () => {
      editor.off('transaction', followEdits);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!collabReadOnly);
  }, [collabReadOnly, editor]);

  useEffect(() => {
    if (!editor || !isCollabMode || !collabUser) return;
    editor.commands.updateUser(collabUser);
  }, [collabUser?.color, collabUser?.name, editor, isCollabMode]);

  useEffect(() => {
    if (!collabHandle) {
      setCollabHasUnsyncedEdits(false);
      return undefined;
    }
    let cancelled = false;
    const yTitle = collabHandle.doc.getText('title');

    const syncTitleFromYjs = () => {
      setTitle(yTitle.toString());
    };
    syncTitleFromYjs();
    yTitle.observe(syncTitleFromYjs);

    setCollabHasUnsyncedEdits(collabHandle.hasUnsyncedEdits());
    const unsubSyncState = collabHandle.onSyncStateChange((unsynced) => {
      setCollabHasUnsyncedEdits(unsynced);
      if (!unsynced) {
        markArticleClean();
      }
    });

    if (collabHandle.isSynced()) {
      articleLoadingRef.current = false;
      setArticleLoading(false);
      markArticleClean();
    } else {
      articleLoadingRef.current = true;
      setArticleLoading(true);
      void collabHandle.synced.then(() => {
        if (cancelled) return;
        syncTitleFromYjs();
        articleLoadingRef.current = false;
        setArticleLoading(false);
        markArticleClean();
      });
    }

    return () => {
      cancelled = true;
      yTitle.unobserve(syncTitleFromYjs);
      unsubSyncState();
    };
  }, [collabHandle, markArticleClean]);

  useEffect(() => {
    // A pending rewrite belongs to the previous document.
    rewriteRequestRef.current += 1;
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    if (isCollabMode) {
      setCurrentArticleId(articleId || createArticleId());
      return;
    }
    if (articleId && (canSyncRemote || Boolean(shareToken)) && editor) {
      const request = new AbortController();
      void loadArticle(articleId, request.signal);
      return () => request.abort();
    } else if (editor) {
      articleLoadingRef.current = true;
      setArticleLoading(false);
      setArticleSaveStatus('');
      setCurrentArticleId(articleId || createArticleId());
      setPublicArticleUrl('');
      if (initialDraft) {
        setTitle(initialDraft.title);
        editor.commands.setContent(initialDraft.content, { emitUpdate: false });
        articleChangeVersionRef.current += 1;
        setArticleChangeVersion(articleChangeVersionRef.current);
      } else {
        setTitle('');
        editor.commands.setContent(emptyContent, { emitUpdate: false });
      }
      markArticleClean();
      articleLoadingRef.current = false;
    }
  }, [articleId, boardId, boardOwnerId, canSyncRemote, editor, isCollabMode, shareToken]);

  const toolbarDisabled = !editor || collabReadOnly || articleLoading || saving || sharing || optimizing || generatingContent || rewritePreview !== null;

  const dirty = isCollabMode
    ? collabHasUnsyncedEdits
    : hasUnsavedChanges(articleChangeVersion, lastSavedArticleVersionRef.current);
  const saveStatusLabel = resolveSaveStatusLabel({
    dirty,
    saving,
    status: articleSaveStatus,
    unsavedLabel: t.unsavedChanges,
    failedLabel: t.articleSaveFailed,
  });
  // articleChangeVersion bumps on every edit; loading toggles and currentArticleId changes when content is replaced without an update event.
  const wordCount = useMemo(
    () => (editor && !articleLoading ? countArticleWords(editor.getText()) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [articleChangeVersion, articleLoading, currentArticleId, editor],
  );

  const saveShortcutRef = useRef<() => void>(() => undefined);
  saveShortcutRef.current = () => {
    if (articleLoading || saving || sharing) return;
    void saveArticle('manual');
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      // Stop the browser's "Save page as" dialog even while a save is running.
      event.preventDefault();
      saveShortcutRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!dirty && !saving) return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty, saving]);

  useEffect(() => {
    const titleInput = titleInputRef.current;
    if (!titleInput || articleLoading) return;

    titleInput.style.height = 'auto';
    titleInput.style.height = `${titleInput.scrollHeight}px`;
  }, [articleLoading, title]);

  useEffect(() => {
    if (isCollabMode) return undefined;
    if (!editor || articleLoading || optimizing || generatingContent) return undefined;
    if (articleChangeVersion <= lastSavedArticleVersionRef.current) return undefined;

    const timer = window.setTimeout(() => {
      void saveArticle('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [articleChangeVersion, articleLoading, editor, generatingContent, isCollabMode, optimizing, saveArticle]);

  useEffect(() => {
    if (!editor || articleLoading || !initialDraft || collabReadOnly) return;
    const draftKey = `${currentArticleId}:${initialDraft.title}`;
    if (isCollabMode && collabHandle) {
      const yTitle = collabHandle.doc.getText('title');
      if (
        shouldSeedCollabInitialDraft({
          hasInitialDraft: true,
          readOnly: collabReadOnly,
          articleLoading,
          alreadySeededKey: seededDraftKeyRef.current,
          draftKey,
          yTitleLength: yTitle.length,
          editorIsEmpty: editor.isEmpty,
        })
      ) {
        seededDraftKeyRef.current = draftKey;
        applyMinimalYTextDiff(yTitle, initialDraft.title);
        setTitle(initialDraft.title);
        editor.commands.setContent(initialDraft.content);
        markArticleClean();
      }
      return;
    }
    if (!title && editor.isEmpty) {
      setTitle(initialDraft.title);
      editor.commands.setContent(initialDraft.content);
      markArticleDirty();
    }
  }, [
    articleLoading,
    collabHandle,
    collabReadOnly,
    currentArticleId,
    editor,
    initialDraft,
    isCollabMode,
    markArticleClean,
    markArticleDirty,
    title,
  ]);

  useEffect(() => {
    if (!editor || articleLoading || !pendingAppendBlocks) return;
    if (pendingAppendBlocks.blocks.length > 0) {
      if (editor.isEmpty) {
        editor.commands.setContent({ type: 'doc', content: pendingAppendBlocks.blocks });
      } else {
        editor.commands.insertContentAt(editor.state.doc.content.size, pendingAppendBlocks.blocks);
      }
      markArticleDirty();
    }
    onConsumedAppendBlocks?.(pendingAppendBlocks.id);
  }, [articleLoading, editor, markArticleDirty, onConsumedAppendBlocks, pendingAppendBlocks]);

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

  const isPhoneCompactArticle = compactMode && viewport.isPhone;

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
            ? 'w-full bg-[color:var(--surface)] px-4 pb-5 pt-3'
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
              : `relative ${isTouchWriting ? 'pl-9' : compactMode ? '' : 'min-[681px]:pl-12'}`
          }
        >
          {isPhoneCompactArticle && !articleLoading ? (
            <div
              data-slot="phone-article-meta"
              className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[color:var(--muted-soft)]"
            >
              <span className="inline-block size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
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
            className="mb-6 w-full resize-none border-0 bg-transparent p-0 text-3xl font-black leading-[1.08] text-slate-950 shadow-none outline-none focus-visible:ring-0 md:text-5xl max-[680px]:text-3xl dark:text-slate-50"
            value={title}
            rows={1}
            readOnly={collabReadOnly}
            aria-label={t.articleTitle}
            placeholder={t.untitledArticle}
            onChange={(event) => {
              if (collabReadOnly) return;
              const nextTitle = event.target.value;
              setTitle(nextTitle);
              if (collabHandle) {
                const yTitle = collabHandle.doc.getText('title');
                applyMinimalYTextDiff(yTitle, nextTitle);
              }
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
          {editor && (!compactMode || isTouchWriting) && !articleLoading ? (
            <ArticleBlockHandle
              editor={editor}
              surfaceWrapperRef={surfaceWrapperRef}
              disabled={toolbarDisabled}
              onAiRewriteBlock={handleAiRewriteBlock}
              t={t}
            />
          ) : null}
          {editor ? <EditorContent editor={editor} /> : null}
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
          className="order-first flex h-12 w-full shrink-0 flex-nowrap items-center gap-1.5 border-b border-[color:var(--line)] bg-[color:var(--surface)] px-2"
          aria-label={t.articleActions}
        >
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
            <div className="flex min-w-0 flex-1 items-center gap-2 px-1 text-xs font-semibold text-[color:var(--muted-soft)]">
              <span className="inline-block size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
              <span className="truncate">
                {saveStatusLabel ? `${saveStatusLabel} · ` : ''}
                {!articleLoading ? `${t.wordCount(wordCount)} · ${t.readingMinutes(readingMinutes)}` : t.loading}
              </span>
            </div>
          )}

          {phoneCompactHeader?.onCreateArticle ? (
            <button
              type="button"
              data-slot="phone-article-new-button"
              title={t.newArticle}
              aria-label={t.newArticle}
              onClick={phoneCompactHeader.onCreateArticle}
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
                title={t.shareArticle}
                aria-label={t.shareArticle}
                className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)] disabled:opacity-40"
              >
                <Share2 size={17} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="min-w-48 p-1.5">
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
              : 'sticky top-6 z-[20] grid w-48 grid-cols-1 gap-3 rounded-lg glass-subtle p-3 max-[1100px]:static max-[1100px]:order-first max-[1100px]:mx-auto max-[1100px]:w-[min(860px,100%)] max-[1100px]:grid-cols-[auto_auto_minmax(0,1fr)] max-[680px]:grid-cols-1'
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
            <div className="flex items-start justify-between gap-2 max-[1100px]:col-span-3 max-[680px]:col-span-1">
              <div className="grid gap-1">
                <span className="text-xs font-black uppercase tracking-[0.16em] text-slate-500">{t.articleActions}</span>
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
            {!isCollabMode ? (
              <Button type="button" className="w-full justify-start" disabled={collabReadOnly || articleLoading || saving || sharing} title={`${t.save} (⌘S / Ctrl+S)`} onClick={() => void saveArticle('manual')}>
                <Save size={16} />
                {articleLoading || saving ? t.loading : t.save}
              </Button>
            ) : null}
            {!collabReadOnly ? (
              <Button type="button" className="w-full justify-start" variant="outline" disabled={articleLoading || saving || sharing} onClick={() => setShareConfirmOpen(true)}>
                <Share2 size={16} />
                {sharing ? t.sharingArticle : t.shareArticle}
              </Button>
            ) : null}
            <Button type="button" className="w-full justify-start" variant="outline" disabled={articleLoading} title={t.copyMarkdown} aria-label={t.copyMarkdown} onClick={() => void copyArticleMarkdown()}>
              <ClipboardCopy size={16} />
              {t.copyMarkdown}
            </Button>
            <Button type="button" className="w-full justify-start" variant="outline" disabled={articleLoading} title={t.downloadMarkdown} onClick={downloadArticleMarkdown}>
              <Download size={16} />
              {t.downloadMarkdown}
            </Button>
            <Button
              type="button"
              className="w-full justify-start"
              variant={findReplaceOpen ? 'secondary' : 'outline'}
              disabled={articleLoading}
              title={`${t.articleFindReplace} (⌘H / Ctrl+H)`}
              onClick={() => setFindReplaceOpen((prev) => !prev)}
            >
              <Search size={16} />
              {t.articleFindReplace}
            </Button>
            <Button type="button" className="w-full justify-start" variant="outline" disabled={articleLoading} onClick={toggleWidePage}>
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
    </section>
  );
}
