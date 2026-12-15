import { deck } from '../studio/pages';
import { PresentationOverlay } from './PresentationOverlay';
import { Download, MessageSquare, MessageSquarePlus, Play } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { CanvasBoard } from '@/features/board/components/CanvasBoard';
import { CommentPinsLayer } from '@/features/board/components/CommentPinsLayer';
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
import { getFitViewport } from '@/features/board/canvasGeometry';
import { scheduleRevokeObjectUrl } from '@/features/board/pngExport';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import type { Messages } from '@/i18n';
import type { BoardSnapshot, Point } from '@/types';

export const publicBoardPageClassName = 'relative h-screen w-screen overflow-hidden bg-[#f7f8fa]';

const PublicArticleBody = lazy(() =>
  import('@/features/articles/components/PublicArticleBody').then((mod) => ({ default: mod.PublicArticleBody })),
);

const articleSkeleton = <div className="h-32 animate-pulse rounded-lg bg-slate-100" />;
const HEADER_HEIGHT = 48;

type PublicBoard = {
  name: string;
  snapshot: BoardSnapshot;
  updatedAt: string;
  shareIncludesArticles: boolean;
  allowPublicComments?: boolean;
};
type PublicArticle = { title: string; html: string; updatedAt: string };

type PublicBoardViewProps = { apiEndpoint?: string; shareId?: string; t: Messages };

const noop = () => {};
const NO_SELECTION: string[] = [];

