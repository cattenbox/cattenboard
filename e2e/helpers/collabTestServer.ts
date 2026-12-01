import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  createBoardAccessService,
  createBoardShareLinkId,
  createInMemoryBoardAccessRepository,
  createShareLinkToken,
  type BoardAccessBoardRecord,
} from '../../server/boardAccess';
import {
  createBoardCommentService,
  createInMemoryBoardCommentRepository,
} from '../../server/boardComments';
import { createInMemoryRoomBus } from '../../server/collaboration/roomBus';
import { createCollaborationRoomManager } from '../../server/collaboration/roomManager';
import { createCollabBunServer } from '../../server/collaboration/wsServer';
import {
  createInMemoryYjsPersistenceRepository,
  createYjsPersistenceService,
} from '../../server/collaboration/yjsPersistence';
import type { AuthResult, AuthScope } from '../../server/lib/auth';
import { createBoardCommentsRoutes } from '../../server/routes/boardComments';
import { createCollaborationRoutes } from '../../server/routes/collaboration';
import { createWsTicketStore } from '../../server/wsTicket';
import type { BoardRole, ShareLinkRole } from '../../shared/collaboration';
import type { BoardShape, BoardSnapshot } from '../../src/types';

// Ephemeral real HTTP + Bun Native WebSocket server used by e2e/multiplayer.e2e.ts.
// Runs real CollaborationRoomManager, RBAC, Yjs persistence, comment push, and WS tickets.

const OWNER_ORG_FREE = 'org_e2e_free';
const OWNER_ORG_PREMIUM = 'org_e2e_premium';

const TEST_ACTORS: Record<string, AuthScope> = {
  'tok-alice-free': {
    actorUserId: 'user_alice',
    actorEmail: 'alice@e2e.test',
    actorName: 'Alice',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:admin',
    authType: 'clerk',
    claims: { sub: 'user_alice', email: 'alice@e2e.test', name: 'Alice', org_id: OWNER_ORG_FREE, org_role: 'org:admin' },
  },
  'tok-bob-free': {
    actorUserId: 'user_bob',
    actorEmail: 'bob@e2e.test',
    actorName: 'Bob',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: { sub: 'user_bob', email: 'bob@e2e.test', name: 'Bob', org_id: OWNER_ORG_FREE, org_role: 'org:member' },
  },
  'tok-carol-free': {
    actorUserId: 'user_carol',
    actorEmail: 'carol@e2e.test',
    actorName: 'Carol',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: { sub: 'user_carol', email: 'carol@e2e.test', name: 'Carol', org_id: OWNER_ORG_FREE, org_role: 'org:member' },
  },
  'tok-dave-free': {
    actorUserId: 'user_dave',
    actorEmail: 'dave@e2e.test',
    actorName: 'Dave',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: { sub: 'user_dave', email: 'dave@e2e.test', name: 'Dave', org_id: OWNER_ORG_FREE, org_role: 'org:member' },
  },
  'tok-alice-prem': {
    actorUserId: 'user_alice',
    actorEmail: 'alice@e2e.test',
    actorName: 'Alice',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:admin',
    authType: 'clerk',
    claims: { sub: 'user_alice', email: 'alice@e2e.test', name: 'Alice', org_id: OWNER_ORG_PREMIUM, org_role: 'org:admin', plan: 'premium' },
  },
  'tok-bob-prem': {
    actorUserId: 'user_bob',
    actorEmail: 'bob@e2e.test',
    actorName: 'Bob',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: { sub: 'user_bob', email: 'bob@e2e.test', name: 'Bob', org_id: OWNER_ORG_PREMIUM, org_role: 'org:member' },
  },
  'tok-carol-prem': {
    actorUserId: 'user_carol',
    actorEmail: 'carol@e2e.test',
    actorName: 'Carol',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: { sub: 'user_carol', email: 'carol@e2e.test', name: 'Carol', org_id: OWNER_ORG_PREMIUM, org_role: 'org:member' },
  },
  'tok-dave-prem': {
    actorUserId: 'user_dave',
    actorEmail: 'dave@e2e.test',
    actorName: 'Dave',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: { sub: 'user_dave', email: 'dave@e2e.test', name: 'Dave', org_id: OWNER_ORG_PREMIUM, org_role: 'org:member' },
  },
  'tok-eve-ext': {
    actorUserId: 'user_eve',
    actorEmail: 'eve@external.test',
    actorName: 'Eve',
    dataOwnerId: 'user_eve',
    workspaceId: 'default',
    authType: 'clerk',
    claims: { sub: 'user_eve', email: 'eve@external.test', name: 'Eve' },
  },
};

