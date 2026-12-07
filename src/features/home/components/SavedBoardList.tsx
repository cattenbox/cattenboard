import { useAppAuth } from '@/lib/appAuth';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FileUp, FolderOpen, RefreshCw, Trash2, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import {
  getBoardRoleLabel,
  getRoleBadgeClassName,
} from '@/components/collaboration/collaborationHelpers';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import {
  listSharedWithMeBoards,
  type SharedWithMeBoard,
} from '@/features/collaboration/collaborationApi';
import { showToast } from '@/lib/notifications';
import type { Messages } from '@/i18n';
import type { BoardSummary } from '@/types';
import { normalizeBoardSnapshot } from '@/features/ai-jobs/aiJobClientHelpers';
import { getWorkspaceToken } from '../homeUtils';
import type { BoardHomeProps, HomeViewMode, Scope } from '../types';
import { BoardPreviewPlaceholder } from './CardPreviews';
import {
  cardAsTileClassName,
  cardClassName,
  cardActionsClassName,
  cardsGridClassName,
  emptyGridClassName,
  listGridClassName,
  cardContentClassName,
  cardMetaClassName,
  cardTitleClassName,
  sectionActionsClassName,
  sectionFillClassName,
  sectionHeaderClassName,
  sectionTitleClassName,
  statusTextClassName,
} from './homeStyles';
import { BoardCardSkeleton } from './HomeSkeletons';

type SavedBoardListProps = Pick<
  BoardHomeProps,
  'apiEndpoint' | 't' | 'onImport' | 'onNewBoard' | 'onOpenBoard' | 'onOpenSharedBoard'
> & {
  viewMode: HomeViewMode;
  viewToggle: ReactNode;
  scope: Scope;
};

