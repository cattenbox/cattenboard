import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  buildCollaborationEntitlements,
  PREMIUM_VERSION_HISTORY_LIMIT,
} from '../server/billing';
import {
  clearBoardPermissionListenersForTests,
  createBoardAccessService,
  createInMemoryBoardAccessRepository,
  onBoardPermissionChanged,
  type BoardAccessBoardRecord,
  type BoardPermissionChangedEvent,
} from '../server/boardAccess';
import {
  createBoardCommentService,
  createInMemoryBoardCommentRepository,
} from '../server/boardComments';
import {
  createBoardVersionService,
  createInMemoryBoardVersionRepository,
} from '../server/boardVersions';
import type { AuthResult, AuthScope } from '../server/lib/auth';
import { createArticlesRoutes, type StoredArticleRow } from '../server/routes/articles';
import { createBoardCommentsRoutes } from '../server/routes/boardComments';
import { createBoardsRoutes } from '../server/routes/boards';
import { createBoardVersionsRoutes } from '../server/routes/boardVersions';
import { createCollaborationRoutes } from '../server/routes/collaboration';
import { createWsTicketStore } from '../server/wsTicket';
import {
  FREE_ACTIVE_DRAFT_LIMIT,
  FREE_CONCURRENT_EDITOR_LIMIT,
  FREE_VERSION_HISTORY_LIMIT,
  WS_TICKET_TTL_SECONDS,
} from '../shared/collaboration';

afterEach(() => {
  clearBoardPermissionListenersForTests();
});

const SAMPLE_SNAPSHOT = {
  version: 1,
  boardId: 'board-alpha',
  name: 'Architecture Board',
  savedAt: '2026-12-01T10:00:00.000Z',
  language: 'en',
  shapes: [
    { id: 'art-card-1', type: 'article', articleId: 'art-linked-1', x: 0, y: 0, width: 240, height: 140 },
    { id: 's-1', type: 'sticky', text: 'System overview', x: 300, y: 0, width: 180, height: 120 },
  ],
  viewport: { scale: 1, position: { x: 0, y: 0 } },
};

const ACTORS: Record<string, AuthScope> = {
  'owner-token': {
    actorUserId: 'user_alice',
    actorEmail: 'alice@org-a.com',
    actorEmailVerified: true,
    actorName: 'Alice Admin',
    dataOwnerId: 'org_a',
    workspaceId: 'org_a',
    orgId: 'org_a',
    orgSlug: 'org-a',
    orgRole: 'org:admin',
    authType: 'clerk',
    claims: {
      sub: 'user_alice',
      email: 'alice@org-a.com',
      email_verified: true,
      name: 'Alice Admin',
      image_url: 'https://img.example.com/alice.png',
      org_id: 'org_a',
      org_role: 'org:admin',
    },
  },
  'org-member-token': {
    actorUserId: 'user_member',
    actorEmail: 'member@org-a.com',
    actorEmailVerified: true,
    actorName: 'Mike Member',
    dataOwnerId: 'org_a',
    workspaceId: 'org_a',
    orgId: 'org_a',
    orgSlug: 'org-a',
    orgRole: 'org:member',
    authType: 'clerk',
    claims: {
      sub: 'user_member',
      email: 'member@org-a.com',
      email_verified: true,
      name: 'Mike Member',
      org_id: 'org_a',
      org_role: 'org:member',
    },
  },
  'api-token': {
    actorUserId: 'user_alice',
    dataOwnerId: 'org_a',
    workspaceId: 'org_a',
    orgId: 'org_a',
    authType: 'api_token',
    apiTokenId: 'tok_123',
    apiTokenName: 'Claude MCP',
    apiTokenAllowDirectWrite: false,
    claims: { sub: 'user_alice', token_id: 'tok_123' },
  },
  'ext-editor-token': {
    actorUserId: 'user_bob',
    actorEmail: 'bob@org-b.com',
    actorEmailVerified: true,
    actorName: 'Bob External Editor',
    dataOwnerId: 'org_b',
    workspaceId: 'org_b',
    orgId: 'org_b',
    orgSlug: 'org-b',
    orgRole: 'org:admin',
    authType: 'clerk',
    claims: {
      sub: 'user_bob',
      email: 'bob@org-b.com',
      email_verified: true,
      name: 'Bob External Editor',
      org_id: 'org_b',
      org_role: 'org:admin',
    },
  },
  'ext-commenter-token': {
    actorUserId: 'user_carol',
    actorEmail: 'carol@org-c.com',
    actorEmailVerified: true,
    actorName: 'Carol Commenter',
    dataOwnerId: 'user_carol',
    workspaceId: 'default',
    authType: 'clerk',
    claims: {
      sub: 'user_carol',
      email: 'carol@org-c.com',
      email_verified: true,
      name: 'Carol Commenter',
    },
  },
  'ext-viewer-token': {
    actorUserId: 'user_dave',
    actorEmail: 'dave@org-d.com',
    actorEmailVerified: true,
    actorName: 'Dave Viewer',
    dataOwnerId: 'user_dave',
    workspaceId: 'default',
    authType: 'clerk',
    claims: {
      sub: 'user_dave',
      email: 'dave@org-d.com',
      email_verified: true,
      name: 'Dave Viewer',
    },
  },
  'outsider-token': {
    actorUserId: 'user_eve',
    actorEmail: 'eve@other.io',
    actorEmailVerified: true,
    actorName: 'Eve Outsider',
    dataOwnerId: 'user_eve',
    workspaceId: 'default',
    authType: 'clerk',
    claims: {
      sub: 'user_eve',
      email: 'eve@other.io',
      email_verified: true,
      name: 'Eve Outsider',
    },
  },
};

function createTestAuthenticator() {
  return async (authHeader?: string): Promise<AuthResult> => {
    const raw = authHeader?.replace(/^Bearer\s+/i, '').trim() ?? '';
    const scope = ACTORS[raw];
    if (!scope) {
      return { ok: false, status: 401, error: 'Unauthorized' };
    }
    return { ok: true, scope };
  };
}

