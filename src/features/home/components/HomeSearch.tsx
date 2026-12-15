import { resourceResults } from '@/features/resources/recent';
import { useResources } from '@/features/resources/storage';
import { useAppAuth } from '@/lib/appAuth';
import { useQuery } from '@tanstack/react-query';
import { Network, Presentation, Bot, FileText, ImageIcon, Loader2, PanelsTopLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { GooeyInput } from '@/components/ui/gooey-input';
import { showToast } from '@/lib/notifications';
import type { WorkspaceSearchResult, WorkspaceSearchResultKind } from '@/types';
import { buildWorkspaceSearchUrl, homeSearchGooeyGeometry } from '../search';
import { normalizeBoardSnapshot } from '@/features/ai-jobs/aiJobClientHelpers';
import { getWorkspaceToken } from '../homeUtils';
import type { BoardHomeProps, Scope } from '../types';

type HomeSearchProps = Pick<
  BoardHomeProps,
  'apiEndpoint' | 't' | 'onOpenAssets' | 'onOpenAgent' | 'onOpenArticle' | 'onOpenBoard'
> & {
  scope: Scope;
  onOpenResource: (id: string) => void;
};

function useDebouncedValue(value: string, delay: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedValue(value), delay);
    return () => window.clearTimeout(timeoutId);
  }, [delay, value]);

  return debouncedValue;
}

function getResultIcon(kind: WorkspaceSearchResultKind) {
  if (kind === 'mindmap') return Network;
  if (kind === 'slides') return Presentation;
  if (kind === 'board') return PanelsTopLeft;
  if (kind === 'article') return FileText;
  if (kind === 'image') return ImageIcon;
  return Bot;
}

function getResultKindLabel(kind: WorkspaceSearchResultKind, t: BoardHomeProps['t']) {
  if (kind === 'mindmap') return t.openMap;
  if (kind === 'slides') return t.arrangeSlides;
  if (kind === 'board') return t.searchBoard;
  if (kind === 'article') return t.searchArticle;
  if (kind === 'image') return t.searchImage;
  return t.searchAgent;
}

