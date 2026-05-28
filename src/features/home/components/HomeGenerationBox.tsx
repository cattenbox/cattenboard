import { useAuth } from '@clerk/clerk-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  FileText,
  FolderOpen,
  LayoutGrid,
  Send,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { WavyBackground } from '@/components/ui/wavy-background';
import { AgentSelect } from '@/features/agents/components/AgentSelect';
import { showToast } from '@/lib/notifications';
import { getAgentLayout, getGenerationAgents } from '@/agents';
import {
  buildGeneratedDiagramShapes,
  hasGeneratedDiagramContent,
} from '@/diagramGeneration';
import type { AgentSummary, BoardSnapshot } from '@/types';
import {
  buildGeneratedBoardShapes,
  createBoardId,
  getWorkspaceToken,
} from '../homeUtils';
import type {
  BoardHomeProps,
  GeneratedArticleResponse,
  GeneratedBoardResponse,
  GenerationKind,
  GenerationResult,
  QuickAction,
  Scope,
} from '../types';
import { ArticlePreviewPlaceholder, BoardPreviewPlaceholder } from './CardPreviews';
import { BoardCardSkeleton } from './HomeSkeletons';
import {
  cardActionsEndClassName,
  cardAsTileClassName,
  cardContentClassName,
  cardDescriptionClassName,
  cardMetaClassName,
  cardStrongClassName,
  cardTitleClassName,
  generationPageClassName,
  generationResultsEmptyClassName,
  generationResultsGridClassName,
  generationResultsSectionClassName,
  quickActionCardClassName,
  quickActionCopyClassName,
  quickActionGridClassName,
  quickActionsSectionClassName,
  sectionHeaderClassName,
  sectionTitleClassName,
} from './homeStyles';

type HomeGenerationBoxProps = Pick<
  BoardHomeProps,
  'apiEndpoint' | 'language' | 't' | 'onOpenArticle' | 'onOpenBoard'
> & {
  scope: Scope;
};

const composerWaveColors = [
  '#ff8ee3',
  '#57d7e0',
  '#dbf1f2',
  '#8b5cf6',
  '#22d3ee',
];

const quickActionToneClassName: Record<QuickAction['tone'], string> = {
  cyan: '[background:linear-gradient(90deg,rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(135deg,#cffafe,#dbeafe)]',
  pink: '[background:linear-gradient(90deg,rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(135deg,#ffe4e6,#fce7f3)]',
  violet: '[background:linear-gradient(90deg,rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(135deg,#ede9fe,#dbeafe)]',
  orange: '[background:linear-gradient(90deg,rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(135deg,#ffedd5,#fef3c7)]',
  blue: '[background:linear-gradient(90deg,rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(135deg,#dbeafe,#e0f2fe)]',
  lime: '[background:linear-gradient(90deg,rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.62)_1px,transparent_1px),linear-gradient(135deg,#ecfccb,#dcfce7)]',
};

