import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  CollabFrameType,
  decodeControlFrame,
  type CollabControlEvent,
} from '../shared/collaboration';
import {
  createBoardAccessService,
  createInMemoryBoardAccessRepository,
  type BoardAccessBoardRecord,
} from '../server/boardAccess';
import {
  createBoardDraftService,
  createInMemoryBoardDraftRepository,
} from '../server/boardDrafts';
import {
  createBoardVersionService,
  createInMemoryBoardVersionRepository,
} from '../server/boardVersions';
import {
  createCollaborationRoomManager,
  DRAFT_MERGE_ORIGIN,
  type CollabSocket,
} from '../server/collaboration/roomManager';
import {
  createInMemoryYjsPersistenceRepository,
  createYjsPersistenceService,
} from '../server/collaboration/yjsPersistence';
import {
  createApiTokenService,
  createInMemoryApiTokenRepository,
  setApiTokenVerifierForTests,
} from '../server/lib/apiTokens';
import type { AuthScope } from '../server/lib/auth';
import { createBoardDraftsRoutes } from '../server/routes/boardDrafts';
import { createBoardsRoutes } from '../server/routes/boards';
import { createInMemoryMcpWorkspaceBackend, createMcpRoutes } from '../server/routes/mcp';

afterEach(() => {
  setApiTokenVerifierForTests(null);
});

function createMockSocket() {
  const frames: Uint8Array[] = [];
  const controlEvents: CollabControlEvent[] = [];
  let boardSyncFrames = 0;

  const ws: CollabSocket = {
    send(data) {
      const bytes =
        data instanceof Uint8Array
          ? data
          : data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new TextEncoder().encode(data);
      frames.push(bytes);
      if (bytes[0] === CollabFrameType.CONTROL) {
        const parsed = decodeControlFrame(bytes);
        if (parsed) controlEvents.push(parsed);
      } else if (bytes[0] === CollabFrameType.BOARD_SYNC) {
        boardSyncFrames += 1;
      }
    },
    close() {},
  };

  return {
    ws,
    frames,
    controlEvents,
    getBoardSyncFrameCount: () => boardSyncFrames,
  };
}

