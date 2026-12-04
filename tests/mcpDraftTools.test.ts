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
  createCollaborationRoomManager,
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
import {
  buildMcpDraftReviewUrl,
  createInMemoryMcpWorkspaceBackend,
  createMcpRoutes,
  resolveMcpBoardOrDraftShapes,
  resolveMcpPublicBaseUrl,
} from '../server/routes/mcp';

const ORIGINAL_PUBLIC_APP_URL = process.env.PUBLIC_APP_URL;
const ORIGINAL_CORS_ORIGIN = process.env.CORS_ORIGIN;
const ORIGINAL_CORS_ORIGINS = process.env.CORS_ORIGINS;

afterEach(() => {
  setApiTokenVerifierForTests(null);
  if (ORIGINAL_PUBLIC_APP_URL === undefined) {
    delete process.env.PUBLIC_APP_URL;
  } else {
    process.env.PUBLIC_APP_URL = ORIGINAL_PUBLIC_APP_URL;
  }
  if (ORIGINAL_CORS_ORIGIN === undefined) {
    delete process.env.CORS_ORIGIN;
  } else {
    process.env.CORS_ORIGIN = ORIGINAL_CORS_ORIGIN;
  }
  if (ORIGINAL_CORS_ORIGINS === undefined) {
    delete process.env.CORS_ORIGINS;
  } else {
    process.env.CORS_ORIGINS = ORIGINAL_CORS_ORIGINS;
  }
});

function createMockSocket() {
  const controlEvents: CollabControlEvent[] = [];
  const ws: CollabSocket = {
    send(data) {
      const bytes =
        data instanceof Uint8Array
          ? data
          : data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new TextEncoder().encode(data);
      if (bytes[0] === CollabFrameType.CONTROL) {
        const parsed = decodeControlFrame(bytes);
        if (parsed) controlEvents.push(parsed);
      }
    },
    close() {},
  };
  return { ws, controlEvents };
}

