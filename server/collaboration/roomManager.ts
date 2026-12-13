import { randomUUID } from 'node:crypto';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  assignCollaboratorColor,
  canEditBoard,
  CollabFrameType,
  decodeArticleSyncFrame,
  decodeControlFrame,
  encodeArticleSyncFrame,
  encodeControlFrame,
  encodePrefixedFrame,
  resolveEffectiveMode,
  WS_CLOSE_CODES,
  WS_HEARTBEAT_INTERVAL_MS,
  WS_HEARTBEAT_TIMEOUT_MS,
  WS_MAX_PAYLOAD_BYTES,
  type AccessRevokedControlEvent,
  type BoardRole,
  type BoardSavedControlEvent,
  type CollabControlEvent,
  type CommentControlEvent,
  type DraftControlEvent,
  type EffectiveMode,
  type PermissionChangedControlEvent,
  type RoomStateControlEvent,
  type SeatMode,
  type SeatStatusChangedControlEvent,
  type SessionReadyControlEvent,
} from '../../shared/collaboration';
import {
  buildCollaborationEntitlements,
  getWorkspaceCollaborationEntitlements,
  type CollaborationEntitlements,
} from '../billing';
import {
  onBoardPermissionChanged,
  type BoardAccessVia,
  type BoardPermissionChangedEvent,
} from '../boardAccess';
import { db } from '../db/client';
import { logger } from '../logger';
import {
  buildRoomKey,
  createInMemoryRoomBus,
  type RoomBus,
} from './roomBus';
import {
  applyArticleContentToYDoc,
  applyBoardSnapshotToYDoc,
  createYjsPersistenceService,
  exportArticleFromYDoc,
  exportBoardSnapshotFromYDoc,
  SERVER_SNAPSHOT_SYNC_ORIGIN,
  SHAPES_MAP_KEY,
  type YjsPersistenceService,
} from './yjsPersistence';

export interface CollabSocket {
  send(data: Uint8Array | ArrayBuffer | string): unknown;
  close(code?: number, reason?: string): void;
  ping?(data?: Uint8Array | string): unknown;
  readyState?: number;
}

export type WsPeerData = {
  connId: string;
  boardId: string;
  boardOwnerId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  role: BoardRole;
  shareLinkId: string | null;
  shareLinkExpiresAt?: number | null;
  shareIncludeArticles?: boolean;
  isAuthenticated: boolean;
  via?: BoardAccessVia;
  isOwnerWorkspacePremium?: boolean;
  entitlements?: CollaborationEntitlements;
  connectedAt: number;
};

export type RoomPeerSnapshot = {
  connId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  color: string;
  role: BoardRole;
  seatMode: SeatMode;
  effectiveMode: EffectiveMode;
  shareLinkId: string | null;
  isAuthenticated: boolean;
  via?: BoardAccessVia;
};

type RoomPeer = {
  connId: string;
  ws: CollabSocket;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  color: string;
  role: BoardRole;
  seatMode: SeatMode;
  effectiveMode: EffectiveMode;
  shareLinkId: string | null;
  shareLinkExpiresAt: number | null;
  shareIncludeArticles: boolean;
  isAuthenticated: boolean;
  via?: BoardAccessVia;
  subscribedArticles: Set<string>;
  articleSyncTail?: Promise<void>;
  awarenessClientIds: Set<number>;
  lastPongAt: number;
  awarenessWindowStart: number;
  awarenessMsgCount: number;
};

type RoomArticleState = {
  articleId: string;
  doc: Y.Doc;
  subscribers: Set<string>;
};

type SharedArticleEntry = {
  boardOwnerId: string;
  articleId: string;
  doc: Y.Doc;
  refs: Set<string>;
};

type ActiveRoom = {
  roomKey: string;
  boardOwnerId: string;
  boardId: string;
  workspaceId?: string;
  projectId?: string;
  lastKnownRevision?: number;
  destroyed: boolean;
  boardDoc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  clientIdOwner: Map<number, string>;
  articles: Map<string, RoomArticleState>;
  articleLoadPromises: Map<string, Promise<RoomArticleState>>;
  peers: Map<string, RoomPeer>;
  /** userId -> Set<connId> currently occupying an active edit seat (deduplicated per userId). */
  activeEditorConns: Map<string, Set<string>>;
  /** connIds of owner/editor peers gracefully degraded to readonly_overflow. */
  overflowPeers: Set<string>;
  isOwnerWorkspacePremium: boolean;
  maxConcurrentEditors: number | null;
  idleUnloadTimer: ReturnType<typeof setTimeout> | null;
  busUnsubscribers: Array<() => void>;
};

export type ResolveEntitlementsFn = (
  boardOwnerId: string,
  hint?: { isOwnerWorkspacePremium?: boolean; entitlements?: CollaborationEntitlements },
) => Promise<CollaborationEntitlements>;

export type VerifyArticleAccessFn = (params: {
  boardOwnerId: string;
  boardId: string;
  articleId: string;
  peer: RoomPeerSnapshot;
  boardSnapshot: unknown;
}) => Promise<boolean> | boolean;

export type CollaborationRoomManagerOptions = {
  roomBus?: RoomBus;
  persistence?: YjsPersistenceService;
  getEntitlements?: ResolveEntitlementsFn;
  verifyArticleAccess?: VerifyArticleAccessFn;
  /** Grace period after the last peer disconnects before compacting & evicting room from memory (default: 30000ms). */
  idleUnloadMs?: number;
  /** Heartbeat sweep interval in ms (default: 25000ms). */
  heartbeatIntervalMs?: number;
  /** Heartbeat timeout in ms before closing dead connections (default: 50000ms). */
  heartbeatTimeoutMs?: number;
  /** Max awareness messages per second per connection (default: 60). */
  maxAwarenessMsgsPerSecond?: number;
  /** Whether to subscribe to global `onBoardPermissionChanged` hook (default: true). */
  subscribePermissionChanges?: boolean;
  now?: () => number;
};

const SYSTEM_ARTICLE_CARD_ORIGIN = 'system-article-card-sync';
const BUS_REMOTE_ORIGIN = 'room-bus-remote';
export const DRAFT_MERGE_ORIGIN = 'draft-merge' as const;

export type AuthoritativeBoardSnapshotResult = {
  snapshot: Record<string, unknown>;
  revision: number;
  name: string;
  workspaceId: string;
  projectId: string;
  fromActiveRoom: boolean;
};

export type ApplyDraftMergeArticleUpdate = {
  articleId: string;
  title: string;
  excerpt?: string;
  content: unknown;
  html: string;
  boardId?: string | null;
};

export type ApplyDraftMergeOptions = {
  nextShapes?: readonly Record<string, unknown>[];
  upsertShapes?: readonly Record<string, unknown>[];
  deleteShapeIds?: readonly string[];
  name?: string;
  workspaceId?: string;
  projectId?: string;
  revision?: number;
  actorUserId?: string;
  skipProjection?: boolean;
  articleUpdates?: readonly ApplyDraftMergeArticleUpdate[];
};

export type ApplyDraftMergeResult = {
  appliedInActiveRoom: boolean;
  snapshot: Record<string, unknown>;
  updateByteLength: number;
  articlesSynced: number;
};

function readWriteReceipt(decoder: decoding.Decoder, peer: RoomPeer, articleId?: string) {
  if (!decoding.hasContent(decoder)) return;
  const writeId = decoding.readVarUint(decoder);
  if (!Number.isSafeInteger(writeId) || writeId <= 0 || decoding.hasContent(decoder)) {
    throw new Error('Invalid write ID');
  }
  const { ws, connId } = peer;
  return {
    connectionId: connId,
    confirm: () => safeSend(ws, encodeControlFrame({ type: 'write_persisted', writeId, articleId })),
  };
}

function isEmptyYjsUpdate(update: Uint8Array): boolean {
  return update.byteLength === 0 || (update.byteLength === 2 && update[0] === 0 && update[1] === 0);
}

function encodeBoardSyncStep1(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep1(encoder, doc);
  return encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(encoder));
}

function encodeBoardSyncStep2(doc: Y.Doc, targetStateVector?: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep2(encoder, doc, targetStateVector);
  return encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(encoder));
}

function encodeBoardSyncUpdate(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeUpdate(encoder, update);
  return encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(encoder));
}

function encodeArticleSyncStep1(articleId: string, doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep1(encoder, doc);
  return encodeArticleSyncFrame(articleId, encoding.toUint8Array(encoder));
}

function encodeArticleSyncStep2(articleId: string, doc: Y.Doc, targetStateVector?: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep2(encoder, doc, targetStateVector);
  return encodeArticleSyncFrame(articleId, encoding.toUint8Array(encoder));
}

function encodeArticleSyncUpdate(articleId: string, update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeUpdate(encoder, update);
  return encodeArticleSyncFrame(articleId, encoding.toUint8Array(encoder));
}

function safeSend(ws: CollabSocket, frame: Uint8Array): boolean {
  try {
    ws.send(frame);
    return true;
  } catch {
    return false;
  }
}

function safeClose(ws: CollabSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // Socket already closed.
  }
}

function defaultResolveEntitlements(
  boardOwnerId: string,
  hint?: { isOwnerWorkspacePremium?: boolean; entitlements?: CollaborationEntitlements },
): Promise<CollaborationEntitlements> {
  return getWorkspaceCollaborationEntitlements(db, boardOwnerId, {
    hasClerkPremium: Boolean(hint?.isOwnerWorkspacePremium),
  }).catch(() => {
    if (hint?.entitlements) return hint.entitlements;
    return buildCollaborationEntitlements(Boolean(hint?.isOwnerWorkspacePremium));
  });
}

export class CollaborationRoomManager {
  readonly roomBus: RoomBus;
  readonly persistence: YjsPersistenceService;

  private readonly getEntitlements: ResolveEntitlementsFn;
  private readonly verifyArticleAccess?: VerifyArticleAccessFn;
  private readonly idleUnloadMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly maxAwarenessMsgsPerSecond: number;
  private readonly getNowMs: () => number;

  private readonly rooms = new Map<string, ActiveRoom>();
  private readonly roomLocks = new Map<string, Promise<unknown>>();
  private readonly sharedArticles = new Map<string, SharedArticleEntry>();
  private readonly peerToRoom = new Map<string, string>();
  private readonly pendingOpens = new Map<string, Promise<void>>();
  private readonly closedBeforeReady = new Set<string>();

