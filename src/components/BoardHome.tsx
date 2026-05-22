import { SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FileText, FileUp, FolderOpen, Images, LayoutGrid, List, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ArticleList } from './ArticleLibrary';
import { AuthPanel } from './AuthPanel';
import { LanguageToggle } from './LanguageToggle';
import { ThemeToggle } from './ThemeToggle';
import type { Messages } from '../i18n';
import type { ArticleSummary, BoardShape, BoardSnapshot, BoardSummary, Language } from '../types';

export type HomeViewMode = 'cards' | 'list';
type HomeSection = 'generate' | 'boards' | 'articles';
type GenerationKind = 'article' | 'board';
type GenerationAgent = 'travel' | 'architecture';

type GeneratedBoardResponse = {
  board?: {
    name?: string;
    agent?: GenerationAgent;
    articles?: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>;
  };
};

type GeneratedArticleResponse = {
  article?: Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>;
};

type GenerationResult =
  | {
      id: string;
      kind: 'article';
      title: string;
      excerpt: string;
      articleId: string;
      createdAt: string;
    }
  | {
      id: string;
      kind: 'board';
      title: string;
      excerpt: string;
      boardId: string;
      snapshot: BoardSnapshot;
      createdAt: string;
    };

type BoardHomeProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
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

function createBoardId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildGeneratedBoardShapes(articles: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>, name: string, agent: GenerationAgent): BoardShape[] {
  const cardWidth = 282;
  const cardHeight = 132;
  const gapX = agent === 'travel' ? 92 : 72;
  const gapY = agent === 'travel' ? 78 : 68;
  const columns = agent === 'travel' ? Math.min(4, Math.max(1, articles.length)) : Math.min(3, Math.max(1, articles.length));
  const rows = Math.ceil(articles.length / columns);
  const totalWidth = columns * cardWidth + (columns - 1) * gapX;
  const startX = -totalWidth / 2;
  const startY = rows > 1 ? -rows * (cardHeight + gapY) / 2 : -cardHeight / 2;
  const articleShapes = articles.map((article, index): Extract<BoardShape, { type: 'article' }> => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      id: `article-${article.articleId}`,
      type: 'article',
      x: startX + column * (cardWidth + gapX),
      y: startY + row * (cardHeight + gapY) + (agent === 'travel' && row % 2 === 1 ? 26 : 0),
      width: cardWidth,
      height: cardHeight,
      articleId: article.articleId,
      title: article.title,
      excerpt: article.excerpt,
    };
  });
  const connectors = articleShapes.slice(0, -1).map((shape, index): BoardShape => {
    const next = articleShapes[index + 1];
    return {
      id: `connector-home-generated-${index}`,
      type: 'connector',
      points: [shape.x + shape.width, shape.y + shape.height / 2, next.x, next.y + next.height / 2],
      stroke: agent === 'travel' ? '#0891b2' : '#7c3aed',
      strokeWidth: 3,
      routing: agent === 'travel' ? 'elbow' : 'straight',
      lineStyle: 'solid',
    };
  });

  return [
    {
      id: `generated-title-${Date.now()}`,
      type: 'text',
      x: startX,
      y: startY - 90,
      text: name,
      fill: '#0f172a',
      textColor: '#0f172a',
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 34,
    },
    ...connectors,
    ...articleShapes,
  ];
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

