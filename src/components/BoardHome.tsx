import { SignedIn, SignedOut, UserButton, useAuth, useOrganization, useOrganizationList } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, ChevronDown, FilePlus2, FileText, FileUp, FolderOpen, Images, LayoutGrid, List, Plus, RefreshCw, Send, Sparkles, Trash2, UserPlus } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { AgentSelect } from './AgentSelect';
import { ArticleList } from './ArticleLibrary';
import { AuthPanel } from './AuthPanel';
import { LanguageToggle } from './LanguageToggle';
import { ThemeToggle } from './ThemeToggle';
import { ARTICLE_REFERENCE_MIN_HEIGHT, ARTICLE_REFERENCE_WIDTH, getArticleReferenceLayout } from '../articleLayout';
import { getAgentLayout, getGenerationAgents } from '../agents';
import { buildGeneratedDiagramShapes, hasGeneratedDiagramContent } from '../diagramGeneration';
import type { GeneratedDiagram } from '../diagramGeneration';
import type { Messages } from '../i18n';
import type { AgentLayout, AgentSummary, ArticleSummary, BoardShape, BoardSnapshot, BoardSummary, Language, ProjectSummary } from '../types';

export type HomeViewMode = 'cards' | 'list';
type HomeSection = 'generate' | 'boards' | 'articles' | 'agents';
type GenerationKind = 'article' | 'board';

type GeneratedBoardResponse = {
  board?: {
    name?: string;
    agent?: string;
    agentId?: string;
    agentLayout?: AgentLayout;
    diagram?: GeneratedDiagram;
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
  onNewBoard: (scope?: Scope) => void;
  onImport: () => void;
  onOpenAssets: () => void;
  onOpenAgent: (agentId: string, scope: Scope) => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string, snapshot: BoardSnapshot) => void;
};

type Scope = {
  workspaceId: string;
  projectId: string;
};

type GetToken = ReturnType<typeof useAuth>['getToken'];

function getWorkspaceToken(getToken: GetToken, workspaceId: string) {
  return workspaceId && workspaceId !== 'default' ? getToken({ organizationId: workspaceId, skipCache: true }) : getToken();
}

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

