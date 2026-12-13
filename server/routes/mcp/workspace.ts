import { type McpToolContext, type McpToolArgs, type McpTool, toolSuccess, toolError } from './tool';

export const workspaceTools = [
  {
    name: 'search_workspace',
    description: 'Search boards, articles, agents, and image assets in the active Cattenbox workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query keywords.' },
        projectId: { type: 'string', description: 'Optional project ID filter.' },
      },
      required: ['query'],
    },
    execute: searchWorkspace,
  },
] as const satisfies readonly McpTool[];

async function searchWorkspace({ backend, scope }: McpToolContext, args: McpToolArgs) {
  const query = typeof args.query === 'string' ? args.query : '';
  if (!query.trim()) return toolError('query is required');
  const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId : undefined;
  const results = await backend.searchWorkspace(scope, query, projectId);
  return toolSuccess({ results });
}
