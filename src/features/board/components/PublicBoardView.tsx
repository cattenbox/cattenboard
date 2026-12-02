import { MessageSquare, MessageSquarePlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { CanvasBoard } from '@/features/board/components/CanvasBoard';
import { CommentPinsLayer } from '@/features/board/components/CommentPinsLayer';
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
import { getFitViewport } from '@/features/board/canvasGeometry';
import { publicArticleSurfaceClassName } from '@/features/articles/components/PublicArticleView';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import { sanitizeArticleHtml } from '@/lib/sanitizeHtml';
import type { Messages } from '@/i18n';
import type { BoardSnapshot, Point } from '@/types';

export const publicBoardPageClassName = 'relative h-screen w-screen overflow-hidden bg-[#f7f8fa]';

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
  const endpoint = apiEndpoint?.replace(/\/$/, '');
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

  return (
    <main className={publicBoardPageClassName}>
      <header className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur" style={{ height: HEADER_HEIGHT }}>
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-black text-slate-950">{board?.name ?? ''}</span>
          {board ? <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">{t.publicBoardReadOnly}</span> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          {board?.allowPublicComments ? (
            <>
              <Button
                type="button"
                variant={commentsOpen ? 'secondary' : 'outline'}
                size="sm"
                className="h-7 gap-1 px-2 text-xs font-semibold"
                onClick={() => setCommentsOpen((prev) => !prev)}
              >
                <MessageSquare size={13} />
                {t.comments}
              </Button>
              {isSignedIn ? (
                <Button
                  type="button"
                  variant={placingComment ? 'secondary' : 'outline'}
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs font-semibold"
                  onClick={() => {
                    if (!placingComment) setCommentsOpen(true);
                    setPlacingComment((prev) => !prev);
                  }}
                >
                  <MessageSquarePlus size={13} />
                  {t.placeCommentPin}
                </Button>
              ) : null}
            </>
          ) : null}
          <a href="/" className="shrink-0 text-xs font-semibold text-slate-600 underline underline-offset-4">{t.publicBoardCreateYourOwn}</a>
        </div>
      </header>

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
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{article?.title ?? ''}</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-8">
            {!article && !articleError ? <div className="h-32 animate-pulse rounded-lg bg-slate-100" /> : null}
            {articleError ? <p className="text-sm font-semibold text-slate-600">{articleError}</p> : null}
            {article ? <div className={publicArticleSurfaceClassName} dangerouslySetInnerHTML={{ __html: sanitizeArticleHtml(article.html) }} /> : null}
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}
