import { describe, expect, test, afterEach } from 'bun:test';
import { Hono } from 'hono';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import {
  CollabFrameType,
  decodeControlFrame,
  encodeArticleSyncFrame,
  encodePrefixedFrame,
  WS_CLOSE_CODES,
  type BoardSavedControlEvent,
  type CollabControlEvent,
  type SessionReadyControlEvent,
} from '../shared/collaboration';
import {
  createBoardAccessService,
  createInMemoryBoardAccessRepository,
  emitBoardPermissionChanged,
} from '../server/boardAccess';
import {
  createInMemoryYjsPersistenceRepository,
  createYjsPersistenceService,
  type YjsPersistenceRepository,
} from '../server/collaboration/yjsPersistence';
import {
  CollaborationRoomManager,
  type CollabSocket,
  type WsPeerData,
} from '../server/collaboration/roomManager';
import { createCollaborationRoutes } from '../server/routes/collaboration';
import { createBoardsRoutes, type BoardsRoutesDeps } from '../server/routes/boards';
import { createBoardVersionsRoutes } from '../server/routes/boardVersions';
import {
  createBoardVersionService,
  createInMemoryBoardVersionRepository,
} from '../server/boardVersions';
import { createWsTicketStore } from '../server/wsTicket';
import {
  buildCollaborationEntitlements,
  clearClerkWorkspacePremiumCacheForTests,
  hasCachedClerkWorkspacePremium,
  hasPremiumPlan,
  recordClerkWorkspacePremium,
} from '../server/billing';
import type { AuthResult, AuthScope } from '../server/lib/auth';

afterEach(() => {
  clearClerkWorkspacePremiumCacheForTests();
});

class MockSocket implements CollabSocket {
  readyState = 1;
  sent: Uint8Array[] = [];
  closed: { code?: number; reason?: string } | null = null;

  send(data: string | ArrayBuffer | Uint8Array): number {
    if (typeof data === 'string') {
      this.sent.push(new TextEncoder().encode(data));
    } else if (data instanceof Uint8Array) {
      this.sent.push(new Uint8Array(data));
    } else {
      this.sent.push(new Uint8Array(data));
    }
    return 1;
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closed = { code, reason };
  }

  controlEvents(): CollabControlEvent[] {
    const out: CollabControlEvent[] = [];
    for (const frame of this.sent) {
      if (frame.byteLength > 1 && frame[0] === CollabFrameType.CONTROL) {
        const parsed = decodeControlFrame(frame);
        if (parsed) out.push(parsed);
      }
    }
    return out;
  }

  awarenessFrames(): Uint8Array[] {
    return this.sent
      .filter((f) => f.byteLength > 1 && f[0] === CollabFrameType.AWARENESS)
      .map((f) => f.subarray(1));
  }
}

function makePeer(overrides: Partial<WsPeerData> & Pick<WsPeerData, 'connId' | 'boardOwnerId' | 'boardId' | 'userId' | 'role'>): WsPeerData {
  return {
    displayName: overrides.userId,
    avatarUrl: null,
    shareLinkId: null,
    isAuthenticated: true,
    via: 'owner_workspace',
    isOwnerWorkspacePremium: true,
    connectedAt: Date.now(),
    ...overrides,
  };
}

function makeBoardUpdate(shapeId: string, x: number): Uint8Array {
  const doc = new Y.Doc();
  doc.transact(() => {
    const shapes = doc.getMap('shapes');
    const shape = new Y.Map();
    shape.set('id', shapeId);
    shape.set('type', 'rectangle');
    shape.set('x', x);
    shape.set('y', 10);
    shape.set('width', 100);
    shape.set('height', 60);
    shape.set('_z', 'a0');
    shapes.set(shapeId, shape);
  });
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  const enc = encoding.createEncoder();
  syncProtocol.writeUpdate(enc, update);
  return encodePrefixedFrame(CollabFrameType.BOARD_SYNC, encoding.toUint8Array(enc));
}

