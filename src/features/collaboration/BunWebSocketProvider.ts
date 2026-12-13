import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import type { CollaborationConnectionStatus } from '@/components/collaboration/ConnectionStatusPill';
import {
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
  type ArticleMetaUpdatedControlEvent,
  type BoardRole,
  type BoardSavedControlEvent,
  type CollabControlEvent,
  type CollaboratorCursor,
  type CollaboratorPresence,
  type CommentControlEvent,
  type DraftEventControlEvent,
  type DraftNotificationControlEvent,
  type EffectiveMode,
  type ErrorControlEvent,
  type ExtendedCollabControlEvent,
  type ExtendedRoomStateControlEvent,
  type ExtendedSessionReadyControlEvent,
  type FrontendCollaboratorViewport,
  type PermissionChangedControlEvent,
  type SeatMode,
  type SeatStatusChangedControlEvent,
} from '@/types/collaboration';
import type { BoardCollaborationStore, BoardSyncProvider } from './BoardCollaborationStore';
import { REMOTE_ORIGIN } from './boardYjsCodec';
import {
  CollaborationApiError,
  requestBoardWsTicket,
  type RequestWsTicketResponse,
} from './collaborationApi';

export type CollabRoomRuntimeState = {
  status: CollaborationConnectionStatus;
  showSyncedFlash: boolean;
  boardId: string;
  boardOwnerId: string | null;
  userId: string | null;
  displayName: string;
  avatarUrl: string | null;
  color: string | null;
  role: BoardRole;
  seatMode: SeatMode;
  effectiveMode: EffectiveMode;
  activeEditorCount: number;
  maxConcurrentEditors: number | null;
  canClaimSeat: boolean;
  claimingSeat: boolean;
  isPremium: boolean;
  initialBoardSynced: boolean;
  unsyncedLocalEditCount: number;
  unsyncedArticleCount: number;
  accessRevokedReason: string | null;
  activeDraftCount: number;
};

export type AccessRevokedNotice = {
  reason: string;
  message?: string;
  hasUnsyncedChanges: boolean;
  unsyncedCount: number;
};

export type PermissionDowngradedNotice = {
  role: BoardRole;
  effectiveMode: EffectiveMode;
  hasUnsyncedChanges: boolean;
  unsyncedCount: number;
};

export type ArticleCollaborationHandle = {
  articleId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  synced: Promise<void>;
  isSynced: () => boolean;
  hasUnsyncedEdits: () => boolean;
  onSyncStateChange: (listener: (hasUnsyncedEdits: boolean) => void) => () => void;
  unsubscribe: () => void;
};

export type ExportedCollabArticleBackup = {
  articleId: string;
  title: string;
  contentXml: string;
  hasUnsyncedLocalEdits: boolean;
};

export type BunWebSocketProviderOptions = {
  boardId: string;
  store: BoardCollaborationStore;
  apiEndpoint: string;
  getToken?: () => Promise<string | null>;
  boardOwnerId?: string;
  workspaceId?: string;
  shareToken?: string;
  publicShareId?: string;
  displayName?: string;
  avatarUrl?: string;
  fetchImpl?: typeof fetch;
  WebSocketImpl?: typeof WebSocket;
  awarenessThrottleMs?: number;
  initialReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  heartbeatIntervalMs?: number;
  syncedFlashDurationMs?: number;
  onStatusChange?: (status: CollaborationConnectionStatus, showSyncedFlash: boolean) => void;
  onRoomStateChange?: (state: CollabRoomRuntimeState) => void;
  onBoardRevision?: (revision: number, boardId: string) => void;
  onCommentEvent?: (event: CommentControlEvent) => void;
  onArticleMetaUpdated?: (event: ArticleMetaUpdatedControlEvent) => void;
  onAccessRevoked?: (notice: AccessRevokedNotice) => void;
  onPermissionDowngraded?: (notice: PermissionDowngradedNotice) => void;
  onDraftNotification?: (event: DraftNotificationControlEvent) => void;
  onDraftEvent?: (event: DraftEventControlEvent) => void;
  onError?: (event: ErrorControlEvent) => void;
};

type ArticleCaretPayload = {
  cursor: unknown;
  user?: {
    name?: string | null;
    color?: string | null;
  } | null;
};

type ArticleChannel = {
  articleId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  refCount: number;
  synced: boolean;
  syncedPromise: Promise<void>;
  lastSyncedStateVector?: Uint8Array;
  resolveSynced: () => void;
  hasUnsyncedLocalEdits: boolean;
  syncStateListeners: Set<(hasUnsyncedEdits: boolean) => void>;
  remoteClocks: Map<number, number>;
  lastMirroredJson: string;
  handleDocUpdate: (update: Uint8Array, origin: unknown) => void;
  handleAwarenessChange: (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => void;
};

const DEFAULT_AWARENESS_THROTTLE_MS = 40;
const DEFAULT_INITIAL_RECONNECT_MS = 500;
const DEFAULT_MAX_RECONNECT_MS = 15_000;
const DEFAULT_SYNCED_FLASH_MS = 2_000;
const WS_OPEN_STATE = 1;

function isEmptyYjsUpdate(update: Uint8Array): boolean {
  return update.byteLength === 0 || (update.byteLength === 2 && update[0] === 0 && update[1] === 0);
}

export function buildCollabWebSocketUrl(apiEndpoint: string, wsPath: string): string {
  const baseOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://127.0.0.1';
  const parsedApi = new URL(apiEndpoint || '/api', baseOrigin);
  const wsProtocol = parsedApi.protocol === 'https:' ? 'wss:' : 'ws:';
  const normalizedPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  return `${wsProtocol}//${parsedApi.host}${normalizedPath}`;
}

function encodeBoardSyncStep1(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep1(encoder, doc);
  return encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(encoder));
}

function encodeBoardSyncUpdate(update: Uint8Array, writeId?: number): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeUpdate(encoder, update);
  if (writeId !== undefined) encoding.writeVarUint(encoder, writeId);
  return encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(encoder));
}

function encodeArticleSyncStep1(articleId: string, doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep1(encoder, doc);
  return encodeArticleSyncFrame(articleId, encoding.toUint8Array(encoder));
}

function encodeArticleSyncUpdate(articleId: string, update: Uint8Array, writeId?: number): Uint8Array {
  const encoder = encoding.createEncoder();
  syncProtocol.writeUpdate(encoder, update);
  if (writeId !== undefined) encoding.writeVarUint(encoder, writeId);
  return encodeArticleSyncFrame(articleId, encoding.toUint8Array(encoder));
}

