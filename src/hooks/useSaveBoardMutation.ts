import { useMutation } from '@tanstack/react-query';
import { boardSaveClient } from '@/features/board/boardSaveClient';
import type { BoardSnapshot } from '@/types';

type SaveBoardParams = {
  snapshot: BoardSnapshot;
  mode: 'manual' | 'auto';
  /** Overwrite the server copy even if it changed since this tab loaded it. */
  force?: boolean;
  boardOwnerId?: string;
  shareToken?: string;
  workspaceId?: string | null;
  getToken?: () => Promise<string | null>;
};

/** Rejects with BoardConflictError when the server has a newer revision. */
export function useSaveBoardMutation(options: {
  apiEndpoint?: string;
  getToken: () => Promise<string | null>;
}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');

  return useMutation({
    mutationFn: async ({ snapshot, force, boardOwnerId, shareToken, workspaceId, getToken }: SaveBoardParams) => {
      if (!endpoint) throw new Error('No API endpoint');

      await boardSaveClient.save({
        endpoint,
        snapshot,
        getToken: getToken ?? options.getToken,
        force,
        boardOwnerId,
        shareToken,
        workspaceId,
      });
    },
  });
}
