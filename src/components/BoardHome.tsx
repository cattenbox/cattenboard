import { SignInButton, SignUpButton, SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { FilePlus2, FileUp, FolderOpen, Images, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ArticleList } from './ArticleLibrary';
import type { Messages } from '../i18n';
import type { BoardSnapshot, BoardSummary, Language } from '../types';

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

function isBoardSnapshot(value: unknown): value is BoardSnapshot {
  if (!value || typeof value !== 'object') return false;

  const snapshot = value as Partial<BoardSnapshot>;
  return snapshot.version === 1 && Array.isArray(snapshot.shapes) && Boolean(snapshot.viewport?.position);
}

function SavedBoardList({
  databaseEndpoint,
  t,
  onImport,
  onNewBoard,
  onOpenBoard,
}: Pick<BoardHomeProps, 'databaseEndpoint' | 't' | 'onImport' | 'onNewBoard' | 'onOpenBoard'>) {
  const { getToken } = useAuth();
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  const listUrl = databaseEndpoint ? `${databaseEndpoint.replace(/\/$/, '')}/boards` : undefined;

  const loadBoards = async () => {
    if (!listUrl) {
      setStatus(t.noDatabase);
      return;
    }

    setLoading(true);
    setStatus(t.loading);
    try {
      const token = await getToken();
      const response = await fetch(listUrl, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to list boards');

      const data = (await response.json()) as { boards?: BoardSummary[] };
      setBoards(data.boards ?? []);
      setStatus('');
    } catch {
      setStatus(t.loadFailed);
    } finally {
      setLoading(false);
    }
  };

  const openBoard = async (boardId: string) => {
    if (!databaseEndpoint) return;

    setLoading(true);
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
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBoards();
  }, []);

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
          <button type="button" className="ghost-button" disabled={loading} onClick={loadBoards}>
            <RefreshCw size={16} />
            {t.refresh}
          </button>
        </div>
      </div>

      {status ? <p className="board-home-status">{status}</p> : null}

      <div className="board-list">
        {boards.length === 0 && !loading ? <div className="empty-state">{t.noSavedBoards}</div> : null}
        {boards.map((board) => (
          <article key={board.boardId} className="board-card">
            <div>
              <h3>{board.name}</h3>
              <p>
                {t.updated} {new Date(board.updatedAt).toLocaleString()}
              </p>
            </div>
            <button type="button" className="primary-button" disabled={loading} onClick={() => openBoard(board.boardId)}>
              <FolderOpen size={16} />
              {t.openBoard}
            </button>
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
            <SavedBoardList databaseEndpoint={databaseEndpoint} t={t} onNewBoard={onNewBoard} onImport={onImport} onOpenBoard={onOpenBoard} />
            <ArticleList databaseEndpoint={databaseEndpoint} t={t} onOpenArticle={onOpenArticle} />
          </SignedIn>
        </>
      ) : null}
    </main>
  );
}
