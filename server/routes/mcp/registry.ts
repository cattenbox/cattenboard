import { type McpToolContext, type McpToolArgs, type McpTool, toolError } from './tool';
import { workspaceTools } from './workspace';
import { boardTools } from './boards';
import { articleTools } from './articles';
import { draftTools } from './drafts';
import { inspectionTools } from './inspection';

const tools = [
  ...workspaceTools,
  ...boardTools,
  ...articleTools,
  ...draftTools,
  ...inspectionTools,
] as const;

// Keep the wire catalog and dispatch table in the same order and register each name once.
const handlers = new Map<string, McpTool['execute']>();
export const MCP_TOOLS = tools.map(({ execute, ...definition }) => {
  if (handlers.has(definition.name)) throw new Error(`Duplicate MCP tool: ${definition.name}`);
  handlers.set(definition.name, execute);
  return definition;
});

export async function executeMcpTool(
  context: McpToolContext,
  toolName: string,
  args: McpToolArgs,
) {
  const { scope } = context;
  if (
    scope.authType === 'api_token' &&
    typeof args.boardOwnerId === 'string' &&
    args.boardOwnerId.trim() &&
    args.boardOwnerId.trim() !== scope.dataOwnerId
  ) {
    return toolError(
      'Forbidden: API token is strictly scoped to its workspace and cannot access another workspace',
    );
  }

  const handler = handlers.get(toolName);
  return handler ? handler(context, args) : null;
}