function createAgentId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildGeneratedBoardShapes(articles: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>, name: string, layout: AgentLayout): BoardShape[] {
  const cardWidth = ARTICLE_REFERENCE_WIDTH;
  const cardHeights = articles.map((article) => getArticleReferenceLayout({ title: article.title, width: cardWidth }).height);
  const cardHeight = Math.max(ARTICLE_REFERENCE_MIN_HEIGHT, ...cardHeights);
  const gapX = layout === 'travel' ? 92 : 72;
  const gapY = layout === 'travel' ? 78 : 68;
  const columns = layout === 'travel' ? Math.min(4, Math.max(1, articles.length)) : Math.min(3, Math.max(1, articles.length));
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
      y: startY + row * (cardHeight + gapY) + (layout === 'travel' && row % 2 === 1 ? 26 : 0),
      width: cardWidth,
      height: cardHeights[index] ?? cardHeight,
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
      stroke: layout === 'travel' ? '#0891b2' : layout === 'architecture' ? '#7c3aed' : '#0f766e',
      strokeWidth: 3,
      routing: layout === 'travel' ? 'elbow' : 'straight',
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
  scope,
}: Pick<BoardHomeProps, 'apiEndpoint' | 'language' | 't' | 'onOpenArticle' | 'onOpenBoard'> & { scope: Scope }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<GenerationKind>('board');
  const [agentId, setAgentId] = useState('');
  const [status, setStatus] = useState('');
  const [generating, setGenerating] = useState(false);
  const [results, setResults] = useState<GenerationResult[]>([]);
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const agentsQuery = useQuery({
    queryKey: ['agents', endpoint, scope.workspaceId, scope.projectId],
    enabled: Boolean(endpoint),
    queryFn: async () => {
      if (!endpoint) return [];
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const query = `workspaceId=${encodeURIComponent(scope.workspaceId)}&projectId=${encodeURIComponent(scope.projectId)}`;
      const response = await fetch(`${endpoint}/agents?${query}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load agents');
      const data = (await response.json()) as { agents?: AgentSummary[] };
      return data.agents ?? [];
    },
  });
  const generationAgents = useMemo(() => getGenerationAgents(agentsQuery.data ?? []), [agentsQuery.data]);

  useEffect(() => {
    if (!generationAgents.length) {
      setAgentId('');
    } else if (!generationAgents.some((agent) => agent.agentId === agentId)) {
      setAgentId(generationAgents[0].agentId);
    }
  }, [agentId, generationAgents]);

  const generate = async () => {
    const trimmedPrompt = prompt.trim();
    if (!endpoint) {
      setStatus(t.noDatabase);
      return;
    }
    if (!trimmedPrompt) {
      setStatus(t.promptRequired);
      return;
    }
    if (!agentId) {
      setStatus(t.aiAgentRequired);
      return;
    }

    setGenerating(true);
    setStatus(kind === 'board' ? t.generatingBoard : t.generatingContent);
    try {
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const response = await fetch(`${endpoint}/${kind === 'board' ? 'boards/generate-content' : 'articles/generate-document'}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: trimmedPrompt,
          language,
          agentId,
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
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
      const generatedDiagram = data.board?.diagram;
      const generatedArticles = data.board?.articles ?? [];
      if (!hasGeneratedDiagramContent(generatedDiagram) && !generatedArticles.length) throw new Error('Missing generated board');
      const boardId = createBoardId();
      const boardName = data.board?.name?.trim() || t.appTitle;
      const generatedLayout = data.board?.agentLayout || getAgentLayout(data.board?.agentId || data.board?.agent || agentId);
      const generatedShapes = hasGeneratedDiagramContent(generatedDiagram)
        ? buildGeneratedDiagramShapes(generatedDiagram, boardName, generatedLayout)
        : buildGeneratedBoardShapes(generatedArticles, boardName, generatedLayout);
      const snapshot: BoardSnapshot = {
        version: 1,
        boardId,
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        name: boardName,
        savedAt: new Date().toISOString(),
        language,
        shapes: generatedShapes,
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
          excerpt: hasGeneratedDiagramContent(generatedDiagram)
            ? `${generatedDiagram?.type === 'sequence' ? generatedDiagram.messages?.length ?? 0 : generatedDiagram?.nodes?.length ?? 0} ${t.diagramNodes}`
            : `${generatedArticles.length} ${t.articles}`,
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
          <AgentSelect agents={generationAgents} value={agentId} label={t.aiAgent} emptyLabel={t.noGenerationAgents} disabled={generating} onChange={setAgentId} />
          <button type="button" className="primary-button" disabled={generating || !agentId} onClick={() => void generate()}>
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
  scope,
}: Pick<BoardHomeProps, 'apiEndpoint' | 't' | 'onImport' | 'onNewBoard' | 'onOpenBoard'> & { viewMode: HomeViewMode; viewToggle: ReactNode; scope: Scope }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [openingBoardId, setOpeningBoardId] = useState<string>();
  const listUrl = apiEndpoint ? `${apiEndpoint.replace(/\/$/, '')}/boards?workspaceId=${encodeURIComponent(scope.workspaceId)}&projectId=${encodeURIComponent(scope.projectId)}` : undefined;

  const boardsQuery = useQuery({
    queryKey: ['boards', listUrl, scope.workspaceId, scope.projectId],
    enabled: Boolean(listUrl),
    queryFn: async () => {
      if (!listUrl) return [];
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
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
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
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
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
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
          <button type="button" className="primary-button" onClick={() => onNewBoard(scope)}>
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

function AgentCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  return (
    <>
      {Array.from({ length: viewMode === 'cards' ? 3 : 4 }).map((_, index) => (
        <article key={index} className="article-card skeleton-card" aria-hidden="true">
          {viewMode === 'cards' ? <div className="agent-card-preview skeleton-media" /> : null}
          <div className="article-card-content">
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

function AgentList({
  apiEndpoint,
  t,
  onOpenAgent,
  viewMode,
  viewToggle,
  scope,
}: Pick<BoardHomeProps, 'apiEndpoint' | 't' | 'onOpenAgent'> & { viewMode: HomeViewMode; viewToggle: ReactNode; scope: Scope }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [status, setStatus] = useState('');
  const listUrl = endpoint ? `${endpoint}/agents?workspaceId=${encodeURIComponent(scope.workspaceId)}&projectId=${encodeURIComponent(scope.projectId)}` : undefined;

  const agentsQuery = useQuery({
    queryKey: ['agents', endpoint, scope.workspaceId, scope.projectId],
    enabled: Boolean(listUrl),
    queryFn: async () => {
      if (!listUrl) return [];
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const response = await fetch(listUrl, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to list agents');
      const data = (await response.json()) as { agents?: AgentSummary[] };
      return data.agents ?? [];
    },
  });

  const agents = agentsQuery.data ?? [];
  const loading = agentsQuery.isPending || agentsQuery.isFetching;

  const loadAgents = () => {
    if (!listUrl) {
      setStatus(t.noDatabase);
      return;
    }
    setStatus('');
    void agentsQuery.refetch();
  };

  const deleteAgentMutation = useMutation({
    mutationFn: async (agentId: string) => {
      if (!endpoint) throw new Error('Missing endpoint');
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const response = await fetch(`${endpoint}/agents/${encodeURIComponent(agentId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to delete agent');
    },
    onSuccess: () => {
      setStatus(t.deleted);
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: () => {
      setStatus(t.agentDeleteFailed);
    },
  });

  const isBusy = loading || deleteAgentMutation.isPending;

  return (
    <section className="board-home-section agent-list-section">
      <div className="board-home-section-header">
        <h2>{t.agents}</h2>
        <div className="board-home-actions">
          {viewToggle}
          <button type="button" className="primary-button" onClick={() => onOpenAgent(createAgentId(), scope)}>
            <FilePlus2 size={16} />
            {t.newAgent}
          </button>
          <button type="button" className="ghost-button" disabled={isBusy} onClick={loadAgents}>
            <RefreshCw size={16} />
            {t.refresh}
          </button>
        </div>
      </div>
      {status ? <p className="board-home-status">{status}</p> : null}
      <div className={viewMode === 'cards' ? 'article-list cards agent-list' : 'article-list agent-list'}>
        {agentsQuery.isError ? <div className="empty-state">{t.agentsLoadFailed}</div> : null}
        {agentsQuery.isPending ? <AgentCardSkeleton viewMode={viewMode} /> : null}
        {agents.length === 0 && !loading && !agentsQuery.isError ? <div className="empty-state">{t.noAgents}</div> : null}
        {agents.map((agent) => (
          <article
            key={agent.agentId}
            className="article-card agent-card"
            role="button"
            tabIndex={0}
            onClick={() => onOpenAgent(agent.agentId, scope)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpenAgent(agent.agentId, scope);
              }
            }}
          >
            {viewMode === 'cards' ? (
              <>
                <div className="agent-card-preview" aria-hidden="true">
                  <Bot size={34} />
                  <span />
                  <span />
                </div>
                <div className="article-card-content">
                  <strong>{agent.name}</strong>
                  <span>{agent.description || t.emptyAgent}</span>
                </div>
                <div className="card-actions">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenAgent(agent.agentId, scope);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openAgent}
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    title={t.deleteAgent}
                    aria-label={t.deleteAgent}
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      deleteAgentMutation.mutate(agent.agentId);
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="article-card-content">
                  <strong>{agent.name}</strong>
                  <span>{agent.description || t.emptyAgent}</span>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  title={t.deleteAgent}
                  aria-label={t.deleteAgent}
                  disabled={isBusy}
                  onClick={(event) => {
                    event.stopPropagation();
                    deleteAgentMutation.mutate(agent.agentId);
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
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
  onOpenAgent,
  onOpenArticle,
  onOpenBoard,
}: BoardHomeProps) {
  const [boardViewMode, setBoardViewMode] = useState<HomeViewMode>('cards');
  const [articleViewMode, setArticleViewMode] = useState<HomeViewMode>('cards');
  const [agentViewMode, setAgentViewMode] = useState<HomeViewMode>('cards');
  const [activeSection, setActiveSection] = useState<HomeSection>('generate');
  const [scope, setScope] = useState<Scope>({ workspaceId: 'default', projectId: 'default' });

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
        <OrganizationWorkspaceGate scope={scope} t={t} onScopeChange={setScope}>
          {(activeScope) => (
            <>
              <header className="board-home-header">
                <div className="brand">
                  <div className="mark" />
                  <div>
                    <WorkspaceSwitcher scope={activeScope} t={t} onScopeChange={setScope} />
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
                  <ProjectNav apiEndpoint={apiEndpoint} scope={activeScope} t={t} onScopeChange={setScope} />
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
                  <button type="button" className={activeSection === 'agents' ? 'active' : ''} onClick={() => setActiveSection('agents')}>
                    <Bot size={16} />
                    <span>{t.agents}</span>
                  </button>
                </aside>
                <div className="home-content">
                  {activeSection === 'generate' ? (
                    <HomeGenerationBox apiEndpoint={apiEndpoint} language={language} scope={activeScope} t={t} onOpenArticle={onOpenArticle} onOpenBoard={onOpenBoard} />
                  ) : activeSection === 'boards' ? (
                    <SavedBoardList
                      apiEndpoint={apiEndpoint}
                      t={t}
                      onNewBoard={onNewBoard}
                      onImport={onImport}
                      onOpenBoard={onOpenBoard}
                      scope={activeScope}
                      viewMode={boardViewMode}
                      viewToggle={<ViewModeToggle mode={boardViewMode} t={t} onChange={setBoardViewMode} />}
                    />
                  ) : activeSection === 'articles' ? (
                    <ArticleList
                      apiEndpoint={apiEndpoint}
                      t={t}
                      onOpenArticle={onOpenArticle}
                      workspaceId={activeScope.workspaceId}
                      projectId={activeScope.projectId}
                      viewMode={articleViewMode}
                      viewToggle={<ViewModeToggle mode={articleViewMode} t={t} onChange={setArticleViewMode} />}
                    />
                  ) : (
                    <AgentList
                      apiEndpoint={apiEndpoint}
                      t={t}
                      onOpenAgent={onOpenAgent}
                      scope={activeScope}
                      viewMode={agentViewMode}
                      viewToggle={<ViewModeToggle mode={agentViewMode} t={t} onChange={setAgentViewMode} />}
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </OrganizationWorkspaceGate>
      </SignedIn>
    </main>
  );
}

function OrganizationWorkspaceGate({
  children,
  scope,
  t,
  onScopeChange,
}: Pick<BoardHomeProps, 't'> & {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  children: (scope: Scope) => ReactNode;
}) {
  const auth = useAuth();
  const { isLoaded, createOrganization, setActive, userMemberships } = useOrganizationList({ userMemberships: true });
  const [workspaceName, setWorkspaceName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState('');
  const memberships = userMemberships.data ?? [];
  const firstWorkspaceId = memberships[0]?.organization.id;

  useEffect(() => {
    if (!auth.isSignedIn || !isLoaded || auth.orgId || !firstWorkspaceId || !setActive) return;
    void setActive({ organization: firstWorkspaceId });
  }, [auth.isSignedIn, auth.orgId, firstWorkspaceId, isLoaded, setActive]);

  useEffect(() => {
    if (auth.isSignedIn && auth.orgId && scope.workspaceId !== auth.orgId) {
      onScopeChange({ workspaceId: auth.orgId, projectId: 'default' });
    }
  }, [auth.isSignedIn, auth.orgId, onScopeChange, scope.workspaceId]);

  const createWorkspace = async () => {
    if (!isLoaded || !createOrganization || !setActive) return;

    setSubmitting(true);
    setStatus('');
    try {
      const organization = await createOrganization({ name: workspaceName.trim() || t.newWorkspace });
      await setActive({ organization: organization.id });
      onScopeChange({ workspaceId: organization.id, projectId: 'default' });
      setWorkspaceName('');
      void userMemberships.revalidate?.();
    } catch {
      setStatus(t.workspaceCreateFailed);
    } finally {
      setSubmitting(false);
    }
  };

  if (!auth.isLoaded || !isLoaded || userMemberships.isLoading) {
    return (
      <section className="auth-config-panel">
        <p className="board-home-status">{t.loading}</p>
      </section>
    );
  }

  if (!auth.orgId) {
    return (
      <section className="auth-config-panel">
        <h2>{t.organizationRequiredTitle}</h2>
        <p className="board-home-status">{t.organizationRequiredSubtitle}</p>
        {memberships.length ? (
          <div className="workspace-project-group">
            {memberships.map((membership) => (
              <button key={membership.organization.id} type="button" disabled={submitting} onClick={() => void setActive?.({ organization: membership.organization.id })}>
                {membership.organization.name}
              </button>
            ))}
          </div>
        ) : null}
        <div className="workspace-project-create editing">
          <input value={workspaceName} placeholder={t.workspaceNamePlaceholder} disabled={submitting} onChange={(event) => setWorkspaceName(event.target.value)} />
          <div className="create-actions">
            <button type="button" disabled={submitting} onClick={() => void createWorkspace()}>
              {t.confirm}
            </button>
          </div>
        </div>
        {status ? <p className="board-home-status">{status}</p> : null}
      </section>
    );
  }

  const activeScope = {
    workspaceId: auth.orgId,
    projectId: scope.workspaceId === auth.orgId ? scope.projectId : 'default',
  };

  return <>{children(activeScope)}</>;
}

function WorkspaceSwitcher({
  scope,
  t,
  onScopeChange,
}: Pick<BoardHomeProps, 't'> & {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
}) {
  const auth = useAuth();
  const { organization } = useOrganization();
  const { isLoaded, createOrganization, setActive, userMemberships } = useOrganizationList({ userMemberships: true });
  const [workspaceName, setWorkspaceName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteStatus, setInviteStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [inviting, setInviting] = useState(false);
  const workspaces = userMemberships.data?.map((membership) => membership.organization) ?? [];
  const currentWorkspace = organization || workspaces.find((workspace) => workspace.id === (auth.orgId || scope.workspaceId));
  const canInvite =
    auth.isSignedIn &&
    Boolean(organization) &&
    (auth.has({ permission: 'org:sys_memberships:manage' }) || auth.has({ role: 'org:admin' }));

  useEffect(() => {
    setInviteEmail('');
    setInviteStatus('');
  }, [organization?.id]);

  const createWorkspace = async () => {
    if (!isLoaded || !createOrganization || !setActive) return;

    setSubmitting(true);
    try {
      const nextOrganization = await createOrganization({ name: workspaceName.trim() || t.newWorkspace });
      await setActive({ organization: nextOrganization.id });
      setWorkspaceName('');
      setCreating(false);
      onScopeChange({ workspaceId: nextOrganization.id, projectId: 'default' });
      setOpen(false);
      void userMemberships.revalidate?.();
    } finally {
      setSubmitting(false);
    }
  };

  const inviteMember = async () => {
    const emailAddress = inviteEmail.trim();
    if (!organization || !emailAddress) return;

    setInviting(true);
    setInviteStatus('');
    try {
      await organization.inviteMember({ emailAddress, role: 'org:member' });
      setInviteEmail('');
      setInviteStatus(t.inviteSent);
    } catch {
      setInviteStatus(t.inviteFailed);
    } finally {
      setInviting(false);
    }
  };

  return (
    <div className="workspace-switcher">
      <button type="button" className="workspace-title-button" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <span>{currentWorkspace?.name || t.boardLibrary}</span>
        <ChevronDown size={16} />
      </button>
      {open ? (
        <div className="workspace-popover">
          <div className="workspace-project-group">
            <span>{t.workspaces}</span>
            {workspaces.map((workspace) => (
              <button
                key={workspace.id}
                type="button"
                className={workspace.id === scope.workspaceId ? 'active' : ''}
                disabled={submitting}
                onClick={() => {
                  void setActive?.({ organization: workspace.id });
                  onScopeChange({ workspaceId: workspace.id, projectId: 'default' });
                  setOpen(false);
                }}
              >
                {workspace.name}
              </button>
            ))}
            {creating ? (
              <div className="workspace-project-create editing">
                <input autoFocus value={workspaceName} placeholder={t.workspaceNamePlaceholder} disabled={submitting} onChange={(event) => setWorkspaceName(event.target.value)} />
                <div className="create-actions">
                  <button type="button" disabled={submitting} onClick={() => void createWorkspace()}>
                    {t.confirm}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setWorkspaceName('');
                      setCreating(false);
                    }}
                  >
                    {t.cancel}
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="create-icon-button" title={t.newWorkspace} aria-label={t.newWorkspace} disabled={!isLoaded || submitting} onClick={() => setCreating(true)}>
                <Plus size={18} />
              </button>
            )}
          </div>
          {canInvite ? (
            <div className="workspace-project-group">
              <span>{t.inviteMember}</span>
              <div className="workspace-project-create editing">
                <input
                  type="email"
                  value={inviteEmail}
                  placeholder={t.memberEmailPlaceholder}
                  disabled={inviting}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void inviteMember();
                    }
                  }}
                />
                <div className="create-actions invite-actions">
                  <button type="button" className="workspace-invite-button" disabled={inviting || !inviteEmail.trim()} onClick={() => void inviteMember()}>
                    <UserPlus size={16} />
                    {t.invite}
                  </button>
                </div>
              </div>
              {inviteStatus ? <p className="board-home-status">{inviteStatus}</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ProjectNav({
  apiEndpoint,
  scope,
  t,
  onScopeChange,
}: Pick<BoardHomeProps, 'apiEndpoint' | 't'> & {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [projectName, setProjectName] = useState('');
  const [creating, setCreating] = useState(false);

  const projectsQuery = useQuery({
    queryKey: ['projects', endpoint, scope.workspaceId],
    enabled: Boolean(endpoint && scope.workspaceId),
    queryFn: async () => {
      if (!endpoint) return [];
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const response = await fetch(`${endpoint}/projects?workspaceId=${encodeURIComponent(scope.workspaceId)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('Failed to load projects');
      const data = (await response.json()) as { projects?: ProjectSummary[] };
      return data.projects ?? [];
    },
  });

  const projects = projectsQuery.data ?? [];

  useEffect(() => {
    const firstProject = projects[0];
    if (firstProject && !projects.some((project) => project.projectId === scope.projectId)) {
      onScopeChange({ workspaceId: scope.workspaceId, projectId: firstProject.projectId });
    }
  }, [onScopeChange, projects, scope.projectId, scope.workspaceId]);

  const createProject = async () => {
    if (!endpoint) return;
    const token = await getWorkspaceToken(getToken, scope.workspaceId);
    const response = await fetch(`${endpoint}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ workspaceId: scope.workspaceId, name: projectName.trim() || t.newProject }),
    });
    if (!response.ok) return;
    const data = (await response.json()) as { project?: ProjectSummary };
    setProjectName('');
    setCreating(false);
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    if (data.project) onScopeChange({ workspaceId: data.project.workspaceId, projectId: data.project.projectId });
  };

  return (
    <div className="workspace-project-panel">
      <div className="workspace-project-group">
        <span>{t.projects}</span>
        {projects.map((project) => (
          <button key={project.projectId} type="button" className={project.projectId === scope.projectId ? 'active' : ''} onClick={() => onScopeChange({ workspaceId: project.workspaceId, projectId: project.projectId })}>
            {project.name}
          </button>
        ))}
        {creating ? (
          <div className="workspace-project-create editing">
            <input autoFocus value={projectName} placeholder={t.projectNamePlaceholder} onChange={(event) => setProjectName(event.target.value)} />
            <div className="create-actions">
              <button type="button" onClick={() => void createProject()}>
                {t.confirm}
              </button>
              <button
                type="button"
                onClick={() => {
                  setProjectName('');
                  setCreating(false);
                }}
              >
                {t.cancel}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="create-icon-button" title={t.newProject} aria-label={t.newProject} onClick={() => setCreating(true)}>
            <Plus size={18} />
          </button>
        )}
      </div>
    </div>
  );
}