function HomeGenerationBox({
  apiEndpoint,
  language,
  t,
  onOpenArticle,
  onOpenBoard,
}: Pick<BoardHomeProps, 'apiEndpoint' | 'language' | 't' | 'onOpenArticle' | 'onOpenBoard'>) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<GenerationKind>('board');
  const [agent, setAgent] = useState<GenerationAgent>('travel');
  const [status, setStatus] = useState('');
  const [generating, setGenerating] = useState(false);
  const [results, setResults] = useState<GenerationResult[]>([]);

  const generate = async () => {
    const endpoint = apiEndpoint?.replace(/\/$/, '');
    const trimmedPrompt = prompt.trim();
    if (!endpoint) {
      setStatus(t.noDatabase);
      return;
    }
    if (!trimmedPrompt) {
      setStatus(t.promptRequired);
      return;
    }

    setGenerating(true);
    setStatus(kind === 'board' ? t.generatingBoard : t.generatingContent);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/${kind === 'board' ? 'boards/generate-content' : 'articles/generate-document'}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: trimmedPrompt,
          language,
          agent,
        }),
      });
      if (!response.ok) throw new Error('Generation failed');

      if (kind === 'article') {
        const data = (await response.json()) as GeneratedArticleResponse;
        if (!data.article?.articleId) throw new Error('Missing generated article');
        const article = data.article;
        setResults((current) => [
          {
            id: `article-${article.articleId}`,
            kind: 'article',
            title: article.title || t.untitledArticle,
            excerpt: article.excerpt || t.emptyArticle,
            articleId: article.articleId,
            createdAt: new Date().toISOString(),
          },
          ...current,
        ]);
        void queryClient.invalidateQueries({ queryKey: ['articles'] });
        setPrompt('');
        setStatus(t.contentGenerated);
        return;
      }

      const data = (await response.json()) as GeneratedBoardResponse;
      const generatedArticles = data.board?.articles ?? [];
      if (!generatedArticles.length) throw new Error('Missing generated board');
      const boardId = createBoardId();
      const boardName = data.board?.name?.trim() || t.appTitle;
      const snapshot: BoardSnapshot = {
        version: 1,
        boardId,
        name: boardName,
        savedAt: new Date().toISOString(),
        language,
        shapes: buildGeneratedBoardShapes(generatedArticles, boardName, data.board?.agent === 'architecture' ? 'architecture' : agent),
        viewport: {
          scale: 1,
          position: { x: window.innerWidth / 2, y: window.innerHeight / 2 + 20 },
        },
      };
      setResults((current) => [
        {
          id: `board-${boardId}`,
          kind: 'board',
          title: boardName,
          excerpt: `${generatedArticles.length} ${t.articles}`,
          boardId,
          snapshot,
          createdAt: new Date().toISOString(),
        },
        ...current,
      ]);
      void queryClient.invalidateQueries({ queryKey: ['articles'] });
      setPrompt('');
      setStatus(t.boardGenerated);
    } catch {
      setStatus(kind === 'board' ? t.boardGenerateFailed : t.contentGenerateFailed);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="home-generation-page">
      <section className="board-home-section home-generation-box">
        <div className="home-generation-title">
          <Sparkles size={18} />
          <div>
            <h2>{t.homeComposerTitle}</h2>
            <p>{t.homeComposerSubtitle}</p>
          </div>
        </div>
        <textarea
          value={prompt}
          placeholder={t.homeComposerPlaceholder}
          disabled={generating}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              void generate();
            }
          }}
        />
        <div className="home-generation-controls">
          <div className="generation-pill-group" aria-label={t.generateTarget}>
            <button type="button" className={kind === 'article' ? 'active' : ''} disabled={generating} onClick={() => setKind('article')}>
              <FileText size={15} />
              {t.generateArticle}
            </button>
            <button type="button" className={kind === 'board' ? 'active' : ''} disabled={generating} onClick={() => setKind('board')}>
              <LayoutGrid size={15} />
              {t.generateBoard}
            </button>
          </div>
          <div className="generation-pill-group" aria-label={t.aiAgent}>
            <button type="button" className={agent === 'travel' ? 'active' : ''} disabled={generating} onClick={() => setAgent('travel')}>
              {t.travelAgent}
            </button>
            <button type="button" className={agent === 'architecture' ? 'active' : ''} disabled={generating} onClick={() => setAgent('architecture')}>
              {t.architectureAgent}
            </button>
          </div>
          <button type="button" className="primary-button" disabled={generating} onClick={() => void generate()}>
            <Send size={16} />
            {generating ? t.loading : t.generate}
          </button>
        </div>
        {status ? <p className="board-home-status">{status}</p> : null}
      </section>

      <section className="board-home-section generation-results-section">
        <div className="board-home-section-header">
          <h2>{t.generatedResults}</h2>
        </div>
        <div className="board-list article-list cards generated-results-list">
          {generating ? <BoardCardSkeleton viewMode="cards" /> : null}
          {!generating && results.length === 0 ? <div className="empty-state">{t.noGeneratedResults}</div> : null}
          {results.map((result) =>
            result.kind === 'board' ? (
              <article
                key={result.id}
                className="board-card"
                role="button"
                tabIndex={0}
                onClick={() => onOpenBoard(result.boardId, result.snapshot)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onOpenBoard(result.boardId, result.snapshot);
                  }
                }}
              >
                <div className="board-card-preview" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
                <div>
                  <h3>{result.title}</h3>
                  <p>{result.excerpt}</p>
                </div>
                <div className="card-actions single">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenBoard(result.boardId, result.snapshot);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openBoard}
                  </button>
                </div>
              </article>
            ) : (
              <article
                key={result.id}
                className="article-card"
                role="button"
                tabIndex={0}
                onClick={() => onOpenArticle(result.articleId)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onOpenArticle(result.articleId);
                  }
                }}
              >
                <div className="article-card-preview" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                <div className="article-card-content">
                  <strong>{result.title}</strong>
                  <span>{result.excerpt}</span>
                </div>
                <div className="card-actions single">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenArticle(result.articleId);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openArticle}
                  </button>
                </div>
              </article>
            ),
          )}
        </div>
      </section>
    </div>
  );
}

