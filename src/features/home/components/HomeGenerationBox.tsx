import { useAuth } from '@clerk/clerk-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FileText, FolderOpen, LayoutGrid, Send, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { AgentSelect } from '@/features/agents/components/AgentSelect';
import { getAgentLayout, getGenerationAgents } from '@/agents';
import { buildGeneratedDiagramShapes, hasGeneratedDiagramContent } from '@/diagramGeneration';
import type { AgentSummary, BoardSnapshot } from '@/types';
import { buildGeneratedBoardShapes, createBoardId, getWorkspaceToken } from '../homeUtils';
import type { BoardHomeProps, GeneratedArticleResponse, GeneratedBoardResponse, GenerationKind, GenerationResult, QuickAction, Scope } from '../types';
import { BoardCardSkeleton } from './HomeSkeletons';

type HomeGenerationBoxProps = Pick<BoardHomeProps, 'apiEndpoint' | 'language' | 't' | 'onOpenArticle' | 'onOpenBoard'> & {
  scope: Scope;
};

export function HomeGenerationBox({
  apiEndpoint,
  language,
  t,
  onOpenArticle,
  onOpenBoard,
  scope,
}: HomeGenerationBoxProps) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<GenerationKind>('board');
  const [agentId, setAgentId] = useState('');
  const [status, setStatus] = useState('');
  const [generating, setGenerating] = useState(false);
  const [results, setResults] = useState<GenerationResult[]>([]);
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const showResultsEmptyState = !generating && results.length === 0;
  const resultsListClassName = ['board-list article-list cards generated-results-list', showResultsEmptyState ? 'is-empty' : ''].filter(Boolean).join(' ');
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

  const quickActions = useMemo<QuickAction[]>(
    () => [
      {
        title: t.quickActionDiagramTitle,
        description: t.quickActionDiagramDescription,
        prompt: t.quickActionDiagramPrompt,
        kind: 'board',
        tone: 'cyan',
      },
      {
        title: t.quickActionArticleTitle,
        description: t.quickActionArticleDescription,
        prompt: t.quickActionArticlePrompt,
        kind: 'article',
        tone: 'pink',
      },
      {
        title: t.quickActionArchitectureTitle,
        description: t.quickActionArchitectureDescription,
        prompt: t.quickActionArchitecturePrompt,
        kind: 'board',
        tone: 'violet',
      },
      {
        title: t.quickActionCampaignTitle,
        description: t.quickActionCampaignDescription,
        prompt: t.quickActionCampaignPrompt,
        kind: 'board',
        tone: 'orange',
      },
      {
        title: t.quickActionResearchTitle,
        description: t.quickActionResearchDescription,
        prompt: t.quickActionResearchPrompt,
        kind: 'article',
        tone: 'blue',
      },
      {
        title: t.quickActionMeditationTitle,
        description: t.quickActionMeditationDescription,
        prompt: t.quickActionMeditationPrompt,
        kind: 'article',
        tone: 'lime',
      },
    ],
    [t],
  );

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
      <section className="rounded-lg border border-slate-200 bg-white/95 p-4 shadow-sm backdrop-blur-md">
        <div className="mb-4 flex items-start gap-3">
          <Sparkles className="mt-1 text-[color:var(--theme)]" size={18} />
          <div>
            <h2 className="m-0 text-base font-bold text-slate-950">{t.homeComposerTitle}</h2>
            <p className="m-0 text-sm text-slate-500">{t.homeComposerSubtitle}</p>
          </div>
        </div>
        <div className="rounded-[22px] bg-[linear-gradient(185deg,#ff8ee3_15%,#57d7e0_39%,#dbf1f2_85%)] p-0.5 shadow-[0_0_0_4px_white]">
          <Textarea
            className="min-h-[160px] resize-y rounded-[20px] border-0 bg-white px-4 py-3.5 shadow-none focus-visible:ring-0"
            value={prompt}
            placeholder={t.homeComposerPlaceholder}
            disabled={generating}
            maxLength={5000}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                void generate();
              }
            }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 text-xs font-semibold text-slate-500">
          <div className="flex items-center gap-2">
            <span className="size-1.5 rounded-sm bg-amber-500" aria-hidden="true" />
            <span>{status || t.composerHint}</span>
          </div>
          <span>
            {prompt.length} / 5,000 {t.characters}
          </span>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1" aria-label={t.generateTarget}>
            <Button
              type="button"
              variant="ghost"
              className={[
                'h-8 gap-1.5 rounded-md px-3 text-sm font-bold',
                kind === 'article' ? 'bg-[color:var(--theme)] text-white hover:bg-[color:var(--theme)] hover:text-white' : 'text-slate-700 hover:bg-white',
              ].join(' ')}
              disabled={generating}
              onClick={() => setKind('article')}
            >
              <FileText size={15} />
              {t.generateArticle}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className={[
                'h-8 gap-1.5 rounded-md px-3 text-sm font-bold',
                kind === 'board' ? 'bg-[color:var(--theme)] text-white hover:bg-[color:var(--theme)] hover:text-white' : 'text-slate-700 hover:bg-white',
              ].join(' ')}
              disabled={generating}
              onClick={() => setKind('board')}
            >
              <LayoutGrid size={15} />
              {t.generateBoard}
            </Button>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <AgentSelect agents={generationAgents} value={agentId} label={t.aiAgent} emptyLabel={t.noGenerationAgents} disabled={generating} onChange={setAgentId} />
            <Button
              type="button"
              className="h-9 rounded-lg bg-[color:var(--theme)] px-4 text-sm font-bold text-white shadow-[0_10px_22px_rgba(var(--theme-rgb),0.20)] hover:bg-[color:var(--theme-dark)] hover:text-white"
              disabled={generating || !agentId}
              onClick={() => void generate()}
            >
              <Send size={16} />
              {generating ? t.loading : t.generate}
            </Button>
          </div>
        </div>
      </section>

      <section className="quick-actions-section">
        <div className="board-home-section-header">
          <h2>{t.quickActions}</h2>
        </div>
        <div className="quick-action-grid">
          {quickActions.map((action) => (
            <article key={action.title} className={`quick-action-card ${action.tone}`}>
              <div className="quick-action-art" aria-hidden="true">
                <span />
              </div>
              <div className="quick-action-copy">
                <h3>{action.title}</h3>
                <p>{action.description}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="ghost-button"
                  onClick={() => {
                    setKind(action.kind);
                    setPrompt(action.prompt);
                    setStatus('');
                  }}
                >
                  {t.tryNow}
                  <ArrowRight size={14} />
                </Button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="board-home-section generation-results-section">
        <div className="board-home-section-header">
          <h2>{t.generatedResults}</h2>
        </div>
        <div className={resultsListClassName}>
          {generating ? <BoardCardSkeleton viewMode="cards" /> : null}
          {showResultsEmptyState ? <EmptyListState message={t.noGeneratedResults} /> : null}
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
                  <Button
                    type="button"
                    className="primary-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenBoard(result.boardId, result.snapshot);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openBoard}
                  </Button>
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
                  <Button
                    type="button"
                    className="primary-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenArticle(result.articleId);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openArticle}
                  </Button>
                </div>
              </article>
            ),
          )}
        </div>
      </section>
    </div>
  );
}
