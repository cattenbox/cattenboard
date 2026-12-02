import { afterEach, describe, expect, it } from 'bun:test';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  CollabFrameType,
  decodeArticleSyncFrame,
  decodeControlFrame,
  encodeArticleSyncFrame,
  encodeControlFrame,
  encodePrefixedFrame,
  WS_CLOSE_CODES,
  type BoardRole,
  type CollabControlEvent,
} from '../shared/collaboration';
import { buildCollaborationEntitlements } from '../server/billing';
import {
  clearBoardPermissionListenersForTests,
  createBoardAccessService,
  createInMemoryBoardAccessRepository,
  type BoardAccessBoardRecord,
} from '../server/boardAccess';
import {
  createBoardCommentService,
  createInMemoryBoardCommentRepository,
} from '../server/boardComments';
import { createInMemoryRoomBus } from '../server/collaboration/roomBus';
import {
  createCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../server/collaboration/roomManager';
import {
  createCollabBunServer,
  type BunUpgradeServer,
} from '../server/collaboration/wsServer';
import {
  ARTICLE_XML_FRAGMENT_KEY,
  createInMemoryYjsPersistenceRepository,
  createYjsPersistenceService,
} from '../server/collaboration/yjsPersistence';
import type { AuthScope } from '../server/lib/auth';
import { createBoardCommentsRoutes } from '../server/routes/boardComments';
import { createCollaborationRoutes } from '../server/routes/collaboration';
import { createWsTicketStore } from '../server/wsTicket';
import { BoardCollaborationStore } from '../src/features/collaboration/BoardCollaborationStore';
import type { BoardShape, BoardSnapshot } from '../src/types';

// ── Test WebSocket Client Harness (integrates directly with BoardCollaborationStore) ──

type TestCollabClientOptions = {
  wsUrl: string;
  role?: BoardRole;
  attachStore?: boolean;
};

class TestCollabClient {
  readonly ws: WebSocket;
  readonly store: BoardCollaborationStore;
  readonly articleDocs = new Map<string, Y.Doc>();
  readonly controlEvents: CollabControlEvent[] = [];
  readonly rawFrames: Uint8Array[] = [];

  closeEvent: { code: number; reason: string } | null = null;
  private openResolve!: () => void;
  private openReject!: (err: unknown) => void;
  readonly opened: Promise<void>;

  private closeResolve!: (ev: { code: number; reason: string }) => void;
  readonly closed: Promise<{ code: number; reason: string }>;

  private readonly waiters: Array<() => void> = [];
  private unsubLocalUpdate: (() => void) | null = null;

  constructor(options: TestCollabClientOptions) {
    this.store = new BoardCollaborationStore({
      role: options.role ?? 'editor',
      readOnly: false,
      awarenessThrottleMs: 0,
    });

    this.opened = new Promise<void>((resolve, reject) => {
      this.openResolve = resolve;
      this.openReject = reject;
    });
    this.closed = new Promise<{ code: number; reason: string }>((resolve) => {
      this.closeResolve = resolve;
    });

    this.ws = new WebSocket(options.wsUrl);
    this.ws.binaryType = 'arraybuffer';

    this.ws.addEventListener('open', () => {
      if (options.attachStore !== false) {
        this.unsubLocalUpdate = this.store.onLocalUpdate((update) => {
          this.sendBoardUpdate(update);
        });
      }
      this.openResolve();
    });

    this.ws.addEventListener('error', (err) => {
      this.openReject(err);
    });

    this.ws.addEventListener('close', (ev) => {
      this.closeEvent = { code: ev.code, reason: ev.reason };
      this.closeResolve(this.closeEvent);
      this.notifyWaiters();
    });

    this.ws.addEventListener('message', (ev) => {
      const bytes =
        ev.data instanceof ArrayBuffer
          ? new Uint8Array(ev.data)
          : ev.data instanceof Uint8Array
            ? ev.data
            : new TextEncoder().encode(String(ev.data));
      this.rawFrames.push(bytes);
      this.handleIncomingFrame(bytes);
      this.notifyWaiters();
    });
  }

  private handleIncomingFrame(frame: Uint8Array): void {
    if (frame.byteLength === 0) return;
    const prefix = frame[0];

    if (prefix === CollabFrameType.BOARD_SYNC) {
      const decoder = decoding.createDecoder(frame.subarray(1));
      const replyEncoder = encoding.createEncoder();
      const msgType = decoding.readVarUint(decoder);
      if (msgType === syncProtocol.messageYjsSyncStep1) {
        syncProtocol.readSyncStep1(decoder, replyEncoder, this.store.doc);
        if (encoding.length(replyEncoder) > 0 && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(
            encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(replyEncoder)),
          );
        }
      } else if (
        msgType === syncProtocol.messageYjsSyncStep2 ||
        msgType === syncProtocol.messageYjsUpdate
      ) {
        const update = decoding.readVarUint8Array(decoder);
        if (update.byteLength > 0) {
          this.store.applyRemoteUpdate(update);
        }
      }
      return;
    }

    if (prefix === CollabFrameType.AWARENESS) {
      const payload = frame.subarray(1);
      if (payload.byteLength > 0) {
        this.store.applyRemoteAwarenessUpdate(payload);
      }
      return;
    }

    if (prefix === CollabFrameType.ARTICLE_SYNC) {
      const decoded = decodeArticleSyncFrame(frame);
      if (!decoded) return;
      let doc = this.articleDocs.get(decoded.articleId);
      if (!doc) {
        doc = new Y.Doc();
        this.articleDocs.set(decoded.articleId, doc);
      }
      const decoder = decoding.createDecoder(decoded.payload);
      const msgType = decoding.readVarUint(decoder);
      if (msgType === syncProtocol.messageYjsSyncStep1) {
        const replyEncoder = encoding.createEncoder();
        syncProtocol.readSyncStep1(decoder, replyEncoder, doc);
        if (encoding.length(replyEncoder) > 0 && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(encodeArticleSyncFrame(decoded.articleId, encoding.toUint8Array(replyEncoder)));
        }
      } else if (
        msgType === syncProtocol.messageYjsSyncStep2 ||
        msgType === syncProtocol.messageYjsUpdate
      ) {
        const update = decoding.readVarUint8Array(decoder);
        if (update.byteLength > 0) {
          Y.applyUpdate(doc, update, 'remote-ws');
        }
      }
      return;
    }

    if (prefix === CollabFrameType.CONTROL) {
      const event = decodeControlFrame(frame);
      if (event) {
        this.controlEvents.push(event);
      }
    }
  }

  sendBoardUpdate(update: Uint8Array): void {
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, update);
    this.ws.send(encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(encoder)));
  }

  sendArticleUpdate(articleId: string, update: Uint8Array): void {
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, update);
    this.ws.send(encodeArticleSyncFrame(articleId, encoding.toUint8Array(encoder)));
  }

  sendAwarenessUpdate(update?: Uint8Array): void {
    const bytes = update ?? this.store.encodeAwarenessUpdate([this.store.doc.clientID]);
    this.ws.send(encodePrefixedFrame(CollabFrameType.AWARENESS, bytes));
  }

  sendControl(event: CollabControlEvent): void {
    this.ws.send(encodeControlFrame(event));
  }

  getOrCreateArticleDoc(articleId: string): Y.Doc {
    let doc = this.articleDocs.get(articleId);
    if (!doc) {
      doc = new Y.Doc();
      this.articleDocs.set(articleId, doc);
    }
    return doc;
  }

  async waitFor<T>(predicate: () => T | null | undefined | false, timeoutMs = 2000): Promise<T> {
    const immediate = predicate();
    if (immediate) return immediate;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(check);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for condition after ${timeoutMs}ms`));
      }, timeoutMs);

      const check = () => {
        const result = predicate();
        if (result) {
          clearTimeout(timer);
          const idx = this.waiters.indexOf(check);
          if (idx >= 0) this.waiters.splice(idx, 1);
          resolve(result);
        }
      };

      this.waiters.push(check);
    });
  }

  async waitForControl<T extends CollabControlEvent['type']>(
    type: T,
    predicate?: (event: Extract<CollabControlEvent, { type: T }>) => boolean,
    timeoutMs = 2000,
  ): Promise<Extract<CollabControlEvent, { type: T }>> {
    return this.waitFor(() => {
      for (const ev of this.controlEvents) {
        if (ev.type === type) {
          const typed = ev as Extract<CollabControlEvent, { type: T }>;
          if (!predicate || predicate(typed)) return typed;
        }
      }
      return null;
    }, timeoutMs);
  }

  private notifyWaiters(): void {
    for (const check of Array.from(this.waiters)) {
      check();
    }
  }

  async close(): Promise<void> {
    this.unsubLocalUpdate?.();
    this.unsubLocalUpdate = null;
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
      await this.closed;
    }
    for (const doc of this.articleDocs.values()) {
      doc.destroy();
    }
    this.articleDocs.clear();
    this.store.destroy();
  }
}

function makeSnapshot(boardId: string, shapes: BoardShape[], name = 'Test Board'): BoardSnapshot {
  return {
    version: 1,
    boardId,
    workspaceId: 'default',
    projectId: 'default',
    name,
    savedAt: '2026-12-01T00:00:00.000Z',
    language: 'en',
    shapes,
    viewport: { scale: 1, position: { x: 0, y: 0 } },
  };
}

function makeRect(id: string, overrides: Partial<Extract<BoardShape, { type: 'rectangle' }>> = {}): BoardShape {
  return {
    id,
    type: 'rectangle',
    x: 100,
    y: 120,
    width: 180,
    height: 100,
    fill: '#ffffff',
    stroke: '#0f172a',
    strokeWidth: 2,
    opacity: 1,
    ...overrides,
  };
}

function makeAuthScope(
  actorUserId: string,
  options: { dataOwnerId?: string; email?: string; name?: string; orgId?: string; orgRole?: string } = {},
): AuthScope {
  return {
    actorUserId,
    actorEmail: options.email ?? `${actorUserId}@example.com`,
    actorName: options.name ?? actorUserId,
    dataOwnerId: options.dataOwnerId ?? actorUserId,
    workspaceId: 'default',
    orgId: options.orgId,
    orgRole: options.orgRole,
    authType: 'clerk',
    claims: {
      sub: actorUserId,
      email: options.email ?? `${actorUserId}@example.com`,
      name: options.name ?? actorUserId,
    },
  };
}

// ── Test Suite Harness ──

describe('CollaborationRoomManager & Bun Native WebSocket Integration', () => {
  const activeServers: Array<BunUpgradeServer<unknown>> = [];
  const activeManagers: CollaborationRoomManager[] = [];
  const activeClients: TestCollabClient[] = [];

  afterEach(async () => {
    for (const client of activeClients.splice(0)) {
      await client.close();
    }
    for (const manager of activeManagers.splice(0)) {
      await manager.shutdown();
    }
    for (const server of activeServers.splice(0)) {
      server.stop(true);
    }
    clearBoardPermissionListenersForTests();
  });

  function setupTestEnv(options: {
    ownerId?: string;
    boardId?: string;
    isPremium?: boolean;
    initialShapes?: BoardShape[];
    compactionThreshold?: number;
    projectionDebounceMs?: number;
    updateFlushDebounceMs?: number;
    legacyArticles?: Array<{
      articleId: string;
      title: string;
      content: unknown;
      html?: string;
      boardId?: string | null;
    }>;
  } = {}) {
    const ownerId = options.ownerId ?? 'owner_1';
    const boardId = options.boardId ?? 'board_1';
    const isPremium = options.isPremium ?? false;
    const now = new Date('2026-12-01T00:00:00.000Z');
    const initialSnapshot = makeSnapshot(boardId, options.initialShapes ?? []);

    const persistenceRepo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: ownerId,
          workspaceId: 'default',
          projectId: 'default',
          boardId,
          name: initialSnapshot.name,
          revision: 1,
          snapshot: initialSnapshot,
          updatedAt: now,
        },
      ],
      articles: (options.legacyArticles ?? []).map((a) => ({
        userId: ownerId,
        workspaceId: 'default',
        projectId: 'default',
        articleId: a.articleId,
        title: a.title,
        excerpt: '',
        content: a.content,
        html: a.html ?? '',
        revision: 1,
        boardId: a.boardId ?? boardId,
        updatedAt: now,
      })),
    });

    const persistence = createYjsPersistenceService({
      repo: persistenceRepo,
      updateFlushDebounceMs: options.updateFlushDebounceMs ?? 15,
      projectionDebounceMs: options.projectionDebounceMs ?? 60,
      compactionUpdateThreshold: options.compactionThreshold ?? 100,
    });

    const ticketStore = createWsTicketStore({ secret: 'test-secret-key-for-p1-t3-room-tests' });
    const roomBus = createInMemoryRoomBus();

    const premiumOwners = new Set<string>(isPremium ? [ownerId] : []);

    const roomManager = createCollaborationRoomManager({
      roomBus,
      persistence,
      idleUnloadMs: 60_000,
      getEntitlements: async (targetOwnerId) =>
        buildCollaborationEntitlements(premiumOwners.has(targetOwnerId)),
    });
    activeManagers.push(roomManager);

    const server = createCollabBunServer({
      port: 0,
      hostname: '127.0.0.1',
      fetchApp: () => new Response('ok', { status: 200 }),
      roomManager,
      consumeTicket: (token, opts) => ticketStore.consumeTicket(token, opts),
      startHeartbeat: false,
    });
    activeServers.push(server);

    const connectClient = async (params: {
      userId: string;
      displayName?: string;
      role: BoardRole;
      shareLinkId?: string | null;
      via?: 'owner_workspace' | 'explicit_member' | 'share_link' | 'public_share';
      pathPrefix?: '/api/ws' | '/ws';
      attachStore?: boolean;
    }) => {
      const issued = ticketStore.issueTicket({
        boardId,
        boardOwnerId: ownerId,
        userId: params.userId,
        displayName: params.displayName ?? params.userId,
        role: params.role,
        shareLinkId: params.shareLinkId ?? null,
        isAuthenticated: true,
        via: params.via ?? 'explicit_member',
        isOwnerWorkspacePremium: premiumOwners.has(ownerId),
        entitlements: buildCollaborationEntitlements(premiumOwners.has(ownerId)),
      });
      const prefix = params.pathPrefix ?? '/api/ws';
      const wsUrl = `ws://127.0.0.1:${server.port}${prefix}/boards/${encodeURIComponent(boardId)}?ticket=${encodeURIComponent(issued.token)}`;
      const client = new TestCollabClient({
        wsUrl,
        role: params.role,
        attachStore: params.attachStore,
      });
      activeClients.push(client);
      await client.opened;
      const ready = await client.waitForControl('session_ready');
      return { client, ready, ticket: issued.token };
    };

    return {
      ownerId,
      boardId,
      server,
      ticketStore,
      persistenceRepo,
      persistence,
      roomManager,
      premiumOwners,
      connectClient,
    };
  }

  it('rejects invalid, missing, wrong-board, and replayed WS tickets with HTTP 401 before upgrade', async () => {
    const { server, ticketStore, ownerId, boardId } = setupTestEnv();

    // Missing ticket -> 401
    const resMissing = await fetch(`http://127.0.0.1:${server.port}/api/ws/boards/${boardId}`);
    expect(resMissing.status).toBe(401);

    // Invalid ticket -> 401
    const resInvalid = await fetch(
      `http://127.0.0.1:${server.port}/api/ws/boards/${boardId}?ticket=wst_invalid`,
    );
    expect(resInvalid.status).toBe(401);

    // Wrong board ticket -> 401
    const wrongBoardTicket = ticketStore.issueTicket({
      boardId: 'other_board',
      boardOwnerId: ownerId,
      userId: 'user_1',
      displayName: 'User 1',
      role: 'editor',
      isAuthenticated: true,
    });
    const resWrongBoard = await fetch(
      `http://127.0.0.1:${server.port}/api/ws/boards/${boardId}?ticket=${encodeURIComponent(wrongBoardTicket.token)}`,
    );
    expect(resWrongBoard.status).toBe(401);

    // Valid ticket works on `/ws/boards/:boardId` alias too, and replay returns 401
    const valid = ticketStore.issueTicket({
      boardId,
      boardOwnerId: ownerId,
      userId: 'user_1',
      displayName: 'User 1',
      role: 'owner',
      isAuthenticated: true,
    });
    const client = new TestCollabClient({
      wsUrl: `ws://127.0.0.1:${server.port}/ws/boards/${boardId}?ticket=${encodeURIComponent(valid.token)}`,
    });
    activeClients.push(client);
    await client.opened;
    const ready = await client.waitForControl('session_ready');
    expect(ready.boardId).toBe(boardId);
    expect(ready.role).toBe('owner');

    // Replay same ticket -> 401
    const replayRes = await fetch(
      `http://127.0.0.1:${server.port}/api/ws/boards/${boardId}?ticket=${encodeURIComponent(valid.token)}`,
    );
    expect(replayRes.status).toBe(401);
  });

  it('AC-01: syncs 3 BoardCollaborationStore peers with attribute merge, Awareness sanitization, and <50ms latency', async () => {
    const { connectClient } = setupTestEnv();

    const { client: c1 } = await connectClient({ userId: 'u1', displayName: 'Alice', role: 'owner' });
    const { client: c2 } = await connectClient({ userId: 'u2', displayName: 'Bob', role: 'editor' });
    const { client: c3 } = await connectClient({ userId: 'u3', displayName: 'Carol', role: 'editor' });

    // 1. Client 1 creates a rectangle and measures propagation latency to Clients 2 & 3
    const startMs = performance.now();
    c1.store.upsertShape(makeRect('rect-1', { x: 10, y: 20, fill: '#fef08a' }));

    await Promise.all([
      c2.waitFor(() => c2.store.getShapeById('rect-1')),
      c3.waitFor(() => c3.store.getShapeById('rect-1')),
    ]);
    const elapsedMs = performance.now() - startMs;
    expect(elapsedMs).toBeLessThan(50);

    // 2. Concurrent attribute-level edits: C1 moves x, C2 recolors fill -> all 3 converge with BOTH edits
    c1.store.updateShape('rect-1', { x: 420 });
    c2.store.updateShape('rect-1', { fill: '#93c5fd' });

    await Promise.all([
      c1.waitFor(() => {
        const s = c1.store.getShapeById('rect-1') as Extract<BoardShape, { type: 'rectangle' }> | undefined;
        return s && s.x === 420 && s.fill === '#93c5fd' ? s : null;
      }),
      c2.waitFor(() => {
        const s = c2.store.getShapeById('rect-1') as Extract<BoardShape, { type: 'rectangle' }> | undefined;
        return s && s.x === 420 && s.fill === '#93c5fd' ? s : null;
      }),
      c3.waitFor(() => {
        const s = c3.store.getShapeById('rect-1') as Extract<BoardShape, { type: 'rectangle' }> | undefined;
        return s && s.x === 420 && s.fill === '#93c5fd' ? s : null;
      }),
    ]);

    // 3. Awareness cursor sync + server-side identity/role sanitization (spoof attempt overwritten)
    c2.store.updateLocalPresence({
      userId: 'spoofed-victim',
      displayName: 'Fake Admin',
      role: 'owner',
      seatMode: 'editing',
      color: '#047857',
      actorType: 'human',
      cursor: { x: 250, y: 310 },
      selectedShapeIds: ['rect-1'],
      viewport: { x: 0, y: 0, scale: 1 },
    });
    c2.sendAwarenessUpdate();

    const remoteBob = await c1.waitFor(() =>
      c1.store.getRemotePresences().find((p) => p.cursor?.x === 250 && p.cursor?.y === 310),
    );
    // Server must enforce authoritative userId, displayName, and role!
    expect(remoteBob.userId).toBe('u2');
    expect(remoteBob.displayName).toBe('Bob');
    expect(remoteBob.role).toBe('editor');
    expect(remoteBob.seatMode).toBe('editing');

    // 4. When C2 disconnects, server automatically broadcasts Awareness removal
    await c2.close();
    await c1.waitFor(() =>
      c1.store.getRemotePresences().every((p) => p.userId !== 'u2') ? true : null,
    );
    expect(c1.store.getRemotePresences().some((p) => p.userId === 'u2')).toBe(false);
  });

  it('AC-07: lazily migrates legacy board snapshot once under concurrent joins, projects updates to boards.snapshot, and compacts updates', async () => {
    const legacyShapes: BoardShape[] = [
      {
        id: 'frame-1',
        type: 'frame',
        x: 0,
        y: 0,
        width: 500,
        height: 400,
        title: 'Sprint Plan',
        fill: '#f8fafc',
        stroke: '#cbd5e1',
      },
      makeRect('legacy-rect', { x: 40, y: 60, text: 'Legacy Card' }),
      {
        id: 'legacy-sticky',
        type: 'sticky',
        x: 260,
        y: 80,
        width: 200,
        height: 150,
        fill: '#fef08a',
        text: 'Old Note',
      },
    ];

    const { ownerId, boardId, persistenceRepo, roomManager, connectClient } = setupTestEnv({
      initialShapes: legacyShapes,
      compactionThreshold: 3,
      updateFlushDebounceMs: 0,
      projectionDebounceMs: 50,
    });

    // Before first room activation, no Yjs doc row exists yet.
    expect(persistenceRepo.getDocRow(ownerId, 'board', boardId)).toBeNull();

    // Two clients join concurrently to verify mutex-guarded single lazy migration.
    const [{ client: c1 }, { client: c2 }] = await Promise.all([
      connectClient({ userId: 'u1', role: 'owner' }),
      connectClient({ userId: 'u2', role: 'editor' }),
    ]);

    await Promise.all([
      c1.waitFor(() => (c1.store.getShapes().length === 3 ? true : null)),
      c2.waitFor(() => (c2.store.getShapes().length === 3 ? true : null)),
    ]);

    expect(persistenceRepo.getInitialInsertCount()).toBe(1);
    expect(persistenceRepo.getDocRow(ownerId, 'board', boardId)).not.toBeNull();
    expect(c1.store.getShapes().map((s) => s.id)).toEqual(['frame-1', 'legacy-rect', 'legacy-sticky']);
    expect(c2.store.getShapes().map((s) => s.id)).toEqual(['frame-1', 'legacy-rect', 'legacy-sticky']);

    // Emit 4 distinct updates (>= compactionThreshold: 3) -> triggers automatic compaction
    c1.store.updateShape('legacy-rect', { x: 111 });
    await c2.waitFor(() => {
      const r = c2.store.getShapeById('legacy-rect') as Extract<BoardShape, { type: 'rectangle' }> | undefined;
      return r?.x === 111 ? r : null;
    });
    c1.store.updateShape('legacy-rect', { y: 222 });
    c1.store.upsertShape(makeRect('new-rect-3', { x: 300, y: 300 }));
    c1.store.updateShape('new-rect-3', { fill: '#bbf7d0' });

    await c2.waitFor(() => {
      const r = c2.store.getShapeById('new-rect-3') as Extract<BoardShape, { type: 'rectangle' }> | undefined;
      return r?.fill === '#bbf7d0' ? r : null;
    });

    // Wait for flush & compaction + projection write-back to `boards.snapshot`
    await roomManager.flushAllRooms({ compact: true });

    expect(persistenceRepo.getCompactionCount()).toBeGreaterThanOrEqual(1);
    expect(persistenceRepo.getUpdatesForDoc(ownerId, 'board', boardId).length).toBe(0);

    const projectedBoard = persistenceRepo.getBoard(ownerId, boardId);
    expect(projectedBoard).not.toBeNull();
    expect(projectedBoard!.revision).toBeGreaterThan(1);
    const projectedSnapshot = projectedBoard!.snapshot as BoardSnapshot;
    expect(projectedSnapshot.shapes.map((s) => s.id)).toEqual([
      'frame-1',
      'legacy-rect',
      'legacy-sticky',
      'new-rect-3',
    ]);
    const projectedLegacyRect = projectedSnapshot.shapes.find(
      (s) => s.id === 'legacy-rect',
    ) as Extract<BoardShape, { type: 'rectangle' }>;
    expect(projectedLegacyRect.x).toBe(111);
    expect(projectedLegacyRect.y).toBe(222);
  });

  it('AC-02: lazily migrates legacy article once across concurrent tabs without duplicating content and projects edits back to articles.content', async () => {
    const legacyArticleContent = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Architecture Spec' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hello ' },
            { type: 'text', text: 'world', marks: [{ type: 'bold' }] },
          ],
        },
      ],
    };

    const { ownerId, persistenceRepo, roomManager, connectClient } = setupTestEnv({
      legacyArticles: [
        {
          articleId: 'art_1',
          title: 'Design Doc',
          content: legacyArticleContent,
        },
      ],
    });

    const { client: c1 } = await connectClient({ userId: 'u1', role: 'owner' });
    const { client: c2 } = await connectClient({ userId: 'u2', role: 'editor' });

    // Both tabs subscribe to the same legacy article concurrently!
    c1.sendControl({ type: 'subscribe_article', articleId: 'art_1' });
    c2.sendControl({ type: 'subscribe_article', articleId: 'art_1' });

    await Promise.all([
      c1.waitFor(() => {
        const d = c1.articleDocs.get('art_1');
        return d && d.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY).length === 2 ? d : null;
      }),
      c2.waitFor(() => {
        const d = c2.articleDocs.get('art_1');
        return d && d.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY).length === 2 ? d : null;
      }),
    ]);

    // Verify exact TipTap JSON with zero duplication!
    const json1 = yXmlFragmentToProsemirrorJSON(
      c1.articleDocs.get('art_1')!.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY),
    );
    const json2 = yXmlFragmentToProsemirrorJSON(
      c2.articleDocs.get('art_1')!.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY),
    );
    expect(json1.content.length).toBe(2);
    expect(json2.content.length).toBe(2);
    expect(json1).toEqual(json2);

    // Client 1 appends a third paragraph and sends 0x02 article sync update
    const doc1 = c1.articleDocs.get('art_1')!;
    const updates: Uint8Array[] = [];
    doc1.on('update', (u) => updates.push(u));
    doc1.transact(() => {
      const p = new Y.XmlElement('paragraph');
      const txt = new Y.XmlText();
      txt.insert(0, 'Collaborative line 3');
      p.insert(0, [txt]);
      doc1.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY).push([p]);
    });
    c1.sendArticleUpdate('art_1', updates[0]);

    // Client 2 receives the new paragraph in real time
    await c2.waitFor(() => {
      const d = c2.articleDocs.get('art_1');
      return d && d.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY).length === 3 ? d : null;
    });

    // Flush and verify legacy `articles.content` & `articles.html` updated
    await roomManager.flushAllRooms();
    const storedArticle = persistenceRepo.getArticle(ownerId, 'art_1');
    expect(storedArticle).not.toBeNull();
    expect(storedArticle!.html).toContain('Architecture Spec');
    expect(storedArticle!.html).toContain('<strong>world</strong>');
    expect(storedArticle!.html).toContain('Collaborative line 3');
  });

  it('AC-08: hard-blocks forged binary 0x00 board and 0x02 article write frames from viewer and commenter peers', async () => {
    const { ownerId, boardId, persistenceRepo, connectClient } = setupTestEnv({
      initialShapes: [makeRect('seed-1', { x: 50, y: 50 })],
      legacyArticles: [
        {
          articleId: 'art_sec',
          title: 'Protected Doc',
          content: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Original' }] }],
          },
        },
      ],
    });

    const { client: owner } = await connectClient({ userId: 'owner_1', role: 'owner' });
    const { client: viewer, ready: viewerReady } = await connectClient({
      userId: 'viewer_1',
      role: 'viewer',
      attachStore: false,
    });
    const { client: commenter, ready: commenterReady } = await connectClient({
      userId: 'commenter_1',
      role: 'commenter',
      attachStore: false,
    });

    expect(viewerReady.seatMode).toBe('readonly_role');
    expect(viewerReady.effectiveMode).toBe('view');
    expect(commenterReady.seatMode).toBe('readonly_role');
    expect(commenterReady.effectiveMode).toBe('comment');

    await owner.waitFor(() => owner.store.getShapeById('seed-1'));

    // Subscribe everyone to the article first
    owner.sendControl({ type: 'subscribe_article', articleId: 'art_sec' });
    viewer.sendControl({ type: 'subscribe_article', articleId: 'art_sec' });
    commenter.sendControl({ type: 'subscribe_article', articleId: 'art_sec' });
    await Promise.all([
      owner.waitFor(() => owner.articleDocs.get('art_sec')?.getXmlFragment('default').length === 1),
      viewer.waitFor(() => viewer.articleDocs.get('art_sec')?.getXmlFragment('default').length === 1),
      commenter.waitFor(() => commenter.articleDocs.get('art_sec')?.getXmlFragment('default').length === 1),
    ]);

    // Forge a malicious 0x00 Board Yjs Update from Viewer
    const forgedBoardDoc = new Y.Doc();
    Y.applyUpdate(forgedBoardDoc, Y.encodeStateAsUpdate(viewer.store.doc));
    const forgedUpdates: Uint8Array[] = [];
    forgedBoardDoc.on('update', (u) => forgedUpdates.push(u));
    const forgedStore = new BoardCollaborationStore({ doc: forgedBoardDoc });
    forgedStore.upsertShape(makeRect('evil-viewer-shape', { x: 999, y: 999 }));
    viewer.sendBoardUpdate(forgedUpdates[0]);

    const viewerBoardErr = await viewer.waitForControl('error', (e) => e.code === 'forbidden_write');
    expect(viewerBoardErr.code).toBe('forbidden_write');

    // Forge a malicious 0x00 Board Yjs Update from Commenter
    const forgedCommenterUpdates: Uint8Array[] = [];
    const commenterEvilDoc = new Y.Doc();
    commenterEvilDoc.on('update', (u) => forgedCommenterUpdates.push(u));
    const commenterEvilStore = new BoardCollaborationStore({ doc: commenterEvilDoc });
    commenterEvilStore.upsertShape(makeRect('evil-commenter-shape', { x: 888, y: 888 }));
    commenter.sendBoardUpdate(forgedCommenterUpdates[0]);

    const commenterBoardErr = await commenter.waitForControl('error', (e) => e.code === 'forbidden_write');
    expect(commenterBoardErr.code).toBe('forbidden_write');

    // Forge a malicious 0x02 Article Yjs Update from Viewer
    const evilArtDoc = new Y.Doc();
    Y.applyUpdate(evilArtDoc, Y.encodeStateAsUpdate(viewer.articleDocs.get('art_sec')!));
    const evilArtUpdates: Uint8Array[] = [];
    evilArtDoc.on('update', (u) => evilArtUpdates.push(u));
    evilArtDoc.transact(() => {
      const p = new Y.XmlElement('paragraph');
      const t = new Y.XmlText();
      t.insert(0, 'HACKED');
      p.insert(0, [t]);
      evilArtDoc.getXmlFragment('default').push([p]);
    });
    viewer.sendArticleUpdate('art_sec', evilArtUpdates[0]);

    await viewer.waitFor(() =>
      viewer.controlEvents.filter((e) => e.type === 'error' && e.code === 'forbidden_write').length >= 2
        ? true
        : null,
    );

    // Wait briefly and confirm neither Owner nor persisted updates received any forged mutation!
    await new Promise((r) => setTimeout(r, 40));
    expect(owner.store.getShapeById('evil-viewer-shape')).toBeUndefined();
    expect(owner.store.getShapeById('evil-commenter-shape')).toBeUndefined();
    expect(owner.store.getShapes().map((s) => s.id)).toEqual(['seed-1']);
    expect(owner.articleDocs.get('art_sec')!.getXmlFragment('default').length).toBe(1);
    expect(persistenceRepo.getUpdatesForDoc(ownerId, 'board', boardId).length).toBe(0);
    expect(persistenceRepo.getUpdatesForDoc(ownerId, 'article', 'art_sec').length).toBe(0);

    forgedStore.destroy();
    commenterEvilStore.destroy();
    evilArtDoc.destroy();
  });

  it('AC-10 & AC-11: enforces Free 3-editor cap with cross-tab deduplication, readonly_overflow degradation, seat claim promotion, and unlimited Premium seats', async () => {
    // ── Part A: Free Tier (maxConcurrentEditors = 3) ──
    const freeEnv = setupTestEnv({ isPremium: false });

    // User 1 opens 2 tabs -> occupies ONLY 1 edit seat!
    const { client: u1Tab1, ready: r1a } = await freeEnv.connectClient({ userId: 'u1', role: 'owner' });
    const { client: u1Tab2, ready: r1b } = await freeEnv.connectClient({ userId: 'u1', role: 'owner' });
    expect(r1a.seatMode).toBe('editing');
    expect(r1a.activeEditorCount).toBe(1);
    expect(r1b.seatMode).toBe('editing');
    expect(r1b.activeEditorCount).toBe(1);
    expect(r1b.maxConcurrentEditors).toBe(3);

    // User 2 & User 3 take seats 2 and 3
    const { client: u2, ready: r2 } = await freeEnv.connectClient({ userId: 'u2', role: 'editor' });
    const { ready: r3 } = await freeEnv.connectClient({ userId: 'u3', role: 'editor' });
    expect(r2.seatMode).toBe('editing');
    expect(r2.activeEditorCount).toBe(2);
    expect(r3.seatMode).toBe('editing');
    expect(r3.activeEditorCount).toBe(3);

    // User 4 (editor) joins -> NOT kicked! Gracefully degraded to readonly_overflow
    const { client: u4, ready: r4 } = await freeEnv.connectClient({
      userId: 'u4',
      role: 'editor',
      attachStore: false,
    });
    expect(r4.seatMode).toBe('readonly_overflow');
    expect(r4.effectiveMode).toBe('readonly_overflow');
    expect(r4.activeEditorCount).toBe(3);
    expect(r4.maxConcurrentEditors).toBe(3);
    expect(r4.canClaimSeat).toBe(false);

    const overflowNotice = await u4.waitForControl('seat_status_changed', (e) => e.reason === 'free_tier_limit');
    expect(overflowNotice.seatMode).toBe('readonly_overflow');
    expect(overflowNotice.canClaimSeat).toBe(false);

    // User 5 (viewer) enters freely without occupying any edit seat
    const { ready: r5 } = await freeEnv.connectClient({ userId: 'u5', role: 'viewer' });
    expect(r5.seatMode).toBe('readonly_role');
    expect(r5.activeEditorCount).toBe(3);

    // User 4's write is rejected while in readonly_overflow, yet User 4 receives live edits from User 2
    const overflowEvilDoc = new Y.Doc();
    const overflowUpdates: Uint8Array[] = [];
    overflowEvilDoc.on('update', (u) => overflowUpdates.push(u));
    const overflowStore = new BoardCollaborationStore({ doc: overflowEvilDoc });
    overflowStore.upsertShape(makeRect('blocked-overflow-rect'));
    u4.sendBoardUpdate(overflowUpdates[0]);

    const overflowErr = await u4.waitForControl('error', (e) => e.code === 'seat_readonly_overflow');
    expect(overflowErr.code).toBe('seat_readonly_overflow');
    overflowStore.destroy();

    u2.store.upsertShape(makeRect('live-from-u2', { x: 77, y: 88 }));
    await u4.waitFor(() => u4.store.getShapeById('live-from-u2'));
    expect(u2.store.getShapeById('blocked-overflow-rect')).toBeUndefined();

    // User 1 closes Tab 1 -> still holds seat via Tab 2, so NO seat_available yet
    await u1Tab1.close();
    await new Promise((r) => setTimeout(r, 30));
    expect(
      u4.controlEvents.some((e) => e.type === 'seat_status_changed' && e.reason === 'seat_available'),
    ).toBe(false);

    // User 1 closes Tab 2 -> seat freed! User 4 receives `seat_available` (canClaimSeat: true)
    await u1Tab2.close();
    const seatAvailable = await u4.waitForControl(
      'seat_status_changed',
      (e) => e.reason === 'seat_available' && e.canClaimSeat === true,
    );
    expect(seatAvailable.activeEditorCount).toBe(2);
    expect(seatAvailable.maxConcurrentEditors).toBe(3);

    // User 4 claims the open edit seat -> promoted to `editing` and can now write!
    u4.sendControl({ type: 'claim_edit_seat' });
    const claimed = await u4.waitForControl('seat_status_changed', (e) => e.reason === 'seat_claimed');
    expect(claimed.seatMode).toBe('editing');
    expect(claimed.effectiveMode).toBe('edit');
    expect(claimed.activeEditorCount).toBe(3);

    const promotedDoc = new Y.Doc();
    Y.applyUpdate(promotedDoc, Y.encodeStateAsUpdate(u4.store.doc));
    const promotedUpdates: Uint8Array[] = [];
    promotedDoc.on('update', (u) => promotedUpdates.push(u));
    const promotedStore = new BoardCollaborationStore({ doc: promotedDoc });
    promotedStore.upsertShape(makeRect('u4-after-claim', { x: 555, y: 666 }));
    u4.sendBoardUpdate(promotedUpdates[0]);

    await u2.waitFor(() => u2.store.getShapeById('u4-after-claim'));
    expect(u2.store.getShapeById('u4-after-claim')).toBeDefined();
    promotedStore.destroy();

    // ── Part B: Premium Tier (maxConcurrentEditors = null / unlimited) ──
    const premiumEnv = setupTestEnv({ ownerId: 'prem_owner', boardId: 'prem_board', isPremium: true });
    await premiumEnv.connectClient({ userId: 'p1', role: 'owner' });
    await premiumEnv.connectClient({ userId: 'p2', role: 'editor' });
    await premiumEnv.connectClient({ userId: 'p3', role: 'editor' });
    const { client: p4, ready: p4Ready } = await premiumEnv.connectClient({ userId: 'p4', role: 'editor' });

    expect(p4Ready.isPremium).toBe(true);
    expect(p4Ready.seatMode).toBe('editing');
    expect(p4Ready.maxConcurrentEditors).toBeNull();
    expect(p4Ready.activeEditorCount).toBe(4);
    expect(p4.controlEvents.some((e) => e.type === 'seat_status_changed' && e.reason === 'free_tier_limit')).toBe(
      false,
    );
  });

  it('AC-09: enforces real-time permission downgrade (releasing edit seat) and 4403 revocation for removed member & reset share link', async () => {
    const ownerId = 'owner_rbac';
    const boardId = 'board_rbac';
    const now = new Date('2026-12-01T00:00:00.000Z');
    const snapshot = makeSnapshot(boardId, []);

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [
        {
          userId: ownerId,
          workspaceId: 'default',
          projectId: 'default',
          boardId,
          name: 'RBAC Board',
          revision: 1,
          snapshot,
          publicShareId: null,
          sharedAt: null,
          shareIncludesArticles: false,
          allowPublicComments: false,
          createdAt: now,
          updatedAt: now,
        } satisfies BoardAccessBoardRecord,
      ],
      premiumOwners: [ownerId],
    });
    const accessService = createBoardAccessService(accessRepo, { now: () => now });

    const ownerScope = makeAuthScope(ownerId, { name: 'Owner' });
    const collabRoutes = createCollaborationRoutes({
      accessService,
      authenticate: async () => ({ ok: true, scope: ownerScope }),
      now: () => now,
    });

    // Invite two explicit editors & enable an editor share link via real HTTP routes
    const inviteRes1 = await collabRoutes.request(`/boards/${boardId}/collaborators`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ email: 'ed1@example.com', memberUserId: 'ed1', role: 'editor' }),
    });
    const { collaborator: member1 } = (await inviteRes1.json()) as { collaborator: { memberId: string } };

    const inviteRes2 = await collabRoutes.request(`/boards/${boardId}/collaborators`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ email: 'ed2@example.com', memberUserId: 'ed2', role: 'editor' }),
    });
    const { collaborator: member2 } = (await inviteRes2.json()) as { collaborator: { memberId: string } };

    const linkRes = await collabRoutes.request(`/boards/${boardId}/share-links`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ role: 'editor', enabled: true }),
    });
    const { shareLink } = (await linkRes.json()) as { shareLink: { linkId: string } };

    // Use Free seat cap on the room to verify downgrade also releases seat to an overflow peer!
    const { connectClient } = setupTestEnv({ ownerId, boardId, isPremium: false });

    const { client: ownerWs } = await connectClient({ userId: ownerId, role: 'owner' });
    const { client: ed1Ws } = await connectClient({ userId: 'ed1', role: 'editor', attachStore: false });
    const { client: ed2Ws } = await connectClient({ userId: 'ed2', role: 'editor' });
    const { client: linkGuestWs, ready: linkGuestReady } = await connectClient({
      userId: 'link_user',
      role: 'editor',
      shareLinkId: shareLink.linkId,
      via: 'share_link',
    });
    expect(linkGuestReady.seatMode).toBe('readonly_overflow');

    // 1. Owner downgrades ed1 from editor -> viewer via HTTP PATCH
    const patchRes = await collabRoutes.request(`/boards/${boardId}/collaborators/${member1.memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ role: 'viewer' }),
    });
    expect(patchRes.status).toBe(200);

    const permEvent = await ed1Ws.waitForControl('permission_changed');
    expect(permEvent.role).toBe('viewer');
    expect(permEvent.seatMode).toBe('readonly_role');
    expect(permEvent.effectiveMode).toBe('view');

    // Downgrade freed an edit seat -> linkGuestWs (in overflow) immediately gets seat_available!
    const seatAvail = await linkGuestWs.waitForControl(
      'seat_status_changed',
      (e) => e.reason === 'seat_available' && e.canClaimSeat === true,
    );
    expect(seatAvail.activeEditorCount).toBe(2);

    // Subsequent write from downgraded ed1 is rejected by server
    const ed1Doc = new Y.Doc();
    const ed1Updates: Uint8Array[] = [];
    ed1Doc.on('update', (u) => ed1Updates.push(u));
    const ed1Store = new BoardCollaborationStore({ doc: ed1Doc });
    ed1Store.upsertShape(makeRect('after-downgrade'));
    ed1Ws.sendBoardUpdate(ed1Updates[0]);
    const writeErr = await ed1Ws.waitForControl('error', (e) => e.code === 'forbidden_write');
    expect(writeErr.code).toBe('forbidden_write');
    ed1Store.destroy();

    // 2. Owner removes ed2 -> ed2 immediately receives `access_revoked` and closes with 4403
    const delRes = await collabRoutes.request(`/boards/${boardId}/collaborators/${member2.memberId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner' },
    });
    expect(delRes.status).toBe(200);

    const ed2Revoked = await ed2Ws.waitForControl('access_revoked');
    expect(ed2Revoked.reason).toBe('member_removed');
    const ed2Close = await ed2Ws.closed;
    expect(ed2Close.code).toBe(WS_CLOSE_CODES.ACCESS_REVOKED);

    // 3. Owner resets the editor share link -> linkGuestWs receives `access_revoked` and closes with 4403
    const resetRes = await collabRoutes.request(`/boards/${boardId}/share-links/editor/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({}),
    });
    expect(resetRes.status).toBe(200);

    const linkRevoked = await linkGuestWs.waitForControl('access_revoked');
    expect(linkRevoked.reason).toBe('link_reset');
    const linkClose = await linkGuestWs.closed;
    expect(linkClose.code).toBe(WS_CLOSE_CODES.ACCESS_REVOKED);

    // Owner remains unaffected and connected
    expect(ownerWs.closeEvent).toBeNull();
  });

  it('AC-03: pushes real-time 0x03 comment_event frames to all room peers on comment create, update, and delete', async () => {
    const ownerId = 'owner_cmt';
    const boardId = 'board_cmt';
    const { roomManager, connectClient } = setupTestEnv({ ownerId, boardId });

    const commentRepo = createInMemoryBoardCommentRepository([{ userId: ownerId, boardId }]);
    const commentService = createBoardCommentService(commentRepo);
    const ownerScope = makeAuthScope(ownerId, { name: 'Alice' });

    const commentsRoutes = createBoardCommentsRoutes({
      service: commentService,
      authenticate: async () => ({ ok: true, scope: ownerScope }),
      onCommentEvent: (targetOwnerId, targetBoardId, payload) => {
        roomManager.broadcastCommentEvent(targetOwnerId, targetBoardId, payload);
      },
    });

    const { client: c1 } = await connectClient({ userId: ownerId, role: 'owner' });
    const { client: c2 } = await connectClient({ userId: 'commenter_2', role: 'commenter' });

    // 1. Create comment via HTTP POST
    const createRes = await commentsRoutes.request(`/boards/${boardId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ x: 120, y: 240, body: 'Looks great!' }),
    });
    expect(createRes.status).toBe(200);
    const { comment } = (await createRes.json()) as { comment: { commentId: string } };

    const [createdEv1, createdEv2] = await Promise.all([
      c1.waitForControl('comment_event', (e) => e.action === 'created'),
      c2.waitForControl('comment_event', (e) => e.action === 'created'),
    ]);
    expect(createdEv1.commentId).toBe(comment.commentId);
    expect(createdEv2.commentId).toBe(comment.commentId);
    expect(createdEv2.comment?.body).toBe('Looks great!');

    // 2. Update comment (reaction + resolve) via HTTP PATCH
    const updateRes = await commentsRoutes.request(`/boards/${boardId}/comments/${comment.commentId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ reaction: '👍', resolved: true }),
    });
    expect(updateRes.status).toBe(200);

    const updatedEv = await c2.waitForControl('comment_event', (e) => e.action === 'updated');
    expect(updatedEv.commentId).toBe(comment.commentId);
    expect(updatedEv.comment?.reaction).toBe('👍');
    expect(updatedEv.comment?.resolvedAt).toBeTruthy();

    // 3. Delete comment via HTTP DELETE
    const deleteRes = await commentsRoutes.request(`/boards/${boardId}/comments/${comment.commentId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner' },
    });
    expect(deleteRes.status).toBe(200);

    const deletedEv = await c2.waitForControl('comment_event', (e) => e.action === 'deleted');
    expect(deletedEv.commentId).toBe(comment.commentId);
  });

  it('syncs Version Restore / external server snapshots into active rooms without being overwritten by debounced projection', async () => {
    const { ownerId, boardId, persistenceRepo, roomManager, connectClient } = setupTestEnv({
      initialShapes: [makeRect('v1-rect', { x: 10, y: 10 })],
      projectionDebounceMs: 40,
    });

    const { client: c1 } = await connectClient({ userId: 'u1', role: 'owner' });
    const { client: c2 } = await connectClient({ userId: 'u2', role: 'editor' });

    await c1.waitFor(() => c1.store.getShapeById('v1-rect'));
    c1.store.upsertShape(makeRect('v2-temp-shape', { x: 500, y: 500 }));
    await c2.waitFor(() => c2.store.getShapeById('v2-temp-shape'));

    // Simulate Version Restore back to v1 (removing v2-temp-shape and restoring v1-rect)
    const restoredSnapshot = makeSnapshot(boardId, [
      makeRect('v1-rect', { x: 10, y: 10, fill: '#fde68a' }),
    ], 'Restored Board');

    const syncedActive = await roomManager.applyServerSnapshotToRoom(ownerId, boardId, restoredSnapshot, {
      actorUserId: 'u1',
    });
    expect(syncedActive).toBe(true);

    // Both connected clients immediately converge to restored snapshot
    await Promise.all([
      c1.waitFor(() => {
        const shapes = c1.store.getShapes();
        return shapes.length === 1 && shapes[0].id === 'v1-rect' && (shapes[0] as { fill?: string }).fill === '#fde68a'
          ? shapes
          : null;
      }),
      c2.waitFor(() => {
        const shapes = c2.store.getShapes();
        return shapes.length === 1 && shapes[0].id === 'v1-rect' && (shapes[0] as { fill?: string }).fill === '#fde68a'
          ? shapes
          : null;
      }),
    ]);

    // Flush projections and verify DB keeps restored snapshot (never overwritten by stale v2 state!)
    await roomManager.flushAllRooms({ compact: true });
    const boardRow = persistenceRepo.getBoard(ownerId, boardId);
    const dbSnap = boardRow!.snapshot as BoardSnapshot;
    expect(dbSnap.shapes.map((s) => s.id)).toEqual(['v1-rect']);
    expect((dbSnap.shapes[0] as { fill?: string }).fill).toBe('#fde68a');
  });

  it('handles 0x03 ping/pong heartbeat, reaps timed-out peers with 4008, and notifies overflow peers of freed seat', async () => {
    let fakeNow = 1_000_000;
    const persistenceRepo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'owner_hb',
          workspaceId: 'default',
          projectId: 'default',
          boardId: 'board_hb',
          name: 'Heartbeat Board',
          revision: 1,
          snapshot: makeSnapshot('board_hb', []),
          updatedAt: new Date(fakeNow),
        },
      ],
    });
    const persistence = createYjsPersistenceService({ repo: persistenceRepo });
    const ticketStore = createWsTicketStore({ secret: 'hb-test-secret-key-123456' });
    const roomManager = createCollaborationRoomManager({
      persistence,
      heartbeatIntervalMs: 1_000,
      heartbeatTimeoutMs: 5_000,
      getEntitlements: async () => buildCollaborationEntitlements(false),
      now: () => fakeNow,
    });
    activeManagers.push(roomManager);

    const server = createCollabBunServer({
      port: 0,
      hostname: '127.0.0.1',
      fetchApp: () => new Response('ok'),
      roomManager,
      consumeTicket: (token, opts) => ticketStore.consumeTicket(token, opts),
      isAllowedOrigin: (origin) => !origin || origin === 'https://app.cattenbox.com',
      startHeartbeat: false,
    });
    activeServers.push(server);

    // Disallowed Origin is blocked with HTTP 403 before upgrade
    const badOriginRes = await fetch(
      `http://127.0.0.1:${server.port}/api/ws/boards/board_hb?ticket=wst_any`,
      { headers: { Origin: 'https://evil.example.com' } },
    );
    expect(badOriginRes.status).toBe(403);

    const connect = async (userId: string, role: BoardRole) => {
      const issued = ticketStore.issueTicket({
        boardId: 'board_hb',
        boardOwnerId: 'owner_hb',
        userId,
        displayName: userId,
        role,
        isAuthenticated: true,
      });
      const client = new TestCollabClient({
        wsUrl: `ws://127.0.0.1:${server.port}/api/ws/boards/board_hb?ticket=${encodeURIComponent(issued.token)}`,
        role,
      });
      activeClients.push(client);
      await client.opened;
      await client.waitForControl('session_ready');
      return client;
    };

    const c1 = await connect('hb_u1', 'owner');
    const c2 = await connect('hb_u2', 'editor');
    const c3 = await connect('hb_u3', 'editor');
    const c4 = await connect('hb_u4', 'editor');

    // Advance time 4s: c2, c3, c4 ping (keeping alive); c1 stays silent
    fakeNow += 4_000;
    c2.sendControl({ type: 'ping', ts: fakeNow });
    c3.sendControl({ type: 'ping', ts: fakeNow });
    c4.sendControl({ type: 'ping', ts: fakeNow });
    const pong2 = await c2.waitForControl('pong');
    expect(pong2.ts).toBe(fakeNow);

    // Advance time 2s more (6s since c1 last activity > 5s timeout; only 2s for c2/c3/c4)
    fakeNow += 2_000;
    roomManager.sweepHeartbeats();

    const c1Close = await c1.closed;
    expect(c1Close.code).toBe(WS_CLOSE_CODES.HEARTBEAT_TIMEOUT);

    // Overflow user c4 immediately receives seat_available!
    const seatAvail = await c4.waitForControl(
      'seat_status_changed',
      (e) => e.reason === 'seat_available' && e.canClaimSeat === true,
    );
    expect(seatAvail.activeEditorCount).toBe(2);
  });

  it('reloads compacted state cleanly after last peer disconnects and room unloads without re-running legacy migration', async () => {
    const ownerId = 'owner_reload';
    const boardId = 'board_reload';
    const now = new Date('2026-12-01T00:00:00.000Z');
    const persistenceRepo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: ownerId,
          workspaceId: 'default',
          projectId: 'default',
          boardId,
          name: 'Reloadable Board',
          revision: 1,
          snapshot: makeSnapshot(boardId, [makeRect('initial-rect', { x: 20, y: 30 })]),
          updatedAt: now,
        },
      ],
    });
    const persistence = createYjsPersistenceService({
      repo: persistenceRepo,
      updateFlushDebounceMs: 0,
      projectionDebounceMs: 5000, // Long debounce proves disconnect triggers immediate flush!
    });
    const ticketStore = createWsTicketStore({ secret: 'reload-test-secret-12345' });
    const roomManager = createCollaborationRoomManager({
      persistence,
      idleUnloadMs: 0, // Immediately unload & compact when last peer leaves
      getEntitlements: async () => buildCollaborationEntitlements(false),
    });
    activeManagers.push(roomManager);

    const server = createCollabBunServer({
      port: 0,
      hostname: '127.0.0.1',
      fetchApp: () => new Response('ok'),
      roomManager,
      consumeTicket: (token, opts) => ticketStore.consumeTicket(token, opts),
      startHeartbeat: false,
    });
    activeServers.push(server);

    const connect = async (userId: string) => {
      const issued = ticketStore.issueTicket({
        boardId,
        boardOwnerId: ownerId,
        userId,
        displayName: userId,
        role: 'owner',
        isAuthenticated: true,
      });
      const client = new TestCollabClient({
        wsUrl: `ws://127.0.0.1:${server.port}/api/ws/boards/${boardId}?ticket=${encodeURIComponent(issued.token)}`,
        role: 'owner',
      });
      activeClients.push(client);
      await client.opened;
      await client.waitForControl('session_ready');
      return client;
    };

    const session1 = await connect('u1');
    await session1.waitFor(() => session1.store.getShapeById('initial-rect'));
    session1.store.upsertShape(makeRect('persisted-rect', { x: 400, y: 500, fill: '#fca5a5' }));

    // Give server a brief moment to ingest the frame before closing socket
    await new Promise((r) => setTimeout(r, 20));
    await session1.close();

    // Wait for immediate disconnect flush & idle room unload + compaction
    await new Promise((r) => setTimeout(r, 40));
    expect(roomManager.hasActiveRoom(ownerId, boardId)).toBe(false);
    expect(persistenceRepo.getInitialInsertCount()).toBe(1);
    expect(persistenceRepo.getCompactionCount()).toBeGreaterThanOrEqual(1);
    expect(persistenceRepo.getUpdatesForDoc(ownerId, 'board', boardId).length).toBe(0);

    // Legacy `boards.snapshot` was immediately projected on disconnect despite 5000ms debounce!
    const projected = persistenceRepo.getBoard(ownerId, boardId)!.snapshot as BoardSnapshot;
    expect(projected.shapes.map((s) => s.id)).toEqual(['initial-rect', 'persisted-rect']);

    // Reconnect in a fresh room -> loads from `board_yjs_docs` with zero extra initial migrations
    const session2 = await connect('u1');
    await session2.waitFor(() => session2.store.getShapeById('persisted-rect'));
    expect(persistenceRepo.getInitialInsertCount()).toBe(1);
    expect(session2.store.getShapes().map((s) => s.id)).toEqual(['initial-rect', 'persisted-rect']);
  });
});