const boardsByKey = new Map<string, BoardAccessBoardRecord>();
const accessRepo = createInMemoryBoardAccessRepository({
  boards: [],
  premiumOwners: [OWNER_ORG_PREMIUM],
});
const yjsRepo = createInMemoryYjsPersistenceRepository({ boards: [], articles: [] });
const commentRepo = createInMemoryBoardCommentRepository([]);
const ticketStore = createWsTicketStore();
const roomBus = createInMemoryRoomBus();

// Wrap accessRepo.findBoard to dynamically see seeded boards.
const baseFindBoard = accessRepo.findBoard.bind(accessRepo);
accessRepo.findBoard = async (ownerId: string, boardId: string) => {
  const dynamic = boardsByKey.get(`${ownerId}:${boardId}`);
  if (dynamic) return dynamic;
  return baseFindBoard(ownerId, boardId);
};

// Wrap yjsRepo.loadLegacyBoard & loadLegacyArticle to see dynamically seeded boards/articles.
const seededLegacyBoards = new Map<
  string,
  {
    userId: string;
    workspaceId: string;
    projectId: string;
    boardId: string;
    name: string;
    revision: number;
    snapshot: BoardSnapshot;
    updatedAt: Date;
  }
>();
const seededLegacyArticles = new Map<
  string,
  {
    userId: string;
    workspaceId: string;
    projectId: string;
    articleId: string;
    boardId: string | null;
    title: string;
    excerpt: string;
    content: unknown;
    html: string;
    updatedAt: Date;
  }
>();

const baseLoadLegacyBoard = yjsRepo.loadLegacyBoard.bind(yjsRepo);
yjsRepo.loadLegacyBoard = async (ownerId: string, boardId: string) => {
  const dynamic = seededLegacyBoards.get(`${ownerId}:${boardId}`);
  if (dynamic) return dynamic;
  return baseLoadLegacyBoard(ownerId, boardId);
};

const baseLoadLegacyArticle = yjsRepo.loadLegacyArticle.bind(yjsRepo);
yjsRepo.loadLegacyArticle = async (ownerId: string, articleId: string) => {
  const dynamic = seededLegacyArticles.get(`${ownerId}:${articleId}`);
  if (dynamic) return dynamic;
  return baseLoadLegacyArticle(ownerId, articleId);
};

const authenticate = async (authHeader?: string): Promise<AuthResult> => {
  const raw = (authHeader ?? '').replace(/^Bearer\s+/i, '').trim();
  const scope = TEST_ACTORS[raw];
  if (!scope) return { ok: false, status: 401, error: 'Unauthorized' };
  return { ok: true, scope };
};

