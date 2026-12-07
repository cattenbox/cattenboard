import { useAppAuth } from '@/lib/appAuth';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  FileText,
  FolderOpen,
  LayoutGrid,
  LayoutTemplate,
  Send,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppContext } from '@/AppContext';
import {
  buildAsyncAiHeaders,
  parseAiActionResponse,
} from '@/features/ai-jobs/aiJobApi';
import { extractCommittedModeFromJob } from '@/features/ai-jobs/useAiJobStream';
import {
  DEFAULT_SNAPSHOT_VIEWPORT,
  ensureSnapshotViewport,
  resolveNewBoardOpenPayload,
} from '@/features/ai-jobs/aiJobClientHelpers';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { WavyBackground } from '@/components/ui/wavy-background';
import { AgentSelect } from '@/features/agents/components/AgentSelect';
import { readAiErrorMessage } from '@/lib/apiErrors';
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
  'apiEndpoint' | 'language' | 't' | 'onOpenArticle' | 'onOpenBoard' | 'onUsageLimitExceeded'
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
  cyan: 'bg-gradient-to-tr from-cyan-500/5 to-cyan-500/12 dark:from-cyan-500/3 dark:to-cyan-500/10',
  pink: 'bg-gradient-to-tr from-pink-500/5 to-pink-500/12 dark:from-pink-500/3 dark:to-pink-500/10',
  violet: 'bg-gradient-to-tr from-violet-500/5 to-violet-500/12 dark:from-violet-500/3 dark:to-violet-500/10',
  orange: 'bg-gradient-to-tr from-orange-500/5 to-orange-500/12 dark:from-orange-500/3 dark:to-orange-500/10',
  blue: 'bg-gradient-to-tr from-blue-500/5 to-blue-500/12 dark:from-blue-500/3 dark:to-blue-500/10',
  lime: 'bg-gradient-to-tr from-lime-500/5 to-lime-500/12 dark:from-lime-500/3 dark:to-lime-500/10',
  rose: 'bg-gradient-to-tr from-rose-500/5 to-rose-500/12 dark:from-rose-500/3 dark:to-rose-500/10',
  amber: 'bg-gradient-to-tr from-amber-500/5 to-amber-500/12 dark:from-amber-500/3 dark:to-amber-500/10',
};