export function PublicBoardView({ apiEndpoint, shareId, t }: PublicBoardViewProps) {
  const { isSignedIn } = useAppAuth();
  const workspaceViewport = useWorkspaceViewport();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [presenting, setPresenting] = useState(false);
  const [board, setBoard] = useState<PublicBoard | null>(null);
  const [loading, setLoading] = useState(Boolean(shareId));
  const [error, setError] = useState('');
  const [viewport, setViewport] = useState<{ scale: number; position: Point }>({ scale: 1, position: { x: 0, y: 0 } });
  const [articleOpen, setArticleOpen] = useState(false);
  const [article, setArticle] = useState<PublicArticle | null>(null);
  const [articleError, setArticleError] = useState('');
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [placingComment, setPlacingComment] = useState(false);

  useEffect(() => {
    if (!endpoint || !shareId) {
      setLoading(false);
      setError(t.publicBoardNotFound);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(`${endpoint}/public-boards/${encodeURIComponent(shareId)}`)
      .then(async (response) => {
        if (response.status === 404) throw new Error(t.publicBoardNotFound);
        if (response.status === 429) throw new Error(t.publicBoardRateLimited);
        if (!response.ok) throw new Error(t.publicBoardLoadFailed);
        const data = (await response.json()) as { board?: PublicBoard };
        if (!data.board) throw new Error(t.publicBoardNotFound);
        return data.board;
      })
      .then((nextBoard) => {
        if (cancelled) return;
        setBoard(nextBoard);
        if (nextBoard.allowPublicComments) setCommentsOpen(true);
        const fit = getFitViewport(nextBoard.snapshot.shapes, { width: window.innerWidth, height: window.innerHeight - HEADER_HEIGHT });
        setViewport(fit ?? { scale: nextBoard.snapshot.viewport.scale, position: nextBoard.snapshot.viewport.position });
      })
      .catch((nextError: Error) => {
        if (!cancelled) setError(nextError.message || t.publicBoardLoadFailed);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [endpoint, shareId, t.publicBoardLoadFailed, t.publicBoardNotFound, t.publicBoardRateLimited]);

  const openArticle = (articleId: string) => {
    if (!board?.shareIncludesArticles) {
      showToast(t.publicBoardArticleNotShared, 'info');
      return;
    }
    if (!endpoint || !shareId) return;

    setArticle(null);
    setArticleError('');
    setArticleOpen(true);
    fetch(`${endpoint}/public-boards/${encodeURIComponent(shareId)}/articles/${encodeURIComponent(articleId)}`)
      .then(async (response) => {
        if (response.status === 429) throw new Error(t.publicBoardRateLimited);
        if (!response.ok) throw new Error(t.publicBoardArticleUnavailable);
        const data = (await response.json()) as { article?: PublicArticle };
        if (!data.article) throw new Error(t.publicBoardArticleUnavailable);
        setArticle(data.article);
      })
      .catch((nextError: Error) => setArticleError(nextError.message || t.publicBoardArticleUnavailable));
  };

  const handleExportPublicJson = () => {
    if (!board) return;
    const blob = new Blob([JSON.stringify(board.snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(board.name || 'board').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    scheduleRevokeObjectUrl(url);
    showToast(t.exported, 'success');
  };

  const isPhone = workspaceViewport.isPhone;

  return (
    <main className={publicBoardPageClassName}>
      <header
        data-slot="public-board-topbar"
        className="absolute inset-x-0 top-0 z-[60] flex h-12 flex-nowrap items-center justify-between gap-2 overflow-hidden border-b border-[color:var(--line)] bg-[color:var(--glass-bg)] px-2.5 backdrop-blur-md sm:px-4"
        style={{ height: HEADER_HEIGHT }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <a
            href="/"
            aria-label="Cattenbox"
            className="grid size-7 shrink-0 place-items-center rounded-lg bg-[color:var(--theme)] text-xs font-black text-white shadow-xs"
          >
            C
          </a>
          <span className="min-w-0 truncate text-sm font-black text-slate-950 dark:text-slate-50">
            {board?.name ?? ''}
          </span>
          {board && !isPhone ? (
            <span className="hidden shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 sm:inline-flex">
              {t.publicBoardReadOnly}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1 sm:gap-2">
          {board && deck(board.snapshot.shapes).length > 0 && (
            <Button type="button" variant="outline" size="icon" aria-label={t.presentFrames} title={t.presentFrames}
              className={isPhone ? 'size-11' : 'size-8'} onClick={() => setPresenting(true)}>
              <Play size={16} />
            </Button>
          )}
          {board?.allowPublicComments ? (
            <>
              <Button
                type="button"
                data-slot="public-board-comments-button"
                variant={commentsOpen ? 'secondary' : 'outline'}
                size={isPhone ? 'icon' : 'sm'}
                aria-label={t.comments}
                title={t.comments}
                className={isPhone ? 'size-11 shrink-0 rounded-[10px]' : 'h-8 gap-1 px-2.5 text-xs font-semibold'}
                onClick={() => setCommentsOpen((prev) => !prev)}
              >
                <MessageSquare size={isPhone ? 17 : 13} />
                {!isPhone ? <span>{t.comments}</span> : null}
              </Button>
              {isSignedIn ? (
                <Button
                  type="button"
                  data-slot="public-board-place-comment-button"
                  variant={placingComment ? 'secondary' : 'outline'}
                  size={isPhone ? 'icon' : 'sm'}
                  aria-label={t.placeCommentPin}
                  title={t.placeCommentPin}
                  className={isPhone ? 'size-11 shrink-0 rounded-[10px]' : 'h-8 gap-1 px-2.5 text-xs font-semibold'}
                  onClick={() => {
                    if (!placingComment) setCommentsOpen(true);
                    setPlacingComment((prev) => !prev);
                  }}
                >
                  <MessageSquarePlus size={isPhone ? 17 : 13} />
                  {!isPhone ? <span>{t.placeCommentPin}</span> : null}
                </Button>
              ) : null}
            </>
          ) : null}

          {board ? (
            <Button
              type="button"
              data-slot="public-board-export-button"
              variant="outline"
              size={isPhone ? 'icon' : 'sm'}
              aria-label={t.exportJson}
              title={t.exportJson}
              className={isPhone ? 'size-11 shrink-0 rounded-[10px]' : 'h-8 gap-1 px-2.5 text-xs font-semibold'}
              onClick={handleExportPublicJson}
            >
              <Download size={isPhone ? 17 : 13} />
              {!isPhone ? <span>{t.exportJson}</span> : null}
            </Button>
          ) : null}

          {!isPhone ? (
            <a
              href="/"
              className="hidden shrink-0 text-xs font-semibold text-slate-600 underline underline-offset-4 sm:inline"
            >
              {t.publicBoardCreateYourOwn}
            </a>
          ) : null}
        </div>
      </header>

      {board && presenting && (
        <PresentationOverlay shapes={board.snapshot.shapes} t={t} onExit={() => setPresenting(false)} />
      )}
      {loading ? <div className="absolute inset-0 top-12 animate-pulse bg-slate-100" /> : null}

      {!loading && error ? (
        <div className="absolute inset-0 top-12 grid place-items-center p-6">
          <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm font-semibold text-slate-600 shadow-sm">{error}</div>
        </div>
      ) : null}

      {!loading && board ? (
        <div className="absolute inset-x-0 bottom-0" style={{ top: HEADER_HEIGHT }}>
          <CanvasBoard
            readOnly
            activeTool="hand"
            shapes={board.snapshot.shapes}
            style={DEFAULT_BOARD_STYLE}
            t={t}
            onShapesChange={noop}
            selectedIds={NO_SELECTION}
            onSelectionChange={noop}
            scale={viewport.scale}
            position={viewport.position}
            onViewportChange={(next) => setViewport((current) => ({ scale: next.scale ?? current.scale, position: next.position ?? current.position }))}
            onArticleOpen={openArticle}
          />
          {board.allowPublicComments && shareId ? (
            <CommentPinsLayer
              apiEndpoint={apiEndpoint}
              shareId={shareId}
              canComment={Boolean(isSignedIn)}
              shapes={board.snapshot.shapes}
              scale={viewport.scale}
              position={viewport.position}
              t={t}
              visible={commentsOpen}
              placingComment={placingComment && Boolean(isSignedIn)}
              onPlacingCommentChange={setPlacingComment}
            />
          ) : null}
        </div>
      ) : null}

      <Sheet open={articleOpen} onOpenChange={setArticleOpen}>
        <SheetContent
          side="right"
          className="z-[120] w-full overflow-y-auto sm:max-w-xl"
          overlayClassName="z-[120]"
        >
          <SheetHeader>
            <SheetTitle>{article?.title ?? ''}</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-8">
            {articleError ? <p className="text-sm font-semibold text-slate-600">{articleError}</p> : null}
            {!article && !articleError ? articleSkeleton : null}
            {article ? (
              <Suspense fallback={articleSkeleton}>
                <PublicArticleBody html={article.html} />
              </Suspense>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}