const accessService = createBoardAccessService(accessRepo);
const persistence = createYjsPersistenceService({ repo: yjsRepo, projectionDebounceMs: 100 });
const roomManager = createCollaborationRoomManager({
  roomBus,
  persistence,
  idleUnloadMs: 60_000,
  getEntitlements: async (targetOwnerId) => {
    const premium = targetOwnerId === OWNER_ORG_PREMIUM;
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

app.use(
  '/api/*',
  cors({
    origin: (origin) => origin || '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type', 'X-Share-Token'],
    credentials: true,
  }),
);

// Test setup helper endpoint for seeding boards, articles, and tiered share links cleanly per test.
app.post('/api/__test__/seed', async (c) => {
  const body = (await c.req.json()) as {
    boardId: string;
    isPremium?: boolean;
    name?: string;
    shapes?: BoardShape[];
    article?: { articleId: string; title: string; text: string };
    shareLinkRoles?: ShareLinkRole[];
    members?: Array<{ userId: string; email: string; role: BoardRole }>;
  };

  const ownerId = body.isPremium ? OWNER_ORG_PREMIUM : OWNER_ORG_FREE;
  const boardId = body.boardId;
  const now = new Date();
  const snapshot: BoardSnapshot = {
    version: 1,
    boardId,
    workspaceId: ownerId,
    projectId: 'default',
    name: body.name ?? 'E2E Collab Board',
    savedAt: now.toISOString(),
    language: 'en',
    shapes: body.shapes ?? [],
    viewport: { scale: 1, position: { x: 580, y: 424 } },
  };

  const record: BoardAccessBoardRecord = {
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

  boardsByKey.set(`${ownerId}:${boardId}`, record);
  seededLegacyBoards.set(`${ownerId}:${boardId}`, {
    userId: ownerId,
    workspaceId: ownerId,
    projectId: 'default',
    boardId,
    name: snapshot.name,
    revision: 1,
    snapshot,
    updatedAt: now,
  });
  commentRepo.upsertBoard({
    userId: ownerId,
    boardId,
    publicShareId: null,
    sharedAt: null,
    allowPublicComments: false,
  });

  if (body.article) {
    seededLegacyArticles.set(`${ownerId}:${body.article.articleId}`, {
      userId: ownerId,
      workspaceId: ownerId,
      projectId: 'default',
      articleId: body.article.articleId,
      boardId,
      title: body.article.title,
      excerpt: body.article.text,
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: body.article.text }],
          },
        ],
      },
      html: `<p>${body.article.text}</p>`,
      updatedAt: now,
    });
  }

  const shareTokens: Partial<Record<ShareLinkRole, string>> = {};
  for (const role of body.shareLinkRoles ?? []) {
    const token = createShareLinkToken();
    await accessRepo.insertShareLink({
      linkId: createBoardShareLinkId(),
      boardOwnerId: ownerId,
      boardId,
      shareToken: token,
      role,
      requireAuth: role !== 'viewer',
      includeArticles: true,
      expiresAt: null,
      revokedAt: null,
      createdBy: 'user_alice',
      createdAt: now,
    });
    shareTokens[role] = token;
  }

  return c.json({ ok: true, boardId, ownerId, shareTokens });
});

// Minimal board GET/PUT + billing status endpoints needed by App.tsx
app.get('/api/billing/status', async (c) => {
  const authHeader = c.req.header('authorization');
  const auth = authHeader ? await authenticate(authHeader) : null;
  const isPremium = auth?.ok && auth.scope.dataOwnerId === OWNER_ORG_PREMIUM;
  return c.json({
    isPremium: Boolean(isPremium),
    tier: isPremium ? 'premium' : 'free',
    generationsUsed: 0,
    freeLimit: 10,
    creditsRemaining: 10,
  });
});

app.get('/api/boards/:boardId', async (c) => {
  const boardId = c.req.param('boardId');
  const authHeader = c.req.header('authorization');
  const shareToken = c.req.query('share') || undefined;
  const requestedOwnerId = c.req.query('owner') || undefined;
  let scope: AuthScope | null = null;
  if (authHeader?.trim()) {
    const auth = await authenticate(authHeader);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    scope = auth.scope;
  }
  const access = await accessService.resolveBoardAccess({
    boardId,
    actor: scope,
    requestedOwnerId,
    shareToken,
  });
  if (!access.ok) return c.json({ error: access.error, code: access.code }, access.status);
  return c.json({
    boardId: access.boardId,
    boardOwnerId: access.boardOwnerId,
    revision: access.board.revision,
    snapshot: access.board.snapshot,
    role: access.role,
  });
});

app.get('/api/boards/:boardId/share', async (c) => {
  return c.json({ share: null });
});

app.get('/api/boards', async (c) => {
  return c.json({ boards: [] });
});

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

console.log(`COLLAB_SERVER_READY:${server.port}`);

process.on('SIGTERM', () => {
  void roomManager.shutdown().finally(() => {
    server.stop(true);
    process.exit(0);
  });
});
process.on('SIGINT', () => {
  void roomManager.shutdown().finally(() => {
    server.stop(true);
    process.exit(0);
  });
});
