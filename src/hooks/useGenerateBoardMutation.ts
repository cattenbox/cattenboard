import { useMutation } from '@tanstack/react-query';
import { readAiErrorMessage } from '@/lib/apiErrors';
import type { Messages } from '@/i18n';
import type { AgentLayout, ArticleSummary, Language } from '@/types';
import type { GeneratedDiagram } from '@/diagramGeneration';

type GenerateBoardParams = {
  prompt: string;
  language: Language;
  agentId: string;
  workspaceId: string;
  projectId: string;
};

export type GeneratedBoardResponse = {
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
  t: Messages;
  onUsageLimitExceeded?: () => void;
}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');

  return useMutation({
    mutationFn: async (params: GenerateBoardParams): Promise<GeneratedBoardResponse> => {
      if (!endpoint) throw new Error('No API endpoint');

      const token = await options.getToken();
      const response = await fetch(`${endpoint}/boards/generate-content`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(params),
      });

      if (!response.ok) {
        const errMsg = await readAiErrorMessage(
          response,
          'Failed to generate board',
          options.t,
          options.onUsageLimitExceeded,
        );
        throw new Error(errMsg);
      }

      return response.json() as Promise<GeneratedBoardResponse>;
    },
  });
}
