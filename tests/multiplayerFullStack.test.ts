import { afterEach, describe, expect, it } from 'bun:test';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { Hono } from 'hono';
import * as Y from 'yjs';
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
  type YjsPersistenceServiceOptions,
} from '../server/collaboration/yjsPersistence';
import type { AuthResult, AuthScope } from '../server/lib/auth';
import { createBoardCommentsRoutes } from '../server/routes/boardComments';
import { createCollaborationRoutes } from '../server/routes/collaboration';
import { createWsTicketStore } from '../server/wsTicket';
import type { CommentControlEvent } from '../shared/collaboration';
import {
  BoardCollaborationStore,
  BunWebSocketProvider,
  type AccessRevokedNotice,
  type PermissionDowngradedNotice,
} from '../src/features/collaboration';
import {
  redeemShareLink,
  resolveShareLink,
  resetBoardShareLink,
  updateBoardShareLink,
} from '../src/features/collaboration/collaborationApi';
import type { BoardShape, BoardSnapshot } from '../src/types';

function makeRect(id: string, x: number, y: number, text = ''): BoardShape {
  return {
    id,
    type: 'rectangle',
    x,
    y,
    width: 180,
    height: 110,
    fill: '#e0f2fe',
    stroke: '#0284c7',
    strokeWidth: 2,
    text,
    textColor: '#0f172a',
    fontFamily: 'Inter',
    fontSize: 16,
  };
}

function makeSnapshot(boardId: string, shapes: BoardShape[], name = 'Collab Board'): BoardSnapshot {
  return {
    version: 1,
    boardId,
    workspaceId: 'org_team',
    projectId: 'default',
    name,
    savedAt: new Date().toISOString(),
    language: 'en',
    shapes,
    viewport: { scale: 1, position: { x: 0, y: 0 } },
  };
}

