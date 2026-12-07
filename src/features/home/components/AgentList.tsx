import { useAppAuth } from '@/lib/appAuth';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import { showToast } from '@/lib/notifications';
import type { AgentSummary } from '@/types';
import { createAgentId, getWorkspaceToken } from '../homeUtils';
import type { BoardHomeProps, HomeViewMode, Scope } from '../types';
import { AgentPreviewPlaceholder } from './CardPreviews';
import {
  cardActionsClassName,
  cardAsTileClassName,
  cardClassName,
  cardContentClassName,
  cardMetaClassName,
  cardStrongClassName,
  cardsGridClassName,
  emptyGridClassName,
  listGridClassName,
  sectionActionsClassName,
  sectionFillClassName,
  sectionHeaderClassName,
  sectionTitleClassName,
  statusTextClassName,
} from './homeStyles';
import { AgentCardSkeleton } from './HomeSkeletons';

type AgentListProps = Pick<BoardHomeProps, 'apiEndpoint' | 't' | 'onOpenAgent'> & {
  viewMode: HomeViewMode;
  viewToggle: ReactNode;
  scope: Scope;
};

export function AgentList({
  apiEndpoint,
  t,
  onOpenAgent,
  viewMode,
  viewToggle,
  scope,
}: AgentListProps) {
  const { getToken } = useAppAuth();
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

  useEffect(() => {
    if (agentsQuery.isError) showToast(t.agentsLoadFailed, 'error');
  }, [agentsQuery.isError, t.agentsLoadFailed]);

  const loadAgents = () => {
    if (!listUrl) {
      setStatus(t.noDatabase);
      showToast(t.noDatabase, 'error');
      return;
    }
    setStatus('');
    void agentsQuery.refetch().then((result) => {
      if (result.isError) {
        setStatus(t.agentsLoadFailed);
        showToast(t.agentsLoadFailed, 'error');
        return;
      }

      setStatus(t.loaded);
      showToast(t.loaded, 'success');
    });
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
      showToast(t.deleted, 'success');
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: () => {
      setStatus(t.agentDeleteFailed);
      showToast(t.agentDeleteFailed, 'error');
    },
  });

  const isBusy = loading || deleteAgentMutation.isPending;
  const showEmptyState = agents.length === 0 && !loading && !agentsQuery.isError;
  const listClassName = [viewMode === 'cards' ? cardsGridClassName : listGridClassName, showEmptyState ? emptyGridClassName : ''].filter(Boolean).join(' ');

  return (
    <section className={sectionFillClassName}>
      <div className={sectionHeaderClassName}>
        <h2 className={sectionTitleClassName}>{t.agents}</h2>
        <div className={sectionActionsClassName}>
          {viewToggle}
          <Button type="button" onClick={() => onOpenAgent(createAgentId(), scope)}>
            <FilePlus2 size={16} />
            {t.newAgent}
          </Button>
          <Button type="button" variant="outline" disabled={isBusy} onClick={loadAgents}>
            <RefreshCw size={16} />
            {t.refresh}
          </Button>
        </div>
      </div>
      {status ? <p className={statusTextClassName}>{status}</p> : null}
      <div className={listClassName}>
        {agentsQuery.isError ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">{t.agentsLoadFailed}</div> : null}
        {agentsQuery.isPending ? <AgentCardSkeleton viewMode={viewMode} /> : null}
        {showEmptyState ? <EmptyListState message={t.noAgents} /> : null}
        {agents.map((agent) => (
          <article
            key={agent.agentId}
            className={viewMode === 'cards' ? cardAsTileClassName : cardClassName}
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
                <AgentPreviewPlaceholder />
                <div className={cardContentClassName}>
                  <strong className={cardStrongClassName}>{agent.name}</strong>
                  <span className={`${cardMetaClassName} line-clamp-3`}>{agent.description || t.emptyAgent}</span>
                </div>
                <div className={cardActionsClassName}>
                  <Button
                    type="button"
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenAgent(agent.agentId, scope);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openAgent}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    title={t.deleteAgent}
                    aria-label={t.deleteAgent}
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      deleteAgentMutation.mutate(agent.agentId);
                    }}
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className={cardContentClassName}>
                  <strong className={cardStrongClassName}>{agent.name}</strong>
                  <span className={cardMetaClassName}>{agent.description || t.emptyAgent}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0"
                  title={t.deleteAgent}
                  aria-label={t.deleteAgent}
                  disabled={isBusy}
                  onClick={(event) => {
                    event.stopPropagation();
                    deleteAgentMutation.mutate(agent.agentId);
                  }}
                >
                  <Trash2 size={16} />
                </Button>
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