function QuickActionArt({ tone }: { tone: QuickAction['tone'] }) {
  const getIllustration = () => {
    switch (tone) {
      case 'cyan': // Diagram / Node Map
        return (
          <svg className="absolute inset-0 size-full stroke-cyan-500/30" fill="none" strokeWidth="2">
            <path d="M40 50 L90 30 M90 30 L140 50 M90 30 L90 80 M90 80 L40 68 M90 80 L140 68" strokeDasharray="3 3" />
            <circle cx="40" cy="50" r="5" className="fill-cyan-400 stroke-white dark:stroke-slate-950 stroke-2" />
            <circle cx="90" cy="30" r="7" className="fill-cyan-500 stroke-white dark:stroke-slate-950 stroke-2" />
            <circle cx="140" cy="50" r="5" className="fill-cyan-400 stroke-white dark:stroke-slate-950 stroke-2" />
            <circle cx="90" cy="80" r="6" className="fill-cyan-500 stroke-white dark:stroke-slate-950 stroke-2" />
            <circle cx="40" cy="68" r="4" className="fill-cyan-300 stroke-white dark:stroke-slate-950 stroke-2" />
            <circle cx="140" cy="68" r="4" className="fill-cyan-300 stroke-white dark:stroke-slate-950 stroke-2" />
          </svg>
        );
      case 'pink': // Article / Text lines
        return (
          <svg className="absolute inset-0 size-full stroke-pink-500/20" fill="none" strokeWidth="2">
            <path d="M 25 35 H 125 M 25 50 H 155 M 25 65 H 140 M 25 80 H 90" strokeLinecap="round" />
            <rect x="135" y="22" width="20" height="20" rx="4" className="fill-pink-100 dark:fill-pink-950/20 stroke-pink-400" />
          </svg>
        );
      case 'violet': // Architecture / Overlapping Layouts
        return (
          <svg className="absolute inset-0 size-full stroke-violet-500/20" fill="none" strokeWidth="1.5">
            <rect x="25" y="22" width="45" height="30" rx="6" className="fill-violet-50 dark:fill-violet-950/10 stroke-violet-400" />
            <rect x="85" y="22" width="60" height="30" rx="6" className="fill-violet-50 dark:fill-violet-950/10 stroke-violet-400" />
            <rect x="55" y="62" width="70" height="30" rx="6" className="fill-violet-100 dark:fill-violet-900/20 stroke-violet-500" strokeWidth="2" />
            <path d="M 47 52 V 62 M 115 52 V 62" />
          </svg>
        );
      case 'orange': // Timeline / Roadmap / Steps
        return (
          <svg className="absolute inset-0 size-full stroke-orange-500/25" fill="none" strokeWidth="2">
            <path d="M 25 50 H 155" strokeDasharray="4 4" />
            <circle cx="35" cy="50" r="6" className="fill-orange-400 stroke-white dark:stroke-slate-950 stroke-2" />
            <circle cx="90" cy="50" r="6" className="fill-orange-500 stroke-white dark:stroke-slate-950 stroke-2" />
            <circle cx="145" cy="50" r="6" className="fill-orange-400 stroke-white dark:stroke-slate-950 stroke-2" />
            <path d="M 30 70 H 60 M 85 70 H 115 M 135 70 H 160" strokeWidth="1.5" />
          </svg>
        );
      case 'blue': // Research Summary
        return (
          <svg className="absolute inset-0 size-full stroke-blue-500/20" fill="none" strokeWidth="2">
            <rect x="30" y="22" width="55" height="50" rx="6" className="fill-blue-50 dark:fill-blue-950/10 stroke-blue-400" />
            <path d="M 40 34 H 75 M 40 46 H 65 M 40 58 H 70" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="115" cy="48" r="14" className="fill-blue-100 dark:fill-blue-900/30 stroke-blue-400" />
            <path d="M 125 58 L 140 73" strokeWidth="3" strokeLinecap="round" stroke="rgba(59, 130, 246, 0.6)" />
          </svg>
        );
      case 'lime': // Guides / Manuals
        return (
          <svg className="absolute inset-0 size-full stroke-lime-500/25" fill="none" strokeWidth="1.5">
            <path d="M 45 35 H 125 M 45 48 H 135 M 45 61 H 115 M 45 74 H 95" strokeWidth="2" strokeLinecap="round" />
            <path d="M 28 20 A 4 4 0 0 1 32 24 V 88 A 4 4 0 0 1 28 92 Z" className="fill-lime-400/80 stroke-lime-500" strokeWidth="1" />
          </svg>
        );
      case 'rose': // Foodie
        return (
          <svg className="absolute inset-0 size-full stroke-rose-500/25" fill="none" strokeWidth="1.5">
            <rect x="30" y="22" width="60" height="50" rx="6" className="fill-rose-50 dark:fill-rose-950/10 stroke-rose-400" />
            <path d="M 40 34 H 80 M 40 46 H 70 M 40 58 H 75" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M 125 35 C 120 35 115 40 115 45 C 115 48 117 50 120 52 C 115 54 110 58 110 65 H 140 C 140 58 135 54 130 52 C 133 50 135 48 135 45 C 135 40 130 35 125 35 Z" className="fill-rose-100 dark:fill-rose-900/30 stroke-rose-400" strokeWidth="1.5" />
            <rect x="115" y="65" width="20" height="6" rx="2" className="fill-rose-200 dark:fill-rose-800 stroke-rose-500" strokeWidth="1" />
          </svg>
        );
      case 'amber': // Travel Assistant
        return (
          <svg className="absolute inset-0 size-full stroke-amber-500/25" fill="none" strokeWidth="1.5">
            <path d="M 30 25 L 60 35 L 90 25 L 120 35 V 75 L 90 65 L 60 75 L 30 65 Z" className="fill-amber-50 dark:fill-amber-950/10 stroke-amber-400" strokeLinejoin="round" />
            <path d="M 45 45 Q 75 60 75 40 Q 75 20 105 45" stroke="rgba(245, 158, 11, 0.4)" strokeWidth="2" strokeDasharray="3 3" />
            <path d="M 145 35 C 140 30 135 35 135 42 C 135 50 145 60 145 60 C 145 60 155 50 155 42 C 155 35 150 30 145 35 Z" className="fill-amber-100 dark:fill-amber-900/30 stroke-amber-500" strokeWidth="1.5" />
            <circle cx="145" cy="42" r="3" className="fill-amber-500 stroke-none" />
          </svg>
        );
    }
  };

  return (
    <div
      className={`relative h-24 w-full overflow-hidden rounded-xl border border-slate-200/50 dark:border-slate-800 bg-white dark:bg-slate-950 transition-all duration-300 group-hover/action:scale-101 shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)] [background-size:14px_14px,14px_14px,auto] ${quickActionToneClassName[tone]}`}
      aria-hidden="true"
    >
      <div className="absolute inset-0 opacity-40 bg-[linear-gradient(90deg,rgba(255,255,255,0.4)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.4)_1px,transparent_1px)] dark:bg-[linear-gradient(90deg,rgba(255,255,255,0.015)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.015)_1px,transparent_1px)] [background-size:12px_12px]" />
      {getIllustration()}
    </div>
  );
}