function encodeSingleAwarenessState(clientId: number, clock: number, state: unknown): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint(encoder, clientId);
  encoding.writeVarUint(encoder, clock);
  encoding.writeVarString(encoder, JSON.stringify(state));
  return encoding.toUint8Array(encoder);
}

export class BunWebSocketProvider implements BoardSyncProvider {
  readonly boardId: string;
  readonly store: BoardCollaborationStore;
  readonly awareness: awarenessProtocol.Awareness;

  private readonly options: BunWebSocketProviderOptions;
  private readonly awarenessThrottleMs: number;
  private readonly initialReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly syncedFlashDurationMs: number;

  private state: CollabRoomRuntimeState;
  private readonly stateListeners = new Set<() => void>();
  private readonly commentListeners = new Set<(event: CommentControlEvent) => void>();
  private readonly draftListeners = new Set<(event: DraftEventControlEvent) => void>();
  private readonly articleMetaListeners = new Set<(event: ArticleMetaUpdatedControlEvent) => void>();

  private ws: WebSocket | null = null;
  private connecting = false;
  private shouldReconnect = false;
  private destroyed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private syncedFlashTimer: ReturnType<typeof setTimeout> | null = null;

  private awarenessThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  private lastAwarenessSentAt = 0;
  private pendingAwarenessClientIds = new Set<number>();