async function waitFor(condition: () => boolean, timeoutMs = 4000, label = 'condition'): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for ${label}`);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

type TestStack = {
  baseUrl: string;
  apiEndpoint: string;
  server: BunUpgradeServer<any>;
  roomManager: CollaborationRoomManager;
  accessRepo: ReturnType<typeof createInMemoryBoardAccessRepository>;
  yjsRepo: ReturnType<typeof createInMemoryYjsPersistenceRepository>;
  commentRepo: ReturnType<typeof createInMemoryBoardCommentRepository>;
  providers: BunWebSocketProvider[];
  stores: BoardCollaborationStore[];
  tokens: Record<string, string>;
  connectUser: (options: {
    boardId: string;
    token?: string;
    shareToken?: string;
    boardOwnerId?: string;
    displayName: string;
    onCommentEvent?: (event: CommentControlEvent) => void;
    onAccessRevoked?: (notice: AccessRevokedNotice) => void;
    onPermissionDowngraded?: (notice: PermissionDowngradedNotice) => void;
  }) => { store: BoardCollaborationStore; provider: BunWebSocketProvider };
};

const activeStacks: TestStack[] = [];

afterEach(async () => {
  while (activeStacks.length > 0) {
    const stack = activeStacks.pop()!;
    for (const p of stack.providers) {
      p.destroy();
    }
    for (const s of stack.stores) {
      s.destroy();
    }
    await stack.roomManager.shutdown();
    stack.server.stop(true);
  }
  clearBoardPermissionListenersForTests();
});

function createFullStackTestHarness(options: {
  boardId?: string;
  ownerId?: string;
  isPremium?: boolean;
  persistence?: Pick<YjsPersistenceServiceOptions, 'updateFlushDebounceMs' | 'projectionDebounceMs' | 'retryBaseDelayMs'>;
  legacyShapes?: BoardShape[];
  legacyArticle?: { articleId: string; title: string; text: string };
} = {}): TestStack {
  const boardId = options.boardId ?? 'board-e2e-1';
  const ownerId = options.ownerId ?? 'org_team';
  const isPremium = options.isPremium ?? false;
  const now = new Date();

  const snapshot = makeSnapshot(boardId, options.legacyShapes ?? []);
  const boardRecord: BoardAccessBoardRecord = {
    userId: ownerId,
    workspaceId: ownerId,
    projectId: 'default',
    boardId,
    name: snapshot.name,
    revision: 1,
    snapshot,
    publicShareId: null,
    sharedAt: null,
    shareIncludesArticles: false,
    allowPublicComments: false,
    createdAt: now,
    updatedAt: now,
  };

  const accessRepo = createInMemoryBoardAccessRepository({
    boards: [boardRecord],
    premiumOwners: isPremium ? [ownerId] : [],
  });

  const yjsRepo = createInMemoryYjsPersistenceRepository({
    boards: [
      {
        userId: ownerId,
        workspaceId: ownerId,
        projectId: 'default',
        boardId,
        name: snapshot.name,
        revision: 1,
        snapshot,
        updatedAt: now,
      },
    ],
    articles: options.legacyArticle
      ? [
          {
            userId: ownerId,
            workspaceId: ownerId,
            projectId: 'default',
            articleId: options.legacyArticle.articleId,
            boardId,
            title: options.legacyArticle.title,
            excerpt: options.legacyArticle.text,
            content: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: options.legacyArticle.text }],
                },
              ],
            },
            html: `<p>${options.legacyArticle.text}</p>`,
            updatedAt: now,
          },
        ]
      : [],
  });

  const commentRepo = createInMemoryBoardCommentRepository([
    {
      userId: ownerId,
      boardId,
      publicShareId: null,
      sharedAt: null,
      allowPublicComments: false,
    },
  ]);
  const ticketStore = createWsTicketStore();
  const roomBus = createInMemoryRoomBus();

  const actors: Record<string, AuthScope> = {
    'tok-alice': {
      actorUserId: 'user_alice',
      actorEmail: 'alice@team.dev',
      actorName: 'Alice Owner',
      dataOwnerId: ownerId,
      workspaceId: ownerId,
      orgId: ownerId,
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_alice', email: 'alice@team.dev', name: 'Alice Owner', org_id: ownerId, org_role: 'org:admin' },
    },
    'tok-bob': {
      actorUserId: 'user_bob',
      actorEmail: 'bob@team.dev',
      actorName: 'Bob Editor',
      dataOwnerId: ownerId,
      workspaceId: ownerId,
      orgId: ownerId,
      orgRole: 'org:member',
      authType: 'clerk',
      claims: { sub: 'user_bob', email: 'bob@team.dev', name: 'Bob Editor', org_id: ownerId, org_role: 'org:member' },
    },
    'tok-carol': {
      actorUserId: 'user_carol',
      actorEmail: 'carol@team.dev',
      actorName: 'Carol Editor',
      dataOwnerId: ownerId,
      workspaceId: ownerId,
      orgId: ownerId,
      orgRole: 'org:member',
      authType: 'clerk',
      claims: { sub: 'user_carol', email: 'carol@team.dev', name: 'Carol Editor', org_id: ownerId, org_role: 'org:member' },
    },
    'tok-dave': {
      actorUserId: 'user_dave',
      actorEmail: 'dave@team.dev',
      actorName: 'Dave Overflow',
      dataOwnerId: ownerId,
      workspaceId: ownerId,
      orgId: ownerId,
      orgRole: 'org:member',
      authType: 'clerk',
      claims: { sub: 'user_dave', email: 'dave@team.dev', name: 'Dave Overflow', org_id: ownerId, org_role: 'org:member' },
    },
    'tok-ext-commenter': {
      actorUserId: 'user_commenter',
      actorEmail: 'commenter@ext.dev',
      actorName: 'Eve Commenter',
      dataOwnerId: 'user_commenter',
      workspaceId: 'default',
      authType: 'clerk',
      claims: { sub: 'user_commenter', email: 'commenter@ext.dev', name: 'Eve Commenter' },
    },
    'tok-ext-viewer': {
      actorUserId: 'user_viewer',
      actorEmail: 'viewer@ext.dev',
      actorName: 'Vince Viewer',
      dataOwnerId: 'user_viewer',
      workspaceId: 'default',
      authType: 'clerk',
      claims: { sub: 'user_viewer', email: 'viewer@ext.dev', name: 'Vince Viewer' },
    },
  };

  const authenticate = async (authHeader?: string): Promise<AuthResult> => {
    const raw = (authHeader ?? '').replace(/^Bearer\s+/i, '').trim();
    const scope = actors[raw];
    if (!scope) return { ok: false, status: 401, error: 'Unauthorized' };
    return { ok: true, scope };
  };

  const accessService = createBoardAccessService(accessRepo);
  const persistence = createYjsPersistenceService({ repo: yjsRepo, projectionDebounceMs: 50, ...options.persistence });
  const roomManager = createCollaborationRoomManager({
    roomBus,
    persistence,
    idleUnloadMs: 60_000,
    getEntitlements: async (targetOwnerId) => {
      const premium = await accessRepo.getOwnerPremiumStatus(targetOwnerId);
      return {
        tier: premium ? 'premium' : 'free',
        isPremium: premium,
        maxConcurrentEditors: premium ? null : 3,
        maxActiveDrafts: premium ? null : 1,
        maxVisibleVersions: premium ? 50 : 10,
        canInviteExternalCollaborators: premium,
        canCreatePrivilegedShareLinks: premium,
      };
    },
  });

  const commentService = createBoardCommentService(commentRepo);
  const app = new Hono();
  const collabRoutes = createCollaborationRoutes({ accessService, authenticate, ticketStore });
  const commentRoutes = createBoardCommentsRoutes({
    service: commentService,
    authenticate,
    resolveAccess: accessService.resolveBoardAccess,
    onCommentEvent: (boardOwnerId, targetBoardId, payload) => {
      roomManager.broadcastCommentEvent(boardOwnerId, targetBoardId, payload);
    },
  });
  app.route('/api', collabRoutes);
  app.route('/api', commentRoutes);

  const server = createCollabBunServer({
    port: 0,
    hostname: '127.0.0.1',
    fetchApp: (req) => app.fetch(req),
    roomManager,
    consumeTicket: (token, opts) => ticketStore.consumeTicket(token, opts),
    startHeartbeat: false,
  });

  const baseUrl = `http://127.0.0.1:${server.port}`;
  const apiEndpoint = `${baseUrl}/api`;
  const providers: BunWebSocketProvider[] = [];
  const stores: BoardCollaborationStore[] = [];

  const stack: TestStack = {
    baseUrl,
    apiEndpoint,
    server,
    roomManager,
    accessRepo,
    yjsRepo,
    commentRepo,
    providers,
    stores,
    tokens: {
      alice: 'tok-alice',
      bob: 'tok-bob',
      carol: 'tok-carol',
      dave: 'tok-dave',
      commenter: 'tok-ext-commenter',
      viewer: 'tok-ext-viewer',
    },
    connectUser: (opts) => {
      const store = new BoardCollaborationStore({ awarenessThrottleMs: 0 });
      const provider = new BunWebSocketProvider({
        boardId: opts.boardId,
        store,
        apiEndpoint,
        getToken: opts.token ? async () => opts.token! : undefined,
        boardOwnerId: opts.boardOwnerId,
        shareToken: opts.shareToken,
        displayName: opts.displayName,
        awarenessThrottleMs: 0,
        initialReconnectDelayMs: 60,
        maxReconnectDelayMs: 200,
        onCommentEvent: opts.onCommentEvent,
        onAccessRevoked: opts.onAccessRevoked,
        onPermissionDowngraded: opts.onPermissionDowngraded,
      });
      store.attachProvider(provider);
      stores.push(store);
      providers.push(provider);
      return { store, provider };
    },
  };

  activeStacks.push(stack);
  return stack;
}

