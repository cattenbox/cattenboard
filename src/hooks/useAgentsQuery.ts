import { useQuery } from '@tanstack/react-query';
import type { AgentSummary } from '@/types';

export function useAgentsQuery(options: {
  apiEndpoint?: string;
  workspaceId: string;
  projectId: string;
  getToken: () => Promise<string | null>;
  enabled: boolean;
}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');

  return useQuery<AgentSummary[]>({
    queryKey: ['agents', endpoint, options.workspaceId, options.projectId],
    enabled: options.enabled && !!endpoint,
    queryFn: async () => {
      const token = await options.getToken();
      const query = `workspaceId=${encodeURIComponent(options.workspaceId)}&projectId=${encodeURIComponent(options.projectId)}`;
      const response = await fetch(`${endpoint}/agents?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error('Failed to load agents');
      const data = (await response.json()) as { agents?: AgentSummary[] };
      return data.agents ?? [];
    },
  });
}