  private permissionUnsub: (() => void) | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: CollaborationRoomManagerOptions = {}) {
    this.roomBus = options.roomBus ?? createInMemoryRoomBus();
    this.persistence =
      options.persistence ??
      createYjsPersistenceService({
        onBoardProjected: (info) => {
          this.handleBoardProjected(info);
        },
        onArticleProjected: (info) => {
          this.handleArticleProjected(info);
        },
      });
    this.getEntitlements = options.getEntitlements ?? defaultResolveEntitlements;
    this.verifyArticleAccess = options.verifyArticleAccess;
    this.idleUnloadMs = Math.max(0, options.idleUnloadMs ?? 30_000);
    this.heartbeatIntervalMs = Math.max(1_000, options.heartbeatIntervalMs ?? WS_HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimeoutMs = Math.max(this.heartbeatIntervalMs, options.heartbeatTimeoutMs ?? WS_HEARTBEAT_TIMEOUT_MS);
    this.maxAwarenessMsgsPerSecond = Math.max(1, options.maxAwarenessMsgsPerSecond ?? 60);
    this.getNowMs = options.now ?? (() => Date.now());

    if (options.subscribePermissionChanges !== false) {
      this.permissionUnsub = onBoardPermissionChanged((event) => {
        this.handlePermissionChanged(event);
      });
    }
  }

  private withRoomLock<T>(roomKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.roomLocks.get(roomKey) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.roomLocks.set(roomKey, tail);
    const cleanup = () => {
      if (this.roomLocks.get(roomKey) === tail) {
        this.roomLocks.delete(roomKey);
      }
    };
    tail.then(cleanup, cleanup);
    return next;
  }

  private sharedArticleKey(boardOwnerId: string, articleId: string): string {
    return `${boardOwnerId}:${articleId}`;
  }

  // ── Lifecycle & Heartbeat ──

  startHeartbeat(): void {
    if (this.heartbeatTimer !== null) return;
    this.heartbeatTimer = setInterval(() => {
      this.sweepHeartbeats();
    }, this.heartbeatIntervalMs);
    if (typeof this.heartbeatTimer === 'object' && 'unref' in this.heartbeatTimer) {
      (this.heartbeatTimer as NodeJS.Timeout).unref();
    }
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  sweepHeartbeats(): void {
    const now = this.getNowMs();
    for (const room of Array.from(this.rooms.values())) {
      if (room.destroyed) continue;
      for (const peer of Array.from(room.peers.values())) {
        // Re-validate share-link expiration on every sweep so expired links are disconnected live.
        if (peer.shareLinkExpiresAt !== null && peer.shareLinkExpiresAt <= now) {
          logger.info(
            { connId: peer.connId, userId: peer.userId, roomKey: room.roomKey },
            'Closing collaboration socket because share link expired',
          );
          const revokedEvent: AccessRevokedControlEvent = {
            type: 'access_revoked',
            reason: 'link_expired',
            boardId: room.boardId,
            message: 'This share link has expired',
          };
          safeSend(peer.ws, encodeControlFrame(revokedEvent));
          safeClose(peer.ws, WS_CLOSE_CODES.ACCESS_REVOKED, 'link_expired');
          void this.handlePeerClose(peer.connId).catch((err) => {
            logger.error({ err, connId: peer.connId }, 'Error closing expired share-link peer');
          });
          continue;
        }

        if (now - peer.lastPongAt > this.heartbeatTimeoutMs) {
          logger.info(
            { connId: peer.connId, userId: peer.userId, roomKey: room.roomKey },
            'Closing stale collaboration socket due to heartbeat timeout',
          );
          safeClose(peer.ws, WS_CLOSE_CODES.HEARTBEAT_TIMEOUT, 'heartbeat_timeout');
          void this.handlePeerClose(peer.connId).catch((err) => {
            logger.error({ err, connId: peer.connId }, 'Error closing timed-out peer');
          });
        } else if (typeof peer.ws.ping === 'function') {
          try {
            peer.ws.ping();
          } catch {
            // Ignore failed ping; timeout sweep will reap dead peer.
          }
        }
      }
    }
  }

  // ── Room Activation & Unload (serialized via per-room lifecycle mutex) ──

  private async ensureRoomLoadedLocked(
    boardOwnerId: string,
    boardId: string,
    entitlementHint?: { isOwnerWorkspacePremium?: boolean; entitlements?: CollaborationEntitlements },
  ): Promise<ActiveRoom> {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    const existing = this.rooms.get(roomKey);
    if (existing && !existing.destroyed) {
      if (existing.idleUnloadTimer !== null) {
        clearTimeout(existing.idleUnloadTimer);
        existing.idleUnloadTimer = null;
      }
      return existing;
    }

    const [loaded, entitlements] = await Promise.all([
      this.persistence.loadOrMigrateBoardDoc(boardOwnerId, boardId),
      this.getEntitlements(boardOwnerId, entitlementHint),
    ]);

    const awareness = new awarenessProtocol.Awareness(loaded.doc);
    // Clear the server's own dummy clientID from awareness states so peers only see real participants.
    awareness.setLocalState(null);

    const room: ActiveRoom = {
      roomKey,
      boardOwnerId,
      boardId,
      workspaceId: loaded.workspaceId,
      projectId: loaded.projectId,
      lastKnownRevision: loaded.revision,
      destroyed: false,
      boardDoc: loaded.doc,
      awareness,
      clientIdOwner: new Map(),
      articles: new Map(),
      articleLoadPromises: new Map(),
      peers: new Map(),
      activeEditorConns: new Map(),
      overflowPeers: new Set(),
      isOwnerWorkspacePremium: entitlements.isPremium,
      maxConcurrentEditors: entitlements.maxConcurrentEditors,
      idleUnloadTimer: null,
      busUnsubscribers: [],
    };

    // Subscribe to RoomBus for cross-instance fanout (no-op for same-instance messages).
    room.busUnsubscribers.push(
      this.roomBus.subscribeYjsUpdates(roomKey, (msg) => {
        if (room.destroyed || msg.originInstanceId === this.roomBus.instanceId) return;
        if (msg.docType === 'board') {
          Y.applyUpdate(room.boardDoc, msg.update, BUS_REMOTE_ORIGIN);
          this.broadcastToRoom(room, encodeBoardSyncUpdate(msg.update), msg.originPeerId);
        } else {
          const article = room.articles.get(msg.docId);
          if (article) {
            Y.applyUpdate(article.doc, msg.update, BUS_REMOTE_ORIGIN);
            this.broadcastToArticleSubscribers(
              room,
              article,
              encodeArticleSyncUpdate(msg.docId, msg.update),
              msg.originPeerId,
            );
          }
        }
      }),
    );

    room.busUnsubscribers.push(
      this.roomBus.subscribeAwarenessUpdates(roomKey, (msg) => {
        if (room.destroyed || msg.originInstanceId === this.roomBus.instanceId) return;
        awarenessProtocol.applyAwarenessUpdate(room.awareness, msg.update, BUS_REMOTE_ORIGIN);
        this.broadcastToRoom(
          room,
          encodePrefixedFrame(CollabFrameType.AWARENESS, msg.update),
          msg.originPeerId,
        );
      }),
    );

    room.busUnsubscribers.push(
      this.roomBus.subscribeControlEvents(roomKey, (msg) => {
        if (room.destroyed || msg.originInstanceId === this.roomBus.instanceId) return;
        const frame = encodeControlFrame(msg.event);
        for (const peer of room.peers.values()) {
          if (msg.targetPeerId && peer.connId !== msg.targetPeerId) continue;
          if (msg.targetUserId && peer.userId !== msg.targetUserId) continue;
          if (msg.excludePeerId && peer.connId === msg.excludePeerId) continue;
          safeSend(peer.ws, frame);
        }
      }),
    );

    this.rooms.set(roomKey, room);
    return room;
  }

  private scheduleIdleUnload(room: ActiveRoom): void {
    if (room.destroyed) return;
    if (room.idleUnloadTimer !== null) {
      clearTimeout(room.idleUnloadTimer);
      room.idleUnloadTimer = null;
    }
    if (room.peers.size > 0) return;

    const unload = async () => {
      await this.unloadRoom(room);
    };

    if (this.idleUnloadMs === 0) {
      void unload().catch((err) => {
        logger.error({ err, roomKey: room.roomKey }, 'Error during immediate idle room unload');
      });
      return;
    }

    room.idleUnloadTimer = setTimeout(() => {
      room.idleUnloadTimer = null;
      void unload().catch((err) => {
        logger.error({ err, roomKey: room.roomKey }, 'Error during scheduled idle room unload');
      });
    }, this.idleUnloadMs);
    if (typeof room.idleUnloadTimer === 'object' && 'unref' in room.idleUnloadTimer) {
      (room.idleUnloadTimer as NodeJS.Timeout).unref();
    }
  }

  private async unloadRoom(room: ActiveRoom): Promise<void> {
    await this.withRoomLock(room.roomKey, async () => {
      if (room.destroyed || room.peers.size > 0) return;
      if (this.rooms.get(room.roomKey) !== room) return;

      room.destroyed = true;
      if (room.idleUnloadTimer !== null) {
        clearTimeout(room.idleUnloadTimer);
        room.idleUnloadTimer = null;
      }
      for (const unsub of room.busUnsubscribers) {
        unsub();
      }
      room.busUnsubscribers = [];

      // Flush board doc + releaseTracked WHILE still holding the room lifecycle mutex
      // so no concurrent peer join can grab the dying Y.Doc or restart seq from 0.
      try {
        await this.persistence.flushDoc(room.boardOwnerId, 'board', room.boardId, {
          compact: true,
          releaseTracked: true,
        });
      } catch (err) {
        logger.error({ err, roomKey: room.roomKey }, 'Error flushing board doc during idle unload');
      }

      // Release shared article references safely: only destroy & releaseTracked when the LAST
      // room referencing that article unloads.
      for (const articleId of Array.from(room.articles.keys())) {
        const sharedKey = this.sharedArticleKey(room.boardOwnerId, articleId);
        const sharedEntry = this.sharedArticles.get(sharedKey);
        if (sharedEntry) {
          sharedEntry.refs.delete(room.roomKey);
          const isLastRef = sharedEntry.refs.size === 0;
          try {
            await this.persistence.flushDoc(room.boardOwnerId, 'article', articleId, {
              compact: isLastRef,
              releaseTracked: isLastRef,
            });
          } catch (err) {
            logger.error({ err, roomKey: room.roomKey, articleId }, 'Error flushing article doc during idle unload');
          }
          if (isLastRef) {
            this.sharedArticles.delete(sharedKey);
            sharedEntry.doc.destroy();
          }
        } else {
          try {
            await this.persistence.flushDoc(room.boardOwnerId, 'article', articleId, {
              compact: true,
              releaseTracked: true,
            });
          } catch (err) {
            logger.error({ err, roomKey: room.roomKey, articleId }, 'Error flushing article doc during idle unload');
          }
          room.articles.get(articleId)?.doc.destroy();
        }
      }

      room.articles.clear();
      this.rooms.delete(room.roomKey);
      room.awareness.destroy();
      room.boardDoc.destroy();
    });
  }

  // ── Peer Connection Handlers ──

  handlePeerOpen(ws: CollabSocket, data: WsPeerData): Promise<void> {
    const connId = data.connId || `conn_${randomUUID().replace(/-/g, '')}`;
    data.connId = connId;
    const roomKey = buildRoomKey(data.boardOwnerId, data.boardId);

    const openTask = this.withRoomLock(roomKey, async () => {
      if (this.closedBeforeReady.has(connId)) {
        this.closedBeforeReady.delete(connId);
        return;
      }

      const room = await this.ensureRoomLoadedLocked(data.boardOwnerId, data.boardId, {
        isOwnerWorkspacePremium: data.isOwnerWorkspacePremium,
        entitlements: data.entitlements,
      });

      // Refresh entitlements on join without letting an external Free collaborator
      // overwrite an already-established Premium org's unlimited editor seats down to 3.
      const entitlements = await this.getEntitlements(data.boardOwnerId, {
        isOwnerWorkspacePremium: data.isOwnerWorkspacePremium,
        entitlements: data.entitlements,
      });
      if (entitlements.isPremium) {
        room.isOwnerWorkspacePremium = true;
        room.maxConcurrentEditors = entitlements.maxConcurrentEditors;
      } else if (data.via === 'owner_workspace' || !room.isOwnerWorkspacePremium) {
        room.isOwnerWorkspacePremium = entitlements.isPremium;
        room.maxConcurrentEditors = entitlements.maxConcurrentEditors;
      }

      if (this.closedBeforeReady.has(connId)) {
        this.closedBeforeReady.delete(connId);
        if (room.peers.size === 0) {
          this.scheduleIdleUnload(room);
        }
        return;
      }

      const usedColors = new Set<string>();
      for (const existing of room.peers.values()) {
        if (existing.userId === data.userId) {
          // Reuse same user's color across their own tabs.
          usedColors.clear();
          break;
        }
        usedColors.add(existing.color);
      }
      const existingSameUser = Array.from(room.peers.values()).find((p) => p.userId === data.userId);
      const color = existingSameUser?.color ?? assignCollaboratorColor(data.userId, usedColors).hex;

      const seatMode = this.admitPeerSeat(room, connId, data.userId, data.role);
      const effectiveMode = resolveEffectiveMode(data.role, seatMode);
      const now = this.getNowMs();

      const peer: RoomPeer = {
        connId,
        ws,
        userId: data.userId,
        displayName: data.displayName,
        avatarUrl: data.avatarUrl,
        color,
        role: data.role,
        seatMode,
        effectiveMode,
        shareLinkId: data.shareLinkId,
        shareLinkExpiresAt: data.shareLinkExpiresAt ?? null,
        shareIncludeArticles: data.shareIncludeArticles ?? true,
        isAuthenticated: data.isAuthenticated,
        via: data.via,
        subscribedArticles: new Set(),
        awarenessClientIds: new Set(),
        lastPongAt: now,
        awarenessWindowStart: now,
        awarenessMsgCount: 0,
      };

      room.peers.set(connId, peer);
      this.peerToRoom.set(connId, room.roomKey);

      // 1. Send authoritative `session_ready` control frame.
      const activeEditorCount = room.activeEditorConns.size;
      const maxConcurrentEditors = room.maxConcurrentEditors;
      const canClaimSeat =
        seatMode === 'readonly_overflow' &&
        (maxConcurrentEditors === null || activeEditorCount < maxConcurrentEditors);

      const sessionReady: SessionReadyControlEvent = {
        type: 'session_ready',
        supportsWriteReceipts: true,
        boardId: room.boardId,
        boardOwnerId: room.boardOwnerId,
        role: peer.role,
        seatMode: peer.seatMode,
        effectiveMode: peer.effectiveMode,
        seatCount: activeEditorCount,
        seatLimit: maxConcurrentEditors,
        activeEditorCount,
        maxConcurrentEditors,
        canClaimSeat,
        isPremium: room.isOwnerWorkspacePremium,
        ...(room.lastKnownRevision !== undefined ? { revision: room.lastKnownRevision } : {}),
        userId: peer.userId,
        color: peer.color,
      };
      safeSend(ws, encodeControlFrame(sessionReady));

      // 2. If smoothly degraded due to Free tier editor seat cap, also emit `seat_status_changed`.
      if (seatMode === 'readonly_overflow') {
        const overflowEvent: SeatStatusChangedControlEvent = {
          type: 'seat_status_changed',
          seatMode: 'readonly_overflow',
          effectiveMode: 'readonly_overflow',
          seatCount: activeEditorCount,
          seatLimit: maxConcurrentEditors,
          activeEditorCount,
          maxConcurrentEditors,
          canClaimSeat: false,
          reason: 'free_tier_limit',
        };
        safeSend(ws, encodeControlFrame(overflowEvent));
      }

      // 3. Initial Board Yjs sync handshake: send SyncStep1 + SyncStep2 immediately.
      safeSend(ws, encodeBoardSyncStep1(room.boardDoc));
      safeSend(ws, encodeBoardSyncStep2(room.boardDoc));

      // 4. Send current room Awareness states (remote cursors/presences) to newly joined peer.
      const awarenessClients = Array.from(room.awareness.getStates().keys());
      if (awarenessClients.length > 0) {
        const awarenessBytes = awarenessProtocol.encodeAwarenessUpdate(room.awareness, awarenessClients);
        safeSend(ws, encodePrefixedFrame(CollabFrameType.AWARENESS, awarenessBytes));
      }
    });

    this.pendingOpens.set(connId, openTask);
    const cleanupPendingOpen = () => {
      if (this.pendingOpens.get(connId) === openTask) {
        this.pendingOpens.delete(connId);
      }
    };
    openTask.then(cleanupPendingOpen, cleanupPendingOpen);
    return openTask;
  }

  handlePeerPong(connId: string): void {
    const roomKey = this.peerToRoom.get(connId);
    if (!roomKey) return;
    const peer = this.rooms.get(roomKey)?.peers.get(connId);
    if (peer) {
      peer.lastPongAt = this.getNowMs();
    }
  }

  async handlePeerMessage(connId: string, rawData: Uint8Array | ArrayBuffer | string): Promise<void> {
    const pending = this.pendingOpens.get(connId);
    if (pending) {
      await pending;
    }

    const roomKey = this.peerToRoom.get(connId);
    if (!roomKey) return;
    const room = this.rooms.get(roomKey);
    const peer = room?.peers.get(connId);
    if (!room || !peer) return;

    peer.lastPongAt = this.getNowMs();

    const bytes =
      rawData instanceof Uint8Array
        ? rawData
        : rawData instanceof ArrayBuffer
          ? new Uint8Array(rawData)
          : new TextEncoder().encode(rawData);

    if (bytes.byteLength === 0) return;
    if (bytes.byteLength > WS_MAX_PAYLOAD_BYTES) {
      safeSend(
        peer.ws,
        encodeControlFrame({
          type: 'error',
          code: 'payload_too_large',
          message: 'Frame exceeds maximum allowed size',
        }),
      );
      return;
    }

    const frameType = bytes[0];
    switch (frameType) {
      case CollabFrameType.BOARD_SYNC:
        this.handleBoardSyncFrame(room, peer, bytes.subarray(1));
        break;
      case CollabFrameType.AWARENESS:
        this.handleAwarenessFrame(room, peer, bytes.subarray(1));
        break;
      case CollabFrameType.ARTICLE_SYNC: {
        // Article authorization awaits I/O. Apply each peer's frames in socket order
        // so a later receipt cannot cover an edit that is still being checked.
        const previous = peer.articleSyncTail ?? Promise.resolve();
        peer.articleSyncTail = previous.then(async () => {
          if (room.destroyed || room.peers.get(connId) !== peer) return;
          try {
            await this.handleArticleSyncFrame(room, peer, bytes);
          } catch (err) {
            // A later Yjs delta may depend on this one. Keep the queue rejected
            // until reconnect so the client replays the entire unconfirmed diff.
            safeClose(peer.ws, 1011, 'article_sync_interrupted');
            throw err;
          }
        });
        await peer.articleSyncTail;
        break;
      }
      case CollabFrameType.CONTROL:
        await this.handleControlFrame(room, peer, bytes);
        break;
      default:
        safeSend(
          peer.ws,
          encodeControlFrame({
            type: 'error',
            code: 'unknown_frame_type',
            message: `Unsupported frame prefix: 0x${frameType.toString(16)}`,
          }),
        );
        break;
    }
  }

  async handlePeerClose(connId: string): Promise<void> {
    const pending = this.pendingOpens.get(connId);
    if (pending) {
      this.closedBeforeReady.add(connId);
      await pending.catch(() => undefined);
    }

    const roomKey = this.peerToRoom.get(connId);
    if (!roomKey) return;
    this.peerToRoom.delete(connId);

    const room = this.rooms.get(roomKey);
    if (!room || room.destroyed) return;
    const peer = room.peers.get(connId);
    if (!peer) return;

    room.peers.delete(connId);
    room.overflowPeers.delete(connId);

    // 1. Release edit seat (cross-tab deduplicated: only frees seat when user's last editing tab disconnects).
    const freedSeat = this.releasePeerSeat(room, peer);

    // 2. Remove all awareness clientIDs owned by this socket and broadcast removal to remaining peers.
    const removedClientIds = Array.from(peer.awarenessClientIds);
    peer.awarenessClientIds.clear();
    for (const cid of removedClientIds) {
      if (room.clientIdOwner.get(cid) === connId) {
        room.clientIdOwner.delete(cid);
      }
    }
    if (removedClientIds.length > 0) {
      awarenessProtocol.removeAwarenessStates(room.awareness, removedClientIds, connId);
      const removalBytes = awarenessProtocol.encodeAwarenessUpdate(room.awareness, removedClientIds);
      const frame = encodePrefixedFrame(CollabFrameType.AWARENESS, removalBytes);
      this.broadcastToRoom(room, frame, connId);
      void this.roomBus
        .publishAwarenessUpdate({
          roomKey: room.roomKey,
          update: removalBytes,
          originPeerId: connId,
        })
        .catch((err) => {
          logger.error({ err, roomKey: room.roomKey }, 'Failed to publish awareness removal');
        });
    }

    // 3. Unsubscribe from any open articles; flush article projection immediately if no subscribers left.
    for (const articleId of Array.from(peer.subscribedArticles)) {
      const articleState = room.articles.get(articleId);
      if (articleState) {
        articleState.subscribers.delete(connId);
        if (articleState.subscribers.size === 0) {
          void this.persistence.flushDoc(room.boardOwnerId, 'article', articleId).catch((err) => {
            logger.error({ err, roomKey: room.roomKey, articleId }, 'Failed to flush unsubscribed article');
          });
        }
      }
    }
    peer.subscribedArticles.clear();

    // 4. Notify waiting overflow peers if an edit seat became available.
    if (freedSeat) {
      this.notifyOverflowSeatAvailability(room);
    }

    // 5. If this was the last peer in the room, immediately flush projections to DB and schedule idle unload.
    if (room.peers.size === 0) {
      try {
        await this.flushRoom(room);
      } catch (err) {
        logger.error({ err, roomKey: room.roomKey }, 'Failed to flush room after last peer disconnect');
      }
      this.scheduleIdleUnload(room);
    }
  }

  // ── Frame Handlers ──

  private handleBoardSyncFrame(room: ActiveRoom, peer: RoomPeer, payload: Uint8Array): void {
    if (payload.byteLength === 0) return;

    let syncMsgType: number;
    const decoder = decoding.createDecoder(payload);
    try {
      syncMsgType = decoding.readVarUint(decoder);
    } catch {
      safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_sync_frame' }));
      return;
    }

    if (syncMsgType === syncProtocol.messageYjsSyncStep1) {
      // SyncStep1 (read-only state vector request) is allowed for every role & seatMode.
      const replyEncoder = encoding.createEncoder();
      try {
        syncProtocol.readSyncStep1(decoder, replyEncoder, room.boardDoc);
      } catch {
        safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_sync_step1' }));
        return;
      }
      if (encoding.length(replyEncoder) > 0) {
        safeSend(
          peer.ws,
          encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(replyEncoder)),
        );
      }
      return;
    }

    if (
      syncMsgType === syncProtocol.messageYjsSyncStep2 ||
      syncMsgType === syncProtocol.messageYjsUpdate
    ) {
      let update: Uint8Array;
      let receipt: ReturnType<typeof readWriteReceipt>;
      try {
        update = decoding.readVarUint8Array(decoder);
        if (syncMsgType === syncProtocol.messageYjsUpdate) {
          receipt = readWriteReceipt(decoder, peer);
        }
      } catch {
        safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_sync_update' }));
        return;
      }

      // Standard y-protocols clients reply with an empty SyncStep2 ([0, 0]) after receiving SyncStep1.
      // Ignore empty SyncStep2 quietly so read-only clients don't receive spurious write errors during handshake.
      if (syncMsgType === syncProtocol.messageYjsSyncStep2 && isEmptyYjsUpdate(update)) {
        return;
      }

      // ── HARD SERVER-SIDE DUAL-LAYER RBAC + SEAT WRITE INTERCEPTION (AC-08 / AC-10) ──
      if (!canEditBoard(peer.role) || peer.seatMode !== 'editing') {
        const isOverflow = peer.seatMode === 'readonly_overflow';
        safeSend(
          peer.ws,
          encodeControlFrame({
            type: 'error',
            code: isOverflow ? 'seat_readonly_overflow' : 'forbidden_write',
            message: isOverflow
              ? 'Read-only overflow mode: wait for an edit seat to modify this board'
              : `Role "${peer.role}" does not have write permission`,
          }),
        );
        return;
      }

      if (isEmptyYjsUpdate(update)) return;

      try {
        Y.applyUpdate(room.boardDoc, update, { peerId: peer.connId, actorUserId: peer.userId });
      } catch (err) {
        logger.warn({ err, connId: peer.connId, roomKey: room.roomKey }, 'Rejected invalid Yjs board update');
        safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'invalid_yjs_update' }));
        return;
      }

      const outbound = encodeBoardSyncUpdate(update);
      this.broadcastToRoom(room, outbound, peer.connId);
      void this.roomBus
        .publishYjsUpdate({
          roomKey: room.roomKey,
          docType: 'board',
          docId: room.boardId,
          update,
          originPeerId: peer.connId,
        })
        .catch((err) => {
          logger.error({ err, roomKey: room.roomKey }, 'Failed to publish board Yjs update');
        });

      this.persistence.recordUpdate({
        boardOwnerId: room.boardOwnerId,
        docType: 'board',
        docId: room.boardId,
        doc: room.boardDoc,
        update,
        actorUserId: peer.userId,
        receipt,
      });
    }
  }

  private handleAwarenessFrame(room: ActiveRoom, peer: RoomPeer, payload: Uint8Array): void {
    if (payload.byteLength === 0) return;

    // Simple per-connection 1-second sliding window rate limit to prevent Awareness flooding.
    const now = this.getNowMs();
    if (now - peer.awarenessWindowStart >= 1_000) {
      peer.awarenessWindowStart = now;
      peer.awarenessMsgCount = 0;
    }
    peer.awarenessMsgCount += 1;
    if (peer.awarenessMsgCount > this.maxAwarenessMsgsPerSecond) {
      return;
    }

    const sanitized = this.sanitizeAwarenessUpdate(room, peer, payload);
    if (!sanitized) return;

    try {
      awarenessProtocol.applyAwarenessUpdate(room.awareness, sanitized, peer.connId);
    } catch {
      return;
    }

    const outbound = encodePrefixedFrame(CollabFrameType.AWARENESS, sanitized);
    this.broadcastToRoom(room, outbound, peer.connId);
    void this.roomBus
      .publishAwarenessUpdate({
        roomKey: room.roomKey,
        update: sanitized,
        originPeerId: peer.connId,
      })
      .catch((err) => {
        logger.error({ err, roomKey: room.roomKey }, 'Failed to publish awareness update');
      });
  }

  private sanitizeAwarenessUpdate(
    room: ActiveRoom,
    peer: RoomPeer,
    payload: Uint8Array,
  ): Uint8Array | null {
    try {
      const decoder = decoding.createDecoder(payload);
      const count = decoding.readVarUint(decoder);
      if (count === 0 || count > 32) return null;

      const accepted: Array<{ clientID: number; clock: number; stateJson: string }> = [];

      for (let i = 0; i < count; i += 1) {
        const clientID = decoding.readVarUint(decoder);
        const clock = decoding.readVarUint(decoder);
        const rawJson = decoding.readVarString(decoder);

        // Prevent a peer from mutating or deleting another connected peer's Awareness clientID.
        const currentOwner = room.clientIdOwner.get(clientID);
        if (currentOwner !== undefined && currentOwner !== peer.connId) {
          continue;
        }

        const parsed = JSON.parse(rawJson) as unknown;
        if (parsed === null) {
          peer.awarenessClientIds.delete(clientID);
          room.clientIdOwner.delete(clientID);
          accepted.push({ clientID, clock, stateJson: 'null' });
          continue;
        }

        if (typeof parsed !== 'object' || Array.isArray(parsed)) {
          continue;
        }

        room.clientIdOwner.set(clientID, peer.connId);
        peer.awarenessClientIds.add(clientID);

        const stateObj = parsed as Record<string, unknown>;
        const color =
          typeof stateObj.color === 'string' && stateObj.color.trim().length > 0
            ? stateObj.color.trim().slice(0, 32)
            : peer.color;

        // Sanitize viewport payload while preserving optional viewport follow geometry.
        let sanitizedViewport: Record<string, number> | null | undefined = undefined;
        if (stateObj.viewport === null) {
          sanitizedViewport = null;
        } else if (stateObj.viewport && typeof stateObj.viewport === 'object' && !Array.isArray(stateObj.viewport)) {
          const vp = stateObj.viewport as Record<string, unknown>;
          if (
            typeof vp.x === 'number' &&
            Number.isFinite(vp.x) &&
            typeof vp.y === 'number' &&
            Number.isFinite(vp.y) &&
            typeof vp.scale === 'number' &&
            Number.isFinite(vp.scale) &&
            vp.scale > 0
          ) {
            sanitizedViewport = {
              x: vp.x,
              y: vp.y,
              scale: vp.scale,
              ...(typeof vp.width === 'number' && Number.isFinite(vp.width) && vp.width > 0
                ? { width: vp.width }
                : {}),
              ...(typeof vp.height === 'number' && Number.isFinite(vp.height) && vp.height > 0
                ? { height: vp.height }
                : {}),
              ...(typeof vp.centerX === 'number' && Number.isFinite(vp.centerX)
                ? { centerX: vp.centerX }
                : {}),
              ...(typeof vp.centerY === 'number' && Number.isFinite(vp.centerY)
                ? { centerY: vp.centerY }
                : {}),
            };
          } else {
            sanitizedViewport = null;
          }
        }

        // Enforce authoritative server identity & RBAC state to prevent spoofing
        // (including nested `user` objects used by TipTap CollaborationCaret).
        const cleaned: Record<string, unknown> = {
          ...stateObj,
          ...(sanitizedViewport !== undefined ? { viewport: sanitizedViewport } : {}),
          ...(stateObj.user && typeof stateObj.user === 'object'
            ? {
                user: {
                  userId: peer.userId,
                  name: peer.displayName,
                  color,
                  role: peer.role,
                  avatarUrl: peer.avatarUrl,
                },
              }
            : {}),
          userId: peer.userId,
          displayName: peer.displayName,
          avatarUrl: peer.avatarUrl,
          color,
          role: peer.role,
          seatMode: peer.seatMode,
          actorType: 'human',
        };

        // Read-only peers cannot broadcast ephemeral drag/stroke transforms.
        if (peer.seatMode !== 'editing') {
          cleaned.dragging = null;
          cleaned.drawingStroke = null;
        }

        accepted.push({ clientID, clock, stateJson: JSON.stringify(cleaned) });
      }

      if (accepted.length === 0) return null;

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, accepted.length);
      for (const entry of accepted) {
        encoding.writeVarUint(encoder, entry.clientID);
        encoding.writeVarUint(encoder, entry.clock);
        encoding.writeVarString(encoder, entry.stateJson);
      }
      return encoding.toUint8Array(encoder);
    } catch {
      return null;
    }
  }

  private async ensureArticleLoaded(
    room: ActiveRoom,
    peer: RoomPeer,
    rawArticleId: string,
  ): Promise<RoomArticleState | null> {
    if (room.destroyed) return null;
    const articleId = rawArticleId.trim();
    if (!articleId || articleId.length > 128) return null;

    // Enforce `includeArticles` gate for tiered share links and legacy public shares.
    if (
      (peer.via === 'share_link' || peer.via === 'public_share') &&
      peer.shareIncludeArticles === false
    ) {
      return null;
    }

    if (this.verifyArticleAccess) {
      const allowed = await this.verifyArticleAccess({
        boardOwnerId: room.boardOwnerId,
        boardId: room.boardId,
        articleId,
        peer: this.snapshotPeer(peer),
        boardSnapshot: exportBoardSnapshotFromYDoc(room.boardDoc, { boardId: room.boardId }),
      });
      if (!allowed) return null;
    } else {
      // Strict ownership invariant: NEVER trust untrusted `board.snapshot` article cards!
      // An article accessible through this board room MUST either:
      //  1) already exist in `articles` with `article.boardId === room.boardId`
      //     (or `boardId === null` ONLY for full internal workspace members), OR
      //  2) already be loaded in this room, OR
      //  3) not exist yet AND be initialized by an active editor holding an editing seat.
      const legacyArticle = await this.persistence.repo.loadLegacyArticle(room.boardOwnerId, articleId);
      if (legacyArticle) {
        if (legacyArticle.userId !== room.boardOwnerId) {
          return null;
        }
        const belongsToThisBoard = legacyArticle.boardId === room.boardId;
        const isInternalStandalone =
          (!peer.via || peer.via === 'owner_workspace') && legacyArticle.boardId === null;
        if (!belongsToThisBoard && !isInternalStandalone) {
          return null;
        }
      } else if (!room.articles.has(articleId)) {
        // Non-existent article: prevent viewers/commenters/overflow peers from polluting `board_yjs_docs`.
        if (!canEditBoard(peer.role) || peer.seatMode !== 'editing') {
          return null;
        }
      }
    }

    const existing = room.articles.get(articleId);
    if (existing) return existing;

    const inflight = room.articleLoadPromises.get(articleId);
    if (inflight) return inflight;

    const loadPromise = (async () => {
      const sharedKey = this.sharedArticleKey(room.boardOwnerId, articleId);
      let sharedEntry = this.sharedArticles.get(sharedKey);
      if (!sharedEntry) {
        const loaded = await this.persistence.loadOrMigrateArticleDoc(
          room.boardOwnerId,
          articleId,
          {
            boardId: room.boardId,
            workspaceId: room.workspaceId,
            projectId: room.projectId,
          },
        );
        sharedEntry = this.sharedArticles.get(sharedKey);
        if (!sharedEntry) {
          sharedEntry = {
            boardOwnerId: room.boardOwnerId,
            articleId,
            doc: loaded.doc,
            refs: new Set(),
          };
          this.sharedArticles.set(sharedKey, sharedEntry);
        }
      }
      sharedEntry.refs.add(room.roomKey);

      const state: RoomArticleState = {
        articleId,
        doc: sharedEntry.doc,
        subscribers: new Set(),
      };
      room.articles.set(articleId, state);
      return state;
    })();

    room.articleLoadPromises.set(articleId, loadPromise);
    try {
      return await loadPromise;
    } finally {
      room.articleLoadPromises.delete(articleId);
    }
  }

  private async subscribePeerToArticle(
    room: ActiveRoom,
    peer: RoomPeer,
    articleId: string,
  ): Promise<void> {
    const articleState = await this.ensureArticleLoaded(room, peer, articleId);
    if (!articleState) {
      safeSend(
        peer.ws,
        encodeControlFrame({
          type: 'error',
          code: 'article_forbidden',
          message: 'Article is not accessible in this board room',
        }),
      );
      return;
    }

    articleState.subscribers.add(peer.connId);
    peer.subscribedArticles.add(articleState.articleId);

    // Send SyncStep1 + SyncStep2 for the server-hydrated article Y.Doc.
    safeSend(peer.ws, encodeArticleSyncStep1(articleState.articleId, articleState.doc));
    safeSend(peer.ws, encodeArticleSyncStep2(articleState.articleId, articleState.doc));
  }

  private async handleArticleSyncFrame(
    room: ActiveRoom,
    peer: RoomPeer,
    frame: Uint8Array,
  ): Promise<void> {
    const decoded = decodeArticleSyncFrame(frame);
    if (!decoded || decoded.payload.byteLength === 0) {
      safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_article_frame' }));
      return;
    }

    const articleState = await this.ensureArticleLoaded(room, peer, decoded.articleId);
    if (room.destroyed || room.peers.get(peer.connId) !== peer) return;
    if (!articleState) {
      safeSend(
        peer.ws,
        encodeControlFrame({
          type: 'error',
          code: 'article_forbidden',
          message: 'Article is not accessible in this board room',
        }),
      );
      return;
    }

    articleState.subscribers.add(peer.connId);
    peer.subscribedArticles.add(articleState.articleId);

    const decoder = decoding.createDecoder(decoded.payload);
    let syncMsgType: number;
    try {
      syncMsgType = decoding.readVarUint(decoder);
    } catch {
      safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_article_sync' }));
      return;
    }

    if (syncMsgType === syncProtocol.messageYjsSyncStep1) {
      const replyEncoder = encoding.createEncoder();
      try {
        syncProtocol.readSyncStep1(decoder, replyEncoder, articleState.doc);
      } catch {
        safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_article_sync' }));
        return;
      }
      if (encoding.length(replyEncoder) > 0) {
        safeSend(
          peer.ws,
          encodeArticleSyncFrame(articleState.articleId, encoding.toUint8Array(replyEncoder)),
        );
      }
      return;
    }

    if (
      syncMsgType === syncProtocol.messageYjsSyncStep2 ||
      syncMsgType === syncProtocol.messageYjsUpdate
    ) {
      let update: Uint8Array;
      let receipt: ReturnType<typeof readWriteReceipt>;
      try {
        update = decoding.readVarUint8Array(decoder);
        if (syncMsgType === syncProtocol.messageYjsUpdate) {
          receipt = readWriteReceipt(decoder, peer, articleState.articleId);
        }
      } catch {
        safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_article_sync' }));
        return;
      }

      if (syncMsgType === syncProtocol.messageYjsSyncStep2 && isEmptyYjsUpdate(update)) {
        return;
      }

      // ── HARD SERVER-SIDE DUAL-LAYER RBAC + SEAT WRITE INTERCEPTION FOR ARTICLES (AC-08 / AC-10) ──
      if (!canEditBoard(peer.role) || peer.seatMode !== 'editing') {
        const isOverflow = peer.seatMode === 'readonly_overflow';
        safeSend(
          peer.ws,
          encodeControlFrame({
            type: 'error',
            code: isOverflow ? 'seat_readonly_overflow' : 'forbidden_write',
            message: isOverflow
              ? 'Read-only overflow mode: claim an edit seat to edit this article'
              : `Role "${peer.role}" does not have write permission`,
          }),
        );
        return;
      }

      if (isEmptyYjsUpdate(update)) return;

      try {
        Y.applyUpdate(articleState.doc, update, { peerId: peer.connId, actorUserId: peer.userId });
      } catch {
        safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'invalid_article_update' }));
        return;
      }

      const outbound = encodeArticleSyncUpdate(articleState.articleId, update);
      this.broadcastToArticleSubscribers(room, articleState, outbound, peer.connId);
      // Also fan out to any other rooms currently sharing the same article Y.Doc.
      for (const otherRoom of this.rooms.values()) {
        if (otherRoom === room || otherRoom.destroyed || otherRoom.boardOwnerId !== room.boardOwnerId) {
          continue;
        }
        const otherArticle = otherRoom.articles.get(articleState.articleId);
        if (otherArticle) {
          this.broadcastToArticleSubscribers(otherRoom, otherArticle, outbound);
        }
      }
      void this.roomBus
        .publishYjsUpdate({
          roomKey: room.roomKey,
          docType: 'article',
          docId: articleState.articleId,
          update,
          originPeerId: peer.connId,
        })
        .catch((err) => {
          logger.error({ err, roomKey: room.roomKey }, 'Failed to publish article Yjs update');
        });

      this.persistence.recordUpdate({
        boardOwnerId: room.boardOwnerId,
        docType: 'article',
        docId: articleState.articleId,
        doc: articleState.doc,
        update,
        actorUserId: peer.userId,
        receipt,
      });
    }
  }

  private async handleControlFrame(
    room: ActiveRoom,
    peer: RoomPeer,
    frame: Uint8Array,
  ): Promise<void> {
    const event = decodeControlFrame(frame);
    if (!event) {
      safeSend(peer.ws, encodeControlFrame({ type: 'error', code: 'malformed_control_frame' }));
      return;
    }

    switch (event.type) {
      case 'ping':
        safeSend(peer.ws, encodeControlFrame({ type: 'pong', ts: event.ts }));
        break;
      case 'pong':
        peer.lastPongAt = this.getNowMs();
        break;
      case 'claim_edit_seat':
        this.handleClaimEditSeat(room, peer);
        break;
      case 'subscribe_article':
        if (typeof event.articleId === 'string' && event.articleId.trim()) {
          await this.subscribePeerToArticle(room, peer, event.articleId);
        }
        break;
      case 'unsubscribe_article':
        if (typeof event.articleId === 'string' && event.articleId.trim()) {
          const articleId = event.articleId.trim();
          peer.subscribedArticles.delete(articleId);
          const articleState = room.articles.get(articleId);
          if (articleState) {
            articleState.subscribers.delete(peer.connId);
            if (articleState.subscribers.size === 0) {
              await this.persistence.flushDoc(room.boardOwnerId, 'article', articleId);
            }
          }
        }
        break;
      default:
        break;
    }
  }

  // ── 3-Editor Seat Allocation State Machine (AC-10, AC-11) ──

  private admitPeerSeat(
    room: ActiveRoom,
    connId: string,
    userId: string,
    role: BoardRole,
  ): SeatMode {
    if (!canEditBoard(role)) {
      return 'readonly_role';
    }

    // Same user opening multiple tabs shares a single edit seat (cross-tab deduplication).
    const existingTabs = room.activeEditorConns.get(userId);
    if (existingTabs) {
      existingTabs.add(connId);
      return 'editing';
    }

    if (
      room.maxConcurrentEditors === null ||
      room.activeEditorConns.size < room.maxConcurrentEditors
    ) {
      room.activeEditorConns.set(userId, new Set([connId]));
      return 'editing';
    }

    // Free tier capacity reached: gracefully degrade to readonly_overflow without disconnecting.
    room.overflowPeers.add(connId);
    return 'readonly_overflow';
  }

  /**
   * Removes `peer` from `activeEditorConns`. Returns `true` ONLY when the user's last
   * active tab released the seat (reducing distinct active editor count by 1).
   */
  private releasePeerSeat(room: ActiveRoom, peer: RoomPeer): boolean {
    const userTabs = room.activeEditorConns.get(peer.userId);
    if (!userTabs || !userTabs.has(peer.connId)) {
      return false;
    }
    userTabs.delete(peer.connId);
    if (userTabs.size === 0) {
      room.activeEditorConns.delete(peer.userId);
      return true;
    }
    return false;
  }

  private notifyOverflowSeatAvailability(room: ActiveRoom): void {
    const activeEditorCount = room.activeEditorConns.size;
    const maxConcurrentEditors = room.maxConcurrentEditors;
    const hasOpenSlot = maxConcurrentEditors === null || activeEditorCount < maxConcurrentEditors;

    for (const overflowConnId of Array.from(room.overflowPeers)) {
      const overflowPeer = room.peers.get(overflowConnId);
      if (!overflowPeer) {
        room.overflowPeers.delete(overflowConnId);
        continue;
      }

      const event: SeatStatusChangedControlEvent = {
        type: 'seat_status_changed',
        seatMode: 'readonly_overflow',
        effectiveMode: 'readonly_overflow',
        seatCount: activeEditorCount,
        seatLimit: maxConcurrentEditors,
        activeEditorCount,
        maxConcurrentEditors,
        canClaimSeat: hasOpenSlot,
        reason: hasOpenSlot ? 'seat_available' : 'free_tier_limit',
      };
      safeSend(overflowPeer.ws, encodeControlFrame(event));
    }
  }

  private handleClaimEditSeat(room: ActiveRoom, peer: RoomPeer): void {
    if (!canEditBoard(peer.role)) {
      safeSend(
        peer.ws,
        encodeControlFrame({
          type: 'error',
          code: 'forbidden_claim_seat',
          message: `Role "${peer.role}" cannot claim an edit seat`,
        }),
      );
      return;
    }

    const maxConcurrentEditors = room.maxConcurrentEditors;

    if (peer.seatMode === 'editing') {
      const activeEditorCount = room.activeEditorConns.size;
      safeSend(
        peer.ws,
        encodeControlFrame({
          type: 'seat_status_changed',
          seatMode: 'editing',
          effectiveMode: 'edit',
          seatCount: activeEditorCount,
          seatLimit: maxConcurrentEditors,
          activeEditorCount,
          maxConcurrentEditors,
          canClaimSeat: false,
          reason: 'seat_claimed',
        }),
      );
      return;
    }

    const alreadyHasSeat = room.activeEditorConns.has(peer.userId);
    const hasOpenSlot =
      alreadyHasSeat ||
      maxConcurrentEditors === null ||
      room.activeEditorConns.size < maxConcurrentEditors;

    if (!hasOpenSlot) {
      const activeEditorCount = room.activeEditorConns.size;
      safeSend(
        peer.ws,
        encodeControlFrame({
          type: 'seat_status_changed',
          seatMode: 'readonly_overflow',
          effectiveMode: 'readonly_overflow',
          seatCount: activeEditorCount,
          seatLimit: maxConcurrentEditors,
          activeEditorCount,
          maxConcurrentEditors,
          canClaimSeat: false,
          reason: 'free_tier_limit',
        }),
      );
      return;
    }

    // Atomically promote this peer (and any other overflow tabs belonging to the same userId).
    let tabSet = room.activeEditorConns.get(peer.userId);
    if (!tabSet) {
      tabSet = new Set();
      room.activeEditorConns.set(peer.userId, tabSet);
    }

    const promotedPeers: RoomPeer[] = [];
    for (const candidate of room.peers.values()) {
      if (candidate.userId === peer.userId && canEditBoard(candidate.role)) {
        room.overflowPeers.delete(candidate.connId);
        tabSet.add(candidate.connId);
        candidate.seatMode = 'editing';
        candidate.effectiveMode = 'edit';
        promotedPeers.push(candidate);
      }
    }

    const activeEditorCount = room.activeEditorConns.size;
    for (const promoted of promotedPeers) {
      const seatEvent: SeatStatusChangedControlEvent = {
        type: 'seat_status_changed',
        seatMode: 'editing',
        effectiveMode: 'edit',
        seatCount: activeEditorCount,
        seatLimit: maxConcurrentEditors,
        activeEditorCount,
        maxConcurrentEditors,
        canClaimSeat: false,
        reason: 'seat_claimed',
      };
      safeSend(promoted.ws, encodeControlFrame(seatEvent));

      const roomState: RoomStateControlEvent = {
        type: 'room_state',
        boardId: room.boardId,
        boardOwnerId: room.boardOwnerId,
        role: promoted.role,
        seatMode: promoted.seatMode,
        effectiveMode: promoted.effectiveMode,
        seatCount: activeEditorCount,
        seatLimit: maxConcurrentEditors,
        activeEditorCount,
        maxConcurrentEditors,
        canClaimSeat: false,
        isPremium: room.isOwnerWorkspacePremium,
        ...(room.lastKnownRevision !== undefined ? { revision: room.lastKnownRevision } : {}),
        userId: promoted.userId,
        color: promoted.color,
      };
      safeSend(promoted.ws, encodeControlFrame(roomState));
    }

    // Update remaining overflow peers if the seat limit is now full again.
    if (room.overflowPeers.size > 0) {
      this.notifyOverflowSeatAvailability(room);
    }
  }

  // ── Real-Time Permission Downgrade & Revocation (AC-09) ──

  handlePermissionChanged(event: BoardPermissionChangedEvent): void {
    const roomKey = buildRoomKey(event.boardOwnerId, event.boardId);
    const room = this.rooms.get(roomKey);
    if (!room || room.destroyed) return;

    const isRevocation =
      event.reason === 'member_removed' ||
      event.reason === 'link_disabled' ||
      event.reason === 'link_revoked' ||
      event.reason === 'link_reset' ||
      event.reason === 'public_share_disabled' ||
      event.reason === 'public_share_reset' ||
      event.reason === 'board_deleted';

    let seatFreed = false;
    const toClose: Array<{ peer: RoomPeer; reason: AccessRevokedControlEvent['reason'] }> = [];
    const nowMs = this.getNowMs();

    for (const peer of Array.from(room.peers.values())) {
      const matchesMember =
        Boolean(event.targetUserId) && peer.userId === event.targetUserId;
      const matchesShareLink =
        (Boolean(event.shareLinkId) && peer.shareLinkId === event.shareLinkId) ||
        (!event.shareLinkId &&
          Boolean(event.shareLinkRole) &&
          peer.via === 'share_link' &&
          peer.role === event.shareLinkRole);
      const matchesPublicShare = peer.via === 'public_share';

      if (isRevocation) {
        const shouldRevoke =
          event.reason === 'board_deleted'
            ? true
            : event.reason === 'member_removed'
              ? matchesMember
              : event.reason === 'public_share_disabled' || event.reason === 'public_share_reset'
                ? matchesPublicShare
                : matchesShareLink;
        if (!shouldRevoke) continue;

        const revokeReason: AccessRevokedControlEvent['reason'] =
          event.reason === 'board_deleted'
            ? 'board_deleted'
            : event.reason === 'member_removed'
              ? 'member_removed'
              : event.reason === 'link_reset' || event.reason === 'public_share_reset'
                ? 'link_reset'
                : event.reason === 'link_disabled' || event.reason === 'public_share_disabled'
                  ? 'link_disabled'
                  : 'link_revoked';

        toClose.push({ peer, reason: revokeReason });
        continue;
      }

      if (event.reason === 'link_updated' && matchesShareLink) {
        if (event.expiresAt !== undefined) {
          peer.shareLinkExpiresAt = event.expiresAt ? event.expiresAt.getTime() : null;
        }
        // If `requireAuth` flipped to `true` on an active viewer link, disconnect unauthenticated peers.
        if (event.requireAuth === true && !peer.isAuthenticated) {
          toClose.push({ peer, reason: 'auth_required' });
          continue;
        }
        if (peer.shareLinkExpiresAt !== null && peer.shareLinkExpiresAt <= nowMs) {
          toClose.push({ peer, reason: 'link_expired' });
          continue;
        }
        if (event.newRole && peer.role !== event.newRole) {
          const nextRole = event.newRole;
          const wasEditable = canEditBoard(peer.role);
          const nowEditable = canEditBoard(nextRole);
          peer.role = nextRole;
          if (!nowEditable) {
            room.overflowPeers.delete(peer.connId);
            if (this.releasePeerSeat(room, peer)) {
              seatFreed = true;
            }
            peer.seatMode = 'readonly_role';
            peer.effectiveMode = resolveEffectiveMode(nextRole, 'readonly_role');
          } else if (!wasEditable && nowEditable) {
            peer.seatMode = this.admitPeerSeat(room, peer.connId, peer.userId, nextRole);
            peer.effectiveMode = resolveEffectiveMode(nextRole, peer.seatMode);
          } else {
            peer.effectiveMode = resolveEffectiveMode(nextRole, peer.seatMode);
          }
          safeSend(
            peer.ws,
            encodeControlFrame({
              type: 'permission_changed',
              role: peer.role,
              seatMode: peer.seatMode,
              effectiveMode: peer.effectiveMode,
              revoked: false,
              reason: 'link_updated',
            }),
          );
        }
        continue;
      }

      if ((event.reason === 'role_updated' || event.reason === 'member_invited') && matchesMember && event.newRole) {
        const nextRole = event.newRole;
        const wasEditable = canEditBoard(peer.role);
        const nowEditable = canEditBoard(nextRole);
        peer.role = nextRole;

        if (!nowEditable) {
          room.overflowPeers.delete(peer.connId);
          if (this.releasePeerSeat(room, peer)) {
            seatFreed = true;
          }
          peer.seatMode = 'readonly_role';
          peer.effectiveMode = resolveEffectiveMode(nextRole, 'readonly_role');
        } else if (!wasEditable && nowEditable) {
          peer.seatMode = this.admitPeerSeat(room, peer.connId, peer.userId, nextRole);
          peer.effectiveMode = resolveEffectiveMode(nextRole, peer.seatMode);
        } else {
          peer.effectiveMode = resolveEffectiveMode(nextRole, peer.seatMode);
        }

        const permEvent: PermissionChangedControlEvent = {
          type: 'permission_changed',
          role: peer.role,
          seatMode: peer.seatMode,
          effectiveMode: peer.effectiveMode,
          revoked: false,
          reason: 'role_updated',
        };
        safeSend(peer.ws, encodeControlFrame(permEvent));

        if (peer.seatMode === 'readonly_overflow') {
          const activeEditorCount = room.activeEditorConns.size;
          safeSend(
            peer.ws,
            encodeControlFrame({
              type: 'seat_status_changed',
              seatMode: 'readonly_overflow',
              effectiveMode: 'readonly_overflow',
              seatCount: activeEditorCount,
              seatLimit: room.maxConcurrentEditors,
              activeEditorCount,
              maxConcurrentEditors: room.maxConcurrentEditors,
              canClaimSeat: false,
              reason: 'free_tier_limit',
            }),
          );
        }
      }
    }

    for (const { peer, reason } of toClose) {
      const revokedEvent: AccessRevokedControlEvent = {
        type: 'access_revoked',
        reason,
        boardId: room.boardId,
        message: 'Your access to this board has been revoked',
      };
      safeSend(peer.ws, encodeControlFrame(revokedEvent));
      safeClose(peer.ws, WS_CLOSE_CODES.ACCESS_REVOKED, reason);
      if (this.releasePeerSeat(room, peer)) {
        seatFreed = true;
      }
      room.overflowPeers.delete(peer.connId);
      room.peers.delete(peer.connId);
      this.peerToRoom.delete(peer.connId);

      // Clean up revoked peer's awareness state for remaining peers.
      const removedIds = Array.from(peer.awarenessClientIds);
      peer.awarenessClientIds.clear();
      for (const cid of removedIds) {
        if (room.clientIdOwner.get(cid) === peer.connId) {
          room.clientIdOwner.delete(cid);
        }
      }
      if (removedIds.length > 0) {
        awarenessProtocol.removeAwarenessStates(room.awareness, removedIds, peer.connId);
        const removalBytes = awarenessProtocol.encodeAwarenessUpdate(room.awareness, removedIds);
        this.broadcastToRoom(room, encodePrefixedFrame(CollabFrameType.AWARENESS, removalBytes));
      }
    }

    if (seatFreed) {
      this.notifyOverflowSeatAvailability(room);
    }

    if (toClose.length > 0 && room.peers.size === 0 && event.reason !== 'board_deleted') {
      void this.flushRoom(room)
        .then(() => this.scheduleIdleUnload(room))
        .catch((err) => {
          logger.error({ err, roomKey: room.roomKey }, 'Error flushing room after peer revocation');
        });
    }
  }

  // ── Real-Time Comment Push (AC-03) ──

  broadcastCommentEvent(
    boardOwnerId: string,
    boardId: string,
    payload: Omit<CommentControlEvent, 'type' | 'boardId'> & { boardId?: string },
  ): number {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    const event: CommentControlEvent = {
      type: 'comment_event',
      action: payload.action,
      boardId: payload.boardId ?? boardId,
      commentId: payload.commentId,
      ...(payload.comment ? { comment: payload.comment } : {}),
    };

    void this.roomBus.publishControlEvent({ roomKey, event }).catch((err) => {
      logger.error({ err, roomKey }, 'Failed to publish comment event');
    });

    const room = this.rooms.get(roomKey);
    if (!room || room.destroyed || room.peers.size === 0) return 0;

    const frame = encodeControlFrame(event);
    let delivered = 0;
    for (const peer of room.peers.values()) {
      if (safeSend(peer.ws, frame)) {
        delivered += 1;
      }
    }
    return delivered;
  }

  // ── Phase 2 AI/MCP Draft Isolation & Atomic 3-Way Merge Helpers ──

  /**
   * Returns the number of distinct connected human users in the active room
   * (deduplicated across multiple tabs opened by the same user).
   */
  getActiveHumanPeerCount(boardOwnerId: string, boardId: string): number {
    const room = this.rooms.get(buildRoomKey(boardOwnerId, boardId));
    if (!room || room.destroyed) return 0;
    const distinctHumans = new Set<string>();
    for (const peer of room.peers.values()) {
      distinctHumans.add(peer.userId);
    }
    return distinctHumans.size;
  }

  /**
   * Reads the authoritative current board snapshot & revision:
   * - When an active collaboration room is loaded in memory, exports directly from
   *   the live `Y.Doc` (reflecting unsaved in-flight edits before the 3s projection).
   * - Otherwise falls back to persisted `boards` storage.
   */
  async getAuthoritativeBoardSnapshot(
    boardOwnerId: string,
    boardId: string,
  ): Promise<AuthoritativeBoardSnapshotResult | null> {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    const room = this.rooms.get(roomKey);
    if (room && !room.destroyed) {
      const exported = exportBoardSnapshotFromYDoc(room.boardDoc, {
        boardId: room.boardId,
        workspaceId: room.workspaceId,
        projectId: room.projectId,
      });
      let revision = room.lastKnownRevision;
      if (revision === undefined) {
        try {
          const legacy = await this.persistence.repo.loadLegacyBoard(boardOwnerId, boardId);
          revision = legacy?.revision ?? 1;
          room.lastKnownRevision = revision;
        } catch {
          revision = 1;
        }
      }
      return {
        snapshot: exported as unknown as Record<string, unknown>,
        revision,
        name: exported.name,
        workspaceId: exported.workspaceId ?? room.workspaceId ?? 'default',
        projectId: exported.projectId ?? room.projectId ?? 'default',
        fromActiveRoom: true,
      };
    }

    const legacy = await this.persistence.repo.loadLegacyBoard(boardOwnerId, boardId);
    if (!legacy) return null;
    const snapshotObj =
      legacy.snapshot && typeof legacy.snapshot === 'object' && !Array.isArray(legacy.snapshot)
        ? (legacy.snapshot as Record<string, unknown>)
        : { version: 1, boardId, name: legacy.name, shapes: [] };

    return {
      snapshot: {
        ...snapshotObj,
        boardId,
        workspaceId: legacy.workspaceId,
        projectId: legacy.projectId,
        name: typeof snapshotObj.name === 'string' ? snapshotObj.name : legacy.name,
      },
      revision: legacy.revision,
      name: legacy.name,
      workspaceId: legacy.workspaceId,
      projectId: legacy.projectId,
      fromActiveRoom: false,
    };
  }

  /**
   * Applies an approved Draft merge inside ONE atomic `DRAFT_MERGE_ORIGIN` Yjs transaction
   * (broadcasting the resulting `0x00` diff immediately to all connected peers without
   * triggering a redundant 3s revision double-bump) and synchronizes any merged articles.
   */
  async applyDraftMerge(
    boardOwnerId: string,
    boardId: string,
    options: ApplyDraftMergeOptions,
  ): Promise<ApplyDraftMergeResult> {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    const skipProjection = options.skipProjection ?? options.revision !== undefined;

    const boardResult = await this.withRoomLock(roomKey, async () => {
      const room = this.rooms.get(roomKey);

      const resolveMergedShapes = (currentShapes: Record<string, unknown>[]): Record<string, unknown>[] => {
        if (options.nextShapes !== undefined) {
          return options.nextShapes.map((shape) => ({ ...shape }));
        }
        const shapeMap = new Map<string, Record<string, unknown>>();
        for (const shape of currentShapes) {
          if (typeof shape.id === 'string' && shape.id) {
            shapeMap.set(shape.id, { ...shape });
          }
        }
        for (const deleteId of options.deleteShapeIds ?? []) {
          shapeMap.delete(deleteId);
        }
        for (const upsert of options.upsertShapes ?? []) {
          if (typeof upsert.id === 'string' && upsert.id) {
            shapeMap.set(upsert.id, { ...upsert });
          }
        }
        return Array.from(shapeMap.values());
      };

      if (!room || room.destroyed) {
        const legacy = await this.persistence.repo.loadLegacyBoard(boardOwnerId, boardId);
        const baseSnap =
          legacy?.snapshot && typeof legacy.snapshot === 'object' && !Array.isArray(legacy.snapshot)
            ? (legacy.snapshot as Record<string, unknown>)
            : { version: 1, boardId, name: options.name ?? legacy?.name ?? '', shapes: [] };
        const existingShapes = Array.isArray(baseSnap.shapes)
          ? (baseSnap.shapes as Record<string, unknown>[])
          : [];
        const mergedShapes = resolveMergedShapes(existingShapes);
        const mergedSnapshot: Record<string, unknown> = {
          ...baseSnap,
          version: 1,
          boardId,
          workspaceId: options.workspaceId ?? legacy?.workspaceId ?? 'default',
          projectId: options.projectId ?? legacy?.projectId ?? 'default',
          name: options.name ?? (typeof baseSnap.name === 'string' ? baseSnap.name : (legacy?.name ?? '')),
          savedAt: new Date(this.getNowMs()).toISOString(),
          shapes: mergedShapes,
        };

        await this.persistence.syncExternalBoardSnapshot(boardOwnerId, boardId, mergedSnapshot, {
          workspaceId: options.workspaceId ?? legacy?.workspaceId,
          projectId: options.projectId ?? legacy?.projectId,
          name: mergedSnapshot.name as string,
        });

        return {
          appliedInActiveRoom: false,
          snapshot: mergedSnapshot,
          updateByteLength: 0,
        };
      }

      if (options.revision !== undefined) {
        room.lastKnownRevision = options.revision;
      }

      const currentExported = exportBoardSnapshotFromYDoc(room.boardDoc, {
        boardId: room.boardId,
        workspaceId: options.workspaceId ?? room.workspaceId,
        projectId: options.projectId ?? room.projectId,
      });
      const mergedShapes = resolveMergedShapes(currentExported.shapes);
      const mergedName = options.name ?? currentExported.name;
      const mergedSnapshot: Record<string, unknown> = {
        ...currentExported,
        boardId: room.boardId,
        workspaceId: options.workspaceId ?? room.workspaceId ?? currentExported.workspaceId,
        projectId: options.projectId ?? room.projectId ?? currentExported.projectId,
        name: mergedName,
        savedAt: new Date(this.getNowMs()).toISOString(),
        shapes: mergedShapes,
      };

      const update = applyBoardSnapshotToYDoc(room.boardDoc, mergedSnapshot, {
        boardId: room.boardId,
        workspaceId: options.workspaceId ?? room.workspaceId,
        projectId: options.projectId ?? room.projectId,
        name: mergedName,
        origin: DRAFT_MERGE_ORIGIN,
      });

      if (update && !isEmptyYjsUpdate(update)) {
        const frame = encodeBoardSyncUpdate(update);
        this.broadcastToRoom(room, frame);
        void this.roomBus
          .publishYjsUpdate({
            roomKey,
            docType: 'board',
            docId: boardId,
            update,
          })
          .catch((err) => {
            logger.error({ err, roomKey }, 'Failed to publish draft merge Yjs update');
          });

        this.persistence.recordUpdate({
          boardOwnerId,
          docType: 'board',
          docId: boardId,
          doc: room.boardDoc,
          update,
          actorUserId: options.actorUserId ?? 'system',
          skipProjection,
          metaPatch: {
            ...(options.workspaceId !== undefined ? { workspaceId: options.workspaceId } : {}),
            ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
            ...(mergedName !== undefined ? { name: mergedName } : {}),
          },
        });
      }

      if (options.revision !== undefined) {
        const savedEvent: BoardSavedControlEvent = {
          type: 'board_saved',
          boardId: room.boardId,
          revision: options.revision,
          updatedAt: new Date(this.getNowMs()).toISOString(),
        };
        this.broadcastToRoom(room, encodeControlFrame(savedEvent));
        void this.roomBus.publishControlEvent({ roomKey, event: savedEvent }).catch((err) => {
          logger.error({ err, roomKey }, 'Failed to publish board_saved event after draft merge');
        });
      }

      const finalSnapshot = exportBoardSnapshotFromYDoc(room.boardDoc, {
        boardId: room.boardId,
        workspaceId: options.workspaceId ?? room.workspaceId,
        projectId: options.projectId ?? room.projectId,
        name: mergedName,
      });

      return {
        appliedInActiveRoom: true,
        snapshot: finalSnapshot as unknown as Record<string, unknown>,
        updateByteLength: update?.byteLength ?? 0,
      };
    });

    let articlesSynced = 0;
    for (const articleUpdate of options.articleUpdates ?? []) {
      const synced = await this.applyExternalArticleUpdate(boardOwnerId, articleUpdate.articleId, {
        title: articleUpdate.title,
        excerpt: articleUpdate.excerpt,
        content: articleUpdate.content,
        html: articleUpdate.html,
        boardId: articleUpdate.boardId ?? boardId,
        actorUserId: options.actorUserId ?? 'system',
      });
      if (synced) articlesSynced += 1;
    }

    return {
      ...boardResult,
      articlesSynced,
    };
  }

  /**
   * Broadcasts a `0x03` `draft_event` control frame to all connected peers in the room
   * and publishes it over `RoomBus`.
   */
  broadcastDraftEvent(
    boardOwnerId: string,
    boardId: string,
    payload: Omit<DraftControlEvent, 'type' | 'boardId' | 'boardOwnerId'> & {
      boardId?: string;
      boardOwnerId?: string;
    },
  ): number {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    const event: DraftControlEvent = {
      type: 'draft_event',
      action: payload.action,
      boardId: payload.boardId ?? boardId,
      boardOwnerId: payload.boardOwnerId ?? boardOwnerId,
      draft: payload.draft,
      activeDraftCount: payload.activeDraftCount,
      ...(payload.revision !== undefined ? { revision: payload.revision } : {}),
    };

    void this.roomBus.publishControlEvent({ roomKey, event }).catch((err) => {
      logger.error({ err, roomKey }, 'Failed to publish draft_event');
    });

    const room = this.rooms.get(roomKey);
    if (!room || room.destroyed || room.peers.size === 0) return 0;

    const frame = encodeControlFrame(event);
    let delivered = 0;
    for (const peer of room.peers.values()) {
      if (safeSend(peer.ws, frame)) {
        delivered += 1;
      }
    }
    return delivered;
  }

  // ── External REST / MCP / Version Restore Consistency Sync ──

  /**
   * Synchronizes a server-side board snapshot (e.g. from Version Restore, REST PUT,
   * or MCP write) into an active room's in-memory `Y.Doc` and broadcasts the resulting
   * CRDT diff to all connected peers, WITHOUT scheduling a redundant 3s projection
   * that would bump `boards.revision` a second time.
   */
  async applyServerSnapshotToRoom(
    boardOwnerId: string,
    boardId: string,
    snapshot: unknown,
    options: {
      workspaceId?: string;
      projectId?: string;
      name?: string;
      actorUserId?: string;
      revision?: number;
      skipProjection?: boolean;
    } = {},
  ): Promise<boolean> {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    const skipProjection = options.skipProjection ?? options.revision !== undefined;
    return this.withRoomLock(roomKey, async () => {
      const room = this.rooms.get(roomKey);

      if (!room || room.destroyed) {
        // No active in-memory room: keep persisted `board_yjs_docs` consistent if already migrated.
        await this.persistence.syncExternalBoardSnapshot(boardOwnerId, boardId, snapshot, {
          workspaceId: options.workspaceId,
          projectId: options.projectId,
          name: options.name,
        });
        return false;
      }

      if (options.revision !== undefined) {
        room.lastKnownRevision = options.revision;
      }

      const update = applyBoardSnapshotToYDoc(room.boardDoc, snapshot, {
        boardId,
        workspaceId: options.workspaceId,
        projectId: options.projectId,
        name: options.name,
        origin: SERVER_SNAPSHOT_SYNC_ORIGIN,
      });

      if (update && !isEmptyYjsUpdate(update)) {
        const frame = encodeBoardSyncUpdate(update);
        this.broadcastToRoom(room, frame);
        void this.roomBus
          .publishYjsUpdate({
            roomKey,
            docType: 'board',
            docId: boardId,
            update,
          })
          .catch((err) => {
            logger.error({ err, roomKey }, 'Failed to publish external board snapshot update');
          });

        this.persistence.recordUpdate({
          boardOwnerId,
          docType: 'board',
          docId: boardId,
          doc: room.boardDoc,
          update,
          actorUserId: options.actorUserId ?? 'system',
          skipProjection,
          metaPatch: {
            ...(options.workspaceId !== undefined ? { workspaceId: options.workspaceId } : {}),
            ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
            ...(options.name !== undefined ? { name: options.name } : {}),
          },
        });
      }

      if (options.revision !== undefined) {
        const savedEvent: BoardSavedControlEvent = {
          type: 'board_saved',
          boardId: room.boardId,
          revision: options.revision,
          updatedAt: new Date(this.getNowMs()).toISOString(),
        };
        this.broadcastToRoom(room, encodeControlFrame(savedEvent));
        void this.roomBus.publishControlEvent({ roomKey, event: savedEvent }).catch((err) => {
          logger.error({ err, roomKey }, 'Failed to publish board_saved event');
        });
      }

      return true;
    });
  }

  /**
   * Synchronizes an external REST `PUT /articles/:id` or MCP `upsert_article` write into
   * any active in-memory article `Y.Doc` (with `skipProjection: true` so the 3s debounce
   * never overwrites or double-bumps the article).
   */
  async applyExternalArticleUpdate(
    boardOwnerId: string,
    articleId: string,
    article: {
      title?: string;
      excerpt?: string;
      content?: unknown;
      html?: string;
      boardId?: string | null;
      actorUserId?: string;
    },
  ): Promise<boolean> {
    const sharedKey = this.sharedArticleKey(boardOwnerId, articleId);
    const sharedEntry = this.sharedArticles.get(sharedKey);

    if (!sharedEntry) {
      await this.persistence.syncExternalArticleContent(boardOwnerId, articleId, {
        title: article.title,
        content: article.content,
        html: article.html,
        boardId: article.boardId,
      });
      return false;
    }

    const update = applyArticleContentToYDoc(
      sharedEntry.doc,
      {
        articleId,
        title: article.title,
        content: article.content,
        html: article.html,
        boardId: article.boardId,
      },
      SERVER_SNAPSHOT_SYNC_ORIGIN,
    );

    if (update && !isEmptyYjsUpdate(update)) {
      const outbound = encodeArticleSyncUpdate(articleId, update);
      for (const roomKey of Array.from(sharedEntry.refs)) {
        const room = this.rooms.get(roomKey);
        if (!room || room.destroyed) continue;
        const articleState = room.articles.get(articleId);
        if (articleState) {
          this.broadcastToArticleSubscribers(room, articleState, outbound);
        }
        void this.roomBus
          .publishYjsUpdate({
            roomKey,
            docType: 'article',
            docId: articleId,
            update,
          })
          .catch((err) => {
            logger.error({ err, roomKey, articleId }, 'Failed to publish external article update');
          });
      }

      this.persistence.recordUpdate({
        boardOwnerId,
        docType: 'article',
        docId: articleId,
        doc: sharedEntry.doc,
        update,
        actorUserId: article.actorUserId ?? 'system',
        skipProjection: true,
        metaPatch: {
          ...(article.title !== undefined ? { articleTitle: article.title } : {}),
          ...(article.boardId !== undefined ? { boardId: article.boardId } : {}),
        },
      });
    }

    const exported = exportArticleFromYDoc(sharedEntry.doc, { title: article.title });
    this.handleArticleProjected({
      boardOwnerId,
      articleId,
      title: article.title ?? exported.title,
      excerpt: article.excerpt ?? exported.excerpt,
    });

    return true;
  }

  // ── Board & Article Projection Callbacks ──

  handleBoardProjected(info: {
    boardOwnerId: string;
    boardId: string;
    revision: number;
    updatedAt: Date;
  }): void {
    const roomKey = buildRoomKey(info.boardOwnerId, info.boardId);
    const room = this.rooms.get(roomKey);
    if (!room || room.destroyed) return;

    room.lastKnownRevision = info.revision;
    const savedEvent: BoardSavedControlEvent = {
      type: 'board_saved',
      boardId: room.boardId,
      revision: info.revision,
      updatedAt: info.updatedAt.toISOString(),
    };
    this.broadcastToRoom(room, encodeControlFrame(savedEvent));
    void this.roomBus.publishControlEvent({ roomKey, event: savedEvent }).catch((err) => {
      logger.error({ err, roomKey }, 'Failed to publish board_saved control event');
    });
  }

  private handleArticleProjected(info: {
    boardOwnerId: string;
    articleId: string;
    title: string;
    excerpt: string;
  }): void {
    for (const room of this.rooms.values()) {
      if (room.destroyed || room.boardOwnerId !== info.boardOwnerId) continue;
      if (!room.articles.has(info.articleId)) continue;

      // 1. Broadcast `article_meta_updated` control frame.
      const metaEvent: CollabControlEvent = {
        type: 'article_meta_updated',
        articleId: info.articleId,
        title: info.title,
        excerpt: info.excerpt,
      };
      this.broadcastToRoom(room, encodeControlFrame(metaEvent));

      // 2. Keep matching article card shapes in the board Y.Doc synchronized.
      const yShapes = room.boardDoc.getMap<Y.Map<unknown>>(SHAPES_MAP_KEY);
      const updates: Uint8Array[] = [];
      const capture = (u: Uint8Array) => updates.push(u);
      room.boardDoc.on('update', capture);
      try {
        room.boardDoc.transact(() => {
          yShapes.forEach((shapeMap) => {
            if (
              shapeMap instanceof Y.Map &&
              shapeMap.get('type') === 'article' &&
              shapeMap.get('articleId') === info.articleId
            ) {
              if (shapeMap.get('title') !== info.title) {
                shapeMap.set('title', info.title);
              }
              if (shapeMap.get('excerpt') !== info.excerpt) {
                shapeMap.set('excerpt', info.excerpt);
              }
            }
          });
        }, SYSTEM_ARTICLE_CARD_ORIGIN);
      } finally {
        room.boardDoc.off('update', capture);
      }

      if (updates.length > 0) {
        const merged = updates.length === 1 ? updates[0] : Y.mergeUpdates(updates);
        this.broadcastToRoom(room, encodeBoardSyncUpdate(merged));
        this.persistence.recordUpdate({
          boardOwnerId: room.boardOwnerId,
          docType: 'board',
          docId: room.boardId,
          doc: room.boardDoc,
          update: merged,
          actorUserId: 'system',
        });
      }
    }
  }

  // ── Flushing, Seat Enforcement, Eviction, Introspection & Graceful Shutdown ──

  /**
   * Checks whether `actorUserId` is permitted to mutate the board (e.g. REST version restore)
   * when an active collaboration room exists. Blocks overflow viewers and non-seated actors
   * when the Free-tier concurrent editor seat limit is full.
   */
  canActorEditInActiveRoom(
    boardOwnerId: string,
    boardId: string,
    actorUserId: string,
  ): { allowed: boolean; reason?: 'seat_limit_exceeded' } {
    const room = this.rooms.get(buildRoomKey(boardOwnerId, boardId));
    if (!room || room.destroyed) {
      return { allowed: true };
    }
    if (room.activeEditorConns.has(actorUserId)) {
      return { allowed: true };
    }
    for (const overflowConnId of room.overflowPeers) {
      const peer = room.peers.get(overflowConnId);
      if (peer && peer.userId === actorUserId) {
        return { allowed: false, reason: 'seat_limit_exceeded' };
      }
    }
    if (
      room.maxConcurrentEditors !== null &&
      room.activeEditorConns.size >= room.maxConcurrentEditors
    ) {
      return { allowed: false, reason: 'seat_limit_exceeded' };
    }
    return { allowed: true };
  }

  private async flushRoom(room: ActiveRoom, options: { compact?: boolean } = {}): Promise<void> {
    await this.persistence.flushDoc(room.boardOwnerId, 'board', room.boardId, {
      compact: options.compact,
    });
    for (const articleId of room.articles.keys()) {
      await this.persistence.flushDoc(room.boardOwnerId, 'article', articleId, {
        compact: options.compact,
      });
    }
  }

  getRoomRevision(boardOwnerId: string, boardId: string): number | undefined {
    const room = this.rooms.get(buildRoomKey(boardOwnerId, boardId));
    return room && !room.destroyed ? room.lastKnownRevision : undefined;
  }

  async flushRoomById(
    boardOwnerId: string,
    boardId: string,
    options: { compact?: boolean } = {},
  ): Promise<boolean> {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    return this.withRoomLock(roomKey, async () => {
      const room = this.rooms.get(roomKey);
      if (!room || room.destroyed) return false;
      await this.flushRoom(room, options);
      return true;
    });
  }

  /**
   * Immediately kicks all peers from an active room, cancels pending projections so
   * stale edits cannot resurrect the deleted board, and evicts the room from memory.
   */
  async evictRoomForBoardDeletion(boardOwnerId: string, boardId: string): Promise<void> {
    const roomKey = buildRoomKey(boardOwnerId, boardId);
    await this.withRoomLock(roomKey, async () => {
      const room = this.rooms.get(roomKey);
      if (!room) {
        await this.persistence.discardDoc(boardOwnerId, 'board', boardId);
        return;
      }

      room.destroyed = true;
      if (room.idleUnloadTimer !== null) {
        clearTimeout(room.idleUnloadTimer);
        room.idleUnloadTimer = null;
      }

      const revokedEvent: AccessRevokedControlEvent = {
        type: 'access_revoked',
        reason: 'board_deleted',
        boardId: room.boardId,
        message: 'This board has been deleted',
      };
      const frame = encodeControlFrame(revokedEvent);
      for (const peer of Array.from(room.peers.values())) {
        safeSend(peer.ws, frame);
        safeClose(peer.ws, WS_CLOSE_CODES.ACCESS_REVOKED, 'board_deleted');
        this.peerToRoom.delete(peer.connId);
      }
      room.peers.clear();
      room.activeEditorConns.clear();
      room.overflowPeers.clear();

      for (const unsub of room.busUnsubscribers) {
        unsub();
      }
      room.busUnsubscribers = [];

      // Discard pending board projections/updates so a deleted board is never re-projected.
      await this.persistence.discardDoc(boardOwnerId, 'board', boardId);

      // Release shared article references cleanly.
      for (const articleId of Array.from(room.articles.keys())) {
        const sharedKey = this.sharedArticleKey(boardOwnerId, articleId);
        const sharedEntry = this.sharedArticles.get(sharedKey);
        if (sharedEntry) {
          sharedEntry.refs.delete(room.roomKey);
          if (sharedEntry.refs.size === 0) {
            this.sharedArticles.delete(sharedKey);
            await this.persistence.discardDoc(boardOwnerId, 'article', articleId);
            sharedEntry.doc.destroy();
          }
        }
      }

      room.articles.clear();
      this.rooms.delete(roomKey);
      room.awareness.destroy();
      room.boardDoc.destroy();
    });
  }

  async flushAllRooms(options: { compact?: boolean } = {}): Promise<void> {
    await Promise.all(
      Array.from(this.rooms.values()).map((room) => this.flushRoom(room, options)),
    );
    await this.persistence.flushAll(options);
  }

  async shutdown(): Promise<void> {
    this.stopHeartbeat();
    if (this.permissionUnsub) {
      this.permissionUnsub();
      this.permissionUnsub = null;
    }

    // Close all active peer sockets cleanly before final flush so no edits slip in after flush.
    for (const room of Array.from(this.rooms.values())) {
      room.destroyed = true;
      for (const peer of Array.from(room.peers.values())) {
        safeClose(peer.ws, 1001, 'server_shutdown');
      }
      room.peers.clear();
      room.activeEditorConns.clear();
      room.overflowPeers.clear();
      if (room.idleUnloadTimer !== null) {
        clearTimeout(room.idleUnloadTimer);
        room.idleUnloadTimer = null;
      }
    }
    this.peerToRoom.clear();

    await this.flushAllRooms({ compact: true });

    const destroyedDocs = new Set<Y.Doc>();
    for (const room of Array.from(this.rooms.values())) {
      for (const unsub of room.busUnsubscribers) {
        unsub();
      }
      room.awareness.destroy();
      for (const article of room.articles.values()) {
        if (!destroyedDocs.has(article.doc)) {
          destroyedDocs.add(article.doc);
          article.doc.destroy();
        }
      }
      room.articles.clear();
      room.boardDoc.destroy();
    }
    for (const shared of this.sharedArticles.values()) {
      if (!destroyedDocs.has(shared.doc)) {
        destroyedDocs.add(shared.doc);
        shared.doc.destroy();
      }
    }
    this.sharedArticles.clear();
    this.rooms.clear();
    await this.roomBus.close?.();
  }

  hasActiveRoom(boardOwnerId: string, boardId: string): boolean {
    const room = this.rooms.get(buildRoomKey(boardOwnerId, boardId));
    return Boolean(room && !room.destroyed);
  }

  getRoomStats(boardOwnerId: string, boardId: string): {
    active: boolean;
    peerCount: number;
    activeEditorCount: number;
    overflowCount: number;
    maxConcurrentEditors: number | null;
    isPremium: boolean;
    peers: RoomPeerSnapshot[];
  } | null {
    const room = this.rooms.get(buildRoomKey(boardOwnerId, boardId));
    if (!room || room.destroyed) return null;
    return {
      active: true,
      peerCount: room.peers.size,
      activeEditorCount: room.activeEditorConns.size,
      overflowCount: room.overflowPeers.size,
      maxConcurrentEditors: room.maxConcurrentEditors,
      isPremium: room.isOwnerWorkspacePremium,
      peers: Array.from(room.peers.values()).map((p) => this.snapshotPeer(p)),
    };
  }

  // ── Internal Broadcast Helpers ──

  private snapshotPeer(peer: RoomPeer): RoomPeerSnapshot {
    return {
      connId: peer.connId,
      userId: peer.userId,
      displayName: peer.displayName,
      avatarUrl: peer.avatarUrl,
      color: peer.color,
      role: peer.role,
      seatMode: peer.seatMode,
      effectiveMode: peer.effectiveMode,
      shareLinkId: peer.shareLinkId,
      isAuthenticated: peer.isAuthenticated,
      via: peer.via,
    };
  }

  private broadcastToRoom(room: ActiveRoom, frame: Uint8Array, excludeConnId?: string): void {
    for (const peer of room.peers.values()) {
      if (excludeConnId && peer.connId === excludeConnId) continue;
      safeSend(peer.ws, frame);
    }
  }

  private broadcastToArticleSubscribers(
    room: ActiveRoom,
    article: RoomArticleState,
    frame: Uint8Array,
    excludeConnId?: string,
  ): void {
    for (const subConnId of article.subscribers) {
      if (excludeConnId && subConnId === excludeConnId) continue;
      const peer = room.peers.get(subConnId);
      if (peer) {
        safeSend(peer.ws, frame);
      }
    }
  }
}

export function createCollaborationRoomManager(
  options?: CollaborationRoomManagerOptions,
): CollaborationRoomManager {
  return new CollaborationRoomManager(options);
}

export const defaultCollaborationRoomManager = createCollaborationRoomManager();