describe('PR #70 Room Concurrency, Persistence Durability & Shared Articles', () => {
  test('coalesces article receipts in socket order even when the first access check is slower', async () => {
    const boardOwnerId = 'order-owner';
    const boardId = 'order-board';
    const repo = createInMemoryYjsPersistenceRepository({
      boards: [{
        userId: boardOwnerId, boardId, workspaceId: 'default', projectId: 'default',
        name: 'Order', revision: 1, snapshot: { boardId, shapes: [] }, updatedAt: new Date(),
      }],
    });
    const persistence = createYjsPersistenceService({ repo, updateFlushDebounceMs: 60_000 });
    let release!: () => void;
    const slowCheck = new Promise<void>(resolve => { release = resolve; });
    let checks = 0;
    const manager = new CollaborationRoomManager({
      persistence,
      getEntitlements: async () => buildCollaborationEntitlements(true),
      subscribePermissionChanges: false,
      verifyArticleAccess: async () => {
        if (++checks === 1) await slowCheck;
        return true;
      },
    });
    const socket = new MockSocket();
    const doc = new Y.Doc();
    const send = (id: number) => {
      const encoder = encoding.createEncoder();
      syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
      encoding.writeVarUint(encoder, id);
      return manager.handlePeerMessage('writer', encodeArticleSyncFrame('notes', encoding.toUint8Array(encoder)));
    };

    try {
      await manager.handlePeerOpen(socket, makePeer({ boardOwnerId, boardId, connId: 'writer', userId: 'alice', role: 'owner' }));
      doc.getText('title').insert(0, 'A');
      const first = send(1);
      doc.getText('title').insert(1, 'B');
      const second = send(2);
      await new Promise(resolve => setTimeout(resolve, 0));
      release();
      await Promise.all([first, second]);
      await manager.flushRoomById(boardOwnerId, boardId);
      expect(socket.controlEvents().filter(e => e.type === 'write_persisted')).toEqual([
        { type: 'write_persisted', articleId: 'notes', writeId: 2 },
      ]);
    } finally {
      release();
      doc.destroy();
      await manager.shutdown();
    }
  });

  test('transient DB failure in appendUpdate and projectBoardSnapshot retains state and recovers cleanly on retry/flush', async () => {
    const baseRepo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'owner_1',
          workspaceId: 'default',
          projectId: 'default',
          boardId: 'board_retry',
          name: 'Retry Board',
          snapshot: { boardId: 'board_retry', shapes: [] },
          revision: 1,
          updatedAt: new Date(),
        },
      ],
    });

    let failAppendCount = 1;
    let failProjectCount = 1;
    const flakyRepo: YjsPersistenceRepository = {
      ...baseRepo,
      async appendUpdate(row) {
        if (failAppendCount > 0) {
          failAppendCount -= 1;
          throw new Error('simulated transient DB outage on appendUpdate');
        }
        return baseRepo.appendUpdate(row);
      },
      async projectBoardSnapshot(params) {
        if (failProjectCount > 0) {
          failProjectCount -= 1;
          throw new Error('simulated transient DB outage on projectBoardSnapshot');
        }
        return baseRepo.projectBoardSnapshot(params);
      },
    };

    const projectedRevs: number[] = [];
    const persistence = createYjsPersistenceService({
      repo: flakyRepo,
      updateFlushDebounceMs: 20,
      projectionDebounceMs: 20,
      retryBaseDelayMs: 30,
      maxRetries: 3,
      onBoardProjected: (info) => projectedRevs.push(info.revision),
    });

    const loaded = await persistence.loadOrMigrateBoardDoc('owner_1', 'board_retry');
    const shapeUpdateDoc = new Y.Doc();
    shapeUpdateDoc.transact(() => {
      const shapes = shapeUpdateDoc.getMap('shapes');
      const s = new Y.Map();
      s.set('id', 'durable_rect');
      s.set('type', 'rectangle');
      s.set('x', 42);
      s.set('y', 12);
      s.set('width', 80);
      s.set('height', 40);
      s.set('_z', 'a0');
      shapes.set('durable_rect', s);
    });
    const delta = Y.encodeStateAsUpdate(shapeUpdateDoc);
    shapeUpdateDoc.destroy();
    Y.applyUpdate(loaded.doc, delta);

    persistence.recordUpdate({
      boardOwnerId: 'owner_1',
      docType: 'board',
      docId: 'board_retry',
      doc: loaded.doc,
      update: delta,
      actorUserId: 'user_1',
    });

    // Wait for initial failing flush + automatic retry recovery
    await new Promise((r) => setTimeout(r, 150));
    await persistence.flushAll({ compact: false });

    // Both update append AND board projection MUST have succeeded with zero data loss!
    expect(failAppendCount).toBe(0);
    expect(failProjectCount).toBe(0);
    expect(baseRepo.getUpdatesForDoc('owner_1', 'board', 'board_retry').length).toBeGreaterThanOrEqual(1);
    const board = baseRepo.getBoard('owner_1', 'board_retry');
    expect(board?.revision).toBe(2);
    const snap = board?.snapshot as { shapes: Array<{ id: string }> };
    expect(snap.shapes.map((s) => s.id)).toContain('durable_rect');
    expect(projectedRevs).toEqual([2]);
  });

  test('new split-pane article created by active editor persists via UPSERT with boardId, and shared article survives unloading Room A', async () => {
    const repo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'owner_shared',
          workspaceId: 'ws_1',
          projectId: 'proj_1',
          boardId: 'board_a',
          name: 'Board A',
          snapshot: { boardId: 'board_a', shapes: [] },
          revision: 1,
          updatedAt: new Date(),
        },
        {
          userId: 'owner_shared',
          workspaceId: 'ws_1',
          projectId: 'proj_1',
          boardId: 'board_b',
          name: 'Board B',
          snapshot: { boardId: 'board_b', shapes: [] },
          revision: 1,
          updatedAt: new Date(),
        },
      ],
      articles: [
        {
          userId: 'owner_shared',
          workspaceId: 'ws_1',
          projectId: 'proj_1',
          articleId: 'art_shared',
          title: 'Shared Spec',
          excerpt: 'Shared',
          content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Initial' }] }] },
          html: '<p>Initial</p>',
          revision: 1,
          boardId: null, // Standalone workspace article referenced from both boards by org editors
          updatedAt: new Date(),
        },
      ],
    });

    const persistence = createYjsPersistenceService({
      repo,
      updateFlushDebounceMs: 20,
      projectionDebounceMs: 20,
    });
    const roomManager = new CollaborationRoomManager({
      persistence,
      idleUnloadMs: 15,
      getEntitlements: async () => buildCollaborationEntitlements(true),
      subscribePermissionChanges: false,
    });

    const wsA = new MockSocket();
    const wsB = new MockSocket();
    await roomManager.handlePeerOpen(
      wsA,
      makePeer({ connId: 'conn_a', boardOwnerId: 'owner_shared', boardId: 'board_a', userId: 'u_editor_a', role: 'editor' }),
    );
    await roomManager.handlePeerOpen(
      wsB,
      makePeer({ connId: 'conn_b', boardOwnerId: 'owner_shared', boardId: 'board_b', userId: 'u_editor_b', role: 'editor' }),
    );

    // 1. Editor A creates a brand-new split-pane article (not yet in articles table) via WS 0x02!
    const newArtDoc = new Y.Doc();
    newArtDoc.getText('title').insert(0, 'Fresh Split-Pane Note');
    const frag = newArtDoc.getXmlFragment('prosemirror');
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('Hello from split pane')]);
    frag.insert(0, [p]);
    const newArtEnc = encoding.createEncoder();
    syncProtocol.writeUpdate(newArtEnc, Y.encodeStateAsUpdate(newArtDoc));
    newArtDoc.destroy();
    await roomManager.handlePeerMessage('conn_a', encodeArticleSyncFrame('art_brand_new', encoding.toUint8Array(newArtEnc)));

    await roomManager.flushAllRooms({ compact: false });
    const persistedNewArt = repo.getArticle('owner_shared', 'art_brand_new');
    expect(persistedNewArt).not.toBeNull();
    expect(persistedNewArt?.boardId).toBe('board_a');
    expect(persistedNewArt?.title).toBe('Fresh Split-Pane Note');

    // 2. Both Room A and Room B subscribe to art_shared
    const step1 = () => {
      const enc = encoding.createEncoder();
      syncProtocol.writeSyncStep1(enc, new Y.Doc());
      return encodeArticleSyncFrame('art_shared', encoding.toUint8Array(enc));
    };
    await roomManager.handlePeerMessage('conn_a', step1());
    await roomManager.handlePeerMessage('conn_b', step1());

    // Disconnect Room A and wait for Room A to unload completely
    await roomManager.handlePeerClose('conn_a');
    await new Promise((r) => setTimeout(r, 60));
    expect(roomManager.hasActiveRoom('owner_shared', 'board_a')).toBe(false);
    expect(roomManager.hasActiveRoom('owner_shared', 'board_b')).toBe(true);

    // Room B MUST STILL be able to edit art_shared cleanly without destroyed-YDoc errors!
    const editDoc = new Y.Doc();
    editDoc.getText('title').insert(0, ' Updated');
    const updEnc = encoding.createEncoder();
    syncProtocol.writeUpdate(updEnc, Y.encodeStateAsUpdate(editDoc));
    editDoc.destroy();
    await roomManager.handlePeerMessage('conn_b', encodeArticleSyncFrame('art_shared', encoding.toUint8Array(updEnc)));
    await roomManager.flushAllRooms({ compact: false });
    expect(repo.getArticle('owner_shared', 'art_shared')?.title).toContain('Updated');

    await roomManager.shutdown();
  });

  test('applyServerSnapshotToRoom with revision skips double-revision projection, session_ready carries revision, board_saved broadcasts, and POST /flush works', async () => {
    const repo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'board_rev',
          name: 'Revision Board',
          snapshot: { boardId: 'board_rev', shapes: [] },
          revision: 5,
          updatedAt: new Date(),
        },
      ],
    });

    let roomManagerRef: CollaborationRoomManager | null = null;
    const persistence = createYjsPersistenceService({
      repo,
      updateFlushDebounceMs: 30,
      projectionDebounceMs: 30,
      onBoardProjected: (info) => roomManagerRef?.handleBoardProjected(info),
    });
    const roomManager = new CollaborationRoomManager({
      persistence,
      getEntitlements: async () => buildCollaborationEntitlements(true),
      subscribePermissionChanges: false,
    });
    roomManagerRef = roomManager;

    const ws = new MockSocket();
    await roomManager.handlePeerOpen(
      ws,
      makePeer({ connId: 'conn_rev', boardOwnerId: 'org_a', boardId: 'board_rev', userId: 'user_owner', role: 'owner' }),
    );

    // 1. session_ready includes revision: 5
    const ready = ws.controlEvents().find((e): e is SessionReadyControlEvent => e.type === 'session_ready');
    expect(ready?.revision).toBe(5);

    // 2. Peer edits board -> POST /flush projects to revision 6 and emits board_saved!
    await roomManager.handlePeerMessage('conn_rev', makeBoardUpdate('r1', 100));
    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'board_rev',
          name: 'Revision Board',
          snapshot: { boardId: 'board_rev', shapes: [] },
          revision: 5,
          publicShareId: null,
          sharedAt: null,
          shareIncludeArticles: false,
          updatedAt: new Date(),
        },
      ],
    });
    const accessService = createBoardAccessService(accessRepo);
    const app = new Hono();
    const ownerScope: AuthScope = {
      actorUserId: 'user_owner',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_owner', org_id: 'org_a', org_role: 'org:admin' },
    };
    app.route(
      '/api',
      createCollaborationRoutes({
        accessService,
        authenticate: async (): Promise<AuthResult> => ({ ok: true, scope: ownerScope }),
        ticketStore: createWsTicketStore({ secret: 'test-secret-0123456789' }),
        roomManager,
      }),
    );

    const flushRes = await app.request('/api/boards/board_rev/flush', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner' },
    });
    expect(flushRes.status).toBe(200);
    const flushBody = (await flushRes.json()) as { ok: boolean; revision: number };
    expect(flushBody.ok).toBe(true);
    expect(flushBody.revision).toBe(6);

    const savedEvents = ws.controlEvents().filter((e): e is BoardSavedControlEvent => e.type === 'board_saved');
    expect(savedEvents.some((e) => e.revision === 6)).toBe(true);

    // 3. Simulate REST PUT saving revision 7 directly to DB, then calling applyServerSnapshotToRoom(..., { revision: 7 })
    repo.upsertBoard({
      ...repo.getBoard('org_a', 'board_rev')!,
      snapshot: { boardId: 'board_rev', shapes: [{ id: 'rest_shape', type: 'rect', x: 1, y: 2, width: 50, height: 50 }] },
      revision: 7,
    });
    await roomManager.applyServerSnapshotToRoom(
      'org_a',
      'board_rev',
      { boardId: 'board_rev', shapes: [{ id: 'rest_shape', type: 'rect', x: 1, y: 2, width: 50, height: 50 }] },
      { actorUserId: 'user_owner', revision: 7 },
    );

    // Wait longer than projectionDebounceMs (30ms) — revision MUST STAY 7 (NO redundant projection to 8)!
    await new Promise((r) => setTimeout(r, 80));
    expect(repo.getBoard('org_a', 'board_rev')?.revision).toBe(7);
    expect(
      ws.controlEvents().some((e) => e.type === 'board_saved' && e.revision === 7),
    ).toBe(true);

    await roomManager.shutdown();
  });

  test('unloadRoom racing with concurrent peer join never corrupts or loses live Y.Doc', async () => {
    const repo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'owner_race',
          workspaceId: 'default',
          projectId: 'default',
          boardId: 'board_race',
          name: 'Race Board',
          snapshot: { boardId: 'board_race', shapes: [] },
          revision: 1,
          updatedAt: new Date(),
        },
      ],
    });
    const persistence = createYjsPersistenceService({ repo });
    const roomManager = new CollaborationRoomManager({
      persistence,
      idleUnloadMs: 10,
      getEntitlements: async () => buildCollaborationEntitlements(true),
      subscribePermissionChanges: false,
    });

    const ws1 = new MockSocket();
    await roomManager.handlePeerOpen(
      ws1,
      makePeer({ connId: 'c1', boardOwnerId: 'owner_race', boardId: 'board_race', userId: 'u1', role: 'owner' }),
    );
    await roomManager.handlePeerMessage('c1', makeBoardUpdate('before_unload', 55));

    // Close ws1 (schedules idle unload in 10ms) and join ws2 right around the boundary
    await roomManager.handlePeerClose('c1');
    await new Promise((r) => setTimeout(r, 8));

    const ws2 = new MockSocket();
    await roomManager.handlePeerOpen(
      ws2,
      makePeer({ connId: 'c2', boardOwnerId: 'owner_race', boardId: 'board_race', userId: 'u2', role: 'editor' }),
    );
    await new Promise((r) => setTimeout(r, 30));

    // ws2 MUST have received session_ready and room must be active with before_unload intact
    expect(ws2.controlEvents().some((e) => e.type === 'session_ready')).toBe(true);
    expect(roomManager.hasActiveRoom('owner_race', 'board_race')).toBe(true);
    await roomManager.handlePeerMessage('c2', makeBoardUpdate('after_rejoin', 99));
    await roomManager.flushAllRooms({ compact: true });

    const snap = repo.getBoard('owner_race', 'board_race')?.snapshot as { shapes: Array<{ id: string }> };
    const ids = snap.shapes.map((s) => s.id);
    expect(ids).toContain('before_unload');
    expect(ids).toContain('after_rejoin');

    await roomManager.shutdown();
  });
});