function QuickActionArt({ tone }: { tone: QuickAction['tone'] }) {
  return (
    <div
      className={`relative h-24 w-full overflow-hidden rounded-lg border border-slate-200 bg-white [background-size:18px_18px,18px_18px,auto] ${quickActionToneClassName[tone]}`}
      aria-hidden="true"
    >
      <div className="absolute left-4 top-4 h-8 w-16 rounded-md bg-white/80 shadow-sm" />
      <span className="absolute left-10 top-12 h-2 w-28 rounded-full bg-white/80" />
      <div className="absolute bottom-4 right-4 h-2 w-20 rounded-full bg-white/80" />
    </div>
  );
}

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
  const resultsListClassName = [
    generationResultsGridClassName,
    showResultsEmptyState ? generationResultsEmptyClassName : '',
  ]
    .filter(Boolean)
    .join(' ');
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
  const generationAgents = useMemo(
    () => getGenerationAgents(agentsQuery.data ?? []),
    [agentsQuery.data],
  );

  useEffect(() => {
    if (agentsQuery.isError) showToast(t.agentsLoadFailed, 'error');
  }, [agentsQuery.isError, t.agentsLoadFailed]);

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
      showToast(t.noDatabase, 'error');
      return;
    }
    if (!trimmedPrompt) {
      setStatus(t.promptRequired);
      showToast(t.promptRequired, 'warning');
      return;
    }
    if (!agentId) {
      setStatus(t.aiAgentRequired);
      showToast(t.aiAgentRequired, 'warning');
      return;
    }

    setGenerating(true);
    setStatus(kind === 'board' ? t.generatingBoard : t.generatingContent);
    showToast(kind === 'board' ? t.generatingBoard : t.generatingContent, 'loading');
    try {
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const response = await fetch(
        `${endpoint}/${kind === 'board' ? 'boards/generate-content' : 'articles/generate-document'}`,
        {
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
        },
      );
      if (!response.ok) throw new Error('Generation failed');

      if (kind === 'article') {
        const data = (await response.json()) as GeneratedArticleResponse;
        if (!data.article?.articleId)
          throw new Error('Missing generated article');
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
        showToast(t.contentGenerated, 'success');
        return;
      }

      const data = (await response.json()) as GeneratedBoardResponse;
      const generatedDiagram = data.board?.diagram;
      const generatedArticles = data.board?.articles ?? [];
      if (
        !hasGeneratedDiagramContent(generatedDiagram) &&
        !generatedArticles.length
      )
        throw new Error('Missing generated board');
      const boardId = createBoardId();
      const boardName = data.board?.name?.trim() || t.appTitle;
      const generatedLayout =
        data.board?.agentLayout ||
        getAgentLayout(data.board?.agentId || data.board?.agent || agentId);
      const generatedShapes = hasGeneratedDiagramContent(generatedDiagram)
        ? buildGeneratedDiagramShapes(
            generatedDiagram,
            boardName,
            generatedLayout,
          )
        : buildGeneratedBoardShapes(
            generatedArticles,
            boardName,
            generatedLayout,
          );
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
          position: {
            x: window.innerWidth / 2,
            y: window.innerHeight / 2 + 20,
          },
        },
      };
      setResults((current) => [
        {
          id: `board-${boardId}`,
          kind: 'board',
          title: boardName,
          excerpt: hasGeneratedDiagramContent(generatedDiagram)
            ? `${generatedDiagram?.type === 'sequence' ? (generatedDiagram.messages?.length ?? 0) : (generatedDiagram?.nodes?.length ?? 0)} ${t.diagramNodes}`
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
      showToast(t.boardGenerated, 'success');
    } catch {
      const failedMessage = kind === 'board' ? t.boardGenerateFailed : t.contentGenerateFailed;
      setStatus(failedMessage);
      showToast(failedMessage, 'error');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className={generationPageClassName}>
      <section className="relative overflow-visible rounded-none border-0 bg-transparent p-0 shadow-none">
        <div className="mb-4 flex items-start gap-3">
          <Sparkles className="mt-1 text-slate-700" size={18} />
          <div>
            <h2 className="m-0 text-base font-bold text-slate-950">
              {t.homeComposerTitle}
            </h2>
            <p className="m-0 text-sm text-slate-500">
              {t.homeComposerSubtitle}
            </p>
          </div>
        </div>
        <div className="relative">
          <WavyBackground
            containerClassName="pointer-events-none absolute left-1/2 top-2 z-0 h-56 w-[calc(100vw-4rem)] -translate-x-1/2 rounded-none max-[1050px]:w-screen"
            className="hidden"
            colors={composerWaveColors}
            backgroundFill="transparent"
            blur={12}
            speed="slow"
            waveHeight={52}
            waveOpacity={0.6}
            waveWidth={48}
          />
          <div className="relative z-10 rounded-[22px] border-2 border-cyan-100 bg-[#F9F9F9] p-2 shadow-none">
            <Textarea
              className="min-h-40 resize-y rounded-[20px] border border-slate-100 bg-white px-4 py-3.5 focus-visible:ring-0"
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
            <div className="mt-2 flex items-center justify-between gap-3 px-2 text-xs font-semibold text-slate-500">
              <div className="flex items-center gap-2">
                <span
                  className="size-1.5 rounded-sm bg-amber-500"
                  aria-hidden="true"
                />
                <span>{status || t.composerHint}</span>
              </div>
              <span>
                {prompt.length} / 5,000 {t.characters}
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <div
                className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1"
                aria-label={t.generateTarget}
              >
                <Button
                  type="button"
                  variant="ghost"
                  className={[
                    'h-8 gap-1.5 rounded-md px-3 text-sm font-bold',
                    kind === 'article'
                      ? 'bg-(--theme) text-white hover:bg-(--theme) hover:text-white'
                      : 'text-slate-700 hover:bg-white',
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
                    kind === 'board'
                      ? 'bg-(--theme) text-white hover:bg-(--theme) hover:text-white'
                      : 'text-slate-700 hover:bg-white',
                  ].join(' ')}
                  disabled={generating}
                  onClick={() => setKind('board')}
                >
                  <LayoutGrid size={15} />
                  {t.generateBoard}
                </Button>
              </div>

              <div className="flex min-w-0 items-center gap-2">
                <AgentSelect
                  agents={generationAgents}
                  value={agentId}
                  label={t.aiAgent}
                  emptyLabel={t.noGenerationAgents}
                  disabled={generating}
                  onChange={setAgentId}
                />
                <Button
                  type="button"
                  className="h-9 rounded-lg bg-(--theme) px-4 text-sm font-bold text-white hover:bg-(--theme-dark) hover:text-white"
                  disabled={generating || !agentId || !prompt.trim()}
                  onClick={() => void generate()}
                >
                  <Send size={16} />
                  {generating ? t.loading : t.generate}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={quickActionsSectionClassName}>
        <div className={sectionHeaderClassName}>
          <h2 className={sectionTitleClassName}>{t.quickActions}</h2>
        </div>
        <div className={quickActionGridClassName}>
          {quickActions.map((action) => (
            <article
              key={action.title}
              className={`${quickActionCardClassName} flex`}
            >
              <QuickActionArt tone={action.tone} />
              <div className={quickActionCopyClassName}>
                <h3 className={cardTitleClassName}>{action.title}</h3>
                <p className={cardDescriptionClassName}>{action.description}</p>
                <Button
                  type="button"
                  variant="outline"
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

      <section className={generationResultsSectionClassName}>
        <div className={sectionHeaderClassName}>
          <h2 className={sectionTitleClassName}>{t.generatedResults}</h2>
        </div>
        <div className={resultsListClassName}>
          {generating ? <BoardCardSkeleton viewMode="cards" /> : null}
          {showResultsEmptyState ? (
            <EmptyListState message={t.noGeneratedResults} />
          ) : null}
          {results.map((result) =>
            result.kind === 'board' ? (
              <article
                key={result.id}
                className={cardAsTileClassName}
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
                <BoardPreviewPlaceholder />
                <div className={cardContentClassName}>
                  <h3 className={cardTitleClassName}>{result.title}</h3>
                  <p className={cardMetaClassName}>{result.excerpt}</p>
                </div>
                <div className={cardActionsEndClassName}>
                  <Button
                    type="button"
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
                className={cardAsTileClassName}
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
                <ArticlePreviewPlaceholder />
                <div className={cardContentClassName}>
                  <strong className={cardStrongClassName}>{result.title}</strong>
                  <span className={`${cardMetaClassName} line-clamp-3`}>{result.excerpt}</span>
                </div>
                <div className={cardActionsEndClassName}>
                  <Button
                    type="button"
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
