import * as Sentry from '@sentry/bun';
import { Hono } from 'hono';
import { FREE_ACTIVE_DRAFT_LIMIT, type BoardRole } from '../../shared/collaboration';
import { defaultBoardAccessService, type BoardAccessService } from '../boardAccess';
import {
  createBoardDraftService,
  createInMemoryBoardDraftRepository,
  defaultBoardDraftService,
  type BoardDraftService,
} from '../boardDrafts';
import { getAuthScope, type AuthScope } from '../lib/auth';
import { billingService } from '../lib/services';
import { defaultCollaborationRoomManager, type CollaborationRoomManager } from '../collaboration/roomManager';
import { logger } from '../logger';
import { type McpWorkspaceBackend, createDrizzleMcpWorkspaceBackend } from './mcp/backend';
import type { McpRbacContext } from './mcp/access';
import { MCP_TOOLS, executeMcpTool } from './mcp/registry';

export { MCP_TOOLS } from './mcp/registry';
export { buildMcpDraftReviewUrl, resolveMcpPublicBaseUrl } from './mcp/reviewLinks';
export {
  createDrizzleMcpWorkspaceBackend,
  createInMemoryMcpWorkspaceBackend,
  type McpArticleStored,
  type McpBoardStored,
  type McpWorkspaceBackend,
} from './mcp/backend';
export {
  resolveMcpBoardOrDraftShapes,
  type McpRbacContext,
  type ResolveMcpBoardOrDraftShapesInput,
  type ResolveMcpBoardOrDraftShapesResult,
} from './mcp/access';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SERVER_INFO = {
  name: 'cattenbox-mcp',
  version: '0.1.0',
};

type JsonRpcMessage = {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
};

type JsonRpcResponse = {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

function normalizeRpcId(id: unknown): string | number | null {
  if (typeof id === 'string' || typeof id === 'number') return id;
  return null;
}

async function handleSingleRpcMessage(
  msg: unknown,
  scope: AuthScope,
  backend: McpWorkspaceBackend,
  rbac: McpRbacContext,
): Promise<JsonRpcResponse | null> {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  const rpc = msg as JsonRpcMessage;
  const isNotification = rpc.id === undefined;
  const id = normalizeRpcId(rpc.id);

  if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string' || !rpc.method) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    };
  }

  if (rpc.method === 'notifications/initialized' || rpc.method.startsWith('notifications/')) {
    if (isNotification) return null;
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (isNotification) {
    return null;
  }

  switch (rpc.method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: {},
          },
          serverInfo: MCP_SERVER_INFO,
        },
      };

    case 'ping':
      return {
        jsonrpc: '2.0',
        id,
        result: {},
      };

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };

    case 'tools/call': {
      const params =
        rpc.params && typeof rpc.params === 'object' && !Array.isArray(rpc.params)
          ? (rpc.params as { name?: unknown; arguments?: unknown })
          : {};

      const toolName = typeof params.name === 'string' ? params.name : '';
      if (!toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing tool name in params.name' },
        };
      }

      const args = params.arguments;
      if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) {
        return {
          jsonrpc: '2.0', id,
          error: { code: -32602, message: 'params.arguments must be an object' },
        };
      }
      const toolResult = await executeMcpTool(
        { backend, scope, rbac }, toolName, (args ?? {}) as Record<string, unknown>,
      );
      if (toolResult === null) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: toolResult,
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${rpc.method}` },
      };
  }
}

export type McpRoutesDeps = {
  backend?: McpWorkspaceBackend;
  authenticate?: typeof getAuthScope;
  accessService?: BoardAccessService;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  draftService?: BoardDraftService;
  roomManager?: CollaborationRoomManager;
  getEntitlements?: (boardOwnerId: string) => Promise<{ maxActiveDrafts: number | null }>;
};

export function createMcpRoutes(deps: McpRoutesDeps = {}) {
  const backend = deps.backend ?? createDrizzleMcpWorkspaceBackend();
  const authenticate = deps.authenticate ?? getAuthScope;
  const draftService =
    deps.draftService ??
    (deps.backend
      ? createBoardDraftService(createInMemoryBoardDraftRepository())
      : defaultBoardDraftService);
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const rbac: McpRbacContext = {
    accessService: deps.accessService ?? (deps.backend ? undefined : defaultBoardAccessService),
    findWorkspaceDefaultMemberRole:
      deps.findWorkspaceDefaultMemberRole ??
      deps.accessService?.repo.findWorkspaceDefaultMemberRole ??
      (deps.backend ? undefined : defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole),
    draftService,
    roomManager,
    getMaxActiveDrafts: async (boardOwnerId, access) => {
      if (deps.getEntitlements) {
        const ent = await deps.getEntitlements(boardOwnerId);
        return ent.maxActiveDrafts;
      }
      if (access) {
        return access.entitlements.maxActiveDrafts;
      }
      if (deps.backend) {
        return FREE_ACTIVE_DRAFT_LIMIT;
      }
      const ent = await billingService.getCollaborationEntitlements(boardOwnerId);
      return ent.maxActiveDrafts;
    },
  };
  const router = new Hono();

  router.get('/mcp', (context) => {
    return context.json({ error: 'SSE GET stream not enabled; use POST /mcp' }, 405);
  });

  router.post('/mcp', async (context) => {
    try {
      const auth = await authenticate(
        context.req.header('authorization'),
        context.req.header('x-workspace-id') ?? context.req.query('workspaceId'),
      );

      if (!auth.ok) {
        return context.json(
          {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32001,
              message: auth.error,
            },
          },
          auth.status,
        );
      }

      let payload: unknown;
      try {
        payload = await context.req.json();
      } catch {
        return context.json(
          {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          },
          400,
        );
      }

      if (Array.isArray(payload)) {
        if (payload.length === 0) {
          return context.json(
            {
              jsonrpc: '2.0',
              id: null,
              error: { code: -32600, message: 'Invalid empty batch' },
            },
            400,
          );
        }

        const responses = (
          await Promise.all(
            payload.map((item) =>
              handleSingleRpcMessage(item, auth.scope, backend, rbac),
            ),
          )
        ).filter((res): res is JsonRpcResponse => res !== null);

        if (responses.length === 0) {
          return context.body(null, 202);
        }
        return context.json(responses);
      }

      const response = await handleSingleRpcMessage(
        payload,
        auth.scope,
        backend,
        rbac,
      );
      if (response === null) {
        return context.body(null, 202);
      }
      return context.json(response);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32603, message: 'Internal error' },
        },
        500,
      );
    }
  });

  return router;
}

export const mcpRoutes = createMcpRoutes();
