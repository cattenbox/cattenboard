import { randomUUID } from 'node:crypto';
import { WS_MAX_PAYLOAD_BYTES } from '../../shared/collaboration';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';
import { consumeWsTicket, type ConsumeWsTicketOptions, type WsTicketPayload } from '../wsTicket';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
  type CollabSocket,
  type WsPeerData,
} from './roomManager';

// Structural Bun runtime types so strict tsc works cleanly without requiring @types/bun.
export interface BunServerWebSocket<T = unknown> extends CollabSocket {
  readonly data: T;
}

export interface BunUpgradeServer<T = unknown> {
  readonly port: number;
  readonly hostname: string;
  upgrade(req: Request, options?: { data?: T; headers?: HeadersInit }): boolean;
  stop(closeActiveConnections?: boolean): void;
}

export interface BunWebSocketHandler<T = unknown> {
  perMessageDeflate?: boolean;
  maxPayloadLength?: number;
  idleTimeout?: number;
  sendPings?: boolean;
  open?: (ws: BunServerWebSocket<T>) => void;
  message: (ws: BunServerWebSocket<T>, message: string | Uint8Array | Buffer) => void;
  pong?: (ws: BunServerWebSocket<T>, data?: Uint8Array | Buffer) => void;
  close?: (ws: BunServerWebSocket<T>, code: number, reason: string) => void;
}

type BunServeRuntime = {
  serve<T>(options: {
    hostname?: string;
    port?: number;
    fetch(req: Request, server: BunUpgradeServer<T>): Response | undefined | Promise<Response | undefined>;
    websocket: BunWebSocketHandler<T>;
  }): BunUpgradeServer<T>;
};

function getBunRuntime(): BunServeRuntime {
  const runtime = (globalThis as unknown as { Bun?: BunServeRuntime }).Bun;
  if (!runtime || typeof runtime.serve !== 'function') {
    throw new Error('Bun.serve runtime is required to start the collaboration WebSocket server');
  }
  return runtime;
}

const BOARD_WS_PATH_RE = /^\/(?:api\/)?ws\/boards\/([^/]+)\/?$/;

export type ConsumeTicketFn = (
  token: string | null | undefined,
  options?: ConsumeWsTicketOptions,
) => WsTicketPayload | null;

export type WsOriginChecker = (origin: string | null, reqUrl: string, reqHeaders?: Headers) => boolean;

export type HandleWsUpgradeOptions = {
  consumeTicket?: ConsumeTicketFn;
  isAllowedOrigin?: WsOriginChecker;
  isShuttingDown?: () => boolean;
  now?: () => Date;
};

/**
 * Parses `/api/ws/boards/:boardId` and `/ws/boards/:boardId` upgrade paths.
 */
export function matchBoardWsPath(pathname: string): string | null {
  const match = BOARD_WS_PATH_RE.exec(pathname);
  if (!match) return null;
  try {
    return normalizeBoardId(decodeURIComponent(match[1]));
  } catch {
    return null;
  }
}

export function isWsRoutePath(pathname: string): boolean {
  return pathname.startsWith('/api/ws/') || pathname.startsWith('/ws/');
}

/**
 * Handles HTTP -> WebSocket upgrade for `/api/ws/boards/:boardId?ticket=<token>`
 * (and legacy/local alias `/ws/boards/:boardId?ticket=<token>`).
 *
 * Strictly validates and consumes the one-time WS ticket BEFORE upgrading.
 * Invalid, expired, replayed, or mismatched-board tickets receive HTTP 401.
 */
