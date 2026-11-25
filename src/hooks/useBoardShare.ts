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
  workspaceId: string;
  getToken: () => Promise<string | null>;
};

export function boardShareQueryKey(boardId: string, workspaceId: string) {
  return ['board-share', boardId, workspaceId] as const;
}

async function requestShare(options: BoardShareOptions, path: string, init: RequestInit = {}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');
  if (!endpoint) throw new Error('No API endpoint');

  const token = await options.getToken();
  return fetch(`${endpoint}/boards/${encodeURIComponent(options.boardId)}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
}

export function useBoardShareQuery(options: BoardShareOptions & { enabled: boolean }) {
  return useQuery({
    queryKey: boardShareQueryKey(options.boardId, options.workspaceId),
    enabled: options.enabled,
    queryFn: async (): Promise<BoardShareInfo | null> => {
      const response = await requestShare(options, `/share?workspaceId=${encodeURIComponent(options.workspaceId)}`);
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
        body: JSON.stringify({ ...input, workspaceId: options.workspaceId }),
      });
      if (!response.ok) throw new Error('Failed to update share');
      return (await response.json()) as BoardShareInfo;
    },
    onSuccess: (data) => queryClient.setQueryData(boardShareQueryKey(options.boardId, options.workspaceId), data),
  });
}

export function useResetBoardShareMutation(options: BoardShareOptions) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await requestShare(options, '/share/reset', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: options.workspaceId }),
      });
      if (!response.ok) throw new Error('Failed to reset share');
      return (await response.json()) as BoardShareInfo;
    },
    onSuccess: (data) => queryClient.setQueryData(boardShareQueryKey(options.boardId, options.workspaceId), data),
  });
}