function setupHarness(options: { isPremium?: boolean; initialTimeMs?: number } = {}) {
  let clockMs = options.initialTimeMs ?? new Date('2026-12-01T12:00:00.000Z').getTime();
  const getNow = () => new Date(clockMs);
  const advanceMs = (delta: number) => {
    clockMs += delta;
  };

  const legacyPublicShareId = `board_${'a'.repeat(32)}`;
  const boardRow: BoardAccessBoardRecord = {
    userId: 'org_a',
    workspaceId: 'org_a',
    projectId: 'default',
    boardId: 'board-alpha',
    name: 'Architecture Board',
    revision: 1,
    snapshot: SAMPLE_SNAPSHOT,
    publicShareId: legacyPublicShareId,
    sharedAt: new Date('2026-12-01T10:00:00.000Z'),
    shareIncludesArticles: true,
    allowPublicComments: true,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    updatedAt: new Date('2026-12-01T10:00:00.000Z'),
  };

  const accessRepo = createInMemoryBoardAccessRepository({
    boards: [boardRow],
    premiumOwners: options.isPremium ? ['org_a'] : [],
    articles: [{ userId: 'org_a', articleId: 'art-linked-1', boardId: 'board-alpha' }],
  });
  const accessService = createBoardAccessService(accessRepo, { now: getNow });

  const commentRepo = createInMemoryBoardCommentRepository([
    {
      userId: 'org_a',
      boardId: 'board-alpha',
      publicShareId: legacyPublicShareId,
      sharedAt: boardRow.sharedAt,
      shareIncludesArticles: true,
      allowPublicComments: true,
    },
  ]);
  const commentService = createBoardCommentService(commentRepo, { now: getNow });

  const versionRepo = createInMemoryBoardVersionRepository([
    {
      userId: 'org_a',
      workspaceId: 'org_a',
      projectId: 'default',
      boardId: 'board-alpha',
      name: 'Architecture Board',
      revision: 1,
      snapshot: SAMPLE_SNAPSHOT,
    },
  ]);
  const versionService = createBoardVersionService(versionRepo, { now: getNow });

  const articleStore = new Map<string, StoredArticleRow>([
    [
      'org_a:art-linked-1',
      {
        userId: 'org_a',
        workspaceId: 'org_a',
        projectId: 'default',
        articleId: 'art-linked-1',
        title: 'Linked Architecture Spec',
        excerpt: 'Core design notes',
        content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Spec' }] }] },
        html: '<p>Spec</p>',
        revision: 1,
        boardId: 'board-alpha',
      },
    ],
  ]);

  const ticketStore = createWsTicketStore({
    secret: 'test-super-secret-key-for-hmac-256',
    ttlSeconds: WS_TICKET_TTL_SECONDS,
    now: getNow,
  });

  const savedBoardOwners: string[] = [];
  const deletedBoards: Array<{ ownerId: string; boardId: string }> = [];

  const saveBoard = async (input: {
    userId: string;
    workspaceId: string;
    projectId: string;
    boardId: string;
    name: string;
    snapshot: Record<string, unknown>;
    baseRevision?: number;
    checkpointLabel?: string;
  }) => {
    savedBoardOwners.push(input.userId);
    const existing = await accessRepo.findBoard(input.userId, input.boardId);
    const nextRevision = (existing?.revision ?? 0) + 1;
    const updated: BoardAccessBoardRecord = {
      userId: input.userId,
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      boardId: input.boardId,
      name: input.name,
      revision: nextRevision,
      snapshot: input.snapshot,
      publicShareId: existing?.publicShareId ?? null,
      sharedAt: existing?.sharedAt ?? null,
      shareIncludesArticles: existing?.shareIncludesArticles ?? false,
      allowPublicComments: existing?.allowPublicComments ?? false,
      createdAt: existing?.createdAt ?? getNow(),
      updatedAt: getNow(),
    };
    accessRepo.upsertBoard(updated);
    versionRepo.setBoard({
      userId: input.userId,
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      boardId: input.boardId,
      name: input.name,
      revision: nextRevision,
      snapshot: input.snapshot,
    });
    return { ok: true as const, revision: nextRevision };
  };

  const authenticate = createTestAuthenticator();
  const mockAiDeps = {
    authenticate,
    resolveAccess: accessService.resolveBoardAccess,
    getGatewayConfig: () => ({
      baseUrl: 'https://br-test-api.ai.c-5.ap-southeast-1.aws.neon.tech',
      token: 'nt_test_rbac_key',
    }),
    moderate: async () => 'allow' as const,
    enforceUsage: async () => undefined,
    callAiGateway: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  clusters: [{ title: 'Core', color: '#bfdbfe', itemIds: ['s1'] }],
                  summary: 'Summary',
                  actionItems: ['Ship'],
                  title: 'Synthesized',
                  excerpt: 'Short',
                  markdown: '## Notes',
                  name: 'Flow',
                  type: 'flowchart',
                  nodes: [{ id: 'n1', title: 'Start' }],
                  edges: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  };

  const api = new Hono();
  api.route('/', createCollaborationRoutes({ accessService, authenticate, ticketStore, now: getNow }));
  api.route(
    '/',
    createBoardsRoutes({
      authenticate,
      resolveAccess: accessService.resolveBoardAccess,
      saveBoard,
      deleteBoard: async (ownerId, boardId) => {
        deletedBoards.push({ ownerId, boardId });
        accessRepo.deleteBoard(ownerId, boardId);
      },
      saveShareState: async (ownerId, boardId, state) => {
        const existing = await accessRepo.findBoard(ownerId, boardId);
        if (existing) {
          accessRepo.upsertBoard({
            ...existing,
            publicShareId: state.publicShareId,
            sharedAt: state.sharedAt,
            shareIncludesArticles: state.shareIncludesArticles,
            allowPublicComments: state.allowPublicComments ?? false,
          });
        }
      },
      aiDeps: mockAiDeps,
    }),
  );
  api.route(
    '/',
    createArticlesRoutes({
      authenticate,
      accessService,
      loadArticle: async (ownerId, articleId) => articleStore.get(`${ownerId}:${articleId}`) ?? null,
      upsertArticle: async (row) => {
        articleStore.set(`${row.userId}:${row.articleId}`, { ...row });
        accessRepo.upsertArticleTarget({
          userId: row.userId,
          articleId: row.articleId,
          boardId: row.boardId,
        });
      },
      deleteArticle: async (ownerId, articleId) => {
        articleStore.delete(`${ownerId}:${articleId}`);
      },
      aiDeps: mockAiDeps,
    }),
  );
  api.route(
    '/',
    createBoardCommentsRoutes({
      service: commentService,
      authenticate,
      resolveAccess: accessService.resolveBoardAccess,
    }),
  );
  api.route(
    '/',
    createBoardVersionsRoutes({
      service: versionService,
      authenticate,
      saveBoard,
      resolveAccess: accessService.resolveBoardAccess,
    }),
  );

  const app = new Hono();
  app.route('/api', api);
  app.route('/', api);

  return {
    app,
    accessRepo,
    accessService,
    commentRepo,
    versionRepo,
    versionService,
    articleStore,
    ticketStore,
    legacyPublicShareId,
    savedBoardOwners,
    deletedBoards,
    getNow,
    advanceMs,
  };
}