function makeBoard(overrides: Partial<BoardAccessBoardRecord> = {}): BoardAccessBoardRecord {
  const now = new Date('2026-12-03T00:00:00.000Z');
  return {
    userId: 'org_alpha',
    workspaceId: 'org_alpha',
    projectId: 'default',
    boardId: 'board_arch',
    name: 'System Architecture',
    revision: 3,
    snapshot: {
      version: 1,
      boardId: 'board_arch',
      workspaceId: 'org_alpha',
      projectId: 'default',
      name: 'System Architecture',
      savedAt: now.toISOString(),
      language: 'en',
      shapes: [
        {
          id: 'frame-core',
          type: 'frame',
          x: 0,
          y: 0,
          width: 640,
          height: 360,
          title: 'Core Services',
          fill: '#f8fafc',
          stroke: '#cbd5e1',
          opacity: 1,
        },
        {
          id: 'node-api',
          type: 'rectangle',
          x: 40,
          y: 80,
          width: 220,
          height: 100,
          fill: '#eff6ff',
          stroke: '#2563eb',
          strokeWidth: 2,
          opacity: 1,
          text: 'API Gateway',
          frameId: 'frame-core',
        },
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

function createRbacMcpHarness(options: { isPremium?: boolean; initialBoards?: BoardAccessBoardRecord[] } = {}) {
  const boardsList = options.initialBoards ?? [makeBoard()];
  const accessRepo = createInMemoryBoardAccessRepository({
    boards: boardsList,
    premiumOwners: options.isPremium ? ['org_alpha'] : [],
  });
  const accessService = createBoardAccessService(accessRepo);

  const yjsRepo = createInMemoryYjsPersistenceRepository({
    boards: boardsList.map((b) => ({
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
  });
  const roomManager = createCollaborationRoomManager({
    persistence,
    subscribePermissionChanges: false,
  });
  const draftRepo = createInMemoryBoardDraftRepository();
  const draftService = createBoardDraftService(draftRepo);
  const backend = createInMemoryMcpWorkspaceBackend();

  const scopes: Record<string, AuthScope> = {
    'agent-alpha': {
      actorUserId: 'user_owner',
      dataOwnerId: 'org_alpha',
      workspaceId: 'org_alpha',
      orgId: 'org_alpha',
      authType: 'api_token',
      apiTokenId: 'tok_alpha',
      apiTokenName: 'Claude Code Agent',
      apiTokenAllowDirectWrite: false,
      claims: {},
    },
    'owner-alpha': {
      actorUserId: 'user_owner',
      actorName: 'Alice Owner',
      dataOwnerId: 'org_alpha',
      workspaceId: 'org_alpha',
      orgId: 'org_alpha',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_owner', name: 'Alice Owner' },
    },
    'viewer-alpha': {
      actorUserId: 'user_viewer',
      actorName: 'Vicky Viewer',
      dataOwnerId: 'org_other',
      workspaceId: 'org_other',
      authType: 'clerk',
      claims: { sub: 'user_viewer', name: 'Vicky Viewer' },
    },
    'commenter-alpha': {
      actorUserId: 'user_commenter',
      actorName: 'Carl Commenter',
      dataOwnerId: 'org_other',
      workspaceId: 'org_other',
      authType: 'clerk',
      claims: { sub: 'user_commenter', name: 'Carl Commenter' },
    },
    'ext-editor': {
      actorUserId: 'user_ext_editor',
      actorName: 'Eve External',
      dataOwnerId: 'org_partner',
      workspaceId: 'org_partner',
      orgId: 'org_partner',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_ext_editor', name: 'Eve External' },
    },
    'outsider-evil': {
      actorUserId: 'user_mallory',
      actorName: 'Mallory',
      dataOwnerId: 'org_evil',
      workspaceId: 'org_evil',
      orgId: 'org_evil',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_mallory', name: 'Mallory' },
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
    '/',
    createMcpRoutes({
      backend,
      authenticate,
      accessService,
      draftService,
      roomManager,
    }),
  );

  const callTool = async (
    token: string,
    name: string,
    args: Record<string, unknown>,
    extraHeaders: Record<string, string> = {},
  ) => {
    const res = await app.request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `call-${name}`,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    expect(res.status).toBe(200);
    const rpcBody = (await res.json()) as {
      result: { content: Array<{ text: string }>; isError?: boolean };
    };
    return {
      isError: rpcBody.result.isError ?? false,
      data: JSON.parse(rpcBody.result.content[0].text),
    };
  };

  return {
    app,
    backend,
    accessRepo,
    accessService,
    draftRepo,
    draftService,
    roomManager,
    scopes,
    callTool,
  };
}

describe('MCP AI Harness Draft Toolset & check_board_layout (P3-T1)', () => {
  test('runs end-to-end Verify & Fix loop: create_draft -> update_draft -> check_board_layout -> fix ops -> submit_draft -> list_drafts', async () => {
    process.env.PUBLIC_APP_URL = 'https://app.cattenbox.com/';
    const h = createRbacMcpHarness({ isPremium: true });
    const livePeer = createMockSocket();

    await h.roomManager.handlePeerOpen(livePeer.ws, {
      connId: 'peer-1',
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
      userId: 'user_owner',
      displayName: 'Alice Owner',
      avatarUrl: null,
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    // 1. create_draft with untrusted api_token (allowDirectWrite: false) succeeds & broadcasts `created`
    const created = await h.callTool('agent-alpha', 'create_draft', {
      boardId: 'board_arch',
      title: 'Add Redis & Worker Tier',
      summary: 'Adds Redis cache and async worker',
    });
    expect(created.isError).toBe(false);
    expect(created.data).toMatchObject({
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
      status: 'editing',
      baseRevision: 3,
      actorType: 'mcp_agent',
      actorName: 'Claude Code Agent',
      changeSummary: { added: 0, modified: 0, deleted: 0 },
    });
    const draftId = created.data.draftId as string;
    expect(draftId).toMatch(/^drf_/);
    expect(created.data.reviewUrl).toBe(
      `https://app.cattenbox.com/boards/board_arch?draft=${draftId}&owner=org_alpha`,
    );
    expect(
      livePeer.controlEvents.some(
        (e) => e.type === 'draft_event' && e.action === 'created' && e.draft.draftId === draftId,
      ),
    ).toBe(true);

    // 2. update_draft with ops introducing overlap, text overflow, frame out of bounds, and dangling connector
    const updatedBad = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId,
      ops: {
        addShapes: [
          {
            id: 'node-redis',
            type: 'rectangle',
            x: 80, // overlaps node-api [40..260, 80..180]
            y: 90,
            width: 140,
            height: 44, // too small for multi-line CJK text -> text_overflow
            text: 'Redis 集群缓存节点，负责热点会话与限流计数',
            fontSize: 18,
            frameId: 'frame-core',
          },
          {
            id: 'node-worker',
            type: 'rectangle',
            x: 560, // right edge = 760 > frame-core right 640 -> frame_out_of_bounds
            y: 80,
            width: 200,
            height: 100,
            text: 'Worker',
            frameId: 'frame-core',
          },
          {
            id: 'edge-broken',
            type: 'connector',
            points: [260, 130, 560, 130],
            startBindingId: 'node-api',
            endBindingId: 'ghost-node',
          },
        ],
      },
    });
    expect(updatedBad.isError).toBe(false);
    expect(updatedBad.data.status).toBe('editing');
    expect(updatedBad.data.shapeCount).toBe(5);
    expect(updatedBad.data.changeSummary).toMatchObject({ added: 3, modified: 0, deleted: 0 });
    expect(
      livePeer.controlEvents.some(
        (e) => e.type === 'draft_event' && e.action === 'updated' && e.draft.draftId === draftId,
      ),
    ).toBe(true);

    // 3. check_board_layout detects all 4 issue categories on the draft and persists layoutReport
    const badCheck = await h.callTool('agent-alpha', 'check_board_layout', {
      boardId: 'board_arch',
      draftId,
    });
    expect(badCheck.isError).toBe(false);
    expect(badCheck.data.ok).toBe(false);
    expect(badCheck.data.countsByCode.node_overlap).toBe(1);
    expect(badCheck.data.countsByCode.text_overflow).toBe(1);
    expect(badCheck.data.countsByCode.frame_out_of_bounds).toBe(1);
    expect(badCheck.data.countsByCode.dangling_connector).toBe(1);

    const persistedAfterCheck = await h.draftService.getDraft('org_alpha', 'board_arch', draftId);
    expect((persistedAfterCheck?.layoutReport as { ok?: boolean })?.ok).toBe(false);

    // 4. Agent uses suggestions via update_draft ops (updateShapes + deleteShapeIds) to fix every issue
    const overflowIssue = badCheck.data.issues.find(
      (i: { code: string }) => i.code === 'text_overflow',
    );
    const frameIssue = badCheck.data.issues.find(
      (i: { code: string }) => i.code === 'frame_out_of_bounds',
    );
    const fixed = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId,
      ops: {
        updateShapes: [
          {
            id: 'node-redis',
            x: 300,
            y: 80,
            width: Math.max(220, overflowIssue.suggestion.minSize.minWidth),
            height: overflowIssue.suggestion.minSize.minHeight,
          },
          {
            id: 'frame-core',
            ...frameIssue.suggestion.expandedFrame,
            height: Math.max(frameIssue.suggestion.expandedFrame.height, 380),
          },
          {
            id: 'edge-broken',
            endBindingId: 'node-redis',
          },
        ],
      },
    });
    expect(fixed.isError).toBe(false);

    // 5. submit_draft runs layout check, persists layoutReport + ready_for_review, broadcasts ready_for_review
    const submitted = await h.callTool('agent-alpha', 'submit_draft', {
      boardId: 'board_arch',
      draftId,
      summary: 'Verified clean layout with Redis & Worker nodes',
    });
    expect(submitted.isError).toBe(false);
    expect(submitted.data.status).toBe('ready_for_review');
    expect(submitted.data.layoutReport.ok).toBe(true);
    expect(submitted.data.layoutReport.issueCount).toBe(0);
    expect(submitted.data.reviewUrl).toBe(
      `https://app.cattenbox.com/boards/board_arch?draft=${draftId}&owner=org_alpha`,
    );
    expect(
      livePeer.controlEvents.some(
        (e) =>
          e.type === 'draft_event' &&
          e.action === 'ready_for_review' &&
          e.draft.draftId === draftId,
      ),
    ).toBe(true);

    // Idempotent re-submit on ready_for_review succeeds
    const reSubmitted = await h.callTool('agent-alpha', 'submit_draft', {
      boardId: 'board_arch',
      draftId,
    });
    expect(reSubmitted.isError).toBe(false);
    expect(reSubmitted.data.status).toBe('ready_for_review');

    // 6. list_drafts supports canonical statuses AND legacy aliases ('pending_review', 'rejected')
    const listedCanonical = await h.callTool('agent-alpha', 'list_drafts', {
      boardId: 'board_arch',
      status: 'ready_for_review',
    });
    expect(listedCanonical.isError).toBe(false);
    expect(listedCanonical.data.drafts).toHaveLength(1);
    expect(listedCanonical.data.drafts[0].draftId).toBe(draftId);
    expect(listedCanonical.data.drafts[0].layoutReport.ok).toBe(true);

    const listedAlias = await h.callTool('agent-alpha', 'list_drafts', {
      boardId: 'board_arch',
      status: 'pending_review',
    });
    expect(listedAlias.isError).toBe(false);
    expect(listedAlias.data.drafts).toHaveLength(1);

    // Reject the draft, verify 'rejected' alias finds it, and verify update_draft transitions back to 'editing'
    await h.draftService.rejectDraft('org_alpha', 'board_arch', draftId, 'Please add a sticky note');
    const listedRejectedAlias = await h.callTool('agent-alpha', 'list_drafts', {
      boardId: 'board_arch',
      status: 'rejected',
    });
    expect(listedRejectedAlias.data.drafts).toHaveLength(1);
    expect(listedRejectedAlias.data.drafts[0].status).toBe('changes_requested');
    expect(listedRejectedAlias.data.drafts[0].reviewNote).toBe('Please add a sticky note');

    const revised = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId,
      ops: { deleteShapeIds: ['edge-broken'] },
    });
    expect(revised.isError).toBe(false);
    expect(revised.data.status).toBe('editing');
    expect(revised.data.shapeCount).toBe(4);

    // Finalized (merged / discarded) drafts cannot be edited or submitted
    await h.draftService.markMerged('org_alpha', 'board_arch', draftId, 'ver_1');
    const editMerged = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId,
      title: 'Should fail',
    });
    expect(editMerged.isError).toBe(true);
    expect(editMerged.data.error).toContain('merged');

    const submitMerged = await h.callTool('agent-alpha', 'submit_draft', {
      boardId: 'board_arch',
      draftId,
    });
    expect(submitMerged.isError).toBe(true);

    await h.roomManager.shutdown();
  });

  test('enforces RBAC, cross-tenant isolation, and Free 1-active-draft quota', async () => {
    const h = createRbacMcpHarness({ isPremium: false });
    const now = new Date();

    await h.accessRepo.insertMember({
      memberId: 'mbr_v',
      boardOwnerId: 'org_alpha',
      boardId: 'board_arch',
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
      boardOwnerId: 'org_alpha',
      boardId: 'board_arch',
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
      boardOwnerId: 'org_alpha',
      boardId: 'board_arch',
      memberUserId: 'user_ext_editor',
      invitedEmail: 'eve@partner.com',
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    // 1. Free workspace allows 1 active draft; 2nd returns actionable draft_limit_reached error
    const firstDraft = await h.callTool('agent-alpha', 'create_draft', {
      boardId: 'board_arch',
      title: 'Draft #1',
    });
    expect(firstDraft.isError).toBe(false);
    const draftId = firstDraft.data.draftId as string;

    const secondDraft = await h.callTool('agent-alpha', 'create_draft', {
      boardId: 'board_arch',
      title: 'Draft #2 (over Free limit)',
    });
    expect(secondDraft.isError).toBe(true);
    expect(secondDraft.data.error).toContain('draft_limit_reached');

    // 2. Viewer & Commenter cannot create, update, or submit drafts
    for (const token of ['viewer-alpha', 'commenter-alpha']) {
      const deniedCreate = await h.callTool(token, 'create_draft', {
        boardId: 'board_arch',
        boardOwnerId: 'org_alpha',
        title: 'Unauthorized',
      });
      expect(deniedCreate.isError).toBe(true);
      expect(deniedCreate.data.error).toContain('Forbidden');

      const deniedUpdate = await h.callTool(token, 'update_draft', {
        boardId: 'board_arch',
        boardOwnerId: 'org_alpha',
        draftId,
        title: 'Unauthorized edit',
      });
      expect(deniedUpdate.isError).toBe(true);

      const deniedSubmit = await h.callTool(token, 'submit_draft', {
        boardId: 'board_arch',
        boardOwnerId: 'org_alpha',
        draftId,
      });
      expect(deniedSubmit.isError).toBe(true);
    }

    // 3. Viewer CAN call list_drafts & check_board_layout, but does NOT overwrite draft.layoutReport
    const viewerList = await h.callTool('viewer-alpha', 'list_drafts', {
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
    });
    expect(viewerList.isError).toBe(false);
    expect(viewerList.data.drafts).toHaveLength(1);

    const viewerCheck = await h.callTool('viewer-alpha', 'check_board_layout', {
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
      draftId,
    });
    expect(viewerCheck.isError).toBe(false);
    expect(viewerCheck.data.ok).toBe(true);
    const draftAfterViewerCheck = await h.draftService.getDraft('org_alpha', 'board_arch', draftId);
    expect(draftAfterViewerCheck?.layoutReport).toBeNull();

    // 4. Outsider from another org is strictly denied on all board/draft tools (no cross-tenant probing)
    const outsiderCheck = await h.callTool('outsider-evil', 'check_board_layout', {
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
    });
    expect(outsiderCheck.isError).toBe(true);
    expect(outsiderCheck.data.error).toContain('Forbidden');

    const outsiderDraftCheck = await h.callTool('outsider-evil', 'check_board_layout', {
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
      draftId,
    });
    expect(outsiderDraftCheck.isError).toBe(true);

    const outsiderList = await h.callTool('outsider-evil', 'list_drafts', {
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
    });
    expect(outsiderList.isError).toBe(true);

    const outsiderRead = await h.callTool('outsider-evil', 'read_board', {
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
    });
    expect(outsiderRead.isError).toBe(true);

    // 5. Cross-org explicit editor CAN read_board, update_draft, and submit_draft with &owner= in reviewUrl
    const extRead = await h.callTool('ext-editor', 'read_board', {
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
    });
    expect(extRead.isError).toBe(false);
    expect(extRead.data.boardId).toBe('board_arch');

    const extSubmit = await h.callTool(
      'ext-editor',
      'submit_draft',
      {
        boardId: 'board_arch',
        boardOwnerId: 'org_alpha',
        draftId,
      },
      {
        Origin: 'https://evil.attacker.com',
        'X-Forwarded-Host': 'evil.attacker.com',
      },
    );
    expect(extSubmit.isError).toBe(false);
    // Untrusted Origin / X-Forwarded-Host headers must never leak into reviewUrl
    expect(extSubmit.data.reviewUrl).toBe(
      `http://localhost:5173/boards/board_arch?draft=${draftId}&owner=org_alpha`,
    );

    await h.roomManager.shutdown();
  });

  test('resolves live Yjs room state in check_board_layout & Wave 2 seam resolveMcpBoardOrDraftShapes', async () => {
    const h = createRbacMcpHarness({ isPremium: true });
    const sock = createMockSocket();

    await h.roomManager.handlePeerOpen(sock.ws, {
      connId: 'live-1',
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
      userId: 'user_owner',
      displayName: 'Alice Owner',
      avatarUrl: null,
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    // Mutate live room with two overlapping shapes that are NOT yet projected to DB
    await h.roomManager.applyServerSnapshotToRoom(
      'org_alpha',
      'board_arch',
      {
        version: 1,
        boardId: 'board_arch',
        name: 'System Architecture',
        shapes: [
          { id: 'live-a', type: 'rectangle', x: 0, y: 0, width: 200, height: 100, text: 'A' },
          { id: 'live-b', type: 'rectangle', x: 50, y: 20, width: 200, height: 100, text: 'B' },
        ],
      },
      { revision: 4 },
    );

    // check_board_layout without draftId inspects the live room shapes!
    const liveLayout = await h.callTool('owner-alpha', 'check_board_layout', {
      boardId: 'board_arch',
    });
    expect(liveLayout.isError).toBe(false);
    expect(liveLayout.data.ok).toBe(false);
    expect(liveLayout.data.countsByCode.node_overlap).toBe(1);
    expect(liveLayout.data.issues[0].shapeIds).toEqual(['live-a', 'live-b']);

    // Wave 2 seam `resolveMcpBoardOrDraftShapes` returns live_room shapes for authorized actor
    const seamOk = await resolveMcpBoardOrDraftShapes({
      scope: h.scopes['owner-alpha'],
      boardId: 'board_arch',
      deps: {
        backend: h.backend,
        rbac: {
          accessService: h.accessService,
          draftService: h.draftService,
          roomManager: h.roomManager,
          getMaxActiveDrafts: async () => null,
        },
      },
    });
    expect(seamOk.ok).toBe(true);
    if (seamOk.ok) {
      expect(seamOk.source).toBe('live_room');
      expect(seamOk.shapes).toHaveLength(2);
      expect(seamOk.boardOwnerId).toBe('org_alpha');
    }

    // Wave 2 seam rejects outsider
    const seamDenied = await resolveMcpBoardOrDraftShapes({
      scope: h.scopes['outsider-evil'],
      boardId: 'board_arch',
      boardOwnerId: 'org_alpha',
      deps: {
        backend: h.backend,
        rbac: {
          accessService: h.accessService,
          draftService: h.draftService,
          roomManager: h.roomManager,
          getMaxActiveDrafts: async () => null,
        },
      },
    });
    expect(seamDenied.ok).toBe(false);

    await h.roomManager.shutdown();
  });

  test('review URL builder respects PUBLIC_APP_URL, CORS_ORIGIN fallback, localhost:5173 default, ignores spoofed headers, and always includes &owner=', async () => {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.CORS_ORIGIN;
    delete process.env.CORS_ORIGINS;
    expect(resolveMcpPublicBaseUrl()).toBe('http://localhost:5173');

    // Personal board (boardOwnerId === actorUserId) STILL includes &owner= so forwarded links never misroute
    expect(
      buildMcpDraftReviewUrl({
        boardId: 'b1',
        draftId: 'drf_1',
        boardOwnerId: 'user_1',
        actorUserId: 'user_1',
      }),
    ).toBe('http://localhost:5173/boards/b1?draft=drf_1&owner=user_1');

    expect(
      buildMcpDraftReviewUrl({
        boardId: 'b1',
        draftId: 'drf_1',
        boardOwnerId: 'org_team',
        actorUserId: 'user_1',
      }),
    ).toBe('http://localhost:5173/boards/b1?draft=drf_1&owner=org_team');

    // CORS_ORIGIN fallback works when PUBLIC_APP_URL is unset
    process.env.CORS_ORIGIN = 'https://cors-app.cattenbox.com/ignored-path,https://second.cattenbox.com';
    expect(resolveMcpPublicBaseUrl()).toBe('https://cors-app.cattenbox.com');
    delete process.env.CORS_ORIGIN;

    // Invalid PUBLIC_APP_URL protocol is ignored safely
    process.env.PUBLIC_APP_URL = 'javascript:alert(1)';
    expect(resolveMcpPublicBaseUrl()).toBe('http://localhost:5173');

    process.env.PUBLIC_APP_URL = 'https://whiteboard.cattenbox.com///';
    expect(resolveMcpPublicBaseUrl()).toBe('https://whiteboard.cattenbox.com');
  });

  test('works with in-memory backend mode (without accessService) and preserves cross-tenant denial', async () => {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.CORS_ORIGIN;
    delete process.env.CORS_ORIGINS;
    const tokenRepo = createInMemoryApiTokenRepository();
    const tokenService = createApiTokenService(tokenRepo);
    setApiTokenVerifierForTests(tokenService.verifyToken);

    const { rawToken } = await tokenService.createToken({
      userId: 'user_solo',
      actorUserId: 'user_solo',
      workspaceId: 'default',
      name: 'Solo Agent',
      allowDirectWrite: true,
    });

    const backend = createInMemoryMcpWorkspaceBackend();
    const app = new Hono();
    app.route('/', createMcpRoutes({ backend }));

    const callTool = async (
      name: string,
      args: Record<string, unknown>,
      extraHeaders: Record<string, string> = {},
    ) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawToken}`,
          ...extraHeaders,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `solo-${name}`,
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

    const board = await callTool('create_diagram_board', {
      name: 'Solo Board',
      diagramType: 'flowchart',
      nodes: [{ id: 'a', title: 'Start' }],
      edges: [],
    });
    expect(board.isError).toBe(false);
    const boardId = board.data.boardId as string;

    const draft = await callTool(
      'create_draft',
      { boardId, title: 'Solo Draft' },
      {
        Origin: 'https://evil.attacker.com',
        'X-Forwarded-Host': 'evil.attacker.com',
      },
    );
    expect(draft.isError).toBe(false);
    expect(draft.data.reviewUrl).toBe(
      `http://localhost:5173/boards/${boardId}?draft=${draft.data.draftId}&owner=user_solo`,
    );
    expect(draft.data.reviewUrl).not.toContain('evil.attacker.com');

    const submitted = await callTool(
      'submit_draft',
      { boardId, draftId: draft.data.draftId },
      {
        Origin: 'https://evil.attacker.com',
        'X-Forwarded-Host': 'evil.attacker.com',
      },
    );
    expect(submitted.isError).toBe(false);
    expect(submitted.data.reviewUrl).toBe(
      `http://localhost:5173/boards/${boardId}?draft=${draft.data.draftId}&owner=user_solo`,
    );
    expect(submitted.data.reviewUrl).not.toContain('evil.attacker.com');

    const crossTenantDenied = await callTool('check_board_layout', {
      boardId,
      boardOwnerId: 'other_user',
    });
    expect(crossTenantDenied.isError).toBe(true);
    expect(crossTenantDenied.data.error).toContain('Forbidden');
  });

  test('SECURITY: workspace-scoped API token cannot bypass into collaborator board in another workspace (explicit or omitted boardOwnerId), while Clerk JWT still succeeds', async () => {
    const boardAlpha = makeBoard({
      userId: 'org_alpha',
      workspaceId: 'org_alpha',
      boardId: 'board_alpha',
      name: 'Confidential Alpha Board',
    });
    const h = createRbacMcpHarness({ isPremium: true, initialBoards: [boardAlpha] });
    const now = new Date();

    // user_alice is an explicit `editor` collaborator on org_alpha's board_alpha
    await h.accessRepo.insertMember({
      memberId: 'mbr_alice_alpha',
      boardOwnerId: 'org_alpha',
      boardId: 'board_alpha',
      memberUserId: 'user_alice',
      invitedEmail: 'alice@example.com',
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    // Seed an existing draft on org_alpha:board_alpha so update_draft & submit_draft can be targeted too
    const seededDraft = await h.draftService.createDraft({
      boardOwnerId: 'org_alpha',
      boardId: 'board_alpha',
      baseRevision: boardAlpha.revision,
      baseSnapshot: boardAlpha.snapshot,
      draftSnapshot: boardAlpha.snapshot,
      title: 'Alpha Draft',
      summary: 'Seeded draft',
      status: 'editing',
      actorType: 'human',
      actorUserId: 'user_owner',
      actorName: 'Alice Owner',
      maxActiveDrafts: null,
    });
    expect(seededDraft.ok).toBe(true);
    const alphaDraftId = seededDraft.ok ? seededDraft.summary.draftId : '';

    // Register two scopes for the SAME user_alice:
    // 1. A workspace-scoped API token issued for ws_beta (NOT org_alpha!)
    h.scopes['alice-ws-beta-token'] = {
      actorUserId: 'user_alice',
      actorName: 'Alice',
      dataOwnerId: 'ws_beta',
      workspaceId: 'ws_beta',
      orgId: 'ws_beta',
      authType: 'api_token',
      apiTokenId: 'tok_ws_beta',
      apiTokenName: 'Beta Workspace Agent',
      apiTokenAllowDirectWrite: true,
      claims: { sub: 'user_alice' },
    };
    // 2. Interactive Clerk JWT session for user_alice
    h.scopes['alice-clerk-jwt'] = {
      actorUserId: 'user_alice',
      actorName: 'Alice Interactive',
      dataOwnerId: 'ws_beta',
      workspaceId: 'ws_beta',
      orgId: 'ws_beta',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: { sub: 'user_alice', name: 'Alice Interactive' },
    };

    const callToolsToTest: Array<{ name: string; baseArgs: Record<string, unknown> }> = [
      { name: 'read_board', baseArgs: { boardId: 'board_alpha' } },
      { name: 'list_drafts', baseArgs: { boardId: 'board_alpha' } },
      { name: 'check_board_layout', baseArgs: { boardId: 'board_alpha' } },
      { name: 'render_board_preview', baseArgs: { boardId: 'board_alpha' } },
      { name: 'create_draft', baseArgs: { boardId: 'board_alpha', title: 'Hijack' } },
      {
        name: 'update_draft',
        baseArgs: { boardId: 'board_alpha', draftId: alphaDraftId, title: 'Hijack' },
      },
      {
        name: 'submit_draft',
        baseArgs: { boardId: 'board_alpha', draftId: alphaDraftId },
      },
      {
        name: 'append_shapes_to_board',
        baseArgs: {
          boardId: 'board_alpha',
          shapes: [{ id: 's-evil', type: 'sticky', text: 'Exfil' }],
        },
      },
      {
        name: 'upsert_article',
        baseArgs: {
          boardId: 'board_alpha',
          title: 'Hijacked Doc',
          markdown: '# Unauthorized',
        },
      },
    ];

    // 1. With explicit boardOwnerId: 'org_alpha' -> EVERY tool MUST reject with Forbidden!
    for (const tc of callToolsToTest) {
      const res = await h.callTool('alice-ws-beta-token', tc.name, {
        ...tc.baseArgs,
        boardOwnerId: 'org_alpha',
      });
      expect(res.isError).toBe(true);
      expect(String(res.data.error)).toMatch(/Forbidden/i);
    }

    // 2. With boardOwnerId OMITTED -> EVERY tool MUST reject (never fall back via listMembersForActor)!
    for (const tc of callToolsToTest) {
      const res = await h.callTool('alice-ws-beta-token', tc.name, tc.baseArgs);
      expect(res.isError).toBe(true);
      expect(String(res.data.error)).toMatch(/Forbidden|not found/i);
    }

    // 3. Interactive Clerk JWT session for user_alice with boardOwnerId: 'org_alpha' STILL succeeds!
    const clerkRead = await h.callTool('alice-clerk-jwt', 'read_board', {
      boardId: 'board_alpha',
      boardOwnerId: 'org_alpha',
    });
    expect(clerkRead.isError).toBe(false);
    expect(clerkRead.data.boardId).toBe('board_alpha');

    const clerkList = await h.callTool('alice-clerk-jwt', 'list_drafts', {
      boardId: 'board_alpha',
      boardOwnerId: 'org_alpha',
    });
    expect(clerkList.isError).toBe(false);
    expect(clerkList.data.drafts).toHaveLength(1);

    const clerkLayout = await h.callTool('alice-clerk-jwt', 'check_board_layout', {
      boardId: 'board_alpha',
      boardOwnerId: 'org_alpha',
    });
    expect(clerkLayout.isError).toBe(false);

    const clerkUpdate = await h.callTool('alice-clerk-jwt', 'update_draft', {
      boardId: 'board_alpha',
      boardOwnerId: 'org_alpha',
      draftId: alphaDraftId,
      summary: 'Updated by Clerk editor',
    });
    expect(clerkUpdate.isError).toBe(false);

    await h.roomManager.shutdown();
  });

  test('check_board_layout frameId scoping errors on missing frame, preserves whole-board layoutReport, and update_draft clears stale layoutReport while preserving ready_for_review on metadata-only edits', async () => {
    const h = createRbacMcpHarness({ isPremium: true });

    const created = await h.callTool('agent-alpha', 'create_draft', {
      boardId: 'board_arch',
      title: 'Multi-frame Draft',
      shapes: [
        {
          id: 'frame-clean',
          type: 'frame',
          x: 0,
          y: 0,
          width: 480,
          height: 280,
          title: 'Clean Region',
        },
        {
          id: 'clean-node',
          type: 'rectangle',
          x: 40,
          y: 80,
          width: 200,
          height: 90,
          text: 'Healthy Node',
          frameId: 'frame-clean',
        },
        {
          id: 'frame-bad',
          type: 'frame',
          x: 600,
          y: 0,
          width: 480,
          height: 280,
          title: 'Overlapping Region',
        },
        {
          id: 'bad-a',
          type: 'rectangle',
          x: 640,
          y: 80,
          width: 200,
          height: 100,
          text: 'A',
          frameId: 'frame-bad',
        },
        {
          id: 'bad-b',
          type: 'rectangle',
          x: 680,
          y: 90,
          width: 200,
          height: 100,
          text: 'B',
          frameId: 'frame-bad',
        },
      ],
    });
    expect(created.isError).toBe(false);
    const draftId = created.data.draftId as string;

    // 1. Non-existent frameId returns isError: true (NOT false-positive ok: true)
    const missingFrameCheck = await h.callTool('agent-alpha', 'check_board_layout', {
      boardId: 'board_arch',
      draftId,
      frameId: 'frame-does-not-exist',
    });
    expect(missingFrameCheck.isError).toBe(true);
    expect(String(missingFrameCheck.data.error)).toContain('frame-does-not-exist');

    // 2. Whole-board layout check records ok: false on draft.layoutReport
    const wholeBoardCheck = await h.callTool('agent-alpha', 'check_board_layout', {
      boardId: 'board_arch',
      draftId,
    });
    expect(wholeBoardCheck.isError).toBe(false);
    expect(wholeBoardCheck.data.ok).toBe(false);
    expect(wholeBoardCheck.data.countsByCode.node_overlap).toBe(1);

    const beforePartial = await h.draftService.getDraft('org_alpha', 'board_arch', draftId);
    expect((beforePartial?.layoutReport as { ok?: boolean; issueCount?: number })?.ok).toBe(false);
    expect((beforePartial?.layoutReport as { issueCount?: number })?.issueCount).toBe(1);

    // 3. Valid frameId check on clean frame returns ok: true WITHOUT overwriting whole-board layoutReport
    const partialCleanCheck = await h.callTool('agent-alpha', 'check_board_layout', {
      boardId: 'board_arch',
      draftId,
      frameId: 'frame-clean',
    });
    expect(partialCleanCheck.isError).toBe(false);
    expect(partialCleanCheck.data.ok).toBe(true);
    expect(partialCleanCheck.data.issueCount).toBe(0);

    const afterPartial = await h.draftService.getDraft('org_alpha', 'board_arch', draftId);
    expect((afterPartial?.layoutReport as { ok?: boolean; issueCount?: number })?.ok).toBe(false);
    expect((afterPartial?.layoutReport as { issueCount?: number })?.issueCount).toBe(1);

    // 4. Fix shapes and submit -> ready_for_review with ok: true layoutReport
    const fixShapes = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId,
      ops: { updateShapes: [{ id: 'bad-b', x: 860, y: 80 }] },
    });
    expect(fixShapes.isError).toBe(false);
    // Shape mutation MUST clear stale layoutReport to null!
    const afterFixBeforeSubmit = await h.draftService.getDraft('org_alpha', 'board_arch', draftId);
    expect(afterFixBeforeSubmit?.layoutReport).toBeNull();

    const submitted = await h.callTool('agent-alpha', 'submit_draft', {
      boardId: 'board_arch',
      draftId,
    });
    expect(submitted.isError).toBe(false);
    expect(submitted.data.status).toBe('ready_for_review');
    expect(submitted.data.layoutReport.ok).toBe(true);

    // 5. Metadata-only update_draft (title & summary only) preserves ready_for_review & layoutReport!
    const metaOnly = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId,
      title: 'Polished Title',
      summary: 'Polished Summary',
    });
    expect(metaOnly.isError).toBe(false);
    expect(metaOnly.data.status).toBe('ready_for_review');
    expect(metaOnly.data.title).toBe('Polished Title');
    const afterMetaOnly = await h.draftService.getDraft('org_alpha', 'board_arch', draftId);
    expect(afterMetaOnly?.status).toBe('ready_for_review');
    expect((afterMetaOnly?.layoutReport as { ok?: boolean })?.ok).toBe(true);

    // 6. Subsequent shape edit clears layoutReport to null AND transitions ready_for_review -> editing!
    const shapeEditAfterSubmit = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId,
      ops: { updateShapes: [{ id: 'clean-node', text: 'Modified Text' }] },
    });
    expect(shapeEditAfterSubmit.isError).toBe(false);
    expect(shapeEditAfterSubmit.data.status).toBe('editing');
    const afterShapeEdit = await h.draftService.getDraft('org_alpha', 'board_arch', draftId);
    expect(afterShapeEdit?.status).toBe('editing');
    expect(afterShapeEdit?.layoutReport).toBeNull();

    await h.roomManager.shutdown();
  });

  test('validates malformed shape fields & unsafe media URLs on create_draft/update_draft, accepts valid rich shapes, and prevents render_board_preview 500 on corrupted legacy data', async () => {
    const h = createRbacMcpHarness({ isPremium: true });

    const invalidPayloads: Array<{ label: string; shape: Record<string, unknown> }> = [
      {
        label: 'article.title non-string',
        shape: { id: 'a1', type: 'article', x: 0, y: 0, width: 260, height: 150, articleId: 'art-1', title: 123 },
      },
      {
        label: 'rectangle.text non-string object',
        shape: { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 200, height: 100, text: { bad: 1 } },
      },
      {
        label: 'connector.label non-string array',
        shape: { id: 'c1', type: 'connector', points: [0, 0, 100, 0], label: ['bad'] },
      },
      {
        label: 'frame.title non-string number',
        shape: { id: 'f1', type: 'frame', x: 0, y: 0, width: 400, height: 300, title: 42 },
      },
      {
        label: 'image.src javascript protocol',
        shape: { id: 'i1', type: 'image', x: 0, y: 0, width: 240, height: 160, src: 'javascript:alert(1)' },
      },
      {
        label: 'video.src file protocol',
        shape: { id: 'v1', type: 'video', x: 0, y: 0, width: 240, height: 160, src: 'file:///etc/passwd' },
      },
      {
        label: 'image.src data protocol',
        shape: { id: 'i2', type: 'image', x: 0, y: 0, width: 240, height: 160, src: 'data:text/html,<h1>x</h1>' },
      },
      {
        label: 'video.posterUrl vbscript protocol',
        shape: {
          id: 'v2',
          type: 'video',
          x: 0,
          y: 0,
          width: 240,
          height: 160,
          src: 'https://cdn.example.com/v.mp4',
          posterUrl: 'vbscript:msgbox(1)',
        },
      },
      {
        label: 'pdfPage.src protocol-relative URL',
        shape: {
          id: 'p1',
          type: 'pdfPage',
          x: 0,
          y: 0,
          width: 260,
          height: 190,
          fileName: 'spec.pdf',
          src: '//evil.example.com/spec.pdf',
        },
      },
    ];

    for (const tc of invalidPayloads) {
      const res = await h.callTool('agent-alpha', 'create_draft', {
        boardId: 'board_arch',
        title: `Bad: ${tc.label}`,
        shapes: [tc.shape],
      });
      expect(res.isError).toBe(true);
    }

    // Valid image, video, article, boardRef, and pdfPage shapes normalize cleanly!
    const validDraft = await h.callTool('agent-alpha', 'create_draft', {
      boardId: 'board_arch',
      title: 'Valid Rich Media Draft',
      shapes: [
        {
          id: 'img-rel',
          type: 'image',
          x: 0,
          y: 0,
          width: 260,
          height: 160,
          src: '/api/assets/diagram-1.png',
          name: 'Diagram 1',
        },
        {
          id: 'img-https',
          type: 'image',
          x: 300,
          y: 0,
          width: 260,
          height: 160,
          src: 'https://assets.cattenbox.com/shot.png',
          name: 'Shot',
        },
        {
          id: 'vid-1',
          type: 'video',
          x: 600,
          y: 0,
          width: 280,
          height: 170,
          src: '/api/assets/demo.mp4',
          posterUrl: '/api/assets/demo-poster.jpg',
          name: 'Demo',
        },
        {
          id: 'art-1',
          type: 'article',
          x: 0,
          y: 220,
          width: 280,
          height: 150,
          articleId: 'article-spec-1',
          title: 'Design Spec',
          excerpt: 'Overview',
        },
        {
          id: 'ref-1',
          type: 'boardRef',
          x: 320,
          y: 220,
          width: 260,
          height: 130,
          targetBoardId: 'board-sub',
          title: 'Sub Board',
          shapeCount: 12,
        },
        {
          id: 'pdf-1',
          type: 'pdfPage',
          x: 620,
          y: 220,
          width: 260,
          height: 190,
          fileName: 'rfc.pdf',
          pageNumber: 2,
          totalPages: 10,
          excerptText: 'Section 2',
          src: '/api/assets/rfc.pdf',
        },
      ],
    });
    expect(validDraft.isError).toBe(false);
    const validDraftId = validDraft.data.draftId as string;

    // Also verify update_draft rejects malformed patches cleanly
    const badUpdate = await h.callTool('agent-alpha', 'update_draft', {
      boardId: 'board_arch',
      draftId: validDraftId,
      ops: { updateShapes: [{ id: 'art-1', title: 999 }] },
    });
    expect(badUpdate.isError).toBe(true);

    // Seed a legacy/corrupted draft directly in repository with non-string fields and negative-width rotated frame;
    // MCP render_board_preview MUST return HTTP 200 with a valid PNG (never HTTP 500 TypeError)!
    const legacyDraft = await h.draftService.createDraft({
      boardOwnerId: 'org_alpha',
      boardId: 'board_arch',
      baseRevision: 3,
      baseSnapshot: { version: 1, boardId: 'board_arch', shapes: [] },
      draftSnapshot: {
        version: 1,
        boardId: 'board_arch',
        shapes: [
          {
            id: 'legacy-frame',
            type: 'frame',
            x: 320,
            y: 240,
            width: -280,
            height: -180,
            rotation: 15,
            title: 42,
          },
          {
            id: 'legacy-rect',
            type: 'rectangle',
            x: 40,
            y: 40,
            width: 200,
            height: 100,
            text: { corrupted: true },
          },
          {
            id: 'legacy-conn',
            type: 'connector',
            points: [40, 40, 240, 140],
            label: ['bad'],
          },
        ],
      },
      title: 'Corrupted Legacy Draft',
      summary: '',
      status: 'editing',
      actorType: 'human',
      actorUserId: 'user_owner',
      actorName: 'Alice Owner',
      maxActiveDrafts: null,
    });
    expect(legacyDraft.ok).toBe(true);
    const legacyDraftId = legacyDraft.ok ? legacyDraft.summary.draftId : '';

    const previewRes = await h.app.request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer agent-alpha',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'preview-legacy',
        method: 'tools/call',
        params: {
          name: 'render_board_preview',
          arguments: {
            boardId: 'board_arch',
            draftId: legacyDraftId,
          },
        },
      }),
    });
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      result: {
        isError?: boolean;
        content: Array<{ type: string; data?: string; mimeType?: string; text?: string }>;
      };
    };
    expect(previewBody.result.isError).toBeUndefined();
    const imgBlock = previewBody.result.content.find((c) => c.type === 'image');
    expect(imgBlock?.mimeType).toBe('image/png');
    expect(imgBlock?.data?.length).toBeGreaterThan(100);

    await h.roomManager.shutdown();
  });
});
