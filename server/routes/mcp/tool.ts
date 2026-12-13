import type { AuthScope } from '../../lib/auth';
import type { McpWorkspaceBackend } from './backend';
import type { McpRbacContext } from './access';

export type McpToolContext = {
  backend: McpWorkspaceBackend;
  scope: AuthScope;
  rbac: McpRbacContext;
};

export type McpToolArgs = Record<string, unknown>;

export type McpTool = {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: readonly string[] };
  execute: (context: McpToolContext, args: McpToolArgs) => Promise<{
    content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    structuredContent?: unknown;
    isError?: boolean;
  }>;
};

export function toolSuccess(payload: unknown) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

export function toolError(message: string) {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
    isError: true,
  };
}