export function HomeGenerationBox({
  apiEndpoint,
  language,
  t,
  onOpenArticle,
  onOpenBoard,
  onUsageLimitExceeded,
  scope,
}: HomeGenerationBoxProps) {
  const { onOpenTemplates, onEnqueueAiJob, subscribeAiJobSettled } = useAppContext();
  const { getToken } = useAppAuth();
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
    } else if (agentId !== '' && !generationAgents.some((agent) => agent.agentId === agentId)) {
      setAgentId('');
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
      {
        title: t.quickActionFoodieTitle,
        description: t.quickActionFoodieDescription,
        prompt: t.quickActionFoodiePrompt,
        kind: 'article',
        tone: 'rose',
      },
      {
        title: t.quickActionTravelTitle,
        description: t.quickActionTravelDescription,
        prompt: t.quickActionTravelPrompt,
        kind: 'board',
        tone: 'amber',
      },
    ],
    [t],
  );

  const appendGeneratedBoardResult = useCallback(
    (
      data: GeneratedBoardResponse,
      fallbackAgentId: string,
      explicitBoardId?: string,
      explicitSnapshot?: BoardSnapshot,
      explicitRevision?: number,
    ) => {
      if (explicitSnapshot) {
        const snapBoardId = explicitBoardId || explicitSnapshot.boardId || createBoardId();
        const normalizedSnapshot = ensureSnapshotViewport({
          ...explicitSnapshot,
          boardId: snapBoardId,
        });
        setResults((current) => {
          if (current.some((item) => item.id === `board-${snapBoardId}`)) return current;
          return [
            {
              id: `board-${snapBoardId}`,
              kind: 'board',
              title: normalizedSnapshot.name || t.appTitle,
              excerpt: `${normalizedSnapshot.shapes.length} ${t.objects}`,
              boardId: snapBoardId,
              snapshot: normalizedSnapshot,
              ...(typeof explicitRevision === 'number' ? { revision: explicitRevision } : {}),
              createdAt: new Date().toISOString(),
            },
            ...current,
          ];
        });
        return;
      }

      const generatedDiagram = data.board?.diagram;
      const generatedArticles = data.board?.articles ?? [];
      if (
        !hasGeneratedDiagramContent(generatedDiagram) &&
        !generatedArticles.length
      ) {
        if (explicitBoardId && typeof explicitRevision === 'number') {
          const fallbackName = data.board?.name?.trim() || t.appTitle;
          const fallbackSnapshot: BoardSnapshot = {
            version: 1,
            boardId: explicitBoardId,
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            name: fallbackName,
            savedAt: new Date().toISOString(),
            language,
            shapes: [],
            viewport: {
              scale: DEFAULT_SNAPSHOT_VIEWPORT.scale,
              position: { ...DEFAULT_SNAPSHOT_VIEWPORT.position },
            },
          };
          setResults((current) => {
            if (current.some((item) => item.id === `board-${explicitBoardId}`)) return current;
            return [
              {
                id: `board-${explicitBoardId}`,
                kind: 'board',
                title: fallbackName,
                excerpt: t.boardGenerated,
                boardId: explicitBoardId,
                snapshot: fallbackSnapshot,
                revision: explicitRevision,
                createdAt: new Date().toISOString(),
              },
              ...current,
            ];
          });
          return;
        }
        throw new Error('Missing generated board');
      }
      const boardId = explicitBoardId || createBoardId();
      const boardName = data.board?.name?.trim() || t.appTitle;
      const generatedLayout =
        data.board?.agentLayout ||
        getAgentLayout(data.board?.agentId || data.board?.agent || fallbackAgentId);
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
      setResults((current) => {
        if (current.some((item) => item.id === `board-${boardId}`)) return current;
        return [
          {
            id: `board-${boardId}`,
            kind: 'board',
            title: boardName,
            excerpt: hasGeneratedDiagramContent(generatedDiagram)
              ? `${generatedDiagram?.type === 'sequence' ? (generatedDiagram.messages?.length ?? 0) : (generatedDiagram?.nodes?.length ?? 0)} ${t.diagramNodes}`
              : `${generatedArticles.length} ${t.articles}`,
            boardId,
            snapshot,
            ...(typeof explicitRevision === 'number' ? { revision: explicitRevision } : {}),
            createdAt: new Date().toISOString(),
          },
          ...current,
        ];
      });
    },
    [language, scope.projectId, scope.workspaceId, t.appTitle, t.articles, t.boardGenerated, t.diagramNodes, t.objects],
  );

  // React to async Durable Worker completions (including jobs recovered after page reload)
  useEffect(() => {
    return subscribeAiJobSettled((job, meta) => {
      if (job.status !== 'completed') return;
      const committedMode = extractCommittedModeFromJob(job);
      const ref = job.resultRef ?? {};

      if (
        job.taskType === 'article-generate-document' ||
        (committedMode === 'article' && !job.boardId)
      ) {
        const articleObj = ref.article as
          | { articleId?: string; title?: string; excerpt?: string }
          | undefined;
        const articleId =
          (typeof ref.articleId === 'string' && ref.articleId) || articleObj?.articleId;
        if (articleId) {
          const title =
            (typeof ref.title === 'string' && ref.title) ||
            articleObj?.title ||
            t.untitledArticle;
          const excerpt =
            (typeof ref.excerpt === 'string' && ref.excerpt) ||
            articleObj?.excerpt ||
            t.emptyArticle;
          setResults((current) => {
            if (current.some((item) => item.id === `article-${articleId}`)) return current;
            return [
              {
                id: `article-${articleId}`,
                kind: 'article',
                title,
                excerpt,
                articleId,
                createdAt: new Date().toISOString(),
              },
              ...current,
            ];
          });
        }
        void queryClient.invalidateQueries({ queryKey: ['articles'] });
        if (!meta.isInitialDiscovery) {
          setStatus(t.contentGenerated);
          showToast(t.contentGenerated, 'success');
        }
        return;
      }

      if (
        (job.taskType === 'board-ai-generate' && !job.boardId) ||
        committedMode === 'new_board'
      ) {
        const resolved = resolveNewBoardOpenPayload(ref, {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          name: t.appTitle,
          language,
        });
        const refBoard = ref.board as GeneratedBoardResponse['board'] | undefined;
        try {
          if (resolved.snapshot || refBoard || resolved.boardId) {
            appendGeneratedBoardResult(
              { board: refBoard },
              agentId,
              resolved.boardId ?? undefined,
              resolved.snapshot ?? undefined,
              resolved.revision,
            );
          }
        } catch {
          // Non-fatal if resultRef only contains a persisted boardId
        }
        void queryClient.invalidateQueries({ queryKey: ['boards'] });
        void queryClient.invalidateQueries({ queryKey: ['articles'] });
        if (!meta.isInitialDiscovery) {
          setStatus(t.boardGenerated);
          showToast(t.boardGenerated, 'success');
        }
      }
    });
  }, [
    agentId,
    appendGeneratedBoardResult,
    language,
    queryClient,
    scope.projectId,
    scope.workspaceId,
    subscribeAiJobSettled,
    t.appTitle,
    t.boardGenerated,
    t.contentGenerated,
    t.emptyArticle,
    t.untitledArticle,
  ]);

  const submitGeneration = async (
    trimmedPrompt: string,
    targetKind: GenerationKind,
    targetAgentId: string,
  ) => {
    if (!endpoint) {
      setStatus(t.noDatabase);
      showToast(t.noDatabase, 'error');
      return;
    }

    setGenerating(true);
    setStatus(targetKind === 'board' ? t.generatingBoard : t.generatingContent);
    showToast(targetKind === 'board' ? t.generatingBoard : t.generatingContent, 'loading');
    try {
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const headers = buildAsyncAiHeaders({
        bearerToken: token,
        callerOrgId: scope.workspaceId !== 'default' ? scope.workspaceId : null,
      });
      const response = await fetch(
        `${endpoint}/${targetKind === 'board' ? 'boards/generate-content' : 'articles/generate-document'}`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            prompt: trimmedPrompt,
            language,
            agentId: targetAgentId,
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
          }),
        },
      );
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Generation failed', t, onUsageLimitExceeded);
        throw new Error(errMsg);
      }

      if (targetKind === 'article') {
        const parsed = await parseAiActionResponse<GeneratedArticleResponse>(response);
        if (parsed.kind === 'async') {
          onEnqueueAiJob(parsed.job, {
            onRetry: () => void submitGeneration(trimmedPrompt, targetKind, targetAgentId),
            retryDescriptor: {
              taskType: 'article-generate-document',
              prompt: trimmedPrompt,
              agentId: targetAgentId || undefined,
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              language,
            },
          });
          setPrompt('');
          setStatus(t.aiJobStepQueued);
          showToast(t.aiJobStepQueued, 'info');
          return;
        }
        const data = parsed.data;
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

      const parsed = await parseAiActionResponse<GeneratedBoardResponse>(response);
      if (parsed.kind === 'async') {
        onEnqueueAiJob(parsed.job, {
          onRetry: () => void submitGeneration(trimmedPrompt, targetKind, targetAgentId),
          retryDescriptor: {
            taskType: 'board-ai-generate',
            prompt: trimmedPrompt,
            agentId: targetAgentId || undefined,
            insertIntoCurrent: false,
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            language,
          },
        });
        setPrompt('');
        setStatus(t.aiJobStepQueued);
        showToast(t.aiJobStepQueued, 'info');
        return;
      }

      appendGeneratedBoardResult(parsed.data, targetAgentId);
      void queryClient.invalidateQueries({ queryKey: ['articles'] });
      setPrompt('');
      setStatus(t.boardGenerated);
      showToast(t.boardGenerated, 'success');
    } catch (err) {
      const failedMessage = err instanceof Error ? err.message : (targetKind === 'board' ? t.boardGenerateFailed : t.contentGenerateFailed);
      setStatus(failedMessage);
      showToast(failedMessage, 'error');
    } finally {
      setGenerating(false);
    }
  };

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
    await submitGeneration(trimmedPrompt, kind, agentId);
  };

  return (
    <div className={generationPageClassName}>
      <section className="relative overflow-visible rounded-none border-0 bg-transparent p-0 shadow-none">
        <div className="mb-4 flex items-start gap-3">
          <Sparkles className="mt-1 text-slate-700 dark:text-slate-350" size={18} />
          <div>
            <h2 className="m-0 text-base font-bold text-slate-950 dark:text-white">
              {t.homeComposerTitle}
            </h2>
            <p className="m-0 text-sm text-slate-500 dark:text-slate-400">
              {t.homeComposerSubtitle}
            </p>
          </div>
        </div>
        <div className="relative">
          <WavyBackground
            containerClassName="pointer-events-none absolute left-1/2 top-2 z-0 h-56 w-[calc(100cqw+2*clamp(24px,5vw,72px))] -translate-x-1/2 rounded-none max-[1050px]:w-[calc(100cqw+2rem)]"
            className="hidden"
            colors={composerWaveColors}
            backgroundFill="transparent"
            blur={12}
            speed="slow"
            waveHeight={52}
            waveOpacity={0.6}
            waveWidth={48}
          />
          <div className="relative z-10 rounded-2xl glass-panel p-3 focus-within:border-[color:var(--theme)]/60 focus-within:shadow-[0_0_20px_-3px_rgba(var(--theme-rgb),0.12)] transition-all duration-300">
            <Textarea
              className="min-h-36 resize-y rounded-xl border-0 bg-transparent px-3 py-2 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:ring-0 focus-visible:ring-offset-0"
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
            <div className="mt-2 flex items-center justify-between gap-3 px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <span
                  className={`size-1.5 rounded-sm ${generating ? 'bg-cyan-500 animate-pulse' : 'bg-amber-500'}`}
                  aria-hidden="true"
                />
                <span>{status || t.composerHint}</span>
              </div>
              <span>
                {prompt.length} / 5,000 {t.characters}
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
              <div
                className="relative inline-flex rounded-lg bg-slate-100/80 dark:bg-slate-850 p-0.5 border border-slate-200/30 dark:border-slate-800/30"
                aria-label={t.generateTarget}
              >
                {/* Sliding indicator background */}
                <div
                  className="absolute bottom-0.5 top-0.5 rounded-[6px] bg-white dark:bg-slate-700 shadow-sm transition-all duration-200 ease-out"
                  style={{
                    left: kind === 'article' ? '2px' : 'calc(50% + 1px)',
                    width: 'calc(50% - 3px)',
                  }}
                />
                <button
                  type="button"
                  className={[
                    'relative z-10 flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-3.5 text-xs font-bold transition-colors cursor-pointer select-none border-0',
                    kind === 'article'
                      ? 'text-[color:var(--theme)] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200',
                  ].join(' ')}
                  disabled={generating}
                  onClick={() => setKind('article')}
                >
                  <FileText size={14} className={kind === 'article' ? 'text-[color:var(--theme)] dark:text-white' : 'text-slate-500'} />
                  {t.generateArticle}
                </button>
                <button
                  type="button"
                  className={[
                    'relative z-10 flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-3.5 text-xs font-bold transition-colors cursor-pointer select-none border-0',
                    kind === 'board'
                      ? 'text-[color:var(--theme)] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200',
                  ].join(' ')}
                  disabled={generating}
                  onClick={() => setKind('board')}
                >
                  <LayoutGrid size={14} className={kind === 'board' ? 'text-[color:var(--theme)] dark:text-white' : 'text-slate-500'} />
                  {t.generateBoard}
                </button>
              </div>

              <div className="flex min-w-0 max-w-full items-center gap-2 max-[680px]:w-full">
                <AgentSelect
                  agents={generationAgents}
                  value={agentId}
                  label={t.aiAgent}
                  emptyLabel={t.noGenerationAgents}
                  placeholder={t.selectAgentPlaceholder}
                  disabled={generating}
                  onChange={setAgentId}
                />
                <Button
                  type="button"
                  className="h-8 shrink-0 gap-1.5 rounded-lg bg-[color:var(--theme)] hover:bg-[color:var(--theme-dark)] dark:hover:bg-[color:var(--theme)] px-4 text-xs font-bold text-white shadow-sm transition-all duration-200 active:scale-97 disabled:opacity-50 disabled:scale-100 disabled:pointer-events-none"
                  disabled={generating || !prompt.trim()}
                  onClick={() => void generate()}
                >
                  <Send size={13} className={generating ? 'animate-spin' : ''} />
                  {generating ? t.loading : t.generate}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {results.length === 0 && !generating && (
        <section className={quickActionsSectionClassName}>
          <div className={sectionHeaderClassName}>
            <h2 className={sectionTitleClassName}>{t.quickActions}</h2>
            <Button type="button" variant="outline" size="sm" className="gap-1.5 text-xs font-bold" onClick={onOpenTemplates}>
              <LayoutTemplate size={14} />
              {t.templates}
            </Button>
          </div>
          <div className={quickActionGridClassName}>
            {quickActions.map((action) => (
              <article
                key={action.title}
                className={`${quickActionCardClassName} group/action flex spotlight-card`}
                onMouseMove={(event) => {
                  const card = event.currentTarget;
                  const rect = card.getBoundingClientRect();
                  const x = event.clientX - rect.left;
                  const y = event.clientY - rect.top;
                  card.style.setProperty('--mouse-x', `${x}px`);
                  card.style.setProperty('--mouse-y', `${y}px`);
                }}
              >
                <QuickActionArt tone={action.tone} />
                <div className={quickActionCopyClassName}>
                  <h3 className={cardTitleClassName}>{action.title}</h3>
                  <p className={cardDescriptionClassName}>{action.description}</p>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8 gap-1.5 rounded-lg border-slate-200 hover:border-[color:var(--theme)] hover:bg-[color:var(--theme-soft)] hover:text-[color:var(--theme)] dark:border-slate-800 dark:hover:border-[color:var(--theme)] text-slate-700 dark:text-slate-350 text-xs font-bold shadow-none transition-all duration-300"
                    onClick={() => {
                      setKind(action.kind);
                      setPrompt(action.prompt);
                      setStatus('');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    {t.tryNow}
                    <ArrowRight size={13} className="transition-transform duration-300 group-hover/action:translate-x-0.5" />
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {(results.length > 0 || generating) && (
        <section className={generationResultsSectionClassName}>
          <div className={sectionHeaderClassName}>
            <h2 className={sectionTitleClassName}>{t.generatedResults}</h2>
          </div>
          <div className={resultsListClassName}>
            {generating ? <BoardCardSkeleton viewMode="cards" /> : null}
            {showResultsEmptyState ? (
              <EmptyListState
                message={t.noGeneratedResults}
                suggestions={[
                  t.quickActionDiagramPrompt,
                  t.quickActionArchitecturePrompt,
                  t.quickActionResearchPrompt,
                ]}
                onSelectPrompt={(p) => {
                  setPrompt(p);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            ) : null}
            {results.map((result) =>
              result.kind === 'board' ? (
                <article
                  key={result.id}
                  className={cardAsTileClassName}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenBoard(result.boardId, result.snapshot, result.revision)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onOpenBoard(result.boardId, result.snapshot, result.revision);
                    }
                  }}
                  onMouseMove={(event) => {
                    const card = event.currentTarget;
                    const rect = card.getBoundingClientRect();
                    const x = event.clientX - rect.left;
                    const y = event.clientY - rect.top;
                    card.style.setProperty('--mouse-x', `${x}px`);
                    card.style.setProperty('--mouse-y', `${y}px`);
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
                        onOpenBoard(result.boardId, result.snapshot, result.revision);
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
                  onMouseMove={(event) => {
                    const card = event.currentTarget;
                    const rect = card.getBoundingClientRect();
                    const x = event.clientX - rect.left;
                    const y = event.clientY - rect.top;
                    card.style.setProperty('--mouse-x', `${x}px`);
                    card.style.setProperty('--mouse-y', `${y}px`);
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
      )}
    </div>
  );
}
