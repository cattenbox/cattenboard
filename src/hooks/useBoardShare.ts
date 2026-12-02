import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type BoardShareInfo = {
  publicShareId: string | null;
  sharedAt: string | null;
  shareIncludesArticles: boolean;
  allowPublicComments?: boolean;
  publicPath: string | null;
};

type BoardShareOptions = {
  apiEndpoint?: string;
  boardId: string;
  boardOwnerId?: string;
  shareToken?: string;
  workspaceId: string;
  getToken: () => Promise<string | null>;
};

export function boardShareQueryKey(boardId: string, workspaceId: string, boardOwnerId?: string) {
  return ['board-share', boardId, workspaceId, boardOwnerId ?? ''] as const;
}

async function requestShare(options: BoardShareOptions, path: string, init: RequestInit = {}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');
  if (!endpoint) throw new Error('No API endpoint');

  const token = await options.getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (options.shareToken) {
    headers['X-Share-Token'] = options.shareToken;
  }
  return fetch(`${endpoint}/boards/${encodeURIComponent(options.boardId)}${path}`, {
    ...init,
    headers,
  });
}

export function useBoardShareQuery(options: BoardShareOptions & { enabled: boolean }) {
  return useQuery({
    queryKey: boardShareQueryKey(options.boardId, options.workspaceId, options.boardOwnerId),
    enabled: options.enabled,
    queryFn: async (): Promise<BoardShareInfo | null> => {
      const params = new URLSearchParams();
      if (options.workspaceId) params.set('workspaceId', options.workspaceId);
      if (options.boardOwnerId) params.set('owner', options.boardOwnerId);
      const response = await requestShare(options, `/share?${params.toString()}`);
      // A board that has never been saved has no row yet: treat as "not shared".
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Failed to load share');
      return (await response.json()) as BoardShareInfo;
    },
  });
}

export function useBoardShareMutation(options: BoardShareOptions) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { enabled: boolean; includeArticles?: boolean; allowPublicComments?: boolean }) => {
      const response = await requestShare(options, '/share', {
        method: 'PUT',
        body: JSON.stringify({
          ...input,
          workspaceId: options.workspaceId,
          ...(options.boardOwnerId ? { boardOwnerId: options.boardOwnerId } : {}),
        }),
      });
      if (!response.ok) throw new Error('Failed to update share');
      return (await response.json()) as BoardShareInfo;
    },
    onSuccess: (data) =>
      queryClient.setQueryData(boardShareQueryKey(options.boardId, options.workspaceId, options.boardOwnerId), data),
  });
}

export function useResetBoardShareMutation(options: BoardShareOptions) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await requestShare(options, '/share/reset', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: options.workspaceId,
          ...(options.boardOwnerId ? { boardOwnerId: options.boardOwnerId } : {}),
        }),
      });
      if (!response.ok) throw new Error('Failed to reset share');
      return (await response.json()) as BoardShareInfo;
    },
    onSuccess: (data) =>
      queryClient.setQueryData(boardShareQueryKey(options.boardId, options.workspaceId, options.boardOwnerId), data),
  });
}