describe('Commercial collaboration entitlements (Free vs Premium)', () => {
  test('computes exact Free and Premium collaboration limits', () => {
    const free = buildCollaborationEntitlements(false);
    expect(free).toEqual({
      tier: 'free',
      isPremium: false,
      maxConcurrentEditors: FREE_CONCURRENT_EDITOR_LIMIT, // 3
      maxActiveDrafts: FREE_ACTIVE_DRAFT_LIMIT, // 1
      maxVisibleVersions: FREE_VERSION_HISTORY_LIMIT, // 10
      canInviteExternalCollaborators: false,
      canCreatePrivilegedShareLinks: false,
    });

    const premium = buildCollaborationEntitlements(true);
    expect(premium).toEqual({
      tier: 'premium',
      isPremium: true,
      maxConcurrentEditors: null,
      maxActiveDrafts: null,
      maxVisibleVersions: PREMIUM_VERSION_HISTORY_LIMIT, // 50
      canInviteExternalCollaborators: true,
      canCreatePrivilegedShareLinks: true,
    });
  });
});

describe('resolveBoardAccess priority, cross-org boardOwnerId resolution, and login gates', () => {
  test('resolves org:admin -> owner, org:member -> editor, API token -> editor, and explicit board_members override', async () => {
    const { accessRepo, accessService, getNow } = setupHarness({ isPremium: true });

    const adminRes = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: ACTORS['owner-token'],
    });
    expect(adminRes.ok).toBe(true);
    if (adminRes.ok) {
      expect(adminRes.role).toBe('owner');
      expect(adminRes.via).toBe('owner_workspace');
      expect(adminRes.boardOwnerId).toBe('org_a');
      expect(adminRes.isOwnerWorkspacePremium).toBe(true);
    }

    const memberRes = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: ACTORS['org-member-token'],
    });
    expect(memberRes.ok).toBe(true);
    if (memberRes.ok) {
      expect(memberRes.role).toBe('editor');
      expect(memberRes.via).toBe('owner_workspace');
    }

    // API token never elevates to owner
    const tokenRes = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: ACTORS['api-token'],
    });
    expect(tokenRes.ok).toBe(true);
    if (tokenRes.ok) {
      expect(tokenRes.role).toBe('editor');
      expect(tokenRes.canDelete).toBe(false);
      expect(tokenRes.canManageSharing).toBe(false);
    }

    // Explicit per-board override downgrades internal org member to viewer
    await accessRepo.insertMember({
      memberId: 'mbr_override_1',
      boardOwnerId: 'org_a',
      boardId: 'board-alpha',
      memberUserId: 'user_member',
      invitedEmail: 'member@org-a.com',
      role: 'viewer',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_alice',
      acceptedAt: getNow(),
      createdAt: getNow(),
      updatedAt: getNow(),
    });

    const overriddenRes = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: ACTORS['org-member-token'],
    });
    expect(overriddenRes.ok).toBe(true);
    if (overriddenRes.ok) {
      expect(overriddenRes.role).toBe('viewer');
      expect(overriddenRes.via).toBe('explicit_member');
      expect(overriddenRes.canEdit).toBe(false);
    }
  });

  test('auto-resolves cross-org boardOwnerId without ?owner= and auto-activates email invites on first login', async () => {
    const { accessRepo, accessService, getNow } = setupHarness({ isPremium: true });

    // Invite Bob purely by email (pending, memberUserId = null)
    await accessRepo.insertMember({
      memberId: 'mbr_bob_pending',
      boardOwnerId: 'org_a',
      boardId: 'board-alpha',
      memberUserId: null,
      invitedEmail: 'bob@org-b.com',
      role: 'editor',
      status: 'pending',
      inviteTokenHash: null,
      invitedBy: 'user_alice',
      acceptedAt: null,
      createdAt: getNow(),
      updatedAt: getNow(),
    });

    // Bob accesses board-alpha WITHOUT passing requestedOwnerId — resolves to org_a instead of 404!
    const bobAccess = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: ACTORS['ext-editor-token'],
    });
    expect(bobAccess.ok).toBe(true);
    if (bobAccess.ok) {
      expect(bobAccess.boardOwnerId).toBe('org_a');
      expect(bobAccess.role).toBe('editor');
      expect(bobAccess.via).toBe('explicit_member');
    }

    // Verify memberUserId was bound and status flipped to active
    const persisted = await accessRepo.findMemberById('org_a', 'board-alpha', 'mbr_bob_pending');
    expect(persisted?.memberUserId).toBe('user_bob');
    expect(persisted?.status).toBe('active');
    expect(persisted?.acceptedAt).toBeTruthy();

    // Uninvited outsider gets 403 when targeting org_a explicitly, or 404 when omitting owner
    const outsiderExplicit = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: ACTORS['outsider-token'],
      requestedOwnerId: 'org_a',
    });
    expect(outsiderExplicit.ok).toBe(false);
    if (!outsiderExplicit.ok) {
      expect(outsiderExplicit.status).toBe(403);
      expect(outsiderExplicit.code).toBe('forbidden');
    }
  });

  test('enforces strict login_required (401) for anonymous access to editor/commenter share links while allowing anonymous viewer links', async () => {
    const { accessRepo, accessService, legacyPublicShareId, getNow } = setupHarness({ isPremium: true });

    const viewerToken = `sh_${'1'.repeat(32)}`;
    const commenterToken = `sh_${'2'.repeat(32)}`;
    const editorToken = `sh_${'3'.repeat(32)}`;

    await accessRepo.insertShareLink({
      linkId: 'shl_viewer',
      boardOwnerId: 'org_a',
      boardId: 'board-alpha',
      shareToken: viewerToken,
      role: 'viewer',
      requireAuth: false,
      includeArticles: false,
      expiresAt: null,
      revokedAt: null,
      createdBy: 'user_alice',
      createdAt: getNow(),
    });
    await accessRepo.insertShareLink({
      linkId: 'shl_commenter',
      boardOwnerId: 'org_a',
      boardId: 'board-alpha',
      shareToken: commenterToken,
      role: 'commenter',
      requireAuth: false, // Even if misconfigured in DB, commenter MUST still require login!
      includeArticles: false,
      expiresAt: null,
      revokedAt: null,
      createdBy: 'user_alice',
      createdAt: getNow(),
    });
    await accessRepo.insertShareLink({
      linkId: 'shl_editor',
      boardOwnerId: 'org_a',
      boardId: 'board-alpha',
      shareToken: editorToken,
      role: 'editor',
      requireAuth: true,
      includeArticles: true,
      expiresAt: null,
      revokedAt: null,
      createdBy: 'user_alice',
      createdAt: getNow(),
    });

    // Anonymous + viewer link -> allowed
    const anonViewer = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: null,
      shareToken: viewerToken,
    });
    expect(anonViewer.ok).toBe(true);
    if (anonViewer.ok) {
      expect(anonViewer.role).toBe('viewer');
      expect(anonViewer.via).toBe('share_link');
      expect(anonViewer.isAuthenticated).toBe(false);
    }

    // Anonymous + commenter link -> STRICT 401 login_required
    const anonCommenter = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: null,
      shareToken: commenterToken,
    });
    expect(anonCommenter.ok).toBe(false);
    if (!anonCommenter.ok) {
      expect(anonCommenter.status).toBe(401);
      expect(anonCommenter.code).toBe('login_required');
      expect(anonCommenter.requiredRole).toBe('commenter');
    }

    // Anonymous + editor link -> STRICT 401 login_required
    const anonEditor = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: null,
      shareToken: editorToken,
    });
    expect(anonEditor.ok).toBe(false);
    if (!anonEditor.ok) {
      expect(anonEditor.status).toBe(401);
      expect(anonEditor.code).toBe('login_required');
      expect(anonEditor.requiredRole).toBe('editor');
    }

    // Signed-in outsider + editor link -> allowed as editor
    const authedEditor = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: ACTORS['outsider-token'],
      shareToken: editorToken,
    });
    expect(authedEditor.ok).toBe(true);
    if (authedEditor.ok) {
      expect(authedEditor.role).toBe('editor');
      expect(authedEditor.via).toBe('share_link');
      expect(authedEditor.shareLinkId).toBe('shl_editor');
    }

    // Legacy publicShareId -> compatible viewer access
    const legacyShare = await accessService.resolveBoardAccess({
      boardId: 'board-alpha',
      actor: null,
      publicShareId: legacyPublicShareId,
    });
    expect(legacyShare.ok).toBe(true);
    if (legacyShare.ok) {
      expect(legacyShare.role).toBe('viewer');
      expect(legacyShare.via).toBe('public_share');
    }
  });
});