export function handleWsUpgrade(
  req: Request,
  server: BunUpgradeServer<WsPeerData>,
  options: HandleWsUpgradeOptions = {},
): Response | undefined {
  const url = new URL(req.url);
  const boardId = matchBoardWsPath(url.pathname);
  if (!boardId) {
    return new Response(JSON.stringify({ error: 'Unknown WebSocket endpoint' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (options.isShuttingDown?.()) {
    return new Response(JSON.stringify({ error: 'Server is shutting down', code: 'server_shutting_down' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const origin = req.headers.get('origin');
  if (options.isAllowedOrigin && !options.isAllowedOrigin(origin, req.url, req.headers)) {
    return new Response(JSON.stringify({ error: 'Origin not allowed', code: 'forbidden_origin' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const ticket = url.searchParams.get('ticket');
  const consume = options.consumeTicket ?? consumeWsTicket;
  const payload = consume(ticket, {
    expectedBoardId: boardId,
    now: options.now ? options.now() : undefined,
  });

  if (!payload) {
    return new Response(
      JSON.stringify({
        error: 'Invalid or expired WebSocket ticket',
        code: 'invalid_ws_ticket',
      }),
      {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }

  const peerData: WsPeerData = {
    connId: `conn_${randomUUID().replace(/-/g, '')}`,
    boardId: payload.boardId,
    boardOwnerId: payload.boardOwnerId,
    userId: payload.userId,
    displayName: payload.displayName,
    avatarUrl: payload.avatarUrl,
    role: payload.role,
    shareLinkId: payload.shareLinkId,
    shareLinkExpiresAt: payload.shareLinkExpiresAt ?? null,
    shareIncludeArticles: payload.shareIncludeArticles,
    isAuthenticated: payload.isAuthenticated,
    via: payload.via,
    isOwnerWorkspacePremium: payload.isOwnerWorkspacePremium,
    entitlements: payload.entitlements,
    connectedAt: Date.now(),
  };

  const upgraded = server.upgrade(req, { data: peerData });
  if (!upgraded) {
    return new Response(
      JSON.stringify({ error: 'WebSocket upgrade required', code: 'upgrade_required' }),
      {
        status: 426,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }

  return undefined;
}

export function createCollabWebSocketHandler(
  roomManager: CollaborationRoomManager = defaultCollaborationRoomManager,
): BunWebSocketHandler<WsPeerData> {
  return {
    perMessageDeflate: true,
    maxPayloadLength: WS_MAX_PAYLOAD_BYTES,
    idleTimeout: 90,
    sendPings: true,

    open(ws: BunServerWebSocket<WsPeerData>) {
      void roomManager.handlePeerOpen(ws, ws.data).catch((err) => {
        logger.error({ err, connId: ws.data?.connId, boardId: ws.data?.boardId }, 'WS peer open failed');
        try {
          ws.close(1011, 'internal_error');
        } catch {
          // ignore
        }
      });
    },

    message(ws: BunServerWebSocket<WsPeerData>, message: string | Uint8Array | Buffer) {
      const payload =
        typeof message === 'string'
          ? new TextEncoder().encode(message)
          : new Uint8Array(message.buffer, message.byteOffset, message.byteLength);

      void roomManager.handlePeerMessage(ws.data.connId, payload).catch((err) => {
        logger.error({ err, connId: ws.data?.connId }, 'WS peer message handler failed');
      });
    },

    pong(ws: BunServerWebSocket<WsPeerData>) {
      roomManager.handlePeerPong(ws.data.connId);
    },

    close(ws: BunServerWebSocket<WsPeerData>) {
      void roomManager.handlePeerClose(ws.data.connId).catch((err) => {
        logger.error({ err, connId: ws.data?.connId }, 'WS peer close handler failed');
      });
    },
  };
}

export type CreateCollabBunServerOptions = {
  port?: number;
  hostname?: string;
  fetchApp: (req: Request, server: BunUpgradeServer<WsPeerData>) => Response | Promise<Response>;
  roomManager?: CollaborationRoomManager;
  consumeTicket?: ConsumeTicketFn;
  isAllowedOrigin?: WsOriginChecker;
  isShuttingDown?: () => boolean;
  startHeartbeat?: boolean;
};

/**
 * Starts a `Bun.serve` HTTP + Native WebSocket server sharing a single port.
 * Exported as a factory so integration tests can bind ephemeral `port: 0` instances
 * with isolated `CollaborationRoomManager` and `WsTicketStore` dependencies.
 */
export function createCollabBunServer(options: CreateCollabBunServerOptions): BunUpgradeServer<WsPeerData> {
  const roomManager = options.roomManager ?? defaultCollaborationRoomManager;
  if (options.startHeartbeat !== false) {
    roomManager.startHeartbeat();
  }

  return getBunRuntime().serve<WsPeerData>({
    hostname: options.hostname ?? '0.0.0.0',
    port: options.port ?? 0,
    fetch(req: Request, server: BunUpgradeServer<WsPeerData>) {
      const url = new URL(req.url);
      if (isWsRoutePath(url.pathname)) {
        return handleWsUpgrade(req, server, {
          consumeTicket: options.consumeTicket,
          isAllowedOrigin: options.isAllowedOrigin,
          isShuttingDown: options.isShuttingDown,
        });
      }
      return options.fetchApp(req, server);
    },
    websocket: createCollabWebSocketHandler(roomManager),
  });
}
