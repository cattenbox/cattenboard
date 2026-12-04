import { useMutation } from '@tanstack/react-query';
import type { AiJobPublicSummary } from '../../shared/aiJobs';
import {
  buildAsyncAiHeaders,
  parseAiActionResponse,
} from '@/features/ai-jobs/aiJobApi';
import { readAiErrorMessage } from '@/lib/apiErrors';
import type { Messages } from '@/i18n';
import type { AgentLayout, ArticleSummary, Language } from '@/types';
import type { BoardDraftDetail, BoardDraftSummary } from '@/types/drafts';
import type { GeneratedDiagram } from '@/diagramGeneration';
import { DraftApiError } from '@/features/collaboration/draftApi';

export type GenerateBoardParams = {
  prompt: string;
  language: Language;
  agentId: string;
  workspaceId: string;
  projectId: string;
  boardId?: string;
  boardOwnerId?: string;
  shareToken?: string;
  preferDraft?: boolean;
  idempotencyKey?: string;
};

export type GeneratedBoardResponse = {
  accepted?: boolean;
  deduplicated?: boolean;
  job?: AiJobPublicSummary;
  routedToDraft?: boolean;
  draft?: BoardDraftSummary | BoardDraftDetail;
  board?: {
    name?: string;
    agent?: string;
    agentId?: string;
    agentLayout?: AgentLayout;
    diagram?: GeneratedDiagram;
    articles?: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>;
  };
};

export function useGenerateBoardMutation(options: {
  apiEndpoint?: string;
  getToken: () => Promise<string | null>;
  callerOrgId?: string | null;
  t: Messages;
  onUsageLimitExceeded?: () => void;
}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');

  return useMutation({
    mutationFn: async (params: GenerateBoardParams): Promise<GeneratedBoardResponse> => {
      if (!endpoint) throw new Error('No API endpoint');

      const token = await options.getToken();
      const headers = buildAsyncAiHeaders({
        bearerToken: token,
        shareToken: params.shareToken,
        boardOwnerId: params.boardOwnerId,
        callerOrgId: options.callerOrgId,
        idempotencyKey: params.idempotencyKey,
      });

      const { shareToken: _shareToken, idempotencyKey: _idempotencyKey, ...bodyParams } = params;
      const response = await fetch(`${endpoint}/boards/generate-content`, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyParams),
      });

      if (!response.ok) {
        if (response.status === 402) {
          let payload: { code?: string; error?: string; activeDraftCount?: number; maxActiveDrafts?: number | null } | undefined;
          try {
            payload = (await response.clone().json()) as typeof payload;
          } catch {
            payload = undefined;
          }
          if (payload?.code === 'draft_limit_reached' || payload?.error === 'draft_limit_reached') {
            throw new DraftApiError(payload.error || 'draft_limit_reached', {
              status: 402,
              code: 'draft_limit_reached',
              activeDraftCount: payload.activeDraftCount,
              maxActiveDrafts: payload.maxActiveDrafts,
              payload,
            });
          }
        }
        const errMsg = await readAiErrorMessage(
          response,
          'Failed to generate board',
          options.t,
          options.onUsageLimitExceeded,
        );
        throw new Error(errMsg);
      }

      const parsed = await parseAiActionResponse<GeneratedBoardResponse>(response);
      if (parsed.kind === 'async') {
        return {
          accepted: true,
          deduplicated: parsed.deduplicated,
          job: parsed.job,
        };
      }
      return parsed.data;
    },
  });
}
