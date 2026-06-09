import { useMutation } from '@tanstack/react-query';
import type { BoardSnapshot } from '@/types';

type SaveBoardParams = {
  snapshot: BoardSnapshot;
  mode: 'manual' | 'auto';
};

export function useSaveBoardMutation(options: {
  apiEndpoint?: string;
  getToken: () => Promise<string | null>;
}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');

  return useMutation({
    mutationFn: async ({ snapshot }: SaveBoardParams) => {
      if (!endpoint) throw new Error('No API endpoint');

      const token = await options.getToken();
      const response = await fetch(
        `${endpoint}/boards/${encodeURIComponent(snapshot.boardId)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            snapshot,
            workspaceId: snapshot.workspaceId,
            projectId: snapshot.projectId,
          }),
        },
      );

      if (!response.ok) throw new Error('Save failed');
    },
  });
}
