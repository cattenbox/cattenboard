import type { JSONContent } from '@tiptap/core';
import { ExternalLink, FileDiff, FilePlus2, GripVertical, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ArticleDiffView } from '@/features/articles/components/ArticleDiffView';
import { ArticleEditorSkeleton } from '@/features/articles/components/ArticleSkeletons';
import { createArticleId } from '@/features/articles/articleContent';
import type {
  ArticleCollaborationHandle,
  BunWebSocketProvider,
} from '@/features/collaboration';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import type { ToastKind } from '@/lib/notifications';
import type { Language } from '@/types';
import type { ArticleDraftDiffEntry } from '@/types/drafts';

const ArticleEditor = lazy(() =>
  import('@/features/articles/components/ArticleEditor').then((mod) => ({ default: mod.ArticleEditor })),
);

export type ReferencedArticleOption = {
  articleId: string;
  title: string;
};

export type BoardArticleSplitPaneProps = {
  articleId: string;
  boardId?: string;
  boardOwnerId?: string;
  shareToken?: string;
  referencedArticles: readonly ReferencedArticleOption[];
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  width: number;
  onWidthChange: (width: number) => void;
  initialDraft?: { title: string; content: JSONContent } | null;
  pendingAppendBlocks?: { id: string; blocks: JSONContent[] } | null;
  onConsumedAppendBlocks?: (id: string) => void;
  onSelectArticle: (articleId: string) => void;
  onOpenFullPage: (articleId: string) => void;
  onClose: () => void;
  onNotify: (message: string, kind?: ToastKind) => void;
  onOpenBoard: (boardId: string) => void;
  onUsageLimitExceeded: () => void;
  onSendSelectionToCanvas: (blocks: JSONContent[], plainText: string) => void;
  onConvertSelectionToDiagram: (plainText: string) => void;
  onArticleMetaChange: (meta: { articleId: string; title: string; excerpt: string }) => void;
  collabProvider?: BunWebSocketProvider | null;
  collabReadOnly?: boolean;
  collabUser?: { name: string; color: string };
  /** Render fullscreen inside Slot 3 on compact viewports (<1024px) instead of fixed right split-pane. */
  fullscreenInCompact?: boolean;
  /** Optional top offset override (e.g. Pad Landscape clearing the 52px Topbar + 36px DraftReviewBanner). */
  topOffsetPx?: number;
  activeArticleDiff?: {
    entry: ArticleDraftDiffEntry;
    accepted: boolean;
    canToggle?: boolean;
    onToggleAccepted?: () => void;
    onCloseDiff: () => void;
  } | null;
};

const MIN_WIDTH = 380;
const MAX_WIDTH = 680;

const docKeyMap = new WeakMap<object, number>();
let nextDocKeyId = 1;
function getDocInstanceKey(doc: object | undefined): string {
  if (!doc) return 'local';
  let id = docKeyMap.get(doc);
  if (!id) {
    id = nextDocKeyId++;
    docKeyMap.set(doc, id);
  }
  return `doc-${id}`;
}

