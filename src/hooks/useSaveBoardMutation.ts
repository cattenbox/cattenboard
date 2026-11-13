import { useMutation } from '@tanstack/react-query';
import { boardSaveClient } from '@/features/board/boardSaveClient';
import type { BoardSnapshot } from '@/types';

type SaveBoardParams = {
  snapshot: BoardSnapshot;
  mode: 'manual' | 'auto';
  /** Overwrite the server copy even if it changed since this tab loaded it. */
  force?: boolean;
};

/** Rejects with BoardConflictError when the server has a newer revision. */
export function useSaveBoardMutation(options: {
  apiEndpoint?: string;
  getToken: () => Promise<string | null>;
}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');

  return useMutation({
    mutationFn: async ({ snapshot, force }: SaveBoardParams) => {
      if (!endpoint) throw new Error('No API endpoint');

      await boardSaveClient.save({ endpoint, snapshot, getToken: options.getToken, force });
    },
  });
}