describe('Phase 1 Full-Stack Multiplayer Integration (BunWebSocketProvider + RoomManager)', () => {
  it('AC-01, AC-04, AC-05, AC-07: migrates legacy board, syncs concurrent edits, isolates personal undo, and relays awareness', async () => {
    const legacyShape = makeRect('legacy-1', 40, 40, 'Legacy Box');
    const stack = createFullStackTestHarness({
      boardId: 'board-sync',
      legacyShapes: [legacyShape],
    });

    const alice = stack.connectUser({
      boardId: 'board-sync',
      token: stack.tokens.alice,
      displayName: 'Alice Owner',
    });
    const bob = stack.connectUser({
      boardId: 'board-sync',
      token: stack.tokens.bob,
      displayName: 'Bob Editor',
    });

    // AC-07: Both receive the lazy-migrated legacy shape without duplication.
    await waitFor(
      () =>
        alice.provider.getState().initialBoardSynced &&
        bob.provider.getState().initialBoardSynced &&
        alice.store.getShapes().length === 1 &&
        bob.store.getShapes().length === 1,
      4000,
      'initial legacy sync',
    );
    expect(alice.store.getShapes()[0].id).toBe('legacy-1');
    expect(bob.store.getShapes()[0].id).toBe('legacy-1');

    // AC-01: Concurrent edits converge across clients.
    alice.store.upsertShape(makeRect('rect-alice', 200, 100, 'Alice'));
    bob.store.upsertShape(makeRect('rect-bob', 450, 100, 'Bob'));

    await waitFor(
      () => alice.store.getShapes().length === 3 && bob.store.getShapes().length === 3,
      4000,
      'concurrent shape convergence',
    );
    expect(alice.store.getShapes().map((s) => s.id).sort()).toEqual(['legacy-1', 'rect-alice', 'rect-bob']);
    expect(bob.store.getShapes().map((s) => s.id).sort()).toEqual(['legacy-1', 'rect-alice', 'rect-bob']);

    // AC-04: Personal Undo removes ONLY Alice's last edit; Bob's shape remains intact.
    expect(alice.store.undo()).toBe(true);
    await waitFor(
      () => alice.store.getShapes().length === 2 && bob.store.getShapes().length === 2,
      4000,
      'personal undo sync',
    );
    expect(bob.store.getShapes().map((s) => s.id).sort()).toEqual(['legacy-1', 'rect-bob']);

    // AC-05: Awareness cursor, selection, and viewport propagate to remote peers.
    alice.provider.updateCursor({ x: 320, y: 240 });
    alice.provider.updateSelection(['rect-bob']);
    alice.provider.updateViewport({ x: -120, y: 80, scale: 1.5 });

    await waitFor(
      () =>
        bob.store.getRemotePresences().some(
          (p) =>
            p.userId === 'user_alice' &&
            p.cursor?.x === 320 &&
            p.selectedShapeIds.includes('rect-bob') &&
            p.viewport?.scale === 1.5,
        ),
      4000,
      'awareness propagation',
    );
  });

  it('AC-02: syncs split-pane article sub-doc and caret awareness without doubling legacy content', async () => {
    const stack = createFullStackTestHarness({
      boardId: 'board-article',
      legacyArticle: {
        articleId: 'art-spec-1',
        title: 'Product Spec',
        text: 'Initial launch checklist',
      },
    });

    const alice = stack.connectUser({
      boardId: 'board-article',
      token: stack.tokens.alice,
      displayName: 'Alice Owner',
    });
    const bob = stack.connectUser({
      boardId: 'board-article',
      token: stack.tokens.bob,
      displayName: 'Bob Editor',
    });

    await waitFor(
      () => alice.provider.getState().initialBoardSynced && bob.provider.getState().initialBoardSynced,
      4000,
      'board synced',
    );

    const handleA = alice.provider.subscribeArticle('art-spec-1');
    const handleB = bob.provider.subscribeArticle('art-spec-1');
    await Promise.all([handleA.synced, handleB.synced]);

    const jsonA = yXmlFragmentToProsemirrorJSON(handleA.doc.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY)) as {
      content?: Array<{ content?: Array<{ text?: string }> }>;
    };
    const textA = JSON.stringify(jsonA);
    expect(textA.split('Initial launch checklist').length - 1).toBe(1);
    expect(handleA.doc.getText('title').toString()).toBe('Product Spec');
    expect(handleB.doc.getText('title').toString()).toBe('Product Spec');

    // Concurrent article edits & caret awareness
    handleA.doc.transact(() => {
      const p = new Y.XmlElement('paragraph');
      const t = new Y.XmlText();
      t.insert(0, 'Alice paragraph');
      p.insert(0, [t]);
      handleA.doc.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY).insert(1, [p]);
    });
    handleA.awareness.setLocalState({
      cursor: { anchor: { type: null, tname: 'default', item: null, assoc: 0 }, head: { type: null, tname: 'default', item: null, assoc: 0 } },
      user: { name: 'Alice Owner', color: '#2563EB' },
    });

    await waitFor(() => {
      const jsonB = JSON.stringify(
        yXmlFragmentToProsemirrorJSON(handleB.doc.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY)),
      );
      return jsonB.includes('Alice paragraph');
    }, 4000, 'article edit sync to Bob');

    // Verify article caret mirrored into Bob's articleAwareness without corrupting canvas cursor.
    await waitFor(() => {
      const states = Array.from(handleB.awareness.getStates().entries()).filter(
        ([cid]) => cid !== handleB.doc.clientID,
      );
      return states.some(([, st]) => (st as { user?: { name?: string } })?.user?.name === 'Alice Owner');
    }, 4000, 'article caret awareness');

    // Canvas cursor remains clean (null or numeric x/y, never TipTap anchor/head).
    const bobViewOfAlice = bob.store.getRemotePresences().find((p) => p.userId === 'user_alice');
    expect(bobViewOfAlice?.cursor === null || typeof bobViewOfAlice?.cursor?.x === 'number').toBe(true);

    handleA.unsubscribe();
    handleB.unsubscribe();
  });

  it('AC-03: pushes comment_event created/updated/deleted to connected peers in real time', async () => {
    const stack = createFullStackTestHarness({ boardId: 'board-comments' });
    const receivedEvents: CommentControlEvent[] = [];

    const alice = stack.connectUser({
      boardId: 'board-comments',
      token: stack.tokens.alice,
      displayName: 'Alice Owner',
    });
    const bob = stack.connectUser({
      boardId: 'board-comments',
      token: stack.tokens.bob,
      displayName: 'Bob Editor',
      onCommentEvent: (ev) => receivedEvents.push(ev),
    });

    await waitFor(
      () => alice.provider.getState().initialBoardSynced && bob.provider.getState().initialBoardSynced,
      4000,
      'connected for comments',
    );

    // Create comment via HTTP
    const createRes = await fetch(`${stack.apiEndpoint}/boards/board-comments/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${stack.tokens.alice}`,
      },
      body: JSON.stringify({ x: 100, y: 120, body: 'Looks great!' }),
    });
    expect(createRes.status).toBe(200);
    const { comment } = (await createRes.json()) as { comment: { commentId: string } };

    await waitFor(
      () => receivedEvents.some((e) => e.action === 'created' && e.commentId === comment.commentId),
      2000,
      'comment created event',
    );

    // Update reaction/resolved via HTTP
    const patchRes = await fetch(
      `${stack.apiEndpoint}/boards/board-comments/comments/${comment.commentId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${stack.tokens.alice}`,
        },
        body: JSON.stringify({ reaction: '👍', resolved: true }),
      },
    );
    expect(patchRes.status).toBe(200);

    await waitFor(
      () => receivedEvents.some((e) => e.action === 'updated' && e.commentId === comment.commentId),
      2000,
      'comment updated event',
    );

    // Delete via HTTP
    const delRes = await fetch(
      `${stack.apiEndpoint}/boards/board-comments/comments/${comment.commentId}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${stack.tokens.alice}` },
      },
    );
    expect(delRes.status).toBe(200);

    await waitFor(
      () => receivedEvents.some((e) => e.action === 'deleted' && e.commentId === comment.commentId),
      2000,
      'comment deleted event',
    );
  });

  it('persists concurrent changes to the same shape without writing again on a clean reconnect', async () => {
    const boardId = 'board-same-shape';
    const stack = createFullStackTestHarness({
      boardId,
      legacyShapes: [makeRect('shared', 5, 10, 'initial')],
      persistence: { updateFlushDebounceMs: 10, projectionDebounceMs: 60_000 },
    });
    const alice = stack.connectUser({ boardId, token: stack.tokens.alice, displayName: 'Alice' });
    const bob = stack.connectUser({ boardId, token: stack.tokens.bob, displayName: 'Bob' });
    await waitFor(() => alice.provider.getState().initialBoardSynced && bob.provider.getState().initialBoardSynced);

    // Both peers start with the original shape and edit different fields in the same turn.
    alice.store.updateShape('shared', { x: 88 });
    bob.store.updateShape('shared', { text: 'revised' });
    await waitFor(() => [alice, bob].every(({ store }) => {
      const shape = store.getShapes()[0];
      return shape?.type === 'rectangle' && shape.x === 88 && shape.text === 'revised' && !store.hasUnsyncedLocalChanges();
    }));

    const rows = () => stack.yjsRepo.listUpdatesAfterSeq('org_team', 'board', boardId, 0);
    const before = await rows();
    expect(before.length).toBeGreaterThan(0);
    alice.provider.disconnect();
    alice.provider.connect();
    await waitFor(() => alice.provider.getState().showSyncedFlash);
    await stack.roomManager.flushRoomById('org_team', boardId);
    expect(await rows()).toHaveLength(before.length);

    const restored = createYjsPersistenceService({ repo: stack.yjsRepo });
    const loaded = await restored.loadOrMigrateBoardDoc('org_team', boardId);
    const shape = loaded.doc.getMap<Y.Map<unknown>>('shapes').get('shared');
    expect(shape?.get('x')).toBe(88);
    expect(shape?.get('text')).toBe('revised');
    loaded.doc.destroy();
  });

  it('keeps edits pending across a failed append and a stale receipt, then reloads without a final flush', async () => {
    const boardId = 'board-write-receipts';
    const stack = createFullStackTestHarness({
      boardId,
      persistence: { updateFlushDebounceMs: 5, retryBaseDelayMs: 5, projectionDebounceMs: 60_000 },
    });
    const alice = stack.connectUser({ boardId, token: stack.tokens.alice, displayName: 'Alice' });
    const bob = stack.connectUser({ boardId, token: stack.tokens.bob, displayName: 'Bob' });
    await waitFor(() => alice.provider.getState().initialBoardSynced && bob.provider.getState().initialBoardSynced);

    const append = stack.yjsRepo.appendUpdate;
    let attempts = 0;
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const first = new Promise<void>(resolve => { releaseFirst = resolve; });
    const second = new Promise<void>(resolve => { releaseSecond = resolve; });
    stack.yjsRepo.appendUpdate = async row => {
      attempts++;
      if (attempts === 1) throw new Error('Simulated write interruption');
      await (attempts === 2 ? first : second);
      await append(row);
    };

    try {
      alice.store.upsertShape(makeRect('one', 12, 20));
      expect(alice.store.getState().hasUnsyncedLocalChanges).toBe(true);
      await waitFor(() => attempts === 2 && bob.store.getShapes().length === 1);
      // Peer delivery is independent of a durable write.
      expect(alice.store.hasUnsyncedLocalChanges()).toBe(true);
      expect(alice.provider.getState().unsyncedLocalEditCount).toBeGreaterThan(0);

      alice.store.deleteShapes(['one']);
      await waitFor(() => bob.store.getShapes().length === 0);
      releaseFirst();
      await waitFor(() => attempts === 3);
      // A later presence message ensures the first acknowledgement has crossed the socket.
      bob.provider.updateCursor({ x: 61, y: 42 });
      await waitFor(() => alice.store.getRemotePresences().some(p => p.cursor?.x === 61));
      expect(alice.store.hasUnsyncedLocalChanges()).toBe(true);
      releaseSecond();
      await waitFor(() => !alice.store.hasUnsyncedLocalChanges());
      expect(alice.provider.getState().unsyncedLocalEditCount).toBe(0);
      expect(alice.store.getState().hasUnsyncedLocalChanges).toBe(false);

      // Rebuild only from stored rows while the original room is still live.
      const restored = createYjsPersistenceService({ repo: stack.yjsRepo });
      const loaded = await restored.loadOrMigrateBoardDoc('org_team', boardId);
      expect(loaded.lastSeq).toBe(2);
      expect(loaded.doc.getMap('shapes').has('one')).toBe(false);
      loaded.doc.destroy();
    } finally {
      releaseFirst();
      releaseSecond();
    }
  });

  it('replays an article after an interrupted access check instead of acknowledging a later edit alone', async () => {
    const boardId = 'board-article-interrupted';
    const articleId = 'notes';
    const stack = createFullStackTestHarness({
      boardId,
      legacyArticle: { articleId, title: 'Notes', text: 'Outline' },
      persistence: { updateFlushDebounceMs: 10, projectionDebounceMs: 60_000 },
    });
    const alice = stack.connectUser({ boardId, token: stack.tokens.alice, displayName: 'Alice' });
    await waitFor(() => alice.provider.getState().initialBoardSynced);
    const article = alice.provider.subscribeArticle(articleId);
    await article.synced;
    const title = article.doc.getText('title');
    title.insert(title.length, ' ');
    await waitFor(() => !article.hasUnsyncedEdits());

    const load = stack.yjsRepo.loadLegacyArticle;
    stack.yjsRepo.loadLegacyArticle = async () => {
      stack.yjsRepo.loadLegacyArticle = load;
      throw new Error('Article access lookup interrupted');
    };
    title.insert(title.length, 'A');
    title.insert(title.length, 'B');
    await waitFor(() => !article.hasUnsyncedEdits(), 2000, 'article recovery after failed lookup');

    const restored = createYjsPersistenceService({ repo: stack.yjsRepo });
    const notes = await restored.loadOrMigrateArticleDoc('org_team', articleId);
    expect(notes.doc.getText('title').toString()).toBe('Notes AB');
    notes.doc.destroy();
  });

  it('keeps offline board and article edits pending independently until each document is durable', async () => {
    const boardId = 'board-offline-receipts';
    const articleId = 'art-retry';
    const stack = createFullStackTestHarness({
      boardId,
      legacyArticle: { articleId, title: 'Notes', text: 'Outline' },
      persistence: { updateFlushDebounceMs: 10, projectionDebounceMs: 60_000 },
    });
    const alice = stack.connectUser({ boardId, token: stack.tokens.alice, displayName: 'Alice' });
    const bob = stack.connectUser({ boardId, token: stack.tokens.bob, displayName: 'Bob' });
    await waitFor(() => alice.provider.getState().initialBoardSynced && bob.provider.getState().initialBoardSynced);
    const article = alice.provider.subscribeArticle(articleId);
    const peerArticle = bob.provider.subscribeArticle(articleId);
    await Promise.all([article.synced, peerArticle.synced]);

    const append = stack.yjsRepo.appendUpdate;
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    stack.yjsRepo.appendUpdate = async row => {
      if (row.docType === 'article') await blocked;
      await append(row);
    };
    try {
      alice.provider.disconnect();
      alice.store.upsertShape(makeRect('offline', 10, 10));
      article.doc.getText('title').insert(5, ' offline');
      article.unsubscribe();
      const reopened = alice.provider.subscribeArticle(articleId);
      expect(reopened.doc.getText('title').toString()).toBe('Notes offline');
      alice.provider.connect();
      await waitFor(() => peerArticle.doc.getText('title').toString() === 'Notes offline' &&
        bob.store.getShapes().length === 1 && !alice.store.hasUnsyncedLocalChanges());
      expect(reopened.hasUnsyncedEdits()).toBe(true);
      expect(alice.provider.getState().unsyncedArticleCount).toBe(1);
      expect(alice.provider.getState().showSyncedFlash).toBe(false);

      release();
      await waitFor(() => !reopened.hasUnsyncedEdits() && alice.provider.getState().showSyncedFlash);
      expect(alice.provider.getState().unsyncedArticleCount).toBe(0);
      const restored = createYjsPersistenceService({ repo: stack.yjsRepo });
      const board = await restored.loadOrMigrateBoardDoc('org_team', boardId);
      const notes = await restored.loadOrMigrateArticleDoc('org_team', articleId);
      expect(board.doc.getMap('shapes').has('offline')).toBe(true);
      expect(notes.doc.getText('title').toString()).toBe('Notes offline');
      expect(board.lastSeq).toBe(1);
      expect(notes.lastSeq).toBe(1);
      board.doc.destroy();
      notes.doc.destroy();
    } finally {
      release();
    }
  });

  it('AC-06: merges offline edits losslessly on reconnect and triggers unsynced recovery if revoked offline', async () => {
    const stack = createFullStackTestHarness({ boardId: 'board-offline', isPremium: true });
    const alice = stack.connectUser({
      boardId: 'board-offline',
      token: stack.tokens.alice,
      displayName: 'Alice Owner',
    });
    const bob = stack.connectUser({
      boardId: 'board-offline',
      token: stack.tokens.bob,
      displayName: 'Bob Editor',
    });

    await waitFor(
      () => alice.provider.getState().initialBoardSynced && bob.provider.getState().initialBoardSynced,
      4000,
      'both synced before offline',
    );

    // Simulate Alice disconnecting while making local edits
    alice.provider.disconnect();
    alice.store.upsertShape(makeRect('offline-alice', 10, 10, 'Offline Alice'));
    expect(alice.store.hasUnsyncedLocalChanges()).toBe(true);

    // Meanwhile Bob edits online
    bob.store.upsertShape(makeRect('online-bob', 300, 10, 'Online Bob'));

    // Alice reconnects -> state vectors merge losslessly
    alice.provider.connect();
    await waitFor(
      () =>
        alice.store.getShapes().length === 2 &&
        bob.store.getShapes().length === 2 &&
        !alice.store.hasUnsyncedLocalChanges(),
      4000,
      'lossless offline merge',
    );
    expect(alice.store.getShapes().map((s) => s.id).sort()).toEqual(['offline-alice', 'online-bob']);
    expect(bob.store.getShapes().map((s) => s.id).sort()).toEqual(['offline-alice', 'online-bob']);

    // Now test revoked-while-offline recovery dialog trigger using an editor share link
    const linkRes = await updateBoardShareLink(
      { apiEndpoint: stack.apiEndpoint, getToken: async () => stack.tokens.alice },
      'board-offline',
      { role: 'editor', enabled: true },
    );
    const editorToken = linkRes.shareLink!.shareToken;

    let revokedNotice: AccessRevokedNotice | null = null;
    const guestEditor = stack.connectUser({
      boardId: 'board-offline',
      token: stack.tokens.commenter,
      shareToken: editorToken,
      boardOwnerId: 'org_team',
      displayName: 'Guest Editor',
      onAccessRevoked: (n) => {
        revokedNotice = n;
      },
    });

    await waitFor(
      () =>
        guestEditor.provider.getState().initialBoardSynced &&
        guestEditor.provider.getState().effectiveMode === 'edit',
      4000,
      'guest editor synced',
    );

    // Guest goes offline, makes a local edit, and owner resets the share link while guest is offline
    guestEditor.provider.disconnect();
    guestEditor.store.upsertShape(makeRect('guest-unsynced', 50, 50, 'Must Not Lose'));
    expect(guestEditor.store.hasUnsyncedLocalChanges()).toBe(true);

    await resetBoardShareLink(
      { apiEndpoint: stack.apiEndpoint, getToken: async () => stack.tokens.alice },
      'board-offline',
      'editor',
    );

    guestEditor.provider.connect();
    await waitFor(() => revokedNotice !== null, 4000, 'revoked notice on reconnect');
    expect(revokedNotice!.hasUnsyncedChanges).toBe(true);
    expect(guestEditor.store.exportSnapshot().shapes.some((s) => s.id === 'guest-unsynced')).toBe(true);
  });

  it('AC-08 & AC-09: enforces tiered share links, anonymous viewer vs auth-required commenter/editor, and live link reset kick', async () => {
    const stack = createFullStackTestHarness({ boardId: 'board-links', isPremium: true });

    const viewerLink = await updateBoardShareLink(
      { apiEndpoint: stack.apiEndpoint, getToken: async () => stack.tokens.alice },
      'board-links',
      { role: 'viewer', enabled: true },
    );
    const commenterLink = await updateBoardShareLink(
      { apiEndpoint: stack.apiEndpoint, getToken: async () => stack.tokens.alice },
      'board-links',
      { role: 'commenter', enabled: true },
    );

    const viewerToken = viewerLink.shareLink!.shareToken;
    const commenterToken = commenterLink.shareLink!.shareToken;

    // Anonymous viewer can resolve & redeem viewer link
    const resolvedViewer = await resolveShareLink({ apiEndpoint: stack.apiEndpoint }, viewerToken);
    expect(resolvedViewer.requiresAuth).toBe(false);
    expect(resolvedViewer.canAccess).toBe(true);

    // Unauthenticated user cannot redeem commenter link (requires Clerk sign-in)
    const resolvedCommenter = await resolveShareLink({ apiEndpoint: stack.apiEndpoint }, commenterToken);
    expect(resolvedCommenter.requiresAuth).toBe(true);
    expect(resolvedCommenter.canAccess).toBe(false);
    await expect(
      redeemShareLink({ apiEndpoint: stack.apiEndpoint }, commenterToken),
    ).rejects.toThrow();

    // Anonymous viewer connects over WS -> read-only, cannot mutate board
    let viewerRevoked: AccessRevokedNotice | null = null;
    const anonViewer = stack.connectUser({
      boardId: 'board-links',
      shareToken: viewerToken,
      boardOwnerId: 'org_team',
      displayName: 'Anon Viewer',
      onAccessRevoked: (n) => {
        viewerRevoked = n;
      },
    });

    await waitFor(
      () =>
        anonViewer.provider.getState().initialBoardSynced &&
        anonViewer.provider.getState().effectiveMode === 'view',
      4000,
      'anon viewer connected read-only',
    );
    expect(anonViewer.store.isReadOnly()).toBe(true);
    expect(anonViewer.store.upsertShape(makeRect('hack-1', 0, 0))).toBe(false);

    // Owner resets viewer link -> connected viewer immediately gets access_revoked!
    await resetBoardShareLink(
      { apiEndpoint: stack.apiEndpoint, getToken: async () => stack.tokens.alice },
      'board-links',
      'viewer',
    );

    await waitFor(() => viewerRevoked !== null, 4000, 'live viewer revocation on link reset');
    expect(viewerRevoked!.reason).toBe('link_reset');
  });

  it('AC-10 & AC-11: Free tier caps concurrent editors at 3 with graceful overflow + seat claim; Premium allows 4+', async () => {
    // 1. Free tier: 3 editing + 4th readonly_overflow -> 3rd leaves -> 4th claims edit seat
    const freeStack = createFullStackTestHarness({ boardId: 'board-free-seats', isPremium: false });

    const alice = freeStack.connectUser({
      boardId: 'board-free-seats',
      token: freeStack.tokens.alice,
      displayName: 'Alice',
    });
    const bob = freeStack.connectUser({
      boardId: 'board-free-seats',
      token: freeStack.tokens.bob,
      displayName: 'Bob',
    });
    const carol = freeStack.connectUser({
      boardId: 'board-free-seats',
      token: freeStack.tokens.carol,
      displayName: 'Carol',
    });

    await waitFor(
      () =>
        alice.provider.getState().effectiveMode === 'edit' &&
        bob.provider.getState().effectiveMode === 'edit' &&
        carol.provider.getState().effectiveMode === 'edit' &&
        carol.provider.getState().initialBoardSynced,
      4000,
      'first 3 free editors admitted',
    );

    const dave = freeStack.connectUser({
      boardId: 'board-free-seats',
      token: freeStack.tokens.dave,
      displayName: 'Dave',
    });

    await waitFor(
      () =>
        dave.provider.getState().initialBoardSynced &&
        dave.provider.getState().effectiveMode === 'readonly_overflow',
      4000,
      '4th free editor degraded to readonly_overflow',
    );
    expect(dave.store.isReadOnly()).toBe(true);
    expect(dave.provider.getState().canClaimSeat).toBe(false);

    // Carol disconnects -> Dave receives seat_available (`canClaimSeat: true`)
    carol.provider.disconnect();
    await waitFor(() => dave.provider.getState().canClaimSeat === true, 4000, 'seat available');

    // Dave claims the edit seat and writes a shape that syncs to Alice
    expect(dave.provider.claimEditSeat()).toBe(true);
    await waitFor(
      () => dave.provider.getState().effectiveMode === 'edit' && !dave.store.isReadOnly(),
      4000,
      'Dave promoted to edit seat',
    );
    dave.store.upsertShape(makeRect('dave-claimed', 120, 120, 'Dave Editing'));
    await waitFor(
      () => alice.store.getShapes().some((s) => s.id === 'dave-claimed'),
      4000,
      'Dave edit synced to Alice',
    );

    // 2. Premium tier: 4 concurrent editors all enter edit mode with zero overflow
    const premStack = createFullStackTestHarness({ boardId: 'board-prem-seats', isPremium: true });
    const p1 = premStack.connectUser({ boardId: 'board-prem-seats', token: premStack.tokens.alice, displayName: 'A' });
    const p2 = premStack.connectUser({ boardId: 'board-prem-seats', token: premStack.tokens.bob, displayName: 'B' });
    const p3 = premStack.connectUser({ boardId: 'board-prem-seats', token: premStack.tokens.carol, displayName: 'C' });
    const p4 = premStack.connectUser({ boardId: 'board-prem-seats', token: premStack.tokens.dave, displayName: 'D' });

    await waitFor(
      () =>
        p1.provider.getState().effectiveMode === 'edit' &&
        p2.provider.getState().effectiveMode === 'edit' &&
        p3.provider.getState().effectiveMode === 'edit' &&
        p4.provider.getState().effectiveMode === 'edit' &&
        p4.provider.getState().initialBoardSynced,
      4000,
      'all 4 premium editors admitted',
    );
    expect(p4.store.isReadOnly()).toBe(false);
  });
});