export function BoardArticleSplitPane({
  articleId,
  boardId,
  boardOwnerId,
  shareToken,
  referencedArticles,
  authEnabled,
  apiEndpoint,
  language,
  t,
  width,
  onWidthChange,
  initialDraft,
  pendingAppendBlocks,
  onConsumedAppendBlocks,
  onSelectArticle,
  onOpenFullPage,
  onClose,
  onNotify,
  onOpenBoard,
  onUsageLimitExceeded,
  onSendSelectionToCanvas,
  onConvertSelectionToDiagram,
  onArticleMetaChange,
  collabProvider = null,
  collabReadOnly = false,
  collabUser,
  fullscreenInCompact = false,
  topOffsetPx,
  activeArticleDiff = null,
}: BoardArticleSplitPaneProps) {
  const viewport = useWorkspaceViewport();
  const touchTargets = viewport.isTouch || viewport.isCompactWorkspace;
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [collabHandle, setCollabHandle] = useState<ArticleCollaborationHandle | null>(null);

  useEffect(() => {
    if (!collabProvider || !articleId) {
      setCollabHandle(null);
      return undefined;
    }
    const handle = collabProvider.subscribeArticle(articleId);
    setCollabHandle(handle);
    return () => {
      handle.unsubscribe();
      setCollabHandle((current) => (current === handle ? null : current));
    };
  }, [articleId, collabProvider]);

  useEffect(() => {
    if (!dragging) return undefined;
    const onMove = (e: PointerEvent) => {
      if (!dragStartRef.current) return;
      const delta = dragStartRef.current.startX - e.clientX;
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, dragStartRef.current.startWidth + delta));
      onWidthChange(next);
    };
    const onUp = () => {
      setDragging(false);
      dragStartRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragging, onWidthChange]);

  const options = referencedArticles.some((item) => item.articleId === articleId)
    ? referencedArticles
    : [{ articleId, title: initialDraft?.title || t.untitledArticle }, ...referencedArticles];

  const awaitingCollabHandle = Boolean(collabProvider && articleId && collabHandle?.articleId !== articleId);
  const usePhoneCompactHeader = fullscreenInCompact && viewport.isPhone && !activeArticleDiff;

  return (
    <aside
      aria-label={t.splitArticlePane}
      data-slot="board-article-split-pane"
      style={
        fullscreenInCompact
          ? undefined
          : {
              width: `${width}px`,
              ...(topOffsetPx !== undefined ? { top: `${topOffsetPx}px` } : {}),
            }
      }
      className={
        fullscreenInCompact
          ? 'relative z-[50] flex h-full w-full flex-col overflow-hidden bg-[color:var(--surface)]'
          : 'fixed bottom-4 right-4 top-[72px] z-[50] flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl glass-panel'
      }
    >
      {!fullscreenInCompact ? (
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={(e) => {
            e.preventDefault();
            dragStartRef.current = { startX: e.clientX, startWidth: width };
            setDragging(true);
          }}
          className="absolute inset-y-0 left-0 z-10 flex w-2.5 cursor-col-resize items-center justify-center opacity-0 transition-opacity hover:opacity-100"
        >
          <GripVertical size={12} className="text-slate-400" />
        </div>
      ) : null}

      {!usePhoneCompactHeader ? (
        <header className="flex items-center justify-between gap-2 border-b border-slate-200/70 px-3.5 py-2.5 dark:border-slate-800">
          {activeArticleDiff ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <FileDiff size={15} className="shrink-0 text-[color:var(--theme)]" />
              <span className="truncate text-xs font-extrabold text-slate-900 dark:text-slate-100">
                {t.articleDiffTitle}
              </span>
            </div>
          ) : (
            <select
              aria-label={t.articles}
              value={articleId}
              onChange={(e) => onSelectArticle(e.target.value)}
              className={`${
                touchTargets ? 'h-11 text-base' : 'h-8 text-xs'
              } min-w-0 flex-1 truncate rounded-lg border border-slate-200/80 bg-white/80 px-2 font-bold text-slate-800 outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100`}
            >
              {options.map((opt) => (
                <option key={opt.articleId} value={opt.articleId}>
                  {opt.title || t.untitledArticle}
                </option>
              ))}
            </select>
          )}

          <div className="flex shrink-0 items-center gap-1">
            {!activeArticleDiff && !collabReadOnly ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={touchTargets ? 'size-11' : undefined}
                title={t.newArticle}
                aria-label={t.newArticle}
                onClick={() => onSelectArticle(createArticleId())}
              >
                <FilePlus2 size={15} />
              </Button>
            ) : null}
            {!activeArticleDiff ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={touchTargets ? 'size-11' : undefined}
                title={t.openInFullPage}
                aria-label={t.openInFullPage}
                onClick={() => onOpenFullPage(articleId)}
              >
                <ExternalLink size={15} />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={touchTargets ? 'size-11' : undefined}
              title={t.close}
              aria-label={t.close}
              onClick={activeArticleDiff ? activeArticleDiff.onCloseDiff : onClose}
            >
              <X size={15} />
            </Button>
          </div>
        </header>
      ) : null}

      <div
        className={usePhoneCompactHeader ? 'flex-1 overflow-y-auto p-0' : 'flex-1 overflow-y-auto p-3'}
        style={
          touchTargets
            ? { scrollPaddingBottom: 'calc(var(--keyboard-inset, 0px) + var(--kb-accessory-h, 44px) + 28px)' }
            : undefined
        }
      >
        {activeArticleDiff ? (
          <ArticleDiffView
            entry={activeArticleDiff.entry}
            accepted={activeArticleDiff.accepted}
            canToggle={activeArticleDiff.canToggle}
            t={t}
            onToggleAccepted={activeArticleDiff.onToggleAccepted}
            onClose={activeArticleDiff.onCloseDiff}
          />
        ) : awaitingCollabHandle ? null : (
          <Suspense fallback={<ArticleEditorSkeleton />}>
            <ArticleEditor
              key={`${articleId}:${getDocInstanceKey(collabHandle?.doc)}`}
              compactMode
              phoneCompactHeader={
                usePhoneCompactHeader
                  ? {
                      articleId,
                      options,
                      onSelectArticle,
                      onCreateArticle: !collabReadOnly
                        ? () => onSelectArticle(createArticleId())
                        : undefined,
                      onOpenFullPage: () => onOpenFullPage(articleId),
                    }
                  : undefined
              }
              articleId={articleId}
              boardId={boardId}
              boardOwnerId={boardOwnerId}
              shareToken={shareToken}
              authEnabled={authEnabled}
              apiEndpoint={apiEndpoint}
              language={language}
              onNotify={onNotify}
              t={t}
              onOpenBoard={onOpenBoard}
              onUsageLimitExceeded={onUsageLimitExceeded}
              initialDraft={initialDraft}
              pendingAppendBlocks={pendingAppendBlocks}
              onConsumedAppendBlocks={onConsumedAppendBlocks}
              onSendSelectionToCanvas={onSendSelectionToCanvas}
              onConvertSelectionToDiagram={onConvertSelectionToDiagram}
              onArticleMetaChange={onArticleMetaChange}
              collabHandle={collabHandle}
              collabReadOnly={collabReadOnly}
              collabUser={collabUser}
            />
          </Suspense>
        )}
      </div>
    </aside>
  );
}