function makeBoard(overrides: Partial<BoardAccessBoardRecord> = {}): BoardAccessBoardRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    userId: 'org_a',
    workspaceId: 'org_a',
    projectId: 'default',
    boardId: 'board_1',
    name: 'Architecture Board',
    revision: 1,
    snapshot: {
      version: 1,
      boardId: 'board_1',
      workspaceId: 'org_a',
      projectId: 'default',
      name: 'Architecture Board',
      savedAt: now.toISOString(),
      language: 'en',
      shapes: [
        { id: 's1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'API', fill: '#ffffff' },
      ],
      viewport: { scale: 1, position: { x: 0, y: 0 } },
    },
    publicShareId: null,
    sharedAt: null,
    shareIncludesArticles: false,
    allowPublicComments: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createHarness(options: { isPremium?: boolean; initialBoards?: BoardAccessBoardRecord[] } = {}) {
  const initialBoards = options.initialBoards ?? [makeBoard()];
  const boardStore = new Map<string, BoardAccessBoardRecord>(
    initialBoards.map((b) => [`${b.userId}:${b.boardId}`, { ...b }]),
  );

  const accessRepo = createInMemoryBoardAccessRepository({
    boards: initialBoards,
    premiumOwners: options.isPremium ? ['org_a'] : [],
  });
  // Keep accessRepo findBoard reading live mutated boardStore
  const origFindBoard = accessRepo.findBoard.bind(accessRepo);
  accessRepo.findBoard = async (ownerId, boardId) => {
    return boardStore.get(`${ownerId}:${boardId}`) ?? origFindBoard(ownerId, boardId);
  };
  const accessService = createBoardAccessService(accessRepo);

  const yjsRepo = createInMemoryYjsPersistenceRepository({
    boards: initialBoards.map((b) => ({
      userId: b.userId,
      workspaceId: b.workspaceId,
      projectId: b.projectId,
      boardId: b.boardId,
      name: b.name,
      revision: b.revision,
      snapshot: b.snapshot,
      updatedAt: b.updatedAt,
    })),
  });
  const persistence = createYjsPersistenceService({
    repo: yjsRepo,
    updateFlushMs: 5000,
    projectionDelayMs: 5000,
  });
  const roomManager = createCollaborationRoomManager({
    persistence,
    getEntitlements: async () => ({
      tier: options.isPremium ? 'premium' : 'free',
      isPremium: Boolean(options.isPremium),
      maxConcurrentEditors: options.isPremium ? null : 3,
      maxActiveDrafts: options.isPremium ? null : 1,
      maxVisibleVersions: options.isPremium ? 50 : 10,
      canInviteExternalCollaborators: Boolean(options.isPremium),
      canCreatePrivilegedShareLinks: Boolean(options.isPremium),
    }),
    subscribePermissionChanges: false,
  });

  const draftRepo = createInMemoryBoardDraftRepository();
  const draftService = createBoardDraftService(draftRepo);

  const versionRepo = createInMemoryBoardVersionRepository(
    initialBoards.map((b) => ({
      userId: b.userId,
      workspaceId: b.workspaceId,
      projectId: b.projectId,
      boardId: b.boardId,
      name: b.name,
      revision: b.revision,
      snapshot: b.snapshot,
    })),
  );
  const versionService = createBoardVersionService(versionRepo);

  const savedArticles = new Map<string, { title: string; html: string; boardId: string }>();

  const scopes: Record<string, AuthScope> = {
    'owner-token': {
      actorUserId: 'user_owner',
      actorName: 'Alice Owner',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_owner', name: 'Alice Owner' },
    },
    'editor-token': {
      actorUserId: 'user_editor',
      actorName: 'Bob Editor',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      orgRole: 'org:member',
      authType: 'clerk',
      claims: { sub: 'user_editor', name: 'Bob Editor' },
    },
    'viewer-token': {
      actorUserId: 'user_viewer',
      actorName: 'Vicky Viewer',
      dataOwnerId: 'org_other',
      workspaceId: 'org_other',
      authType: 'clerk',
      claims: { sub: 'user_viewer', name: 'Vicky Viewer' },
    },
    'commenter-token': {
      actorUserId: 'user_commenter',
      actorName: 'Carl Commenter',
      dataOwnerId: 'org_other',
      workspaceId: 'org_other',
      authType: 'clerk',
      claims: { sub: 'user_commenter', name: 'Carl Commenter' },
    },
    'ext-editor-token': {
      actorUserId: 'user_ext_editor',
      actorName: 'External Editor',
      dataOwnerId: 'org_b',
      workspaceId: 'org_b',
      orgId: 'org_b',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_ext_editor', name: 'External Editor' },
    },
    'outsider-token': {
      actorUserId: 'user_outsider',
      actorName: 'Mallory Outsider',
      dataOwnerId: 'org_evil',
      workspaceId: 'org_evil',
      orgId: 'org_evil',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_outsider', name: 'Mallory Outsider' },
    },
    'agent-ro-token': {
      actorUserId: 'user_owner',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      authType: 'api_token',
      apiTokenId: 'tok_ro',
      apiTokenName: 'Claude Code MCP',
      apiTokenAllowDirectWrite: false,
      claims: {},
    },
    'agent-rw-token': {
      actorUserId: 'user_owner',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      authType: 'api_token',
      apiTokenId: 'tok_rw',
      apiTokenName: 'Trusted CI Agent',
      apiTokenAllowDirectWrite: true,
      claims: {},
    },
    'overflow-editor-token': {
      actorUserId: 'user_overflow',
      actorName: 'Fourth Editor',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      orgRole: 'org:member',
      authType: 'clerk',
      claims: { sub: 'user_overflow', name: 'Fourth Editor' },
    },
  };

  const authenticate = async (authHeader?: string) => {
    const raw = authHeader?.replace(/^Bearer\s+/i, '').trim() ?? '';
    const scope = scopes[raw];
    if (!scope) return { ok: false as const, status: 401 as const, error: 'Unauthorized' };
    return { ok: true as const, scope };
  };

  const app = new Hono();
  app.route(
    '/api',
    createBoardDraftsRoutes({
      service: draftService,
      versionService,
      authenticate,
      resolveAccess: accessService.resolveBoardAccess,
      roomManager,
      saveBoard: async (input) => {
        const key = `${input.userId}:${input.boardId}`;
        const cur = boardStore.get(key);
        const nextRev = (cur?.revision ?? 0) + 1;
        const now = new Date();
        boardStore.set(key, {
          ...(cur ?? makeBoard({ userId: input.userId, boardId: input.boardId })),
          name: input.name,
          snapshot: input.snapshot,
          revision: nextRev,
          updatedAt: now,
        });
        versionRepo.setBoard({
          userId: input.userId,
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          boardId: input.boardId,
          name: input.name,
          revision: nextRev,
          snapshot: input.snapshot,
        });
        return { ok: true, revision: nextRev };
      },
      upsertArticle: async (params) => {
        savedArticles.set(`${params.userId}:${params.articleId}`, {
          title: params.title,
          html: params.html,
          boardId: params.boardId,
        });
      },
    }),
  );

  return {
    app,
    boardStore,
    accessRepo,
    accessService,
    roomManager,
    draftService,
    versionService,
    savedArticles,
    authenticate,
  };
}

describe('Board Drafts REST API, RBAC, Quota, and RoomManager 3-Way Merge', () => {
  test('enforces RBAC: viewer/commenter read-only, untrusted api_token can propose but cannot self-merge, cross-org isolated', async () => {
    const h = createHarness({ isPremium: true });
    const now = new Date();
    await h.accessRepo.insertMember({
      memberId: 'mbr_v',
      boardOwnerId: 'org_a',
      boardId: 'board_1',
      memberUserId: 'user_viewer',
      invitedEmail: 'viewer@test.com',
      role: 'viewer',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await h.accessRepo.insertMember({
      memberId: 'mbr_c',
      boardOwnerId: 'org_a',
      boardId: 'board_1',
      memberUserId: 'user_commenter',
      invitedEmail: 'commenter@test.com',
      role: 'commenter',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await h.accessRepo.insertMember({
      memberId: 'mbr_ext',
      boardOwnerId: 'org_a',
      boardId: 'board_1',
      memberUserId: 'user_ext_editor',
      invitedEmail: 'ext@orgb.com',
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    // 1. Viewer & Commenter cannot create drafts (403)
    const viewerCreate = await h.app.request('/api/boards/board_1/drafts?owner=org_a', {
      method: 'POST',
      headers: { Authorization: 'Bearer viewer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Should fail' }),
    });
    expect(viewerCreate.status).toBe(403);

    const commenterCreate = await h.app.request('/api/boards/board_1/drafts?owner=org_a', {
      method: 'POST',
      headers: { Authorization: 'Bearer commenter-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Should fail' }),
    });
    expect(commenterCreate.status).toBe(403);

    // 2. api_token with allowDirectWrite: false CAN create & update a Draft
    const agentCreate = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer agent-ro-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Add Redis Cache',
        summary: 'Adds caching tier',
        status: 'ready_for_review',
        draftSnapshot: {
          shapes: [
            { id: 's1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'API', fill: '#ffffff' },
            { id: 's2', type: 'rectangle', x: 360, y: 100, width: 180, height: 90, text: 'Redis', fill: '#fefce8' },
          ],
        },
      }),
    });
    expect(agentCreate.status).toBe(201);
    const createdBody = (await agentCreate.json()) as {
      draft: { draftId: string; actorType: string; actorName: string; changeSummary: { added: number } };
    };
    expect(createdBody.draft.actorType).toBe('mcp_agent');
    expect(createdBody.draft.actorName).toBe('Claude Code MCP');
    expect(createdBody.draft.changeSummary.added).toBe(1);
    const draftId = createdBody.draft.draftId;

    // 3. Viewer CAN read drafts
    const viewerList = await h.app.request('/api/boards/board_1/drafts?owner=org_a', {
      headers: { Authorization: 'Bearer viewer-token' },
    });
    expect(viewerList.status).toBe(200);
    const listed = (await viewerList.json()) as { drafts: Array<{ draftId: string }> };
    expect(listed.drafts).toHaveLength(1);

    // 4. Outsider from another org CANNOT access org_a's drafts
    const outsiderRead = await h.app.request(`/api/boards/board_1/drafts/${draftId}`, {
      headers: { Authorization: 'Bearer outsider-token', 'X-Board-Owner-Id': 'org_a' },
    });
    expect(outsiderRead.status).toBe(403);

    // 5. Untrusted api_token CANNOT self-merge its own draft (403 human_approval_required)
    const selfMerge = await h.app.request(`/api/boards/board_1/drafts/${draftId}/merge`, {
      method: 'POST',
      headers: { Authorization: 'Bearer agent-ro-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(selfMerge.status).toBe(403);
    expect(await selfMerge.json()).toMatchObject({ code: 'human_approval_required' });

    // 6. Cross-org external editor CAN inspect and merge org_a's draft via X-Board-Owner-Id
    const extDetail = await h.app.request(`/api/boards/board_1/drafts/${draftId}`, {
      headers: { Authorization: 'Bearer ext-editor-token', 'X-Board-Owner-Id': 'org_a' },
    });
    expect(extDetail.status).toBe(200);

    const extMerge = await h.app.request(`/api/boards/board_1/drafts/${draftId}/merge`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ext-editor-token',
        'X-Board-Owner-Id': 'org_a',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(extMerge.status).toBe(200);
    const mergeBody = (await extMerge.json()) as {
      ok: boolean;
      revision: number;
      mergedVersionId: string;
      appliedSummary: { added: number };
    };
    expect(mergeBody.ok).toBe(true);
    expect(mergeBody.revision).toBe(2);
    expect(mergeBody.mergedVersionId).toMatch(/^ver_/);
    expect(mergeBody.appliedSummary.added).toBe(1);

    await h.roomManager.shutdown();
  });

  test('enforces Free 1-active-draft quota (402) vs Premium unlimited and blocks readonly_overflow on merge (409)', async () => {
    const h = createHarness({ isPremium: false });

    // Create 1st active draft on Free board -> 201
    const first = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'First Draft',
        status: 'ready_for_review',
        draftSnapshot: {
          shapes: [
            { id: 's1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'API v2', fill: '#ffffff' },
          ],
        },
      }),
    });
    expect(first.status).toBe(201);
    const firstId = ((await first.json()) as { draft: { draftId: string } }).draft.draftId;

    // 2nd active draft on Free board -> 402 draft_limit_reached
    const second = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Second Draft' }),
    });
    expect(second.status).toBe(402);
    expect(await second.json()).toMatchObject({
      error: 'draft_limit_reached',
      maxActiveDrafts: 1,
    });

    // Fill all 3 Free concurrent editor seats in active room, then admit 4th editor as readonly_overflow
    for (let i = 1; i <= 3; i += 1) {
      const sock = createMockSocket();
      await h.roomManager.handlePeerOpen(sock.ws, {
        connId: `c${i}`,
        boardId: 'board_1',
        boardOwnerId: 'org_a',
        userId: `user_seat_${i}`,
        displayName: `Seat ${i}`,
        avatarUrl: null,
        role: 'editor',
        shareLinkId: null,
        isAuthenticated: true,
        connectedAt: Date.now(),
      });
    }
    const overflowSock = createMockSocket();
    await h.roomManager.handlePeerOpen(overflowSock.ws, {
      connId: 'c_overflow',
      boardId: 'board_1',
      boardOwnerId: 'org_a',
      userId: 'user_overflow',
      displayName: 'Fourth Editor',
      avatarUrl: null,
      role: 'editor',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    // Overflow user cannot merge (409 seat_limit_exceeded)
    const overflowMerge = await h.app.request(`/api/boards/board_1/drafts/${firstId}/merge`, {
      method: 'POST',
      headers: { Authorization: 'Bearer overflow-editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(overflowMerge.status).toBe(409);
    expect(await overflowMerge.json()).toMatchObject({ code: 'seat_limit_exceeded' });

    // Discarding the 1st draft frees the Free slot so a new draft succeeds
    const discardRes = await h.app.request(`/api/boards/board_1/drafts/${firstId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(discardRes.status).toBe(200);

    const replacement = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Replacement Draft' }),
    });
    expect(replacement.status).toBe(201);

    await h.roomManager.shutdown();
  });

  test('executes single-transaction DRAFT_MERGE_ORIGIN Yjs merge, broadcasts 0x03 draft_event, syncs articles, and detects 409 conflicts', async () => {
    const h = createHarness({ isPremium: true });
    const peerA = createMockSocket();
    const peerB = createMockSocket();

    await h.roomManager.handlePeerOpen(peerA.ws, {
      connId: 'conn_a',
      boardId: 'board_1',
      boardOwnerId: 'org_a',
      userId: 'user_owner',
      displayName: 'Alice',
      avatarUrl: null,
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });
    await h.roomManager.handlePeerOpen(peerB.ws, {
      connId: 'conn_b',
      boardId: 'board_1',
      boardOwnerId: 'org_a',
      userId: 'user_editor',
      displayName: 'Bob',
      avatarUrl: null,
      role: 'editor',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    expect(h.roomManager.getActiveHumanPeerCount('org_a', 'board_1')).toBe(2);

    // Create draft while main has s1.text = 'API'
    const createRes = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer agent-ro-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'API Gateway Spec',
        status: 'ready_for_review',
        draftSnapshot: {
          shapes: [
            { id: 's1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'API Gateway (AI)', fill: '#eff6ff' },
            { id: 's_new', type: 'sticky', x: 400, y: 120, width: 180, height: 120, text: 'Rate limit note', fill: '#fef08a' },
          ],
        },
        articleDiffs: [
          {
            articleId: 'art_spec_1',
            title: 'Gateway Design Doc',
            baseMarkdown: '',
            draftMarkdown: '## Gateway\n\nHandles auth and routing.',
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const { draft } = (await createRes.json()) as { draft: { draftId: string } };

    // Verify 0x03 draft_event ('ready_for_review') was pushed to both peers
    expect(
      peerA.controlEvents.some(
        (e) => e.type === 'draft_event' && e.action === 'ready_for_review' && e.draft.draftId === draft.draftId,
      ),
    ).toBe(true);

    // Meanwhile, human edits s1.text directly on live room -> creates conflict on 'text'
    await h.roomManager.applyServerSnapshotToRoom(
      'org_a',
      'board_1',
      {
        version: 1,
        boardId: 'board_1',
        name: 'Architecture Board',
        shapes: [
          { id: 's1', type: 'rectangle', x: 240, y: 160, width: 200, height: 100, text: 'API (Human Edit)', fill: '#ffffff' },
        ],
      },
      { revision: 2 },
    );

    // Attempting merge without conflictResolutions returns 409 unresolved_draft_conflicts
    const conflictRes = await h.app.request(`/api/boards/board_1/drafts/${draft.draftId}/merge`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      error: string;
      unresolvedConflicts: Array<{ shapeId: string; conflictingFields: string[] }>;
    };
    expect(conflictBody.error).toBe('unresolved_draft_conflicts');
    expect(conflictBody.unresolvedConflicts[0]).toMatchObject({
      shapeId: 's1',
      conflictingFields: ['text'],
    });

    // Track Yjs transactions on active room to verify ONE DRAFT_MERGE_ORIGIN transaction
    const syncFramesBefore = peerB.getBoardSyncFrameCount();

    const mergeRes = await h.app.request(`/api/boards/board_1/drafts/${draft.draftId}/merge`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conflictResolutions: { s1: 'accept_draft' },
      }),
    });
    expect(mergeRes.status).toBe(200);
    const mergeBody = (await mergeRes.json()) as {
      ok: boolean;
      revision: number;
      mergedVersionId: string;
      appliedSummary: { added: number; modified: number; deleted: number; articlesChanged: number };
    };
    expect(mergeBody.ok).toBe(true);
    expect(mergeBody.appliedSummary).toEqual({ added: 1, modified: 1, deleted: 0, articlesChanged: 1 });

    // Exactly 1 Yjs Board Sync frame broadcast to peerB for the atomic merge!
    expect(peerB.getBoardSyncFrameCount() - syncFramesBefore).toBe(1);
    expect(DRAFT_MERGE_ORIGIN).toBe('draft-merge');

    // Live Y.Doc reflects merged shapes (human's x=240,y=160 preserved + AI's text & fill & s_new!)
    const liveAfter = await h.roomManager.getAuthoritativeBoardSnapshot('org_a', 'board_1');
    const liveShapes = (liveAfter?.snapshot.shapes ?? []) as Array<Record<string, unknown>>;
    expect(liveShapes.find((s) => s.id === 's1')).toMatchObject({
      x: 240,
      y: 160,
      text: 'API Gateway (AI)',
      fill: '#eff6ff',
    });
    expect(liveShapes.find((s) => s.id === 's_new')).toBeDefined();

    // Article diff persisted
    expect(h.savedArticles.get('org_a:art_spec_1')?.title).toBe('Gateway Design Doc');

    // Broadcasted 0x03 draft_event ('merged')
    expect(
      peerB.controlEvents.some(
        (e) =>
          e.type === 'draft_event' &&
          e.action === 'merged' &&
          e.draft.draftId === draft.draftId &&
          e.activeDraftCount === 0,
      ),
    ).toBe(true);

    // board_versions recorded provenance with mcp_agent + sourceDraftId
    const versions = await h.versionService.listVersions('org_a', 'board_1');
    expect(versions[0]).toMatchObject({
      versionId: mergeBody.mergedVersionId,
      actorType: 'mcp_agent',
      actorName: 'Claude Code MCP',
      sourceDraftId: draft.draftId,
      changeSummary: { added: 1, modified: 1, deleted: 0, articlesChanged: 1 },
    });

    await h.roomManager.shutdown();
  });

  test('supports PATCH update, POST reject (changes_requested with reviewNote), partial acceptedShapeIds merge, and MCP updating own editing draft on Free tier', async () => {
    const h = createHarness({ isPremium: false });

    // Create an editing draft
    const createRes = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Iterative Proposal',
        status: 'editing',
        draftSnapshot: {
          shapes: [
            { id: 's1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'API', fill: '#ffffff' },
            { id: 's_a', type: 'sticky', x: 340, y: 100, width: 160, height: 120, text: 'Keep me' },
            { id: 's_b', type: 'sticky', x: 540, y: 100, width: 160, height: 120, text: 'Exclude me' },
          ],
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { draft } = (await createRes.json()) as { draft: { draftId: string } };

    // PATCH to ready_for_review
    const patchRes = await h.app.request(`/api/boards/board_1/drafts/${draft.draftId}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'ready_for_review',
        summary: 'Ready for review',
      }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { draft: { status: string } }).draft.status).toBe('ready_for_review');

    // Reject with reviewNote -> status becomes changes_requested
    const rejectRes = await h.app.request(`/api/boards/board_1/drafts/${draft.draftId}/reject`, {
      method: 'POST',
      headers: { Authorization: 'Bearer editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewNote: 'Please drop s_b before merging' }),
    });
    expect(rejectRes.status).toBe(200);
    const rejectedBody = (await rejectRes.json()) as {
      draft: { status: string; reviewNote: string };
      activeDraftCount: number;
    };
    expect(rejectedBody.draft.status).toBe('changes_requested');
    expect(rejectedBody.draft.reviewNote).toBe('Please drop s_b before merging');
    expect(rejectedBody.activeDraftCount).toBe(1);

    // Partial merge selecting only s_a (excluding s_b)
    const partialMerge = await h.app.request(`/api/boards/board_1/drafts/${draft.draftId}/merge`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ acceptedShapeIds: ['s_a'] }),
    });
    expect(partialMerge.status).toBe(200);
    const mergedBody = (await partialMerge.json()) as {
      appliedSummary: { added: number; modified: number; deleted: number };
      snapshot: { shapes: Array<{ id: string }> };
    };
    expect(mergedBody.appliedSummary).toEqual({ added: 1, modified: 0, deleted: 0 });
    expect(mergedBody.snapshot.shapes.map((s) => s.id).sort()).toEqual(['s1', 's_a']);

    // Verify updating own editing draft via MCP on Free tier bypasses 1-draft creation cap
    const ownEditing = await h.draftService.createDraft({
      boardOwnerId: 'org_a',
      boardId: 'board_1',
      baseRevision: 2,
      baseSnapshot: h.boardStore.get('org_a:board_1')!.snapshot,
      draftSnapshot: h.boardStore.get('org_a:board_1')!.snapshot,
      title: 'Agent WIP',
      status: 'editing',
      actorType: 'mcp_agent',
      actorUserId: 'user_owner',
      actorName: 'Claude Code MCP',
      maxActiveDrafts: 1,
    });
    expect(ownEditing.ok).toBe(true);
    if (!ownEditing.ok) return;

    const updatedInPlace = await h.draftService.upsertAgentDraft({
      boardOwnerId: 'org_a',
      boardId: 'board_1',
      baseRevision: 2,
      baseSnapshot: h.boardStore.get('org_a:board_1')!.snapshot,
      draftSnapshot: {
        shapes: [
          ...((h.boardStore.get('org_a:board_1')!.snapshot as { shapes: unknown[] }).shapes),
          { id: 's_c', type: 'sticky', x: 700, y: 100, text: 'Appended to own draft' },
        ],
      },
      title: 'Agent WIP Updated',
      status: 'ready_for_review',
      actorType: 'mcp_agent',
      actorUserId: 'user_owner',
      actorName: 'Claude Code MCP',
      maxActiveDrafts: 1,
    });
    expect(updatedInPlace.ok).toBe(true);
    if (!updatedInPlace.ok) return;
    expect(updatedInPlace.updatedExisting).toBe(true);
    expect(updatedInPlace.summary.draftId).toBe(ownEditing.summary.draftId);

    await h.roomManager.shutdown();
  });
});

describe('MCP & Built-in AI Draft Isolation Routing (P2-T2)', () => {
  test('MCP routes append_shapes_to_board & linked upsert_article to Draft for allowDirectWrite=false and >=2 humans online', async () => {
    const tokenRepo = createInMemoryApiTokenRepository();
    const tokenService = createApiTokenService(tokenRepo);
    setApiTokenVerifierForTests(tokenService.verifyToken);

    const { rawToken: defaultToken } = await tokenService.createToken({
      userId: 'user_mcp_p2',
      actorUserId: 'user_mcp_p2',
      workspaceId: 'default',
      name: 'Codex Agent',
      allowDirectWrite: false,
    });
    const { rawToken: trustedToken } = await tokenService.createToken({
      userId: 'user_mcp_p2',
      actorUserId: 'user_mcp_p2',
      workspaceId: 'default',
      name: 'Trusted Local Agent',
      allowDirectWrite: true,
    });

    const backend = createInMemoryMcpWorkspaceBackend();
    const draftService = createBoardDraftService(createInMemoryBoardDraftRepository());
    const yjsRepo = createInMemoryYjsPersistenceRepository();
    const roomManager = createCollaborationRoomManager({
      persistence: createYjsPersistenceService({ repo: yjsRepo }),
      subscribePermissionChanges: false,
    });

    const mcpApp = new Hono();
    mcpApp.route(
      '/',
      createMcpRoutes({
        backend,
        draftService,
        roomManager,
        getEntitlements: async () => ({ maxActiveDrafts: null }),
      }),
    );

    const callTool = async (token: string, name: string, args: Record<string, unknown>) => {
      const res = await mcpApp.request('/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `id-${name}`,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      const body = (await res.json()) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        isError: body.result.isError ?? false,
        data: JSON.parse(body.result.content[0].text),
      };
    };

    // 1. Seed a board via trusted token
    const created = await callTool(trustedToken, 'create_diagram_board', {
      name: 'Service Map',
      diagramType: 'flowchart',
      nodes: [{ id: 'a', title: 'Gateway' }],
      edges: [],
    });
    expect(created.isError).toBe(false);
    const boardId = created.data.boardId as string;

    // 2. Default token (allowDirectWrite: false) calling append_shapes_to_board routes to Draft (NOT 403!)
    const draftAppend = await callTool(defaultToken, 'append_shapes_to_board', {
      boardId,
      shapes: [{ id: 'n_cache', type: 'sticky', text: 'Add cache layer' }],
    });
    expect(draftAppend.isError).toBe(false);
    expect(draftAppend.data.routedToDraft).toBe(true);
    expect(draftAppend.data.reason).toBe('token_default_draft_protection');
    expect(draftAppend.data.draftId).toMatch(/^drf_/);
    expect(draftAppend.data.reviewUrl).toBe(`/boards/${boardId}?draft=${draftAppend.data.draftId}`);

    // Verify live board was NOT mutated!
    const boardCheck = await callTool(defaultToken, 'read_board', { boardId });
    expect(boardCheck.data.revision).toBe(1);

    // 3. Default token calling upsert_article linked to boardId also routes to Draft
    const draftArticle = await callTool(defaultToken, 'upsert_article', {
      title: 'Cache RFC',
      markdown: '## Caching\n\nUse Redis.',
      boardId,
    });
    expect(draftArticle.isError).toBe(false);
    expect(draftArticle.data.routedToDraft).toBe(true);
    expect(draftArticle.data.draftId).toMatch(/^drf_/);

    // 4. Even trustedToken (allowDirectWrite: true) is forced into Draft when >= 2 humans are in the room!
    const p1 = createMockSocket();
    const p2 = createMockSocket();
    await roomManager.handlePeerOpen(p1.ws, {
      connId: 'mcp_p1',
      boardId,
      boardOwnerId: 'user_mcp_p2',
      userId: 'human_1',
      displayName: 'Human 1',
      avatarUrl: null,
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });
    await roomManager.handlePeerOpen(p2.ws, {
      connId: 'mcp_p2',
      boardId,
      boardOwnerId: 'user_mcp_p2',
      userId: 'human_2',
      displayName: 'Human 2',
      avatarUrl: null,
      role: 'editor',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    const multiplayerAppend = await callTool(trustedToken, 'append_shapes_to_board', {
      boardId,
      shapes: [{ id: 'n_mp', type: 'sticky', text: 'Protected during multiplayer' }],
    });
    expect(multiplayerAppend.isError).toBe(false);
    expect(multiplayerAppend.data.routedToDraft).toBe(true);
    expect(multiplayerAppend.data.reason).toBe('multiplayer_active');
    expect(
      p1.controlEvents.some(
        (e) => e.type === 'draft_event' && e.draft.draftId === multiplayerAppend.data.draftId,
      ),
    ).toBe(true);

    await roomManager.shutdown();
  });

  test('built-in AI endpoints route to Draft when >=2 humans online or preferDraft=true, and check Free quota BEFORE spending Neon AI Gateway credits', async () => {
    const h = createHarness({ isPremium: false });
    let gatewayCalls = 0;

    const boardsApp = new Hono();
    boardsApp.route(
      '/api',
      createBoardsRoutes({
        authenticate: h.authenticate,
        resolveAccess: h.accessService.resolveBoardAccess,
        roomManager: h.roomManager,
        draftService: h.draftService,
        aiDeps: {
          getGatewayConfig: () => ({
            baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
            token: 'nt_test_drafts',
          }),
          moderate: async () => 'allow',
          enforceUsage: async () => undefined,
          callAiGateway: async (_ctx, init) => {
            gatewayCalls += 1;
            const reqBody = JSON.parse(String(init.body));
            const systemPrompt = String(reqBody.messages?.[0]?.content ?? '');
            if (systemPrompt.includes('thematic clusters')) {
              return new Response(
                JSON.stringify({
                  choices: [
                    {
                      message: {
                        content: JSON.stringify({
                          clusters: [{ title: 'Core API', color: '#bfdbfe', itemIds: ['s1'] }],
                          summary: 'Clustered API shapes.',
                          actionItems: ['Document endpoints'],
                        }),
                      },
                    },
                  ],
                }),
                { status: 200 },
              );
            }
            if (systemPrompt.includes('long-form Markdown article')) {
              return new Response(
                JSON.stringify({
                  choices: [
                    {
                      message: {
                        content: JSON.stringify({
                          title: 'API Architecture RFC',
                          excerpt: 'Overview of the API.',
                          markdown: '## Overview\n\nAPI handles client requests.',
                        }),
                      },
                    },
                  ],
                }),
                { status: 200 },
              );
            }
            return new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        name: 'Payment Flow',
                        type: 'flowchart',
                        nodes: [
                          { id: 'checkout', title: 'Checkout' },
                          { id: 'stripe', title: 'Payment Provider' },
                        ],
                        edges: [{ from: 'checkout', to: 'stripe', label: 'charge' }],
                      }),
                    },
                  },
                ],
              }),
              { status: 200 },
            );
          },
        },
      }),
    );

    // 1. Single user without preferDraft -> direct (no draft created)
    const directRes = await boardsApp.request('/api/boards/generate-content', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Draw a payment flow', boardId: 'board_1' }),
    });
    expect(directRes.status).toBe(200);
    const directBody = (await directRes.json()) as { routedToDraft?: boolean; board: { name: string } };
    expect(directBody.routedToDraft).toBeUndefined();
    expect(directBody.board.name).toBe('Payment Flow');
    expect(gatewayCalls).toBe(1);

    // 2. Single user WITH preferDraft: true -> creates ai_builtin ready_for_review draft
    const preferDraftRes = await boardsApp.request('/api/boards/ai-synthesize-article', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        boardId: 'board_1',
        preferDraft: true,
        nodes: [{ id: 's1', title: 'API' }],
        edges: [],
      }),
    });
    expect(preferDraftRes.status).toBe(200);
    const synthBody = (await preferDraftRes.json()) as {
      routedToDraft: boolean;
      title: string;
      draft: {
        draftId: string;
        actorType: string;
        actorName: string;
        status: string;
        articleDiffs: Array<{ title: string }>;
      };
    };
    expect(synthBody.routedToDraft).toBe(true);
    expect(synthBody.title).toBe('API Architecture RFC');
    expect(synthBody.draft.actorType).toBe('ai_builtin');
    expect(synthBody.draft.actorName).toBe('Cattenbox AI');
    expect(synthBody.draft.status).toBe('ready_for_review');
    expect(synthBody.draft.articleDiffs).toHaveLength(1);
    expect(gatewayCalls).toBe(2);

    // 3. Free board already has 1 active draft -> next ai-cluster with preferDraft returns 402 BEFORE calling Neon AI Gateway!
    const quotaBlocked = await boardsApp.request('/api/boards/ai-cluster', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        boardId: 'board_1',
        preferDraft: true,
        items: [{ id: 's1', text: 'API' }],
      }),
    });
    expect(quotaBlocked.status).toBe(402);
    expect(await quotaBlocked.json()).toMatchObject({ error: 'draft_limit_reached', maxActiveDrafts: 1 });
    // Neon AI Gateway was NOT called (credits preserved!)
    expect(gatewayCalls).toBe(2);

    // 4. Discard first draft, join 2 humans in room -> ai-cluster automatically routes to Draft even with preferDraft=false!
    await h.draftService.discardDraft('org_a', 'board_1', synthBody.draft.draftId);
    await h.roomManager.handlePeerOpen(createMockSocket().ws, {
      connId: 'ai_p1',
      boardId: 'board_1',
      boardOwnerId: 'org_a',
      userId: 'user_owner',
      displayName: 'Alice',
      avatarUrl: null,
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });
    await h.roomManager.handlePeerOpen(createMockSocket().ws, {
      connId: 'ai_p2',
      boardId: 'board_1',
      boardOwnerId: 'org_a',
      userId: 'user_editor',
      displayName: 'Bob',
      avatarUrl: null,
      role: 'editor',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    const mpCluster = await boardsApp.request('/api/boards/ai-cluster', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        boardId: 'board_1',
        preferDraft: false,
        items: [{ id: 's1', text: 'API' }],
      }),
    });
    expect(mpCluster.status).toBe(200);
    const mpBody = (await mpCluster.json()) as {
      routedToDraft: boolean;
      draftReason: string;
      clusters: unknown[];
      draft: { changeSummary: { added: number; modified: number } };
    };
    expect(mpBody.routedToDraft).toBe(true);
    expect(mpBody.draftReason).toBe('multiplayer_active');
    expect(mpBody.clusters).toHaveLength(1);
    expect(mpBody.draft.changeSummary.added).toBeGreaterThanOrEqual(1); // cluster frame added

    await h.roomManager.shutdown();
  });

  test('supports POST /boards/:boardId/drafts/:draftId/reject with { discard: true } and frees active draft quota', async () => {
    const h = createHarness();
    const sock = createMockSocket();
    await h.roomManager.handlePeerOpen(sock.ws, {
      connId: 'discard_peer',
      boardId: 'board_1',
      boardOwnerId: 'org_a',
      userId: 'user_owner',
      displayName: 'Owner',
      avatarUrl: null,
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    const createRes = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Discardable Draft',
        status: 'ready_for_review',
        draftSnapshot: {
          version: 1,
          boardId: 'board_1',
          shapes: [
            { id: 's1', type: 'sticky', x: 10, y: 20, width: 140, height: 90, text: 'Hello' },
            { id: 's2', type: 'sticky', x: 200, y: 20, width: 140, height: 90, text: 'Extra' },
          ],
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      draft: { draftId: string };
      activeDraftCount: number;
      maxActiveDrafts: number | null;
    };
    expect(created.activeDraftCount).toBe(1);
    expect(created.maxActiveDrafts).toBe(1);

    const discardRes = await h.app.request(`/api/boards/board_1/drafts/${created.draft.draftId}/reject`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ discard: true }),
    });
    expect(discardRes.status).toBe(200);
    const discardBody = (await discardRes.json()) as {
      ok: boolean;
      draft: { status: string };
      activeDraftCount: number;
    };
    expect(discardBody.ok).toBe(true);
    expect(discardBody.draft.status).toBe('discarded');
    expect(discardBody.activeDraftCount).toBe(0);

    const events = sock.controlEvents.filter((e) => e.type === 'draft_event');
    expect(events.some((e) => e.action === 'discarded' && e.activeDraftCount === 0)).toBe(true);

    // Quota is now freed so another draft can be created immediately on Free tier
    const secondRes = await h.app.request('/api/boards/board_1/drafts', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Replacement Draft',
        status: 'ready_for_review',
        draftSnapshot: {
          version: 1,
          boardId: 'board_1',
          shapes: [
            { id: 's1', type: 'sticky', x: 10, y: 20, width: 140, height: 90, text: 'Hello' },
          ],
        },
      }),
    });
    expect(secondRes.status).toBe(201);
    await h.roomManager.shutdown();
  });
});
