import { SignInButton, SignUpButton, SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FileUp, FolderOpen, Images, LayoutGrid, List, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ArticleList } from './ArticleLibrary';
import type { Messages } from '../i18n';
import type { BoardSnapshot, BoardSummary, Language } from '../types';

export type HomeViewMode = 'cards' | 'list';

type BoardHomeProps = {
  authEnabled: boolean;
  databaseEndpoint?: string;
  language: Language;
  t: Messages;
  onLanguageChange: (language: Language) => void;
  onNewBoard: () => void;
  onImport: () => void;
  onOpenAssets: () => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string, snapshot: BoardSnapshot) => void;
};

function ViewModeToggle({ mode, t, onChange }: { mode: HomeViewMode; t: Messages; onChange: (mode: HomeViewMode) => void }) {
  return (
    <div className="view-toggle" aria-label={t.viewMode}>
      <button type="button" className={mode === 'cards' ? 'active' : ''} title={t.cardView} aria-label={t.cardView} onClick={() => onChange('cards')}>
        <LayoutGrid size={15} />
      </button>
      <button type="button" className={mode === 'list' ? 'active' : ''} title={t.listView} aria-label={t.listView} onClick={() => onChange('list')}>
        <List size={15} />
      </button>
    </div>
  );
}

function isBoardSnapshot(value: unknown): value is BoardSnapshot {
  if (!value || typeof value !== 'object') return false;

  const snapshot = value as Partial<BoardSnapshot>;
  return snapshot.version === 1 && Array.isArray(snapshot.shapes) && Boolean(snapshot.viewport?.position);
}

function BoardCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  return (
    <>
      {Array.from({ length: viewMode === 'cards' ? 3 : 4 }).map((_, index) => (
        <article key={index} className="board-card skeleton-card" aria-hidden="true">
          {viewMode === 'cards' ? <div className="skeleton-media" /> : null}
          <div>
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

function SavedBoardList({
  databaseEndpoint,
  t,
  onImport,
  onNewBoard,
  onOpenBoard,
  viewMode,
}: Pick<BoardHomeProps, 'databaseEndpoint' | 't' | 'onImport' | 'onNewBoard' | 'onOpenBoard'> & { viewMode: HomeViewMode }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [openingBoardId, setOpeningBoardId] = useState<string>();
  const listUrl = databaseEndpoint ? `${databaseEndpoint.replace(/\/$/, '')}/boards` : undefined;

  const boardsQuery = useQuery({
    queryKey: ['boards', listUrl],
    enabled: Boolean(listUrl),
    queryFn: async () => {
      if (!listUrl) return [];
      const token = await getToken();
      const response = await fetch(listUrl, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to list boards');
      const data = (await response.json()) as { boards?: BoardSummary[] };
      return data.boards ?? [];
    },
  });

  const boards = boardsQuery.data ?? [];
  const loading = boardsQuery.isPending || boardsQuery.isFetching;

  const loadBoards = () => {
    if (!listUrl) {
      setStatus(t.noDatabase);
      return;
    }
    setStatus('');
    void boardsQuery.refetch();
  };

  const openBoard = async (boardId: string) => {
    if (!databaseEndpoint) return;

    setOpeningBoardId(boardId);
    try {
      const token = await getToken();
      const response = await fetch(`${databaseEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(boardId)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load board');

      const data = (await response.json()) as { snapshot?: unknown };
      if (!isBoardSnapshot(data.snapshot)) {
        setStatus(t.noSavedBoard);
        return;
      }
      onOpenBoard(boardId, data.snapshot);
    } catch {
      setStatus(t.loadFailed);
    } finally {
      setOpeningBoardId(undefined);
    }
  };

  const deleteBoardMutation = useMutation({
    mutationFn: async (boardId: string) => {
      if (!databaseEndpoint) throw new Error('Missing endpoint');
      const token = await getToken();
      const response = await fetch(`${databaseEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(boardId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to delete board');
    },
    onSuccess: () => {
      setStatus(t.deleted);
      void queryClient.invalidateQueries({ queryKey: ['boards'] });
    },
    onError: () => {
      setStatus(t.boardDeleteFailed);
    },
  });

  const deleteBoard = (boardId: string) => {
    deleteBoardMutation.mutate(boardId);
  };

  const showSkeleton = boardsQuery.isPending;
  const isBusy = loading || deleteBoardMutation.isPending || Boolean(openingBoardId);

  return (
    <section className="board-home-section">
      <div className="board-home-section-header">
        <h2>{t.savedBoards}</h2>
        <div className="board-home-actions">
          <button type="button" className="primary-button" onClick={onNewBoard}>
            <FilePlus2 size={16} />
            {t.newBoard}
          </button>
          <button type="button" className="ghost-button" onClick={onImport}>
            <FileUp size={16} />
            {t.import}
          </button>
          <button type="button" className="ghost-button" disabled={isBusy} onClick={loadBoards}>
            <RefreshCw size={16} />
            {t.refresh}
          </button>
        </div>
      </div>

      {status ? <p className="board-home-status">{status}</p> : null}

      <div className={viewMode === 'cards' ? 'board-list cards' : 'board-list'}>
        {boardsQuery.isError ? <div className="empty-state">{t.loadFailed}</div> : null}
        {showSkeleton ? <BoardCardSkeleton viewMode={viewMode} /> : null}
        {boards.length === 0 && !loading && !boardsQuery.isError ? <div className="empty-state">{t.noSavedBoards}</div> : null}
        {boards.map((board) => (
          <article
            key={board.boardId}
            className="board-card"
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!isBusy) void openBoard(board.boardId);
            }}
            onKeyDown={(event) => {
              if ((event.key === 'Enter' || event.key === ' ') && !isBusy) {
                event.preventDefault();
                void openBoard(board.boardId);
              }
            }}
          >
            {viewMode === 'cards' ? (
              <div className="board-card-preview" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            ) : null}
            <div>
              <h3>{board.name}</h3>
              <p>
                {t.updated} {new Date(board.updatedAt).toLocaleString()}
              </p>
            </div>
            <div className={viewMode === 'cards' ? 'card-actions' : undefined}>
              <button
                type="button"
                className="primary-button"
                disabled={isBusy}
                onClick={(event) => {
                  event.stopPropagation();
                  void openBoard(board.boardId);
                }}
              >
                <FolderOpen size={16} />
                {t.openBoard}
              </button>
              <button
                type="button"
                className="icon-button"
                title={t.deleteBoard}
                aria-label={t.deleteBoard}
                disabled={isBusy}
                onClick={(event) => {
                  event.stopPropagation();
                  deleteBoard(board.boardId);
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

export function BoardHome({
  authEnabled,
  databaseEndpoint,
  language,
  t,
  onLanguageChange,
  onNewBoard,
  onImport,
  onOpenAssets,
  onOpenArticle,
  onOpenBoard,
}: BoardHomeProps) {
  const [viewMode, setViewMode] = useState<HomeViewMode>('cards');

  return (
    <main className="board-home">
      <header className="board-home-header">
        <div className="brand">
          <div className="mark" />
          <div>
            <h1 className="board-home-title">{t.boardLibrary}</h1>
            <p>{t.boardLibrarySubtitle}</p>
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
          <button type="button" className="ghost-button" onClick={onOpenAssets}>
            <Images size={16} />
            {t.assetLibrary}
          </button>
          <ViewModeToggle mode={viewMode} t={t} onChange={setViewMode} />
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
            <SavedBoardList databaseEndpoint={databaseEndpoint} t={t} onNewBoard={onNewBoard} onImport={onImport} onOpenBoard={onOpenBoard} viewMode={viewMode} />
            <ArticleList databaseEndpoint={databaseEndpoint} t={t} onOpenArticle={onOpenArticle} viewMode={viewMode} />
          </SignedIn>
        </>
      ) : null}
    </main>
  );
}