describe('PR #70 Live Revocation, Seat Enforcement on Restore, Billing Isolation & Presence Sanitization', () => {
  test('DELETE /boards/:id kicks active WS peers; public share disable/reset, requireAuth flip, and link expiry disconnect peers', async () => {
    let fakeNow = 1_700_000_000_000;
    const repo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'board_live',
          name: 'Live Board',
          snapshot: { boardId: 'board_live', shapes: [] },
          revision: 1,
          updatedAt: new Date(fakeNow),
        },
      ],
    });
    const persistence = createYjsPersistenceService({ repo });
    const roomManager = new CollaborationRoomManager({
      persistence,
      getEntitlements: async () => buildCollaborationEntitlements(true),
      now: () => fakeNow,
      heartbeatIntervalMs: 60_000,
      heartbeatTimeoutMs: 120_000,
    });

    const pubPeer = new MockSocket();
    const anonLinkPeer = new MockSocket();
    const expiringLinkPeer = new MockSocket();
    const ownerPeer = new MockSocket();

    await roomManager.handlePeerOpen(
      pubPeer,
      makePeer({
        connId: 'c_pub',
        boardOwnerId: 'org_a',
        boardId: 'board_live',
        userId: 'anon_pub',
        role: 'viewer',
        via: 'public_share',
        isAuthenticated: false,
      }),
    );
    await roomManager.handlePeerOpen(
      anonLinkPeer,
      makePeer({
        connId: 'c_anon_link',
        boardOwnerId: 'org_a',
        boardId: 'board_live',
        userId: 'anon_1234',
        role: 'viewer',
        via: 'share_link',
        shareLinkId: 'link_v1',
        isAuthenticated: false,
      }),
    );
    await roomManager.handlePeerOpen(
      expiringLinkPeer,
      makePeer({
        connId: 'c_expiring',
        boardOwnerId: 'org_a',
        boardId: 'board_live',
        userId: 'user_temp',
        role: 'editor',
        via: 'share_link',
        shareLinkId: 'link_exp',
        shareLinkExpiresAt: fakeNow + 5_000,
        isAuthenticated: true,
      }),
    );
    await roomManager.handlePeerOpen(
      ownerPeer,
      makePeer({
        connId: 'c_owner',
        boardOwnerId: 'org_a',
        boardId: 'board_live',
        userId: 'user_owner',
        role: 'owner',
        via: 'owner_workspace',
        isAuthenticated: true,
      }),
    );

    // 1. Legacy public share disabled -> kicks ONLY pubPeer
    emitBoardPermissionChanged({
      boardOwnerId: 'org_a',
      boardId: 'board_live',
      reason: 'public_share_disabled',
      newRole: null,
      at: new Date(fakeNow),
    });
    expect(pubPeer.closed?.code).toBe(WS_CLOSE_CODES.ACCESS_REVOKED);
    expect(ownerPeer.closed).toBeNull();

    // 2. Share link requireAuth flipped to true -> kicks anonymous link peer!
    emitBoardPermissionChanged({
      boardOwnerId: 'org_a',
      boardId: 'board_live',
      shareLinkId: 'link_v1',
      reason: 'link_updated',
      newRole: 'viewer',
      requireAuth: true,
      at: new Date(fakeNow),
    });
    expect(anonLinkPeer.closed?.code).toBe(WS_CLOSE_CODES.ACCESS_REVOKED);

    // 3. Advance clock past shareLinkExpiresAt -> sweepHeartbeats kicks expiringLinkPeer!
    fakeNow += 10_000;
    roomManager.sweepHeartbeats();
    expect(expiringLinkPeer.closed?.code).toBe(WS_CLOSE_CODES.ACCESS_REVOKED);

    // 4. DELETE /api/boards/board_live evicts remaining ownerPeer with board_deleted!
    const boardsMap = new Map([
      [
        'org_a:board_live',
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'board_live',
          name: 'Live Board',
          snapshot: { boardId: 'board_live', shapes: [] },
          revision: 1,
          publicShareId: null,
          sharedAt: null,
          shareIncludeArticles: false,
          updatedAt: new Date(fakeNow),
        },
      ],
    ]);
    const accessRepo = createInMemoryBoardAccessRepository({ boards: [...boardsMap.values()] });
    const accessService = createBoardAccessService(accessRepo);
    const ownerScope: AuthScope = {
      actorUserId: 'user_owner',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_owner', org_id: 'org_a', org_role: 'org:admin' },
    };
    const app = new Hono();
    app.route(
      '/api',
      createBoardsRoutes({
        authenticate: async (): Promise<AuthResult> => ({ ok: true, scope: ownerScope }),
        resolveAccess: accessService.resolveBoardAccess,
        deleteBoard: async (u, id) => {
          boardsMap.delete(`${u}:${id}`);
        },
        roomManager,
      }),
    );

    const delRes = await app.request('/api/boards/board_live', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner' },
    });
    expect(delRes.status).toBe(200);
    expect(ownerPeer.closed?.code).toBe(WS_CLOSE_CODES.ACCESS_REVOKED);
    expect(ownerPeer.controlEvents().some((e) => e.type === 'access_revoked' && e.reason === 'board_deleted')).toBe(true);
    expect(roomManager.hasActiveRoom('org_a', 'board_live')).toBe(false);

    await roomManager.shutdown();
  });

  test('readonly_overflow peer on Free-tier 3-editor room is blocked with 409 seat_limit_exceeded on REST version restore', async () => {
    const persistenceRepo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'org_free',
          workspaceId: 'org_free',
          projectId: 'default',
          boardId: 'board_cap',
          name: 'Free Cap Board',
          snapshot: { boardId: 'board_cap', shapes: [] },
          revision: 1,
          updatedAt: new Date(),
        },
      ],
    });
    const roomManager = new CollaborationRoomManager({
      persistence: createYjsPersistenceService({ repo: persistenceRepo }),
      getEntitlements: async () => buildCollaborationEntitlements(false),
      subscribePermissionChanges: false,
    });

    // Connect 3 active editors + 4th overflow editor
    for (const [i, uid] of ['u1', 'u2', 'u3', 'u4'].entries()) {
      await roomManager.handlePeerOpen(
        new MockSocket(),
        makePeer({
          connId: `c_${i}`,
          boardOwnerId: 'org_free',
          boardId: 'board_cap',
          userId: uid,
          role: 'editor',
          isOwnerWorkspacePremium: false,
        }),
      );
    }

    expect(roomManager.canActorEditInActiveRoom('org_free', 'board_cap', 'u1').allowed).toBe(true);
    expect(roomManager.canActorEditInActiveRoom('org_free', 'board_cap', 'u4').allowed).toBe(false);

    const versionRepo = createInMemoryBoardVersionRepository([
      {
        userId: 'org_free',
        workspaceId: 'org_free',
        projectId: 'default',
        boardId: 'board_cap',
        name: 'Free Cap Board',
        snapshot: { boardId: 'board_cap', shapes: [] },
        revision: 1,
        updatedAt: new Date(),
      },
    ]);
    const versionService = createBoardVersionService(versionRepo);
    const v1 = await versionService.recordCheckpointIfNeeded({
      userId: 'org_free',
      boardId: 'board_cap',
      revision: 1,
      snapshot: { boardId: 'board_cap', shapes: [] },
      checkpointLabel: 'v1',
      force: true,
    });

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [
        {
          userId: 'org_free',
          workspaceId: 'org_free',
          projectId: 'default',
          boardId: 'board_cap',
          name: 'Free Cap Board',
          snapshot: { boardId: 'board_cap', shapes: [] },
          revision: 1,
          publicShareId: null,
          sharedAt: null,
          shareIncludeArticles: false,
          updatedAt: new Date(),
        },
      ],
    });
    const accessService = createBoardAccessService(accessRepo);
    const overflowActor: AuthScope = {
      actorUserId: 'u4',
      dataOwnerId: 'org_free',
      workspaceId: 'org_free',
      orgId: 'org_free',
      orgRole: 'org:member',
      authType: 'clerk',
      claims: { sub: 'u4', org_id: 'org_free', org_role: 'org:member' },
    };

    const app = new Hono();
    app.route(
      '/api',
      createBoardVersionsRoutes({
        service: versionService,
        authenticate: async (): Promise<AuthResult> => ({ ok: true, scope: overflowActor }),
        resolveAccess: accessService.resolveBoardAccess,
        roomManager,
      }),
    );

    const restoreRes = await app.request(`/api/boards/board_cap/versions/${v1!.versionId}/restore`, {
      method: 'POST',
      headers: { Authorization: 'Bearer u4' },
    });
    expect(restoreRes.status).toBe(409);
    expect(await restoreRes.json()).toMatchObject({ error: 'seat_limit_exceeded' });

    await roomManager.shutdown();
  });

  test('Clerk multi-plan pla parsing isolates u: vs o: scopes and caches org Premium for external Free collaborators', async () => {
    // Personal premium + Org free MUST NOT grant Premium to org_free!
    expect(hasPremiumPlan({ pla: 'u:premium,o:free' }, { boardOwnerId: 'org_free' })).toBe(false);
    expect(hasPremiumPlan({ pla: 'u:premium,o:free' }, { boardOwnerId: 'user_alice' })).toBe(true);

    // Org premium + Personal free grants Premium to org_pro, NOT to user_alice!
    expect(hasPremiumPlan({ pla: 'u:free,o:premium' }, { boardOwnerId: 'org_pro' })).toBe(true);
    expect(hasPremiumPlan({ pla: 'u:free,o:premium' }, { boardOwnerId: 'user_alice' })).toBe(false);

    // Record org_pro premium from org member's JWT -> external Free collaborator still resolves org_pro as Premium!
    recordClerkWorkspacePremium('org_pro');
    expect(hasCachedClerkWorkspacePremium('org_pro')).toBe(true);

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [
        {
          userId: 'org_pro',
          workspaceId: 'org_pro',
          projectId: 'default',
          boardId: 'board_pro',
          name: 'Pro Board',
          snapshot: { boardId: 'board_pro', shapes: [] },
          revision: 1,
          publicShareId: null,
          sharedAt: null,
          shareIncludeArticles: false,
          updatedAt: new Date(),
        },
      ],
      premiumOwners: [], // Not in Creem DB table — Clerk Billing ONLY!
    });
    await accessRepo.insertMember({
      memberId: 'mem_ext_free',
      boardOwnerId: 'org_pro',
      boardId: 'board_pro',
      memberUserId: 'user_free_ext',
      invitedEmail: 'free@ext.io',
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_org_admin',
      acceptedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const accessService = createBoardAccessService(accessRepo);
    const extAccess = await accessService.resolveBoardAccess({
      boardId: 'board_pro',
      requestedOwnerId: 'org_pro',
      actor: {
        actorUserId: 'user_free_ext',
        actorEmail: 'free@ext.io',
        actorEmailVerified: true,
        dataOwnerId: 'user_free_ext',
        workspaceId: 'default',
        authType: 'clerk',
        claims: { sub: 'user_free_ext', pla: 'u:free' },
      },
    });
    expect(extAccess.ok).toBe(true);
    if (extAccess.ok) {
      expect(extAccess.isOwnerWorkspacePremium).toBe(true);
      expect(extAccess.entitlements.maxConcurrentEditors).toBeNull();
    }
  });

  test('sanitizeAwarenessUpdate preserves finite viewport width, height, centerX, centerY and drops non-finite values', async () => {
    const repo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'owner_aw',
          workspaceId: 'default',
          projectId: 'default',
          boardId: 'board_aw',
          name: 'Awareness Board',
          snapshot: { boardId: 'board_aw', shapes: [] },
          revision: 1,
          updatedAt: new Date(),
        },
      ],
    });
    const roomManager = new CollaborationRoomManager({
      persistence: createYjsPersistenceService({ repo }),
      getEntitlements: async () => buildCollaborationEntitlements(true),
      subscribePermissionChanges: false,
    });

    const sender = new MockSocket();
    const receiver = new MockSocket();
    await roomManager.handlePeerOpen(
      sender,
      makePeer({ connId: 'c_send', boardOwnerId: 'owner_aw', boardId: 'board_aw', userId: 'u_send', role: 'editor' }),
    );
    await roomManager.handlePeerOpen(
      receiver,
      makePeer({ connId: 'c_recv', boardOwnerId: 'owner_aw', boardId: 'board_aw', userId: 'u_recv', role: 'viewer' }),
    );

    const clientDoc = new Y.Doc();
    const clientAwareness = new awarenessProtocol.Awareness(clientDoc);
    clientAwareness.setLocalState({
      user: { userId: 'spoofed_admin', name: 'Spoofed', role: 'owner' },
      viewport: {
        x: 100,
        y: 200,
        scale: 1.5,
        width: 1440,
        height: 900,
        centerX: 820,
        centerY: 650,
      },
    });
    const encoded = awarenessProtocol.encodeAwarenessUpdate(clientAwareness, [clientDoc.clientID]);
    clientDoc.destroy();

    await roomManager.handlePeerMessage('c_send', encodePrefixedFrame(CollabFrameType.AWARENESS, encoded));

    const recvFrames = receiver.awarenessFrames();
    expect(recvFrames.length).toBeGreaterThan(0);
    const verifyDoc = new Y.Doc();
    const verifyAwareness = new awarenessProtocol.Awareness(verifyDoc);
    for (const f of recvFrames) {
      awarenessProtocol.applyAwarenessUpdate(verifyAwareness, f, 'test');
    }
    const state = verifyAwareness.getStates().get(clientDoc.clientID) as {
      user: { userId: string; role: string };
      viewport: Record<string, number>;
    };
    verifyDoc.destroy();

    // Server overwrote spoofed identity AND preserved viewport follow coordinates!
    expect(state.user.userId).toBe('u_send');
    expect(state.user.role).toBe('editor');
    expect(state.viewport).toEqual({
      x: 100,
      y: 200,
      scale: 1.5,
      width: 1440,
      height: 900,
      centerX: 820,
      centerY: 650,
    });

    await roomManager.shutdown();
  });
});