export function HomeSearch({
  apiEndpoint,
  scope,
  t,
  onOpenAssets,
  onOpenResource,
  onOpenAgent,
  onOpenArticle,
  onOpenBoard,
}: HomeSearchProps) {
  const { getToken } = useAppAuth();
  const [query, setQuery] = useState('');
  const [inputOpen, setInputOpen] = useState(false);
  const [inputKey, setInputKey] = useState(0);
  const [openingId, setOpeningId] = useState<string>();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const debouncedQuery = useDebouncedValue(query, 180);
  const searchUrl = useMemo(
    () =>
      buildWorkspaceSearchUrl(endpoint, {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        query: debouncedQuery,
      }),
    [debouncedQuery, endpoint, scope.projectId, scope.workspaceId],
  );

  const searchQuery = useQuery({
    queryKey: ['workspace-search', endpoint, scope.workspaceId, scope.projectId, debouncedQuery],
    enabled: Boolean(searchUrl),
    queryFn: async () => {
      if (!searchUrl) return [];
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const response = await fetch(searchUrl, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to search workspace');
      const data = (await response.json()) as { results?: WorkspaceSearchResult[] };
      return data.results ?? [];
    },
  });

  useEffect(() => {
    if (searchQuery.isError) showToast(t.searchFailed, 'error');
  }, [searchQuery.isError, t.searchFailed]);

  const { catalog } = useResources(!!searchUrl);
  const results = [...resourceResults(catalog.data?.items ?? [], debouncedQuery, t), ...(searchQuery.data ?? [])];
  const trimmedQuery = query.trim();
  const showPanel = Boolean(inputOpen || trimmedQuery);
  const showResults = Boolean(searchUrl);
  const showEmpty = showResults && !searchQuery.isFetching && results.length === 0;

  const openSearchResult = async (result: WorkspaceSearchResult) => {
    setOpeningId(result.id);
    try {
      if (result.kind === 'mindmap' || result.kind === 'slides') {
        onOpenResource(result.id);
      } else if (result.kind === 'board') {
        if (!endpoint) throw new Error('Missing API endpoint');
        const token = await getWorkspaceToken(getToken, result.meta?.workspaceId || scope.workspaceId);
        const response = await fetch(`${endpoint}/boards/${encodeURIComponent(result.meta?.boardId || result.id)}`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (!response.ok) throw new Error('Failed to load board');
        const data = (await response.json()) as { snapshot?: unknown; revision?: unknown };
        const targetBoardId = result.meta?.boardId || result.id;
        const normalized = normalizeBoardSnapshot(data.snapshot, { boardId: targetBoardId });
        if (!normalized) throw new Error('Invalid board snapshot');
        onOpenBoard(targetBoardId, normalized, typeof data.revision === 'number' ? data.revision : undefined);
      } else if (result.kind === 'article') {
        onOpenArticle(result.meta?.articleId || result.id);
      } else if (result.kind === 'agent') {
        onOpenAgent(result.meta?.agentId || result.id, {
          workspaceId: result.meta?.workspaceId || scope.workspaceId,
          projectId: result.meta?.projectId || scope.projectId,
        });
      } else {
        onOpenAssets();
      }
      setQuery('');
      setInputOpen(false);
      setInputKey((current) => current + 1);
    } catch {
      showToast(t.searchFailed, 'error');
    } finally {
      setOpeningId(undefined);
    }
  };

  return (
    <div className="relative flex w-full justify-center">
      <GooeyInput
        key={inputKey}
        value={query}
        placeholder={t.searchWorkspacePlaceholder}
        collapsedWidth={homeSearchGooeyGeometry.collapsedWidth}
        expandedWidth={homeSearchGooeyGeometry.expandedWidth}
        expandedOffset={homeSearchGooeyGeometry.expandedOffset}
        disabled={!endpoint}
        onOpenChange={setInputOpen}
        onValueChange={setQuery}
        className={homeSearchGooeyGeometry.rootClassName}
        classNames={{
          trigger:
            'bg-white text-slate-800 ring-slate-200 shadow-sm hover:shadow-md focus-visible:ring-[rgba(var(--theme-rgb),0.25)] focus-visible:ring-offset-0',
          input: 'text-slate-900 placeholder:text-slate-500',
          bubbleSurface: 'bg-[color:var(--theme)] text-white ring-[rgba(var(--theme-rgb),0.24)]',
        }}
      />

      {showPanel ? (
        <div className="absolute left-1/2 top-12 z-[120] w-[min(520px,100cqw)] -translate-x-1/2 overflow-hidden rounded-lg glass-strong">
          <div className="border-b border-slate-100 px-3 py-2 text-xs font-semibold text-slate-500">
            {t.searchWorkspace}
          </div>
          {!showResults ? (
            <div className="px-3 py-4 text-sm text-slate-500">{t.searchWorkspaceHint}</div>
          ) : null}
          {searchQuery.isFetching ? (
            <div className="flex items-center gap-2 px-3 py-3 text-sm text-slate-500">
              <Loader2 className="size-4 animate-spin" />
              {t.searchLoading}
            </div>
          ) : null}
          {showEmpty ? <div className="px-3 py-4 text-sm text-slate-500">{t.searchNoResults}</div> : null}
          {results.length > 0 ? (
            <div className="grid max-h-[360px] overflow-auto p-1">
              {results.map((result) => {
                const ResultIcon = getResultIcon(result.kind);
                const isOpening = openingId === result.id;

                return (
                  <button
                    key={`${result.kind}-${result.id}`}
                    type="button"
                    disabled={Boolean(openingId)}
                    className="grid w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-[rgba(var(--theme-rgb),0.08)] disabled:opacity-60"
                    onClick={() => void openSearchResult(result)}
                  >
                    <span className="grid size-8 place-items-center rounded-md bg-slate-100 text-slate-600">
                      {isOpening ? <Loader2 className="size-4 animate-spin" /> : <ResultIcon className="size-4" />}
                    </span>
                    <span className="grid min-w-0 gap-0.5">
                      <span className="truncate text-sm font-semibold text-slate-800">{result.title}</span>
                      <span className="truncate text-xs text-slate-500">{result.description || t.searchWorkspace}</span>
                    </span>
                    <span className="rounded-md border border-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-500">
                      {getResultKindLabel(result.kind, t)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
