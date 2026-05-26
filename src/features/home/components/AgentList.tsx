import { useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, FilePlus2, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import type { AgentSummary } from '@/types';
import { createAgentId, getWorkspaceToken } from '../homeUtils';
import type { BoardHomeProps, HomeViewMode, Scope } from '../types';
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
  const showEmptyState = agents.length === 0 && !loading && !agentsQuery.isError;
  const listClassName = [viewMode === 'cards' ? 'article-list cards agent-list' : 'article-list agent-list', showEmptyState ? 'is-empty' : ''].filter(Boolean).join(' ');

  return (
    <section className="board-home-section agent-list-section">
      <div className="board-home-section-header">
        <h2>{t.agents}</h2>
        <div className="board-home-actions">
          {viewToggle}
          <Button type="button" className="primary-button" onClick={() => onOpenAgent(createAgentId(), scope)}>
            <FilePlus2 size={16} />
            {t.newAgent}
          </Button>
          <Button type="button" variant="outline" className="ghost-button" disabled={isBusy} onClick={loadAgents}>
            <RefreshCw size={16} />
            {t.refresh}
          </Button>
        </div>
      </div>
      {status ? <p className="board-home-status">{status}</p> : null}
      <div className={listClassName}>
        {agentsQuery.isError ? <div className="empty-state">{t.agentsLoadFailed}</div> : null}
        {agentsQuery.isPending ? <AgentCardSkeleton viewMode={viewMode} /> : null}
        {showEmptyState ? <EmptyListState message={t.noAgents} /> : null}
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
                  <Button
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
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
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
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="article-card-content">
                  <strong>{agent.name}</strong>
                  <span>{agent.description || t.emptyAgent}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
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
                </Button>
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