describe('Four-tier HTTP RBAC enforcement matrix (AC-08) across all routes', () => {
  test('enforces Viewer, Commenter, Editor, and Owner boundaries across boards, articles, comments, AI, versions, and sharing', async () => {
    const harness = setupHarness({ isPremium: true });
    const { app, versionService, savedBoardOwners, articleStore } = harness;

    // Seed one version checkpoint so restore tests have a valid target
    const checkpoint = await versionService.createManualCheckpoint('org_a', 'board-alpha', 'Baseline v1');
    expect(checkpoint).toBeTruthy();

    // Invite external Editor (Bob), Commenter (Carol), and Viewer (Dave)
    const inviteBob = await app.request('/api/boards/board-alpha/collaborators', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bob@org-b.com', role: 'editor' }),
    });
    expect(inviteBob.status).toBe(201);

    const inviteCarol = await app.request('/api/boards/board-alpha/collaborators', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'carol@org-c.com', role: 'commenter' }),
    });
    expect(inviteCarol.status).toBe(201);

    const inviteDave = await app.request('/api/boards/board-alpha/collaborators', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dave@org-d.com', role: 'viewer' }),
    });
    expect(inviteDave.status).toBe(201);

    // ── 1. VIEWER (Dave) ──
    expect(
      (await app.request('/api/boards/board-alpha', { headers: { Authorization: 'Bearer ext-viewer-token' } })).status,
    ).toBe(200);
    expect(
      (
        await app.request('/api/articles/art-linked-1?boardId=board-alpha&owner=org_a', {
          headers: { Authorization: 'Bearer ext-viewer-token' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request('/api/boards/board-alpha/comments?owner=org_a', {
          headers: { Authorization: 'Bearer ext-viewer-token' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request('/api/boards/board-alpha/versions?owner=org_a', {
          headers: { Authorization: 'Bearer ext-viewer-token' },
        })
      ).status,
    ).toBe(200);

    // Viewer blocked (403) on EVERY write / comment / AI / restore / share / delete route
    expect(
      (
        await app.request('/api/boards/board-alpha', {
          method: 'PUT',
          headers: { Authorization: 'Bearer ext-viewer-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ snapshot: SAMPLE_SNAPSHOT, boardOwnerId: 'org_a' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/articles/art-linked-1', {
          method: 'PUT',
          headers: { Authorization: 'Bearer ext-viewer-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boardOwnerId: 'org_a',
            article: { title: 'Hacked', content: { type: 'doc', content: [] }, boardId: 'board-alpha' },
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/board-alpha/comments', {
          method: 'POST',
          headers: { Authorization: 'Bearer ext-viewer-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOwnerId: 'org_a', x: 10, y: 20, body: 'Viewer comment' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/ai-cluster', {
          method: 'POST',
          headers: { Authorization: 'Bearer ext-viewer-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boardId: 'board-alpha',
            boardOwnerId: 'org_a',
            items: [{ id: 's1', text: 'Cluster me' }],
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/boards/board-alpha/versions/${checkpoint!.versionId}/restore`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ext-viewer-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOwnerId: 'org_a', baseRevision: 1 }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/board-alpha?owner=org_a', {
          method: 'DELETE',
          headers: { Authorization: 'Bearer ext-viewer-token' },
        })
      ).status,
    ).toBe(403);

    // ── 2. COMMENTER (Carol) ──
    const carolCommentRes = await app.request('/api/boards/board-alpha/comments', {
      method: 'POST',
      headers: { Authorization: 'Bearer ext-commenter-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ boardOwnerId: 'org_a', x: 50, y: 60, body: 'Please clarify latency SLA' }),
    });
    expect(carolCommentRes.status).toBe(200);
    const { comment: carolComment } = (await carolCommentRes.json()) as {
      comment: { commentId: string; authorUserId: string };
    };
    expect(carolComment.authorUserId).toBe('user_carol');

    // Carol can resolve/react to comments
    expect(
      (
        await app.request(`/api/boards/board-alpha/comments/${carolComment.commentId}`, {
          method: 'PATCH',
          headers: { Authorization: 'Bearer ext-commenter-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOwnerId: 'org_a', resolved: true, reaction: '👍' }),
        })
      ).status,
    ).toBe(200);

    // Carol blocked (403) on board save, article save, AI, version restore, sharing, delete
    expect(
      (
        await app.request('/api/boards/board-alpha', {
          method: 'PUT',
          headers: { Authorization: 'Bearer ext-commenter-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ snapshot: SAMPLE_SNAPSHOT, boardOwnerId: 'org_a' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/articles/art-linked-1', {
          method: 'PUT',
          headers: { Authorization: 'Bearer ext-commenter-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boardOwnerId: 'org_a',
            article: { title: 'Carol Edit', content: { type: 'doc', content: [] }, boardId: 'board-alpha' },
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/ai-synthesize-article', {
          method: 'POST',
          headers: { Authorization: 'Bearer ext-commenter-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boardId: 'board-alpha',
            boardOwnerId: 'org_a',
            nodes: [{ id: 'n1', title: 'Node' }],
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/boards/board-alpha/versions/${checkpoint!.versionId}/restore`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ext-commenter-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOwnerId: 'org_a', baseRevision: 1 }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/board-alpha/share-links', {
          method: 'PUT',
          headers: { Authorization: 'Bearer ext-commenter-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOwnerId: 'org_a', role: 'viewer', enabled: true }),
        })
      ).status,
    ).toBe(403);

    // ── 3. EXTERNAL EDITOR (Bob from org_b) ──
    const bobSaveRes = await app.request('/api/boards/board-alpha', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ext-editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshot: SAMPLE_SNAPSHOT, boardOwnerId: 'org_a' }),
    });
    expect(bobSaveRes.status).toBe(200);
    // Crucial: Bob's cross-org save persisted under board owner `org_a`, NOT `org_b`!
    expect(savedBoardOwners[savedBoardOwners.length - 1]).toBe('org_a');

    const bobArticleRes = await app.request('/api/articles/art-linked-1', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ext-editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        boardOwnerId: 'org_a',
        article: {
          title: 'Updated by Bob',
          content: { type: 'doc', content: [] },
          boardId: 'board-alpha',
        },
      }),
    });
    expect(bobArticleRes.status).toBe(200);
    expect(articleStore.get('org_a:art-linked-1')?.title).toBe('Updated by Bob');
    expect(articleStore.get('org_b:art-linked-1')).toBeUndefined();

    // Bob can invoke AI on the board
    const bobAiRes = await app.request('/api/boards/ai-cluster', {
      method: 'POST',
      headers: { Authorization: 'Bearer ext-editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        boardId: 'board-alpha',
        boardOwnerId: 'org_a',
        items: [{ id: 's1', text: 'Clusterable item' }],
      }),
    });
    expect(bobAiRes.status).toBe(200);

    // Bob can restore version checkpoint
    const bobRestoreRes = await app.request(`/api/boards/board-alpha/versions/${checkpoint!.versionId}/restore`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ext-editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ boardOwnerId: 'org_a', baseRevision: 2 }),
    });
    expect(bobRestoreRes.status).toBe(200);

    // Bob (Editor) is BLOCKED (403) on inviting collaborators, managing share links, and deleting board
    expect(
      (
        await app.request('/api/boards/board-alpha/collaborators', {
          method: 'POST',
          headers: { Authorization: 'Bearer ext-editor-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOwnerId: 'org_a', email: 'new@x.io', role: 'viewer' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/board-alpha/share-links', {
          method: 'PUT',
          headers: { Authorization: 'Bearer ext-editor-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOwnerId: 'org_a', role: 'viewer', enabled: true }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/board-alpha?owner=org_a', {
          method: 'DELETE',
          headers: { Authorization: 'Bearer ext-editor-token' },
        })
      ).status,
    ).toBe(403);

    // API Token (editor) is ALSO blocked from deleting board or managing collaborators
    expect(
      (
        await app.request('/api/boards/board-alpha', {
          method: 'DELETE',
          headers: { Authorization: 'Bearer api-token' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/boards/board-alpha/collaborators', {
          headers: { Authorization: 'Bearer api-token' },
        })
      ).status,
    ).toBe(403);

    // Carol (Commenter) cannot delete Bob's comment, only her own
    const bobCommentRes = await app.request('/api/boards/board-alpha/comments', {
      method: 'POST',
      headers: { Authorization: 'Bearer ext-editor-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ boardOwnerId: 'org_a', x: 10, y: 10, body: 'Bob note' }),
    });
    const { comment: bobComment } = (await bobCommentRes.json()) as { comment: { commentId: string } };
    expect(
      (
        await app.request(`/api/boards/board-alpha/comments/${bobComment.commentId}?owner=org_a`, {
          method: 'DELETE',
          headers: { Authorization: 'Bearer ext-commenter-token' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/boards/board-alpha/comments/${carolComment.commentId}?owner=org_a`, {
          method: 'DELETE',
          headers: { Authorization: 'Bearer ext-commenter-token' },
        })
      ).status,
    ).toBe(200);

    // ── 4. OWNER (Alice) can delete the board ──
    const ownerDelete = await app.request('/api/boards/board-alpha', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(ownerDelete.status).toBe(200);
    expect(harness.deletedBoards).toEqual([{ ownerId: 'org_a', boardId: 'board-alpha' }]);
  });
});

describe('Free vs Premium gates (AC-09 / AC-11) & Version History visibility (10 vs 50)', () => {
  test('blocks external invites, commenter/editor links, expiring links, and >10 versions on Free tier, and unlocks all on Premium', async () => {
    const freeHarness = setupHarness({ isPremium: false });

    // Free owner cannot invite external collaborator -> 402 upgrade_required
    const freeInvite = await freeHarness.app.request('/api/boards/board-alpha/collaborators', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'external@partner.io', role: 'editor' }),
    });
    expect(freeInvite.status).toBe(402);
    expect((await freeInvite.json()) as { code: string }).toMatchObject({
      code: 'upgrade_required',
      feature: 'external_collaborators',
    });

    // Free owner CAN enable a viewer share link without expiry
    const freeViewerLink = await freeHarness.app.request('/api/boards/board-alpha/share-links', {
      method: 'PUT',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'viewer', enabled: true }),
    });
    expect(freeViewerLink.status).toBe(200);

    // Free owner CANNOT set expiration on viewer link -> 402 upgrade_required
    const freeExpiringLink = await freeHarness.app.request('/api/boards/board-alpha/share-links', {
      method: 'PUT',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'viewer',
        enabled: true,
        expiresAt: '2026-12-30T00:00:00.000Z',
      }),
    });
    expect(freeExpiringLink.status).toBe(402);
    expect((await freeExpiringLink.json()) as { code: string }).toMatchObject({
      code: 'upgrade_required',
    });

    // Free owner CANNOT enable commenter or editor share links -> 402 upgrade_required
    for (const level of ['commenter', 'editor'] as const) {
      const res = await freeHarness.app.request('/api/boards/board-alpha/share-links', {
        method: 'PUT',
        headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: level, enabled: true }),
      });
      expect(res.status).toBe(402);
      expect((await res.json()) as { code: string }).toMatchObject({
        code: 'upgrade_required',
        feature: 'privileged_share_links',
      });
    }

    // Seed 15 version checkpoints and test 10-version Free window vs 50-version Premium window
    const createdVersionIds: string[] = [];
    for (let rev = 1; rev <= 15; rev += 1) {
      freeHarness.advanceMs(301_000);
      const ver = await freeHarness.versionService.recordCheckpointIfNeeded({
        userId: 'org_a',
        boardId: 'board-alpha',
        revision: rev,
        snapshot: { ...SAMPLE_SNAPSHOT, name: `Rev ${rev}` },
        checkpointLabel: `Milestone ${rev}`,
      });
      createdVersionIds.push(ver!.versionId);
    }

    const freeListRes = await freeHarness.app.request('/api/boards/board-alpha/versions', {
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(freeListRes.status).toBe(200);
    const freeList = (await freeListRes.json()) as {
      versions: Array<{ versionId: string; revision: number }>;
      visibleLimit: number;
      totalVersions: number;
      truncated: boolean;
    };
    expect(freeList.versions).toHaveLength(10);
    expect(freeList.visibleLimit).toBe(10);
    expect(freeList.totalVersions).toBe(15);
    expect(freeList.truncated).toBe(true);
    expect(freeList.versions[0].revision).toBe(15);
    expect(freeList.versions[9].revision).toBe(6);

    // Oldest version (rev 1, index 14) is blocked on Free tier for inspect & restore
    const oldestId = createdVersionIds[0];
    expect(
      (
        await freeHarness.app.request(`/api/boards/board-alpha/versions/${oldestId}`, {
          headers: { Authorization: 'Bearer owner-token' },
        })
      ).status,
    ).toBe(402);
    expect(
      (
        await freeHarness.app.request(`/api/boards/board-alpha/versions/${oldestId}/restore`, {
          method: 'POST',
          headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ baseRevision: 1 }),
        })
      ).status,
    ).toBe(402);

    // Upgrade org_a to Premium -> all 15 versions become visible & restorable!
    freeHarness.accessRepo.setOwnerPremium('org_a', true);

    const premListRes = await freeHarness.app.request('/api/boards/board-alpha/versions', {
      headers: { Authorization: 'Bearer owner-token' },
    });
    const premList = (await premListRes.json()) as {
      versions: unknown[];
      visibleLimit: number;
      truncated: boolean;
    };
    expect(premList.versions).toHaveLength(15);
    expect(premList.visibleLimit).toBe(50);
    expect(premList.truncated).toBe(false);

    const premRestore = await freeHarness.app.request(`/api/boards/board-alpha/versions/${oldestId}/restore`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseRevision: 1 }),
    });
    expect(premRestore.status).toBe(200);
  });
});

describe('Collaborator lifecycle, share-link reset/redeem, and permission-change hooks (AC-09)', () => {
  test('emits permission-change hooks on invite, role change, removal, link disable, and link reset, and immediately invalidates old links', async () => {
    const harness = setupHarness({ isPremium: true });
    const { app } = harness;
    const events: BoardPermissionChangedEvent[] = [];
    const unsubscribe = onBoardPermissionChanged((event) => events.push(event));

    try {
      // 1. Invite Bob as editor -> emits member_invited
      const inviteRes = await app.request('/api/boards/board-alpha/collaborators', {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'Bob@Org-B.com', role: 'editor' }),
      });
      expect(inviteRes.status).toBe(201);
      const { collaborator: bob } = (await inviteRes.json()) as {
        collaborator: { memberId: string; invitedEmail: string; role: string };
      };
      expect(bob.invitedEmail).toBe('bob@org-b.com');
      expect(events.at(-1)?.reason).toBe('member_invited');
      expect(events.at(-1)?.newRole).toBe('editor');

      // 2. Bob sees board in GET /api/boards/shared-with-me (and auto-activates)
      const sharedRes = await app.request('/api/boards/shared-with-me', {
        headers: { Authorization: 'Bearer ext-editor-token' },
      });
      expect(sharedRes.status).toBe(200);
      const sharedBody = (await sharedRes.json()) as {
        boards: Array<{ boardId: string; boardOwnerId: string; role: string; status: string }>;
      };
      expect(sharedBody.boards).toHaveLength(1);
      expect(sharedBody.boards[0]).toMatchObject({
        boardId: 'board-alpha',
        boardOwnerId: 'org_a',
        role: 'editor',
        status: 'active',
      });

      // 3. Downgrade Bob to viewer -> emits role_updated with targetUserId = user_bob
      const patchRes = await app.request(`/api/boards/board-alpha/collaborators/${bob.memberId}`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'viewer' }),
      });
      expect(patchRes.status).toBe(200);
      expect(events.at(-1)).toMatchObject({
        reason: 'role_updated',
        targetUserId: 'user_bob',
        newRole: 'viewer',
      });

      // 4. Remove Bob -> emits member_removed with newRole = null, Bob immediately loses access
      const delRes = await app.request(`/api/boards/board-alpha/collaborators/${bob.memberId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer owner-token' },
      });
      expect(delRes.status).toBe(200);
      expect(events.at(-1)).toMatchObject({
        reason: 'member_removed',
        targetUserId: 'user_bob',
        newRole: null,
      });

      const bobAfterRemove = await app.request('/api/boards/board-alpha?owner=org_a', {
        headers: { Authorization: 'Bearer ext-editor-token' },
      });
      expect(bobAfterRemove.status).toBe(403);

      // 5. Enable editor share link (even passing requireAuth: false MUST coerce requireAuth: true!)
      const enableEditor = await app.request('/api/boards/board-alpha/share-links', {
        method: 'PUT',
        headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: 'editor',
          enabled: true,
          requireAuth: false,
          expiresAt: '2026-12-15T00:00:00.000Z',
        }),
      });
      expect(enableEditor.status).toBe(200);
      const { shareLink: editorLink } = (await enableEditor.json()) as {
        shareLink: { linkId: string; shareToken: string; requireAuth: boolean; role: string };
      };
      expect(editorLink.requireAuth).toBe(true);

      // Resolve metadata anonymously tells frontend requiresAuth: true while redacting sensitive board metadata
      const resolveMeta = await app.request(`/api/share-links/${editorLink.shareToken}`);
      expect(resolveMeta.status).toBe(200);
      const resolveMetaBody = (await resolveMeta.json()) as Record<string, unknown>;
      expect(resolveMetaBody).toMatchObject({
        role: 'editor',
        requiresAuth: true,
        authenticated: false,
        canAccess: false,
      });
      expect(resolveMetaBody.boardId).toBeUndefined();
      expect(resolveMetaBody.boardOwnerId).toBeUndefined();
      expect(resolveMetaBody.boardName).toBeUndefined();
      expect(resolveMetaBody.redirectPath).toBeUndefined();

      // Anonymous redeem MUST return 401 login_required
      const anonRedeem = await app.request(`/api/share-links/${editorLink.shareToken}/redeem`, {
        method: 'POST',
      });
      expect(anonRedeem.status).toBe(401);
      expect((await anonRedeem.json()) as { code: string }).toMatchObject({ code: 'login_required' });

      // Signed-in redeem succeeds
      const authedRedeem = await app.request(`/api/share-links/${editorLink.shareToken}/redeem`, {
        method: 'POST',
        headers: { Authorization: 'Bearer outsider-token' },
      });
      expect(authedRedeem.status).toBe(200);

      // 6. Reset editor share link -> emits link_reset for previous linkId, old token immediately 403 revoked
      const resetRes = await app.request('/api/boards/board-alpha/share-links/editor/reset', {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-token' },
      });
      expect(resetRes.status).toBe(200);
      const resetBody = (await resetRes.json()) as {
        shareLink: { linkId: string; shareToken: string };
        previousLinkId: string;
      };
      expect(resetBody.previousLinkId).toBe(editorLink.linkId);
      expect(resetBody.shareLink.shareToken).not.toBe(editorLink.shareToken);
      expect(events.at(-1)).toMatchObject({
        reason: 'link_reset',
        shareLinkId: editorLink.linkId,
        newRole: null,
      });

      const oldTokenAttempt = await app.request(`/api/share-links/${editorLink.shareToken}/redeem`, {
        method: 'POST',
        headers: { Authorization: 'Bearer outsider-token' },
      });
      expect(oldTokenAttempt.status).toBe(403);
      expect((await oldTokenAttempt.json()) as { code: string }).toMatchObject({
        code: 'share_link_revoked',
      });

      // 7. Disable editor share link -> emits link_disabled
      const disableRes = await app.request('/api/boards/board-alpha/share-links', {
        method: 'PUT',
        headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'editor', enabled: false }),
      });
      expect(disableRes.status).toBe(200);
      expect(events.at(-1)).toMatchObject({
        reason: 'link_disabled',
        shareLinkId: resetBody.shareLink.linkId,
        newRole: null,
      });

      // 8. Owner lists collaborators + share links + entitlements
      const listCollabRes = await app.request('/api/boards/board-alpha/collaborators', {
        headers: { Authorization: 'Bearer owner-token' },
      });
      expect(listCollabRes.status).toBe(200);
      const listCollab = (await listCollabRes.json()) as {
        entitlements: { isPremium: boolean };
        shareLinks: { editor: unknown };
      };
      expect(listCollab.entitlements.isPremium).toBe(true);
      expect(listCollab.shareLinks.editor).toBeNull();
    } finally {
      unsubscribe();
    }
  });

  test('prevents the sole owner from downgrading or removing themselves', async () => {
    const { app, accessRepo, getNow } = setupHarness({ isPremium: true });
    await accessRepo.insertMember({
      memberId: 'mbr_sole_owner',
      boardOwnerId: 'org_a',
      boardId: 'board-alpha',
      memberUserId: 'user_alice',
      invitedEmail: 'alice@org-a.com',
      role: 'owner',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_alice',
      acceptedAt: getNow(),
      createdAt: getNow(),
      updatedAt: getNow(),
    });

    const selfDowngrade = await app.request('/api/boards/board-alpha/collaborators/mbr_sole_owner', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'editor' }),
    });
    expect(selfDowngrade.status).toBe(400);
    expect((await selfDowngrade.json()) as { code: string }).toMatchObject({
      code: 'last_owner_required',
    });

    const selfRemove = await app.request('/api/boards/board-alpha/collaborators/mbr_sole_owner', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(selfRemove.status).toBe(400);
    expect((await selfRemove.json()) as { code: string }).toMatchObject({
      code: 'last_owner_required',
    });
  });
});

describe('One-time WebSocket Ticket issuance, 30s expiration, and anti-replay consumption', () => {
  test('issues signed 30s ticket via POST /api/boards/:boardId/ws-ticket, rejects replay & expiry & tampering', async () => {
    const harness = setupHarness({ isPremium: true });
    const { app, ticketStore, advanceMs } = harness;

    // 1. Owner obtains WS ticket
    const ownerTicketRes = await app.request('/api/boards/board-alpha/ws-ticket', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(ownerTicketRes.status).toBe(200);
    const issued = (await ownerTicketRes.json()) as {
      ticket: string;
      ticketId: string;
      wsPath: string;
      boardId: string;
      boardOwnerId: string;
      role: string;
      issuedAt: number;
      expiresAt: number;
    };
    expect(issued.boardId).toBe('board-alpha');
    expect(issued.boardOwnerId).toBe('org_a');
    expect(issued.role).toBe('owner');
    expect(issued.expiresAt - issued.issuedAt).toBe(30_000);
    expect(issued.wsPath).toContain('/api/ws/boards/board-alpha?ticket=');

    // Tampered signature must fail WITHOUT burning the valid ticket
    const tampered = `${issued.ticket.slice(0, -1)}${issued.ticket.endsWith('0') ? '1' : '0'}`;
    expect(ticketStore.consumeTicket(tampered, { expectedBoardId: 'board-alpha' })).toBeNull();

    // First valid consumption succeeds with full payload
    const consumed = ticketStore.consumeTicket(issued.ticket, { expectedBoardId: 'board-alpha' });
    expect(consumed).toMatchObject({
      ticketId: issued.ticketId,
      boardId: 'board-alpha',
      boardOwnerId: 'org_a',
      userId: 'user_alice',
      displayName: 'Alice Admin',
      avatarUrl: 'https://img.example.com/alice.png',
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
    });

    // Second consumption (replay) MUST return null
    expect(ticketStore.consumeTicket(issued.ticket, { expectedBoardId: 'board-alpha' })).toBeNull();

    // 2. Ticket expires after 30s
    const expRes = await app.request('/api/boards/board-alpha/ws-ticket', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const { ticket: expiringToken } = (await expRes.json()) as { ticket: string };
    advanceMs(30_000);
    expect(ticketStore.consumeTicket(expiringToken, { expectedBoardId: 'board-alpha' })).toBeNull();

    // 3. Board mismatch rejects consumption
    const mismatchRes = await app.request('/api/boards/board-alpha/ws-ticket', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const { ticket: mismatchToken } = (await mismatchRes.json()) as { ticket: string };
    expect(ticketStore.consumeTicket(mismatchToken, { expectedBoardId: 'other-board' })).toBeNull();

    // 4. Anonymous guest with viewer share link gets viewer ticket; anonymous with editor share link gets 401 login_required
    const viewerLinkRes = await app.request('/api/boards/board-alpha/share-links', {
      method: 'PUT',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'viewer', enabled: true }),
    });
    const { shareLink: viewerLink } = (await viewerLinkRes.json()) as {
      shareLink: { linkId: string; shareToken: string };
    };

    const anonViewerTicketRes = await app.request('/api/boards/board-alpha/ws-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shareToken: viewerLink.shareToken }),
    });
    expect(anonViewerTicketRes.status).toBe(200);
    const anonIssued = (await anonViewerTicketRes.json()) as { ticket: string; role: string; isAuthenticated: boolean };
    expect(anonIssued.role).toBe('viewer');
    expect(anonIssued.isAuthenticated).toBe(false);
    const anonPayload = ticketStore.consumeTicket(anonIssued.ticket, { expectedBoardId: 'board-alpha' });
    expect(anonPayload?.shareLinkId).toBe(viewerLink.linkId);
    expect(anonPayload?.isAuthenticated).toBe(false);
    expect(anonPayload?.userId.startsWith('anon_')).toBe(true);

    const editorLinkRes = await app.request('/api/boards/board-alpha/share-links', {
      method: 'PUT',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'editor', enabled: true }),
    });
    const { shareLink: editorLink } = (await editorLinkRes.json()) as {
      shareLink: { shareToken: string };
    };

    const anonEditorTicketRes = await app.request('/api/boards/board-alpha/ws-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shareToken: editorLink.shareToken }),
    });
    expect(anonEditorTicketRes.status).toBe(401);
    expect((await anonEditorTicketRes.json()) as { code: string }).toMatchObject({
      code: 'login_required',
    });
  });
});