export function SharedWithMeBoardList({
  boards,
  viewMode,
  disabled = false,
  onOpenSharedBoard,
  t,
}: {
  boards: readonly SharedWithMeBoard[];
  viewMode: HomeViewMode;
  disabled?: boolean;
  onOpenSharedBoard?: (boardId: string, boardOwnerId: string) => void;
  t: Messages;
}) {
  if (boards.length === 0) return null;

  return (
    <div className="mt-8 grid min-w-0 grid-cols-1 gap-4" data-slot="shared-with-me-section">
      <div className={sectionHeaderClassName}>
        <h3 className="m-0 inline-flex items-center gap-2 text-base font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
          <Users size={16} className="text-[color:var(--theme)]" />
          <span>{t.collabSharedWithMe}</span>
        </h3>
      </div>
      <div className={viewMode === 'cards' ? cardsGridClassName : listGridClassName}>
        {boards.map((board) => (
          <article
            key={`${board.boardOwnerId}:${board.boardId}`}
            data-slot="shared-with-me-card"
            data-board-id={board.boardId}
            data-board-owner-id={board.boardOwnerId}
            className={viewMode === 'cards' ? cardAsTileClassName : cardClassName}
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!disabled) onOpenSharedBoard?.(board.boardId, board.boardOwnerId);
            }}
            onKeyDown={(event) => {
              if ((event.key === 'Enter' || event.key === ' ') && !disabled) {
                event.preventDefault();
                onOpenSharedBoard?.(board.boardId, board.boardOwnerId);
              }
            }}
          >
            {viewMode === 'cards' ? <BoardPreviewPlaceholder /> : null}
            <div className={cardContentClassName}>
              <div className="flex min-w-0 items-center gap-2">
                <h4 className={cardTitleClassName}>{board.name || t.appTitle}</h4>
                <span
                  className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${getRoleBadgeClassName(board.role)}`}
                >
                  {getBoardRoleLabel(board.role, t)}
                </span>
              </div>
              <p className={cardMetaClassName}>
                {t.updated} {new Date(board.updatedAt).toLocaleString()}
              </p>
            </div>
            <div className={viewMode === 'cards' ? cardActionsClassName : 'flex shrink-0 items-center gap-2'}>
              <Button
                type="button"
                disabled={disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenSharedBoard?.(board.boardId, board.boardOwnerId);
                }}
              >
                <FolderOpen size={16} />
                {t.openBoard}
              </Button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

export function SavedBoardList({
  apiEndpoint,
  t,
  onImport,
  onNewBoard,
  onOpenBoard,
  onOpenSharedBoard,
  viewMode,
  viewToggle,
  scope,
}: SavedBoardListProps) {
  const { getToken } = useAppAuth();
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

  const sharedBoardsQuery = useQuery({
    queryKey: ['shared-with-me-boards', apiEndpoint, scope.workspaceId],
    enabled: Boolean(apiEndpoint),
    queryFn: async (): Promise<SharedWithMeBoard[]> => {
      if (!apiEndpoint) return [];
      try {
        const res = await listSharedWithMeBoards(
          {
            apiEndpoint,
            getToken: () => getWorkspaceToken(getToken, scope.workspaceId),
          },
          scope.workspaceId,
        );
        return res.boards ?? [];
      } catch {
        return [];
      }
    },
  });

  const boards = boardsQuery.data ?? [];
  const sharedBoards = sharedBoardsQuery.data ?? [];
  const loading = boardsQuery.isPending || boardsQuery.isFetching;

  useEffect(() => {
    if (boardsQuery.isError) showToast(t.loadFailed, 'error');
  }, [boardsQuery.isError, t.loadFailed]);

  const loadBoards = () => {
    if (!listUrl) {
      setStatus(t.noDatabase);
      showToast(t.noDatabase, 'error');
      return;
    }
    setStatus('');
    void sharedBoardsQuery.refetch();
    void boardsQuery.refetch().then((result) => {
      if (result.isError) {
        setStatus(t.loadFailed);
        showToast(t.loadFailed, 'error');
        return;
      }

      setStatus(t.loaded);
      showToast(t.loaded, 'success');
    });
  };

  const openBoard = async (boardId: string) => {
    if (!apiEndpoint) {
      setStatus(t.noDatabase);
      showToast(t.noDatabase, 'error');
      return;
    }

    setOpeningBoardId(boardId);
    try {
      const token = await getWorkspaceToken(getToken, scope.workspaceId);
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(boardId)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load board');

      const data = (await response.json()) as { snapshot?: unknown; revision?: unknown };
      const normalized = normalizeBoardSnapshot(data.snapshot, { boardId });
      if (!normalized) {
        setStatus(t.noSavedBoard);
        showToast(t.noSavedBoard, 'error');
        return;
      }
      showToast(t.loaded, 'success');
      onOpenBoard(boardId, normalized, typeof data.revision === 'number' ? data.revision : undefined);
    } catch {
      setStatus(t.loadFailed);
      showToast(t.loadFailed, 'error');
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
      showToast(t.deleted, 'success');
      void queryClient.invalidateQueries({ queryKey: ['boards'] });
    },
    onError: () => {
      setStatus(t.boardDeleteFailed);
      showToast(t.boardDeleteFailed, 'error');
    },
  });

  const deleteBoard = (boardId: string) => {
    deleteBoardMutation.mutate(boardId);
  };

  const showSkeleton = boardsQuery.isPending;
  const isBusy = loading || deleteBoardMutation.isPending || Boolean(openingBoardId);
  const showEmptyState = boards.length === 0 && !loading && !boardsQuery.isError;
  const listClassName = [viewMode === 'cards' ? cardsGridClassName : listGridClassName, showEmptyState ? emptyGridClassName : ''].filter(Boolean).join(' ');

  return (
    <section className={sectionFillClassName}>
      <div className={sectionHeaderClassName}>
        <h2 className={sectionTitleClassName}>{t.savedBoards}</h2>
        <div className={sectionActionsClassName}>
          {viewToggle}
          <Button type="button" onClick={() => onNewBoard(scope)}>
            <FilePlus2 size={16} />
            {t.newBoard}
          </Button>
          <Button type="button" variant="outline" onClick={onImport}>
            <FileUp size={16} />
            {t.import}
          </Button>
          <Button type="button" variant="outline" disabled={isBusy} onClick={loadBoards}>
            <RefreshCw size={16} />
            {t.refresh}
          </Button>
        </div>
      </div>

      {status ? <p className={statusTextClassName}>{status}</p> : null}

      <div className={listClassName}>
        {boardsQuery.isError ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">{t.loadFailed}</div> : null}
        {showSkeleton ? <BoardCardSkeleton viewMode={viewMode} /> : null}
        {showEmptyState ? <EmptyListState message={t.noSavedBoards} /> : null}
        {boards.map((board) => (
          <article
            key={board.boardId}
            className={viewMode === 'cards' ? cardAsTileClassName : cardClassName}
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
            onMouseMove={(event) => {
              const card = event.currentTarget;
              const rect = card.getBoundingClientRect();
              const x = event.clientX - rect.left;
              const y = event.clientY - rect.top;
              card.style.setProperty('--mouse-x', `${x}px`);
              card.style.setProperty('--mouse-y', `${y}px`);
            }}
          >
            {viewMode === 'cards' ? (
              <BoardPreviewPlaceholder />
            ) : null}
            <div className={cardContentClassName}>
              <h3 className={cardTitleClassName}>{board.name}</h3>
              <p className={cardMetaClassName}>
                {t.updated} {new Date(board.updatedAt).toLocaleString()}
              </p>
            </div>
            <div className={viewMode === 'cards' ? cardActionsClassName : 'flex shrink-0 items-center gap-2'}>
              <Button
                type="button"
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

      <SharedWithMeBoardList
        boards={sharedBoards}
        viewMode={viewMode}
        disabled={isBusy}
        onOpenSharedBoard={onOpenSharedBoard}
        t={t}
      />
    </section>
  );
}