function SavedBoardList({
  apiEndpoint,
  t,
  onImport,
  onNewBoard,
  onOpenBoard,
  viewMode,
  viewToggle,
}: Pick<BoardHomeProps, 'apiEndpoint' | 't' | 'onImport' | 'onNewBoard' | 'onOpenBoard'> & { viewMode: HomeViewMode; viewToggle: ReactNode }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [openingBoardId, setOpeningBoardId] = useState<string>();
  const listUrl = apiEndpoint ? `${apiEndpoint.replace(/\/$/, '')}/boards` : undefined;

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
    if (!apiEndpoint) return;

    setOpeningBoardId(boardId);
    try {
      const token = await getToken();
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(boardId)}`, {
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
      if (!apiEndpoint) throw new Error('Missing endpoint');
      const token = await getToken();
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(boardId)}`, {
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
          {viewToggle}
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
  apiEndpoint,
  language,
  t,
  onLanguageChange,
  onNewBoard,
  onImport,
  onOpenAssets,
  onOpenArticle,
  onOpenBoard,
}: BoardHomeProps) {
  const [boardViewMode, setBoardViewMode] = useState<HomeViewMode>('cards');
  const [articleViewMode, setArticleViewMode] = useState<HomeViewMode>('cards');
  const [activeSection, setActiveSection] = useState<HomeSection>('generate');

  if (!authEnabled) {
    return (
      <main className="board-home">
        <div className="auth-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <section className="auth-config-panel">
          <p className="board-home-status">{t.authSetupRequired}</p>
        </section>
      </main>
    );
  }

  return (
    <main className="board-home">
      <SignedOut>
        <div className="auth-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
        </div>
        <AuthPanel t={t} />
      </SignedOut>
      <SignedIn>
        <header className="board-home-header">
          <div className="brand">
            <div className="mark" />
            <div>
              <h1 className="board-home-title">{t.boardLibrary}</h1>
              <p>{t.boardLibrarySubtitle}</p>
            </div>
          </div>
          <div className="board-home-actions">
            <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
            <ThemeToggle t={t} />
            <button type="button" className="ghost-button" onClick={onOpenAssets}>
              <Images size={16} />
              {t.assetLibrary}
            </button>
            <UserButton />
          </div>
        </header>
        <div className="board-home-layout">
          <aside className="home-sidebar" aria-label={t.boardLibrary}>
            <button type="button" className={activeSection === 'generate' ? 'active' : ''} onClick={() => setActiveSection('generate')}>
              <Sparkles size={16} />
              <span>{t.homeComposerNav}</span>
            </button>
            <button type="button" className={activeSection === 'boards' ? 'active' : ''} onClick={() => setActiveSection('boards')}>
              <LayoutGrid size={16} />
              <span>{t.boards}</span>
            </button>
            <button type="button" className={activeSection === 'articles' ? 'active' : ''} onClick={() => setActiveSection('articles')}>
              <FileText size={16} />
              <span>{t.articles}</span>
            </button>
          </aside>
          <div className="home-content">
            {activeSection === 'generate' ? (
              <HomeGenerationBox apiEndpoint={apiEndpoint} language={language} t={t} onOpenArticle={onOpenArticle} onOpenBoard={onOpenBoard} />
            ) : activeSection === 'boards' ? (
              <SavedBoardList
                apiEndpoint={apiEndpoint}
                t={t}
                onNewBoard={onNewBoard}
                onImport={onImport}
                onOpenBoard={onOpenBoard}
                viewMode={boardViewMode}
                viewToggle={<ViewModeToggle mode={boardViewMode} t={t} onChange={setBoardViewMode} />}
              />
            ) : (
              <ArticleList
                apiEndpoint={apiEndpoint}
                t={t}
                onOpenArticle={onOpenArticle}
                viewMode={articleViewMode}
                viewToggle={<ViewModeToggle mode={articleViewMode} t={t} onChange={setArticleViewMode} />}
              />
            )}
          </div>
        </div>
      </SignedIn>
    </main>
  );
}