  private unsubStoreLocalUpdate: (() => void) | null = null;
  private boundAwarenessUpdate: (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => void;
  private boundOnline: (() => void) | null = null;
  private boundOffline: (() => void) | null = null;
  private boundVisibilityChange: (() => void) | null = null;
  private boundPageShow: (() => void) | null = null;

  private readonly articleChannels = new Map<string, ArticleChannel>();
  private readonly localArticleCarets: Record<string, ArticleCaretPayload> = {};
  private lastBoardSyncedOnce = false;
  private wasEverDisconnected = false;
  private supportsWriteReceipts: boolean | undefined;
  private nextWriteId = 0;
  // One latest write per document. An undefined key denotes the board.
  private readonly pendingWrites = new Map<string | undefined, number>();
  private reconnectFlashPending = false;
  private receivedBoardState = false;

  constructor(options: BunWebSocketProviderOptions) {
    this.options = options;
    this.boardId = options.boardId;
    this.store = options.store;
    this.awareness = options.store.awareness;
    this.awarenessThrottleMs = Math.max(0, options.awarenessThrottleMs ?? DEFAULT_AWARENESS_THROTTLE_MS);
    this.initialReconnectDelayMs = Math.max(50, options.initialReconnectDelayMs ?? DEFAULT_INITIAL_RECONNECT_MS);
    this.maxReconnectDelayMs = Math.max(this.initialReconnectDelayMs, options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_MS);
    this.heartbeatIntervalMs = Math.max(5_000, options.heartbeatIntervalMs ?? WS_HEARTBEAT_INTERVAL_MS);
    this.syncedFlashDurationMs = Math.max(200, options.syncedFlashDurationMs ?? DEFAULT_SYNCED_FLASH_MS);

    this.state = {
      status: 'connecting',
      showSyncedFlash: false,
      boardId: options.boardId,
      boardOwnerId: options.boardOwnerId ?? null,
      userId: null,
      displayName: options.displayName?.trim() || 'Collaborator',
      avatarUrl: options.avatarUrl ?? null,
      color: null,
      role: options.store.getRole(),
      seatMode: options.store.getEffectiveMode() === 'edit' ? 'editing' : 'readonly_role',
      effectiveMode: options.store.getEffectiveMode(),
      activeEditorCount: 0,
      maxConcurrentEditors: null,
      canClaimSeat: false,
      claimingSeat: false,
      isPremium: false,
      initialBoardSynced: false,
      unsyncedLocalEditCount: 0,
      unsyncedArticleCount: 0,
      accessRevokedReason: null,
      activeDraftCount: 0,
    };

    this.unsubStoreLocalUpdate = this.store.onLocalUpdate((update) => {
      this.handleLocalBoardUpdate(update);
    });

    this.boundAwarenessUpdate = (changes, origin) => {
      if (origin === REMOTE_ORIGIN) {
        this.syncRemoteArticleCarets();
        return;
      }
      const changedClients = [...changes.added, ...changes.updated, ...changes.removed];
      if (changedClients.length === 0) return;
      this.queueAwarenessBroadcast(changedClients);
    };
    this.awareness.on('update', this.boundAwarenessUpdate);

    const triggerImmediateReconnect = () => {
      if (this.destroyed || !this.shouldReconnect) return;
      if (this.isSocketOpen()) return;
      this.clearReconnectTimer();
      this.reconnectAttempts = 0;
      void this.openConnection();
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this.boundOnline = () => {
        triggerImmediateReconnect();
      };
      this.boundOffline = () => {
        if (this.destroyed) return;
        this.wasEverDisconnected = true;
        this.closeActiveSocket(1000, 'browser_offline');
        this.updateState({ status: 'offline', showSyncedFlash: false });
      };
      this.boundPageShow = () => {
        triggerImmediateReconnect();
      };
      window.addEventListener('online', this.boundOnline);
      window.addEventListener('offline', this.boundOffline);
      window.addEventListener('pageshow', this.boundPageShow);
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this.boundVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          triggerImmediateReconnect();
        }
      };
      document.addEventListener('visibilitychange', this.boundVisibilityChange);
    }
  }

  // ── External Store Subscription ──

  getState = (): CollabRoomRuntimeState => {
    return this.state;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  };

  onCommentEvent(listener: (event: CommentControlEvent) => void): () => void {
    this.commentListeners.add(listener);
    return () => {
      this.commentListeners.delete(listener);
    };
  }

  onDraftEvent(listener: (event: DraftEventControlEvent) => void): () => void {
    this.draftListeners.add(listener);
    return () => {
      this.draftListeners.delete(listener);
    };
  }

  onArticleMetaUpdated(listener: (event: ArticleMetaUpdatedControlEvent) => void): () => void {
    this.articleMetaListeners.add(listener);
    return () => {
      this.articleMetaListeners.delete(listener);
    };
  }

  // ── Lifecycle ──

  connect(): void {
    if (this.destroyed) return;
    this.shouldReconnect = true;
    this.clearReconnectTimer();
    void this.openConnection();
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.connecting = false;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    this.clearAwarenessTimer();

    if (this.isSocketOpen()) {
      awarenessProtocol.removeAwarenessStates(this.awareness, [this.store.doc.clientID], 'local-disconnect');
      const removal = awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.store.doc.clientID]);
      this.sendBinary(encodePrefixedFrame(CollabFrameType.AWARENESS, removal));
    }
    this.closeActiveSocket(1000, 'client_disconnect');
  }

  destroy(): void {
    if (this.destroyed) return;
    this.disconnect();
    this.destroyed = true;

    this.clearSyncedFlashTimer();
    this.unsubStoreLocalUpdate?.();
    this.unsubStoreLocalUpdate = null;
    this.awareness.off('update', this.boundAwarenessUpdate);

    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      if (this.boundOnline) window.removeEventListener('online', this.boundOnline);
      if (this.boundOffline) window.removeEventListener('offline', this.boundOffline);
      if (this.boundPageShow) window.removeEventListener('pageshow', this.boundPageShow);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      if (this.boundVisibilityChange) {
        document.removeEventListener('visibilitychange', this.boundVisibilityChange);
      }
    }

    for (const channel of Array.from(this.articleChannels.values())) {
      this.disposeArticleChannel(channel, false);
    }
    this.articleChannels.clear();
    this.stateListeners.clear();
    this.commentListeners.clear();
    this.draftListeners.clear();
    this.articleMetaListeners.clear();
  }

  // ── Presence Helpers (0x01 Awareness) ──

  updateLocalPresence(patch: Partial<CollaboratorPresence>): void {
    if (this.destroyed) return;
    this.store.updateLocalPresence({
      ...(this.state.userId ? { userId: this.state.userId } : {}),
      displayName: this.state.displayName,
      avatarUrl: this.state.avatarUrl,
      ...(this.state.color ? { color: this.state.color } : {}),
      role: this.state.role,
      seatMode: this.state.seatMode,
      actorType: 'human',
      ...patch,
    });
  }

  updateCursor(cursor: CollaboratorCursor | null): void {
    if (this.destroyed) return;
    this.updateLocalPresence({
      cursor: cursor ? { x: cursor.x, y: cursor.y, updatedAt: cursor.updatedAt ?? Date.now() } : null,
    });
  }

  updateSelection(selectedShapeIds: string[]): void {
    if (this.destroyed) return;
    this.updateLocalPresence({ selectedShapeIds });
  }

  updateViewport(viewport: FrontendCollaboratorViewport | null): void {
    if (this.destroyed) return;
    this.updateLocalPresence({ viewport });
  }

  hasUnsyncedArticleChanges(): boolean {
    for (const channel of this.articleChannels.values()) {
      if (channel.hasUnsyncedLocalEdits) return true;
    }
    return false;
  }

  getUnsyncedArticleCount(): number {
    let count = 0;
    for (const channel of this.articleChannels.values()) {
      if (channel.hasUnsyncedLocalEdits) count += 1;
    }
    return count;
  }

  exportOpenArticlesBackup(): ExportedCollabArticleBackup[] {
    const items: ExportedCollabArticleBackup[] = [];
    for (const channel of this.articleChannels.values()) {
      const title = channel.doc.getText('title').toString();
      const contentXml = channel.doc.getXmlFragment('default').toString();
      items.push({
        articleId: channel.articleId,
        title,
        contentXml,
        hasUnsyncedLocalEdits: channel.hasUnsyncedLocalEdits,
      });
    }
    return items;
  }

  // ── Seat Claim (AC-10) ──

  claimEditSeat(): boolean {
    if (this.destroyed || !this.isSocketOpen()) return false;
    this.updateState({ claimingSeat: true });
    return this.sendControl({ type: 'claim_edit_seat' });
  }

  // ── Split-Pane Article Sub-Doc Sync (0x02 ARTICLE_SYNC + AC-02) ──

  subscribeArticle(articleId: string): ArticleCollaborationHandle {
    const normalizedId = articleId.trim();
    const existing = this.articleChannels.get(normalizedId);
    if (existing) {
      existing.refCount += 1;
      return this.buildArticleHandle(existing);
    }

    const doc = new Y.Doc();
    const articleAwareness = new awarenessProtocol.Awareness(doc);

    let resolveSynced!: () => void;
    const syncedPromise = new Promise<void>((resolve) => {
      resolveSynced = resolve;
    });

    const channel: ArticleChannel = {
      articleId: normalizedId,
      doc,
      awareness: articleAwareness,
      refCount: 1,
      synced: false,
      syncedPromise,
      resolveSynced,
      hasUnsyncedLocalEdits: false,
      syncStateListeners: new Set(),
      remoteClocks: new Map(),
      lastMirroredJson: '',
      handleDocUpdate: (update, origin) => {
        if (this.destroyed || origin === REMOTE_ORIGIN) return;
        const replay = channel.hasUnsyncedLocalEdits && !this.pendingWrites.has(normalizedId);
        this.setArticleChannelUnsynced(channel, true);
        this.sendDocumentUpdate(replay ? undefined : update, channel);
      },
      handleAwarenessChange: (_changes, origin) => {
        if (this.destroyed || origin === REMOTE_ORIGIN) return;
        const local = articleAwareness.getLocalState() as ArticleCaretPayload | null;
        const payload: ArticleCaretPayload = {
          cursor: local?.cursor ?? null,
          user: local?.user ?? {
            name: this.state.displayName,
            color: this.state.color ?? '#2563EB',
          },
        };
        const serialized = JSON.stringify(payload);
        if (serialized === channel.lastMirroredJson) return;
        channel.lastMirroredJson = serialized;
        this.localArticleCarets[normalizedId] = payload;
        this.publishLocalArticleCarets();
      },
    };

    doc.on('update', channel.handleDocUpdate);
    articleAwareness.on('change', channel.handleAwarenessChange);
    this.articleChannels.set(normalizedId, channel);

    // Hydrate any remote carets already present in board awareness.
    this.syncRemoteArticleCaretsForChannel(channel);

    if (this.isSocketOpen()) {
      this.sendArticleSubscribeHandshake(channel);
    }

    return this.buildArticleHandle(channel);
  }

  private buildArticleHandle(channel: ArticleChannel): ArticleCollaborationHandle {
    let released = false;
    return {
      articleId: channel.articleId,
      doc: channel.doc,
      awareness: channel.awareness,
      synced: channel.syncedPromise,
      isSynced: () => channel.synced,
      hasUnsyncedEdits: () => channel.hasUnsyncedLocalEdits,
      onSyncStateChange: (listener) => {
        channel.syncStateListeners.add(listener);
        return () => {
          channel.syncStateListeners.delete(listener);
        };
      },
      unsubscribe: () => {
        if (released) return;
        released = true;
        channel.refCount -= 1;
        if (channel.refCount === 0) {
          // Keep an offline draft alive for replay even if the split pane closes.
          if (channel.hasUnsyncedLocalEdits) {
            channel.awareness.setLocalState(null);
            return;
          }
          this.disposeArticleChannel(channel, true);
        }
      },
    };
  }

  private setArticleChannelUnsynced(channel: ArticleChannel, unsynced: boolean): void {
    if (channel.hasUnsyncedLocalEdits === unsynced) return;
    channel.hasUnsyncedLocalEdits = unsynced;
    this.updateState({ unsyncedArticleCount: this.getUnsyncedArticleCount() });
    for (const listener of channel.syncStateListeners) {
      listener(unsynced);
    }
  }

  private disposeArticleChannel(channel: ArticleChannel, notifyServer: boolean): void {
    this.articleChannels.delete(channel.articleId);
    this.pendingWrites.delete(channel.articleId);
    channel.doc.off('update', channel.handleDocUpdate);
    channel.awareness.off('change', channel.handleAwarenessChange);
    channel.syncStateListeners.clear();
    if (channel.articleId in this.localArticleCarets) {
      delete this.localArticleCarets[channel.articleId];
      this.publishLocalArticleCarets();
    }
    if (notifyServer && this.isSocketOpen()) {
      this.sendControl({ type: 'unsubscribe_article', articleId: channel.articleId });
    }
    channel.resolveSynced();
    channel.awareness.destroy();
    channel.doc.destroy();
  }

  private publishLocalArticleCarets(): void {
    if (this.destroyed) return;
    const current = (this.awareness.getLocalState() ?? {}) as Record<string, unknown>;
    const caretsCopy: Record<string, ArticleCaretPayload> = { ...this.localArticleCarets };
    this.awareness.setLocalState({
      ...current,
      articleCarets: Object.keys(caretsCopy).length > 0 ? caretsCopy : null,
      lastActiveAt: Date.now(),
    });
  }

  private syncRemoteArticleCarets(): void {
    for (const channel of this.articleChannels.values()) {
      this.syncRemoteArticleCaretsForChannel(channel);
    }
  }

  private syncRemoteArticleCaretsForChannel(channel: ArticleChannel): void {
    const boardStates = this.awareness.getStates();
    const activeRemoteIds = new Set<number>();

    boardStates.forEach((rawState, clientId) => {
      if (clientId === this.store.doc.clientID || !rawState || typeof rawState !== 'object') return;
      const stateObj = rawState as Record<string, unknown>;
      const caretsMap = stateObj.articleCarets;
      if (!caretsMap || typeof caretsMap !== 'object') return;
      const entry = (caretsMap as Record<string, unknown>)[channel.articleId] as ArticleCaretPayload | undefined;
      if (!entry || typeof entry !== 'object') return;

      activeRemoteIds.add(clientId);
      const nextClock = (channel.remoteClocks.get(clientId) ?? 0) + 1;
      channel.remoteClocks.set(clientId, nextClock);

      const userColor =
        typeof entry.user?.color === 'string' && entry.user.color
          ? entry.user.color
          : typeof stateObj.color === 'string'
            ? stateObj.color
            : '#2563EB';
      const userName =
        typeof entry.user?.name === 'string' && entry.user.name
          ? entry.user.name
          : typeof stateObj.displayName === 'string'
            ? stateObj.displayName
            : 'Collaborator';

      const encoded = encodeSingleAwarenessState(clientId, nextClock, {
        cursor: entry.cursor ?? null,
        user: { name: userName, color: userColor },
      });
      try {
        awarenessProtocol.applyAwarenessUpdate(channel.awareness, encoded, REMOTE_ORIGIN);
      } catch {
        // Ignore malformed remote caret state
      }
    });

    // Clear carets for remote clients that left the article or disconnected.
    for (const knownClientId of Array.from(channel.remoteClocks.keys())) {
      if (activeRemoteIds.has(knownClientId)) continue;
      const nextClock = (channel.remoteClocks.get(knownClientId) ?? 0) + 1;
      channel.remoteClocks.delete(knownClientId);
      const encoded = encodeSingleAwarenessState(knownClientId, nextClock, null);
      try {
        awarenessProtocol.applyAwarenessUpdate(channel.awareness, encoded, REMOTE_ORIGIN);
      } catch {
        // Ignore
      }
    }
  }

  // ── Connection & Reconnect Engine ──

  private async openConnection(): Promise<void> {
    if (this.destroyed || !this.shouldReconnect || this.connecting) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.wasEverDisconnected = true;
      this.updateState({ status: 'offline', showSyncedFlash: false });
      return;
    }

    this.connecting = true;
    const isReconnect = this.lastBoardSyncedOnce || this.wasEverDisconnected || this.reconnectAttempts > 0;
    this.updateState({
      status: isReconnect ? 'reconnecting' : 'connecting',
      showSyncedFlash: false,
    });

    let ticketRes: RequestWsTicketResponse;
    try {
      ticketRes = await requestBoardWsTicket(
        {
          apiEndpoint: this.options.apiEndpoint,
          getToken: this.options.getToken,
          fetchImpl: this.options.fetchImpl,
        },
        this.boardId,
        {
          boardOwnerId: this.options.boardOwnerId,
          workspaceId: this.options.workspaceId,
          shareToken: this.options.shareToken,
          publicShareId: this.options.publicShareId,
          displayName: this.options.displayName,
          avatarUrl: this.options.avatarUrl,
        },
      );
    } catch (error) {
      this.connecting = false;
      if (this.destroyed || !this.shouldReconnect) return;

      if (error instanceof CollaborationApiError && (error.status === 401 || error.status === 403)) {
        const defaultCode = error.status === 401 ? 'unauthorized' : 'access_revoked';
        this.handleFatalAccessFailure(error.code ?? defaultCode, error.message);
        return;
      }

      if (error instanceof CollaborationApiError && error.status === 404) {
        // Board does not exist in DB yet (e.g. unsaved new local draft): stay offline until retried/saved.
        this.wasEverDisconnected = true;
        this.scheduleReconnect();
        return;
      }

      this.wasEverDisconnected = true;
      this.scheduleReconnect();
      return;
    }

    if (this.destroyed || !this.shouldReconnect) {
      this.connecting = false;
      return;
    }

    const WsCtor = this.options.WebSocketImpl ?? globalThis.WebSocket;
    if (typeof WsCtor !== 'function') {
      this.connecting = false;
      this.updateState({ status: 'offline' });
      return;
    }

    const wsUrl = buildCollabWebSocketUrl(this.options.apiEndpoint, ticketRes.wsPath);
    let socket: WebSocket;
    try {
      socket = new WsCtor(wsUrl);
      socket.binaryType = 'arraybuffer';
    } catch {
      this.connecting = false;
      this.wasEverDisconnected = true;
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;
    this.supportsWriteReceipts = undefined;
    this.pendingWrites.clear();
    this.receivedBoardState = false;

    socket.onopen = () => {
      if (this.ws !== socket || this.destroyed) {
        try {
          socket.close(1000, 'stale_socket');
        } catch {
          // ignore
        }
        return;
      }

      this.connecting = false;
      this.reconnectFlashPending = isReconnect;
      this.wasEverDisconnected = false;
      this.reconnectAttempts = 0;

      // Initiate board Yjs sync handshake.
      this.sendBinary(encodeBoardSyncStep1(this.store.doc));

      // Re-subscribe any open split-pane articles.
      for (const channel of this.articleChannels.values()) {
        this.sendArticleSubscribeHandshake(channel);
      }

      this.startHeartbeat();
      this.updateState({
        status: 'connected',
        boardOwnerId: ticketRes.boardOwnerId,
        role: ticketRes.role,
        showSyncedFlash: false,
      });
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket || this.destroyed) return;
      void this.handleRawMessage(event.data);
    };

    socket.onerror = () => {
      // Close event always follows; handled in onclose.
    };

    socket.onclose = (event) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.connecting = false;
      this.stopHeartbeat();

      if (this.destroyed || !this.shouldReconnect) {
        return;
      }

      if (event.code === WS_CLOSE_CODES.ACCESS_REVOKED || event.code === WS_CLOSE_CODES.UNAUTHORIZED) {
        const reason = event.reason || (event.code === WS_CLOSE_CODES.ACCESS_REVOKED ? 'access_revoked' : 'unauthorized');
        this.handleFatalAccessFailure(reason);
        return;
      }

      this.wasEverDisconnected = true;
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.destroyed || !this.shouldReconnect) return;
    this.clearReconnectTimer();

    const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    this.updateState({
      status: isBrowserOffline ? 'offline' : 'reconnecting',
      showSyncedFlash: false,
    });

    if (isBrowserOffline) return;

    const baseDelay = Math.min(
      this.maxReconnectDelayMs,
      this.initialReconnectDelayMs * Math.pow(2, this.reconnectAttempts),
    );
    const jitter = Math.round(baseDelay * 0.15 * Math.random());
    this.reconnectAttempts += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openConnection();
    }, baseDelay + jitter);
  }

  private handleFatalAccessFailure(reason: string, message?: string): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    this.closeActiveSocket(1000, reason);

    const hasUnsyncedBoardChanges = this.store.hasUnsyncedLocalChanges();
    const unsyncedArticleCount = this.getUnsyncedArticleCount();
    const hasUnsyncedChanges = hasUnsyncedBoardChanges || unsyncedArticleCount > 0;
    const unsyncedCount =
      Math.max(this.state.unsyncedLocalEditCount, hasUnsyncedBoardChanges ? 1 : 0) +
      unsyncedArticleCount;

    this.store.setPermissionState({
      role: 'viewer',
      effectiveMode: 'view',
      readOnly: true,
    });

    this.updateState({
      status: 'offline',
      showSyncedFlash: false,
      role: 'viewer',
      seatMode: 'readonly_role',
      effectiveMode: 'view',
      canClaimSeat: false,
      claimingSeat: false,
      accessRevokedReason: reason,
    });

    this.options.onAccessRevoked?.({
      reason,
      message,
      hasUnsyncedChanges,
      unsyncedCount,
    });
  }

  // ── Inbound Frame Dispatch ──

  private async handleRawMessage(rawData: unknown): Promise<void> {
    let bytes: Uint8Array;
    if (rawData instanceof Uint8Array) {
      bytes = rawData;
    } else if (rawData instanceof ArrayBuffer) {
      bytes = new Uint8Array(rawData);
    } else if (typeof Blob !== 'undefined' && rawData instanceof Blob) {
      bytes = new Uint8Array(await rawData.arrayBuffer());
    } else if (typeof rawData === 'string') {
      bytes = new TextEncoder().encode(rawData);
    } else {
      return;
    }

    if (bytes.byteLength === 0) return;

    const frameType = bytes[0];
    switch (frameType) {
      case CollabFrameType.BOARD_SYNC:
        this.handleBoardSyncFrame(bytes.subarray(1));
        break;
      case CollabFrameType.AWARENESS:
        this.store.applyRemoteAwarenessUpdate(bytes.subarray(1));
        break;
      case CollabFrameType.ARTICLE_SYNC:
        this.handleArticleSyncFrame(bytes);
        break;
      case CollabFrameType.CONTROL:
        this.handleControlFrame(bytes);
        break;
      default:
        break;
    }
  }

  private handleBoardSyncFrame(payload: Uint8Array): void {
    if (payload.byteLength === 0) return;
    const decoder = decoding.createDecoder(payload);
    let msgType: number;
    try {
      msgType = decoding.readVarUint(decoder);
    } catch {
      return;
    }

    if (msgType === syncProtocol.messageYjsSyncStep1) {
      // Receipt-aware sessions replay dirty documents once on SyncStep2. A clean
      // reconnect must not write the delete set back into the update log.
      if (this.supportsWriteReceipts) return;
      // Only push local diff back to server if we hold an edit seat AND either we already
      // synced once before (e.g. offline reconnect merge) or have real local edits.
      if (!this.canWrite()) return;
      if (!this.lastBoardSyncedOnce && !this.store.hasUnsyncedLocalChanges()) return;

      const replyEncoder = encoding.createEncoder();
      try {
        syncProtocol.readSyncStep1(decoder, replyEncoder, this.store.doc);
      } catch {
        return;
      }
      if (encoding.length(replyEncoder) > 0) {
        const replyBytes = encoding.toUint8Array(replyEncoder);
        if (this.sendBinary(encodePrefixedFrame(CollabFrameType.BOARD_SYNC, replyBytes))) {
          this.markDocumentSynced();
        }
      }
      return;
    }

    if (msgType === syncProtocol.messageYjsSyncStep2 || msgType === syncProtocol.messageYjsUpdate) {
      let update: Uint8Array;
      try {
        update = decoding.readVarUint8Array(decoder);
      } catch {
        return;
      }
      if (!isEmptyYjsUpdate(update)) {
        this.store.applyRemoteUpdate(update);
      }
      if (msgType === syncProtocol.messageYjsSyncStep2) {
        this.lastBoardSyncedOnce = true;
        if (!this.state.initialBoardSynced) {
          this.updateState({ initialBoardSynced: true });
        }
        if (!this.receivedBoardState && !this.store.hasUnsyncedLocalChanges()) this.store.markSynced();
        this.receivedBoardState = true;
        if (this.canWrite() && this.store.hasUnsyncedLocalChanges() && !this.pendingWrites.has(undefined)) {
          this.sendDocumentUpdate();
        }
        this.maybeShowSyncedFlash();
      }
    }
  }

  private handleArticleSyncFrame(frame: Uint8Array): void {
    const decoded = decodeArticleSyncFrame(frame);
    if (!decoded || decoded.payload.byteLength === 0) return;

    const channel = this.articleChannels.get(decoded.articleId);
    if (!channel) return;

    const decoder = decoding.createDecoder(decoded.payload);
    let msgType: number;
    try {
      msgType = decoding.readVarUint(decoder);
    } catch {
      return;
    }

    if (msgType === syncProtocol.messageYjsSyncStep1) {
      if (!this.canWrite()) return;
      if (this.supportsWriteReceipts) return;
      if (!channel.synced && !channel.hasUnsyncedLocalEdits) return;

      const replyEncoder = encoding.createEncoder();
      try {
        syncProtocol.readSyncStep1(decoder, replyEncoder, channel.doc);
      } catch {
        return;
      }
      if (encoding.length(replyEncoder) > 0) {
        const sent = this.sendBinary(
          encodeArticleSyncFrame(channel.articleId, encoding.toUint8Array(replyEncoder)),
        );
        if (sent) {
          this.markDocumentSynced(channel);
        }
      }
      return;
    }

    if (msgType === syncProtocol.messageYjsSyncStep2 || msgType === syncProtocol.messageYjsUpdate) {
      let update: Uint8Array;
      try {
        update = decoding.readVarUint8Array(decoder);
      } catch {
        return;
      }
      if (!isEmptyYjsUpdate(update)) {
        Y.applyUpdate(channel.doc, update, REMOTE_ORIGIN);
      }
      if (msgType === syncProtocol.messageYjsSyncStep2) {
        if (!channel.synced) {
          if (!channel.hasUnsyncedLocalEdits) channel.lastSyncedStateVector = Y.encodeStateVector(channel.doc);
          channel.synced = true;
          channel.resolveSynced();
        }
        if (this.canWrite() && channel.hasUnsyncedLocalEdits && !this.pendingWrites.has(channel.articleId)) {
          this.sendDocumentUpdate(undefined, channel);
        }
      }
    }
  }

  private handleControlFrame(frame: Uint8Array): void {
    const event = decodeControlFrame(frame) as ExtendedCollabControlEvent | null;
    if (!event) return;

    switch (event.type) {
      case 'write_persisted': {
        if (!this.supportsWriteReceipts || !Number.isSafeInteger(event.writeId)) return;
        if (this.pendingWrites.get(event.articleId) !== event.writeId) return;
        const channel = event.articleId === undefined ? undefined : this.articleChannels.get(event.articleId);
        if (event.articleId !== undefined && !channel) return;
        this.markDocumentSynced(channel);
        break;
      }
      case 'session_ready':
        this.supportsWriteReceipts = event.supportsWriteReceipts === true;
        this.applyAuthoritativeSessionState(event);
        break;
      case 'room_state':
        this.applyAuthoritativeSessionState(event);
        break;
      case 'board_saved': {
        const savedEvent = event as BoardSavedControlEvent;
        if (
          typeof savedEvent.revision === 'number' &&
          Number.isInteger(savedEvent.revision) &&
          savedEvent.revision > 0
        ) {
          this.options.onBoardRevision?.(savedEvent.revision, savedEvent.boardId ?? this.boardId);
        }
        break;
      }
      case 'seat_status_changed':
        this.applySeatStatusChanged(event);
        break;
      case 'permission_changed':
        this.applyPermissionChanged(event);
        break;
      case 'access_revoked':
        this.handleFatalAccessFailure(event.reason, event.message);
        break;
      case 'comment_event':
        this.options.onCommentEvent?.(event);
        for (const listener of this.commentListeners) {
          listener(event);
        }
        break;
      case 'article_meta_updated':
        this.options.onArticleMetaUpdated?.(event);
        for (const listener of this.articleMetaListeners) {
          listener(event);
        }
        break;
      case 'draft_notification':
        this.options.onDraftNotification?.(event);
        break;
      case 'draft_event': {
        if (typeof event.activeDraftCount === 'number' && Number.isFinite(event.activeDraftCount)) {
          this.updateState({ activeDraftCount: Math.max(0, event.activeDraftCount) });
        }
        if (
          typeof event.revision === 'number' &&
          Number.isInteger(event.revision) &&
          event.revision > 0
        ) {
          this.options.onBoardRevision?.(event.revision, event.boardId ?? this.boardId);
        }
        this.options.onDraftEvent?.(event);
        for (const listener of this.draftListeners) {
          listener(event);
        }
        break;
      }
      case 'error':
        this.options.onError?.(event);
        if (event.code === 'forbidden_claim_seat' || event.code === 'seat_readonly_overflow') {
          this.updateState({ claimingSeat: false });
        }
        break;
      case 'ping':
        this.sendControl({ type: 'pong', ts: event.ts });
        break;
      case 'pong':
        break;
      default:
        break;
    }
  }

  private applyAuthoritativeSessionState(
    event: ExtendedSessionReadyControlEvent | ExtendedRoomStateControlEvent,
  ): void {
    const previousEffectiveMode = this.state.effectiveMode;
    const previousSeatMode = this.state.seatMode;
    const nextEffectiveMode = event.effectiveMode ?? resolveEffectiveMode(event.role, event.seatMode);
    const activeEditorCount = event.activeEditorCount ?? event.seatCount ?? 0;
    const maxConcurrentEditors =
      event.maxConcurrentEditors !== undefined ? event.maxConcurrentEditors : event.seatLimit;
    const canClaimSeat =
      event.canClaimSeat ??
      (event.seatMode === 'readonly_overflow' &&
        (maxConcurrentEditors === null || activeEditorCount < maxConcurrentEditors));

    const hasUnsyncedBoardChanges = this.store.hasUnsyncedLocalChanges();
    const unsyncedArticleCount = this.getUnsyncedArticleCount();
    const hasUnsyncedChanges = hasUnsyncedBoardChanges || unsyncedArticleCount > 0;
    const unsyncedCount =
      Math.max(this.state.unsyncedLocalEditCount, hasUnsyncedBoardChanges ? 1 : 0) +
      unsyncedArticleCount;

    if (
      typeof event.revision === 'number' &&
      Number.isInteger(event.revision) &&
      event.revision > 0
    ) {
      this.options.onBoardRevision?.(event.revision, event.boardId ?? this.boardId);
    }

    this.store.setPermissionState({
      role: event.role,
      effectiveMode: nextEffectiveMode,
      readOnly: nextEffectiveMode !== 'edit',
    });

    this.updateState({
      boardOwnerId: event.boardOwnerId ?? this.state.boardOwnerId,
      userId: event.userId ?? this.state.userId,
      color: event.color ?? this.state.color,
      role: event.role,
      seatMode: event.seatMode,
      effectiveMode: nextEffectiveMode,
      activeEditorCount,
      maxConcurrentEditors,
      canClaimSeat,
      claimingSeat: false,
      isPremium: Boolean(event.isPremium),
      accessRevokedReason: null,
      ...(typeof event.activeDraftCount === 'number' && Number.isFinite(event.activeDraftCount)
        ? { activeDraftCount: Math.max(0, event.activeDraftCount) }
        : {}),
    });

    // Broadcast authoritative initial presence immediately so peers see us online in the avatar stack.
    const existingLocal = (this.awareness.getLocalState() ?? {}) as Partial<CollaboratorPresence>;
    this.updateLocalPresence({
      userId: event.userId ?? this.state.userId ?? undefined,
      color: event.color ?? this.state.color ?? undefined,
      role: event.role,
      seatMode: event.seatMode,
      actorType: 'human',
      cursor: existingLocal.cursor ?? null,
      selectedShapeIds: existingLocal.selectedShapeIds ?? [],
      viewport: existingLocal.viewport ?? null,
    });
    this.flushAwarenessNow();

    if (previousSeatMode === 'readonly_overflow' && event.seatMode === 'editing' && this.canWrite()) {
      this.flushBufferedEditsOnSeatPromotion();
    }

    // If the user edited offline and came back downgraded to a non-editable role, protect their edits (AC-06).
    if (
      previousEffectiveMode === 'edit' &&
      nextEffectiveMode !== 'edit' &&
      event.seatMode !== 'readonly_overflow' &&
      hasUnsyncedChanges
    ) {
      this.options.onPermissionDowngraded?.({
        role: event.role,
        effectiveMode: nextEffectiveMode,
        hasUnsyncedChanges: true,
        unsyncedCount,
      });
    }
  }

  private applySeatStatusChanged(event: SeatStatusChangedControlEvent): void {
    const previousSeatMode = this.state.seatMode;
    const nextEffectiveMode = event.effectiveMode ?? resolveEffectiveMode(this.state.role, event.seatMode);
    const activeEditorCount = event.activeEditorCount ?? event.seatCount ?? this.state.activeEditorCount;
    const maxConcurrentEditors =
      event.maxConcurrentEditors !== undefined ? event.maxConcurrentEditors : event.seatLimit;
    const canClaimSeat =
      event.canClaimSeat ??
      (event.seatMode === 'readonly_overflow' &&
        (maxConcurrentEditors === null || activeEditorCount < maxConcurrentEditors));

    this.store.setPermissionState({
      role: this.state.role,
      effectiveMode: nextEffectiveMode,
      readOnly: nextEffectiveMode !== 'edit',
    });

    this.updateState({
      seatMode: event.seatMode,
      effectiveMode: nextEffectiveMode,
      activeEditorCount,
      maxConcurrentEditors,
      canClaimSeat,
      claimingSeat: false,
    });

    this.updateLocalPresence({ seatMode: event.seatMode });

    if (previousSeatMode === 'readonly_overflow' && event.seatMode === 'editing' && this.canWrite()) {
      this.flushBufferedEditsOnSeatPromotion();
    }
  }

  private flushBufferedEditsOnSeatPromotion(): void {
    if (!this.isSocketOpen() || !this.canWrite()) return;

    this.sendBinary(encodeBoardSyncStep1(this.store.doc));
    if (this.store.hasUnsyncedLocalChanges()) {
      this.sendDocumentUpdate();
    }
    for (const channel of this.articleChannels.values()) {
      this.sendBinary(encodeArticleSyncStep1(channel.articleId, channel.doc));
      if (channel.hasUnsyncedLocalEdits) {
        this.sendDocumentUpdate(undefined, channel);
      }
    }
  }

  private applyPermissionChanged(event: PermissionChangedControlEvent): void {
    if (event.revoked || event.role === null) {
      this.handleFatalAccessFailure(event.reason ?? 'access_revoked');
      return;
    }

    const wasEditable = this.state.effectiveMode === 'edit';
    const previousSeatMode = this.state.seatMode;
    const nextEffectiveMode = event.effectiveMode ?? resolveEffectiveMode(event.role, event.seatMode);
    const hasUnsyncedBoardChanges = this.store.hasUnsyncedLocalChanges();
    const unsyncedArticleCount = this.getUnsyncedArticleCount();
    const hasUnsyncedChanges = hasUnsyncedBoardChanges || unsyncedArticleCount > 0;
    const unsyncedCount =
      Math.max(this.state.unsyncedLocalEditCount, hasUnsyncedBoardChanges ? 1 : 0) +
      unsyncedArticleCount;

    this.store.setPermissionState({
      role: event.role,
      effectiveMode: nextEffectiveMode,
      readOnly: nextEffectiveMode !== 'edit',
    });

    this.updateState({
      role: event.role,
      seatMode: event.seatMode,
      effectiveMode: nextEffectiveMode,
      canClaimSeat:
        event.seatMode === 'readonly_overflow' &&
        (this.state.maxConcurrentEditors === null ||
          this.state.activeEditorCount < this.state.maxConcurrentEditors),
      claimingSeat: false,
    });

    this.updateLocalPresence({ role: event.role, seatMode: event.seatMode });

    if (previousSeatMode === 'readonly_overflow' && event.seatMode === 'editing' && this.canWrite()) {
      this.flushBufferedEditsOnSeatPromotion();
    }

    if (wasEditable && nextEffectiveMode !== 'edit') {
      this.options.onPermissionDowngraded?.({
        role: event.role,
        effectiveMode: nextEffectiveMode,
        hasUnsyncedChanges,
        unsyncedCount,
      });
    }
  }

  // ── Outbound Board, Article & Awareness Transmission ──

  private handleLocalBoardUpdate(update: Uint8Array): void {
    if (this.destroyed || isEmptyYjsUpdate(update)) return;
    const replay = this.state.unsyncedLocalEditCount > 0 && !this.pendingWrites.has(undefined);
    this.updateState({ unsyncedLocalEditCount: this.state.unsyncedLocalEditCount + 1 });
    this.sendDocumentUpdate(replay ? undefined : update);
  }

  private sendDocumentUpdate(update?: Uint8Array, channel?: ArticleChannel): void {
    // Invalidate the previous receipt even when sending this edit fails.
    this.pendingWrites.delete(channel?.articleId);
    if (this.state.showSyncedFlash) this.updateState({ showSyncedFlash: false });
    if (!this.isSocketOpen() || !this.canWrite() || this.supportsWriteReceipts === undefined) return;
    // Construct recovery diffs only on a writable connection, never per offline edit.
    update ??= channel
      ? Y.encodeStateAsUpdate(channel.doc, channel.lastSyncedStateVector)
      : this.store.getUnsyncedUpdate();
    if (isEmptyYjsUpdate(update)) return;

    const writeId = this.supportsWriteReceipts ? ++this.nextWriteId : undefined;
    const frame = channel
      ? encodeArticleSyncUpdate(channel.articleId, update, writeId)
      : encodeBoardSyncUpdate(update, writeId);
    if (!this.sendBinary(frame)) return;
    if (writeId !== undefined) {
      this.pendingWrites.set(channel?.articleId, writeId);
    } else {
      // Older servers cannot send receipts. Keep their send-based behavior during rollout.
      this.markDocumentSynced(channel);
    }
  }

  private markDocumentSynced(channel?: ArticleChannel): void {
    this.pendingWrites.delete(channel?.articleId);
    if (channel) {
      channel.lastSyncedStateVector = Y.encodeStateVector(channel.doc);
      this.setArticleChannelUnsynced(channel, false);
      if (channel.refCount === 0) this.disposeArticleChannel(channel, true);
    } else {
      this.store.markSynced();
      if (this.state.unsyncedLocalEditCount > 0) this.updateState({ unsyncedLocalEditCount: 0 });
    }
    this.maybeShowSyncedFlash();
  }

  private sendArticleSubscribeHandshake(channel: ArticleChannel): void {
    this.sendControl({ type: 'subscribe_article', articleId: channel.articleId });
    this.sendBinary(encodeArticleSyncStep1(channel.articleId, channel.doc));
  }

  private queueAwarenessBroadcast(clientIds: number[]): void {
    for (const cid of clientIds) {
      this.pendingAwarenessClientIds.add(cid);
    }

    if (this.awarenessThrottleMs === 0) {
      this.flushAwarenessNow();
      return;
    }

    const elapsed = Date.now() - this.lastAwarenessSentAt;
    if (elapsed >= this.awarenessThrottleMs && this.awarenessThrottleTimer === null) {
      this.flushAwarenessNow();
      return;
    }

    if (this.awarenessThrottleTimer === null) {
      const waitMs = Math.max(1, this.awarenessThrottleMs - elapsed);
      this.awarenessThrottleTimer = setTimeout(() => {
        this.awarenessThrottleTimer = null;
        this.flushAwarenessNow();
      }, waitMs);
    }
  }

  private flushAwarenessNow(): void {
    if (this.destroyed) return;
    const ids =
      this.pendingAwarenessClientIds.size > 0
        ? Array.from(this.pendingAwarenessClientIds)
        : [this.store.doc.clientID];
    this.pendingAwarenessClientIds.clear();

    if (!this.isSocketOpen()) return;
    this.lastAwarenessSentAt = Date.now();
    const encoded = awarenessProtocol.encodeAwarenessUpdate(this.awareness, ids);
    this.sendBinary(encodePrefixedFrame(CollabFrameType.AWARENESS, encoded));
  }

  // ── Socket & Timer Utilities ──

  private canWrite(): boolean {
    return canEditBoard(this.state.role) && this.state.seatMode === 'editing';
  }

  private isSocketOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WS_OPEN_STATE;
  }

  private sendBinary(frame: Uint8Array): boolean {
    if (!this.isSocketOpen() || !this.ws) return false;
    try {
      const buffer =
        frame.buffer instanceof ArrayBuffer &&
        frame.byteOffset === 0 &&
        frame.byteLength === frame.buffer.byteLength
          ? frame.buffer
          : frame.slice().buffer;
      this.ws.send(buffer);
      return true;
    } catch {
      return false;
    }
  }

  private sendControl(event: CollabControlEvent): boolean {
    return this.sendBinary(encodeControlFrame(event));
  }

  private closeActiveSocket(code: number, reason: string): void {
    const active = this.ws;
    this.ws = null;
    if (!active) return;
    try {
      active.close(code, reason);
    } catch {
      // ignore
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.isSocketOpen()) {
        this.sendControl({ type: 'ping', ts: Date.now() });
      }
    }, this.heartbeatIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearAwarenessTimer(): void {
    if (this.awarenessThrottleTimer !== null) {
      clearTimeout(this.awarenessThrottleTimer);
      this.awarenessThrottleTimer = null;
    }
  }

  private maybeShowSyncedFlash(): void {
    if (!this.reconnectFlashPending || !this.receivedBoardState) return;
    if (this.store.hasUnsyncedLocalChanges() || this.hasUnsyncedArticleChanges()) return;
    this.reconnectFlashPending = false;
    this.updateState({ showSyncedFlash: true });
    this.clearSyncedFlashTimer();
    this.syncedFlashTimer = setTimeout(() => {
      this.syncedFlashTimer = null;
      if (!this.destroyed && this.state.showSyncedFlash) {
        this.updateState({ showSyncedFlash: false });
      }
    }, this.syncedFlashDurationMs);
  }

  private clearSyncedFlashTimer(): void {
    if (this.syncedFlashTimer !== null) {
      clearTimeout(this.syncedFlashTimer);
      this.syncedFlashTimer = null;
    }
  }

  private updateState(patch: Partial<CollabRoomRuntimeState>): void {
    const prev = this.state;
    const next: CollabRoomRuntimeState = { ...prev, ...patch };
    const statusChanged =
      prev.status !== next.status || prev.showSyncedFlash !== next.showSyncedFlash;

    this.state = next;

    if (statusChanged) {
      this.options.onStatusChange?.(next.status, next.showSyncedFlash);
    }
    this.options.onRoomStateChange?.(next);
    for (const listener of this.stateListeners) {
      listener();
    }
  }
}
