import { useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FileUp, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import type { BoardSummary } from '@/types';
import { getWorkspaceToken, isBoardSnapshot } from '../homeUtils';
import type { BoardHomeProps, HomeViewMode, Scope } from '../types';
import { BoardCardSkeleton } from './HomeSkeletons';

type SavedBoardListProps = Pick<BoardHomeProps, 'apiEndpoint' | 't' | 'onImport' | 'onNewBoard' | 'onOpenBoard'> & {
  viewMode: HomeViewMode;
  viewToggle: ReactNode;
  scope: Scope;
};

export function SavedBoardList({
  apiEndpoint,
  t,
  onImport,
  onNewBoard,
  onOpenBoard,
  viewMode,
  viewToggle,
  scope,
}: SavedBoardListProps) {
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
  const showEmptyState = boards.length === 0 && !loading && !boardsQuery.isError;
  const listClassName = [viewMode === 'cards' ? 'board-list cards' : 'board-list', showEmptyState ? 'is-empty' : ''].filter(Boolean).join(' ');

  return (
    <section className="board-home-section board-list-section">
      <div className="board-home-section-header">
        <h2>{t.savedBoards}</h2>
        <div className="board-home-actions">
          {viewToggle}
          <Button type="button" className="primary-button" onClick={() => onNewBoard(scope)}>
            <FilePlus2 size={16} />
            {t.newBoard}
          </Button>
          <Button type="button" variant="outline" className="ghost-button" onClick={onImport}>
            <FileUp size={16} />
            {t.import}
          </Button>
          <Button type="button" variant="outline" className="ghost-button" disabled={isBusy} onClick={loadBoards}>
            <RefreshCw size={16} />
            {t.refresh}
          </Button>
        </div>
      </div>

      {status ? <p className="board-home-status">{status}</p> : null}

      <div className={listClassName}>
        {boardsQuery.isError ? <div className="empty-state">{t.loadFailed}</div> : null}
        {showSkeleton ? <BoardCardSkeleton viewMode={viewMode} /> : null}
        {showEmptyState ? <EmptyListState message={t.noSavedBoards} /> : null}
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
              <Button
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
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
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
              </Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
