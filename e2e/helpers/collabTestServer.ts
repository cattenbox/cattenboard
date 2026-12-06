import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  createAiJobService,
  createInMemoryAiJobRepository,
} from '../../server/aiJobs';
import {
  createBoardAccessService,
  createBoardMemberId,
  createBoardShareLinkId,
  createInMemoryBoardAccessRepository,
  createShareLinkToken,
  type BoardAccessBoardRecord,
} from '../../server/boardAccess';
import {
  createBoardCommentService,
  createInMemoryBoardCommentRepository,
} from '../../server/boardComments';
import {
  createBoardDraftService,
  createInMemoryBoardDraftRepository,
} from '../../server/boardDrafts';
import type { SaveBoardInput, SaveBoardResult } from '../../server/boardSave';
import {
  createBoardVersionService,
  createInMemoryBoardVersionRepository,
} from '../../server/boardVersions';
import { createInMemoryRoomBus } from '../../server/collaboration/roomBus';
import { createCollaborationRoomManager } from '../../server/collaboration/roomManager';
import { createCollabBunServer } from '../../server/collaboration/wsServer';
import {
  createInMemoryYjsPersistenceRepository,
  createYjsPersistenceService,
  type LegacyArticleRow,
  type LegacyBoardRow,
} from '../../server/collaboration/yjsPersistence';
import { LocalAsyncJobDispatcher } from '../../server/jobs/dispatcher';
import {
  createEphemeralLocalInternalSecret,
  createLocalInternalApiFromRoutes,
  registerAllLocalJobRunners,
} from '../../server/jobs/localRunners';
import {
  createApiTokenService,
  createInMemoryApiTokenRepository,
  isApiTokenFormat,
} from '../../server/lib/apiTokens';
import type { AuthResult, AuthScope } from '../../server/lib/auth';
import type { CanvasAiDeps } from '../../server/lib/canvasAi';
import { normalizeProjectId, normalizeWorkspaceId } from '../../server/lib/validation';
import { createAiJobsRoutes } from '../../server/routes/aiJobs';
import { createApiTokensRoutes } from '../../server/routes/apiTokens';
import { createArticlesRoutes, type StoredArticleRow } from '../../server/routes/articles';
import { createBoardCommentsRoutes } from '../../server/routes/boardComments';
import { createBoardDraftsRoutes } from '../../server/routes/boardDrafts';
import { createBoardsRoutes } from '../../server/routes/boards';
import { createBoardVersionsRoutes } from '../../server/routes/boardVersions';
import { createCollaborationRoutes } from '../../server/routes/collaboration';
import { createInternalAiJobsRoutes } from '../../server/routes/internalAiJobs';
import { createMcpRoutes, type McpWorkspaceBackend } from '../../server/routes/mcp';
import { createWsTicketStore } from '../../server/wsTicket';
import type { AiGatewayChatRequest, AiGatewayChatResult } from '../../trigger/lib/aiGatewayClient';
import type { BoardRole, ShareLinkRole } from '../../shared/collaboration';
import type { BoardShape, BoardSnapshot } from '../../src/types';

// Ephemeral real HTTP + Bun Native WebSocket server used by Playwright multiplayer & PR #70 E2E specs.
// Runs real CollaborationRoomManager, RBAC, workspace-membership auth validation, Yjs persistence +
// board/article projections, comment push, version history, boards GET/PUT/DELETE (with 404/409),
// articles GET/PUT/DELETE, and WS tickets.

const OWNER_ORG_FREE = 'org_e2e_free';
const OWNER_ORG_PREMIUM = 'org_e2e_premium';
const OWNER_ORG_BETA = 'org_e2e_beta';

const TEST_ACTORS: Record<string, AuthScope> = {
  'tok-alice-free': {
    actorUserId: 'user_alice',
    actorEmail: 'alice@e2e.test',
    actorEmailVerified: true,
    actorName: 'Alice',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:admin',
    authType: 'clerk',
    claims: {
      sub: 'user_alice',
      email: 'alice@e2e.test',
      email_verified: true,
      name: 'Alice',
      org_id: OWNER_ORG_FREE,
      org_role: 'org:admin',
    },
  },
  'tok-bob-free': {
    actorUserId: 'user_bob',
    actorEmail: 'bob@e2e.test',
    actorEmailVerified: true,
    actorName: 'Bob',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: {
      sub: 'user_bob',
      email: 'bob@e2e.test',
      email_verified: true,
      name: 'Bob',
      org_id: OWNER_ORG_FREE,
      org_role: 'org:member',
    },
  },
  'tok-carol-free': {
    actorUserId: 'user_carol',
    actorEmail: 'carol@e2e.test',
    actorEmailVerified: true,
    actorName: 'Carol',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: {
      sub: 'user_carol',
      email: 'carol@e2e.test',
      email_verified: true,
      name: 'Carol',
      org_id: OWNER_ORG_FREE,
      org_role: 'org:member',
    },
  },
  'tok-dave-free': {
    actorUserId: 'user_dave',
    actorEmail: 'dave@e2e.test',
    actorEmailVerified: true,
    actorName: 'Dave',
    dataOwnerId: OWNER_ORG_FREE,
    workspaceId: OWNER_ORG_FREE,
    orgId: OWNER_ORG_FREE,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: {
      sub: 'user_dave',
      email: 'dave@e2e.test',
      email_verified: true,
      name: 'Dave',
      org_id: OWNER_ORG_FREE,
      org_role: 'org:member',
    },
  },
  'tok-alice-prem': {
    actorUserId: 'user_alice',
    actorEmail: 'alice@e2e.test',
    actorEmailVerified: true,
    actorName: 'Alice',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:admin',
    authType: 'clerk',
    claims: {
      sub: 'user_alice',
      email: 'alice@e2e.test',
      email_verified: true,
      name: 'Alice',
      org_id: OWNER_ORG_PREMIUM,
      org_role: 'org:admin',
      plan: 'premium',
    },
  },
  'tok-bob-prem': {
    actorUserId: 'user_bob',
    actorEmail: 'bob@e2e.test',
    actorEmailVerified: true,
    actorName: 'Bob',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: {
      sub: 'user_bob',
      email: 'bob@e2e.test',
      email_verified: true,
      name: 'Bob',
      org_id: OWNER_ORG_PREMIUM,
      org_role: 'org:member',
    },
  },
  'tok-carol-prem': {
    actorUserId: 'user_carol',
    actorEmail: 'carol@e2e.test',
    actorEmailVerified: true,
    actorName: 'Carol',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: {
      sub: 'user_carol',
      email: 'carol@e2e.test',
      email_verified: true,
      name: 'Carol',
      org_id: OWNER_ORG_PREMIUM,
      org_role: 'org:member',
    },
  },
  'tok-dave-prem': {
    actorUserId: 'user_dave',
    actorEmail: 'dave@e2e.test',
    actorEmailVerified: true,
    actorName: 'Dave',
    dataOwnerId: OWNER_ORG_PREMIUM,
    workspaceId: OWNER_ORG_PREMIUM,
    orgId: OWNER_ORG_PREMIUM,
    orgRole: 'org:member',
    authType: 'clerk',
    claims: {
      sub: 'user_dave',
      email: 'dave@e2e.test',
      email_verified: true,
      name: 'Dave',
      org_id: OWNER_ORG_PREMIUM,
      org_role: 'org:member',
    },
  },
  'tok-eve-ext': {
    actorUserId: 'user_eve',
    actorEmail: 'eve@external.test',
    actorEmailVerified: true,
    actorName: 'Eve',
    dataOwnerId: 'user_eve',
    workspaceId: 'default',
    authType: 'clerk',
    claims: {
      sub: 'user_eve',
      email: 'eve@external.test',
      email_verified: true,
      name: 'Eve',
    },
  },
  'tok-frank-ext': {
    actorUserId: 'user_frank',
    actorEmail: 'frank@external.test',
    actorEmailVerified: true,
    actorName: 'Frank',
    dataOwnerId: 'user_frank',
    workspaceId: 'default',
    authType: 'clerk',
    claims: {
      sub: 'user_frank',
      email: 'frank@external.test',
      email_verified: true,
      name: 'Frank',
    },
  },
  'tok-grace-ext': {
    actorUserId: 'user_grace',
    actorEmail: 'grace@external.test',
    actorEmailVerified: true,
    actorName: 'Grace',
    dataOwnerId: 'user_grace',
    workspaceId: 'default',
    authType: 'clerk',
    claims: {
      sub: 'user_grace',
      email: 'grace@external.test',
      email_verified: true,
      name: 'Grace',
    },
  },
  'tok-beta-owner': {
    actorUserId: 'user_beta',
    actorEmail: 'beta@orgbeta.test',
    actorEmailVerified: true,
    actorName: 'Beta',
    dataOwnerId: OWNER_ORG_BETA,
    workspaceId: OWNER_ORG_BETA,
    orgId: OWNER_ORG_BETA,
    orgRole: 'org:admin',
    authType: 'clerk',
    claims: {
      sub: 'user_beta',
      email: 'beta@orgbeta.test',
      email_verified: true,
      name: 'Beta',
      org_id: OWNER_ORG_BETA,
      org_role: 'org:admin',
    },
  },
};

const boardsByKey = new Map<string, BoardAccessBoardRecord>();
const articlesByKey = new Map<string, StoredArticleRow>();

const accessRepo = createInMemoryBoardAccessRepository({
  boards: [],
  premiumOwners: [OWNER_ORG_PREMIUM],
});
const yjsRepo = createInMemoryYjsPersistenceRepository({ boards: [], articles: [] });
const commentRepo = createInMemoryBoardCommentRepository([]);
const versionRepo = createInMemoryBoardVersionRepository([]);
const draftRepo = createInMemoryBoardDraftRepository([]);
const apiTokenRepo = createInMemoryApiTokenRepository([]);
const apiTokenService = createApiTokenService(apiTokenRepo);
const ticketStore = createWsTicketStore();
const roomBus = createInMemoryRoomBus();

// ── Synchronize in-memory state across accessRepo, yjsRepo, commentRepo, versionRepo, and articlesByKey ──

function syncBoardAcrossStores(record: BoardAccessBoardRecord) {
  const key = `${record.userId}:${record.boardId}`;
  boardsByKey.set(key, record);
  const legacy: LegacyBoardRow = {
    userId: record.userId,
    workspaceId: record.workspaceId,
    projectId: record.projectId,
    boardId: record.boardId,
    name: record.name,
    revision: record.revision,
    snapshot: record.snapshot,
    updatedAt: record.updatedAt,
  };
  yjsRepo.upsertBoard(legacy);
  commentRepo.upsertBoard({
    userId: record.userId,
    boardId: record.boardId,
    publicShareId: record.publicShareId,
    sharedAt: record.sharedAt,
    shareIncludesArticles: record.shareIncludesArticles,
    allowPublicComments: record.allowPublicComments,
  });
  versionRepo.setBoard({
    userId: record.userId,
    workspaceId: record.workspaceId,
    projectId: record.projectId,
    boardId: record.boardId,
    name: record.name,
    revision: record.revision,
    snapshot: record.snapshot,
  });
}

function syncArticleAcrossStores(row: StoredArticleRow) {
  const key = `${row.userId}:${row.articleId}`;
  const now = row.updatedAt ?? new Date();
  const normalized: StoredArticleRow = {
    ...row,
    revision: row.revision ?? 1,
    createdAt: row.createdAt ?? now,
    updatedAt: now,
  };
  articlesByKey.set(key, normalized);
  const legacy: LegacyArticleRow = {
    userId: normalized.userId,
    workspaceId: normalized.workspaceId,
    projectId: normalized.projectId,
    articleId: normalized.articleId,
    boardId: normalized.boardId,
    title: normalized.title,
    excerpt: normalized.excerpt,
    content: normalized.content,
    html: normalized.html,
    revision: normalized.revision ?? 1,
    updatedAt: now,
  };
  yjsRepo.upsertArticle(legacy);
  accessRepo.upsertArticleTarget({
    userId: normalized.userId,
    articleId: normalized.articleId,
    boardId: normalized.boardId,
  });
}

// Wrap accessRepo board & article lookup helpers so they read live state.
const baseFindBoard = accessRepo.findBoard.bind(accessRepo);
accessRepo.findBoard = async (ownerId: string, boardId: string) => {
  const live = boardsByKey.get(`${ownerId}:${boardId}`);
  if (live) return live;
  return baseFindBoard(ownerId, boardId);
};

const baseFindArticleLinkTarget = accessRepo.findArticleLinkTarget.bind(accessRepo);
accessRepo.findArticleLinkTarget = async (ownerId: string, articleId: string) => {
  const live = articlesByKey.get(`${ownerId}:${articleId}`);
  if (live) {
    return {
      userId: live.userId,
      articleId: live.articleId,
      boardId: live.boardId,
    };
  }
  const fromYjs = yjsRepo.getArticle(ownerId, articleId);
  if (fromYjs) {
    return {
      userId: fromYjs.userId,
      articleId: fromYjs.articleId,
      boardId: fromYjs.boardId,
    };
  }
  return baseFindArticleLinkTarget(ownerId, articleId);
};

// Wrap yjsRepo projection methods so projections immediately update boardsByKey & articlesByKey!
const baseProjectBoard = yjsRepo.projectBoardSnapshot.bind(yjsRepo);
yjsRepo.projectBoardSnapshot = async (params) => {
  const result = await baseProjectBoard(params);
  if (result) {
    const key = `${params.boardOwnerId}:${params.boardId}`;
    const existing = boardsByKey.get(key);
    if (existing) {
      const updated: BoardAccessBoardRecord = {
        ...existing,
        name: params.name,
        snapshot: params.snapshot,
        revision: result.revision,
        updatedAt: params.updatedAt,
      };
      boardsByKey.set(key, updated);
      versionRepo.setBoard({
        userId: updated.userId,
        workspaceId: updated.workspaceId,
        projectId: updated.projectId,
        boardId: updated.boardId,
        name: updated.name,
        revision: updated.revision,
        snapshot: updated.snapshot,
      });
    }
  }
  return result;
};

const baseProjectArticle = yjsRepo.projectArticleContent.bind(yjsRepo);
yjsRepo.projectArticleContent = async (params) => {
  const result = await baseProjectArticle(params);
  if (result) {
    const key = `${params.boardOwnerId}:${params.articleId}`;
    const existing = articlesByKey.get(key);
    articlesByKey.set(key, {
      userId: params.boardOwnerId,
      workspaceId: existing?.workspaceId ?? params.workspaceId ?? 'default',
      projectId: existing?.projectId ?? params.projectId ?? 'default',
      articleId: params.articleId,
      title: params.title,
      excerpt: params.excerpt,
      content: params.content,
      html: params.html,
      revision: result.revision,
      boardId: existing?.boardId ?? params.boardId ?? null,
      createdAt: existing?.createdAt ?? params.updatedAt,
      updatedAt: params.updatedAt,
    });
  }
  return result;
};

// ── Real Workspace-Validating Auth (mirrors server/lib/auth.ts) ──

const authenticate = async (
  authHeader?: string,
  requestedWorkspaceId?: string | null,
): Promise<AuthResult> => {
  const raw = (authHeader ?? '').replace(/^Bearer\s+/i, '').trim();
  if (isApiTokenFormat(raw)) {
    return apiTokenService.verifyToken(raw, requestedWorkspaceId);
  }
  const scope = TEST_ACTORS[raw];
  if (!scope) return { ok: false, status: 401, error: 'Unauthorized' };

  if (scope.orgId) {
    const workspaceId = normalizeWorkspaceId(scope.orgId);
    const requested = requestedWorkspaceId ? normalizeWorkspaceId(requestedWorkspaceId) : workspaceId;
    if (requested !== workspaceId) {
      return { ok: false, status: 403, error: 'Workspace must match the active Clerk organization' };
    }
    return { ok: true, scope };
  }

  const requested = requestedWorkspaceId ? normalizeWorkspaceId(requestedWorkspaceId) : 'default';
  if (requested !== 'default') {
    return { ok: false, status: 403, error: 'Select a Clerk organization workspace' };
  }
  return { ok: true, scope };
};

// ── Real Services & RoomManager ──

const accessService = createBoardAccessService(accessRepo);
let roomManagerRef: ReturnType<typeof createCollaborationRoomManager> | null = null;

const persistence = createYjsPersistenceService({
  repo: yjsRepo,
  updateFlushDebounceMs: 50,
  projectionDebounceMs: 100,
  onBoardProjected: (info) => {
    roomManagerRef?.handleBoardProjected(info);
  },
});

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
roomManagerRef = roomManager;

const commentService = createBoardCommentService(commentRepo);
const versionService = createBoardVersionService(versionRepo);
const draftService = createBoardDraftService(draftRepo);
const aiJobRepo = createInMemoryAiJobRepository({
  initialBilling: [
    { userId: OWNER_ORG_FREE, isPremium: false, aiCount: 0, aiLimit: 100, extraCredits: 0 },
    { userId: OWNER_ORG_PREMIUM, isPremium: true, aiCount: 0, aiLimit: 100, extraCredits: 0 },
    { userId: OWNER_ORG_BETA, isPremium: false, aiCount: 0, aiLimit: 100, extraCredits: 0 },
  ],
});
const aiJobService = createAiJobService(aiJobRepo);
const jobDispatcher = new LocalAsyncJobDispatcher({ useGlobalRegistry: false });

// In-memory board save enforcing real baseRevision / 409 board_conflict semantics!
const createInMemoryBoardSaver = (recordAutoCheckpoint: boolean) => {
  return async (input: SaveBoardInput): Promise<SaveBoardResult> => {
    const key = `${input.userId}:${input.boardId}`;
    const existing = boardsByKey.get(key);
    const now = new Date();
    const snap = input.snapshot as BoardSnapshot;
    const name =
      (typeof snap?.name === 'string' && snap.name.trim()) || existing?.name || 'Untitled Board';

    if (input.baseRevision !== undefined) {
      if (input.baseRevision === 0 && existing) {
        return {
          ok: false,
          conflict: true,
          revision: existing.revision,
          updatedAt: existing.updatedAt,
        };
      }
      if (input.baseRevision > 0 && existing && existing.revision !== input.baseRevision) {
        return {
          ok: false,
          conflict: true,
          revision: existing.revision,
          updatedAt: existing.updatedAt,
        };
      }
    }

    const nextRevision = existing ? existing.revision + 1 : 1;
    const record: BoardAccessBoardRecord = {
      userId: input.userId,
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      boardId: input.boardId,
      name,
      revision: nextRevision,
      snapshot: input.snapshot,
      publicShareId: existing?.publicShareId ?? null,
      sharedAt: existing?.sharedAt ?? null,
      shareIncludesArticles: existing?.shareIncludesArticles ?? false,
      allowPublicComments: existing?.allowPublicComments ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    syncBoardAcrossStores(record);
    if (recordAutoCheckpoint) {
      await versionService.recordCheckpointIfNeeded({
        userId: record.userId,
        boardId: record.boardId,
        revision: record.revision,
        snapshot: record.snapshot,
        checkpointLabel: input.checkpointLabel,
      });
    }

    return {
      ok: true,
      revision: nextRevision,
    };
  };
};

const saveBoard = createInMemoryBoardSaver(true);
const saveBoardForDraftMerge = createInMemoryBoardSaver(false);

const deleteBoard = async (ownerId: string, boardId: string): Promise<void> => {
  boardsByKey.delete(`${ownerId}:${boardId}`);
};

const saveShareState = async (
  ownerId: string,
  boardId: string,
  state: {
    publicShareId: string | null;
    sharedAt: Date | null;
    shareIncludesArticles: boolean;
    allowPublicComments?: boolean;
  },
): Promise<void> => {
  const key = `${ownerId}:${boardId}`;
  const existing = boardsByKey.get(key);
  if (!existing) return;
  syncBoardAcrossStores({
    ...existing,
    publicShareId: state.publicShareId,
    sharedAt: state.sharedAt,
    shareIncludesArticles: state.shareIncludesArticles,
    allowPublicComments: state.allowPublicComments ?? false,
  });
};

const loadArticle = async (ownerId: string, articleId: string): Promise<StoredArticleRow | null> => {
  const existing = articlesByKey.get(`${ownerId}:${articleId}`);
  if (existing) return existing;
  const fromYjs = yjsRepo.getArticle(ownerId, articleId);
  if (!fromYjs) return null;
  return {
    userId: fromYjs.userId,
    workspaceId: fromYjs.workspaceId,
    projectId: fromYjs.projectId,
    articleId: fromYjs.articleId,
    title: fromYjs.title,
    excerpt: fromYjs.excerpt,
    content: fromYjs.content,
    html: fromYjs.html,
    revision: fromYjs.revision,
    boardId: fromYjs.boardId,
    createdAt: fromYjs.updatedAt,
    updatedAt: fromYjs.updatedAt,
  };
};

const upsertArticle = async (row: StoredArticleRow): Promise<void> => {
  const existing = articlesByKey.get(`${row.userId}:${row.articleId}`);
  syncArticleAcrossStores({
    ...row,
    revision: (existing?.revision ?? 0) + 1,
    createdAt: existing?.createdAt ?? row.updatedAt ?? new Date(),
  });
};

const deleteArticle = async (ownerId: string, articleId: string): Promise<void> => {
  articlesByKey.delete(`${ownerId}:${articleId}`);
};

const verifyOrgMembership = async (
  orgId: string,
  target: { userId?: string | null; email?: string | null },
): Promise<boolean> => {
  if (!orgId.startsWith('org_')) return false;
  return Object.values(TEST_ACTORS).some(
    (actor) =>
      actor.orgId === orgId &&
      ((target.userId && actor.actorUserId === target.userId) ||
        (target.email && actor.actorEmail?.toLowerCase() === target.email.toLowerCase())),
  );
};

// ── Hono App ──

const app = new Hono();

app.use(
  '*',
  cors({
    origin: (origin) => origin || '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'X-AI-Execution-Mode',
      'X-Share-Token',
      'X-Board-Owner-Id',
      'X-Workspace-Id',
    ],
    credentials: true,
  }),
);

// Test setup helper endpoint for seeding boards, articles, members, versions, and tiered share links.
app.post('/api/__test__/seed', async (c) => {
  const body = (await c.req.json()) as {
    boardId: string;
    ownerId?: string;
    isPremium?: boolean;
    name?: string;
    shapes?: BoardShape[];
    article?: { articleId: string; title: string; text: string };
    shareLinkRoles?: ShareLinkRole[];
    members?: Array<{ userId?: string | null; email?: string | null; role: BoardRole }>;
    createCheckpoint?: boolean;
  };

  const ownerId = body.ownerId ?? (body.isPremium ? OWNER_ORG_PREMIUM : OWNER_ORG_FREE);
  const workspaceId = ownerId.startsWith('org_') ? ownerId : 'default';
  const boardId = body.boardId;
  const now = new Date();
  const snapshot: BoardSnapshot = {
    version: 1,
    boardId,
    workspaceId,
    projectId: 'default',
    name: body.name ?? 'E2E Collab Board',
    savedAt: now.toISOString(),
    language: 'en',
    shapes: body.shapes ?? [],
    viewport: { scale: 1, position: { x: 580, y: 424 } },
  };

  const record: BoardAccessBoardRecord = {
    userId: ownerId,
    workspaceId,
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

  syncBoardAcrossStores(record);

  if (body.createCheckpoint) {
    await versionService.createManualCheckpoint(ownerId, boardId, 'Initial Seed');
  }

  if (body.article) {
    syncArticleAcrossStores({
      userId: ownerId,
      workspaceId,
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
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  for (const m of body.members ?? []) {
    await accessRepo.insertMember({
      memberId: createBoardMemberId(),
      boardOwnerId: ownerId,
      boardId,
      memberUserId: m.userId ?? null,
      invitedEmail: m.email?.toLowerCase() ?? null,
      role: m.role,
      status: m.userId ? 'active' : 'pending',
      inviteTokenHash: null,
      invitedBy: 'user_alice',
      acceptedAt: m.userId ? now : null,
      createdAt: now,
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

app.get('/api/billing/status', async (c) => {
  const authHeader = c.req.header('authorization');
  const auth = authHeader ? await authenticate(authHeader, c.req.query('workspaceId')) : null;
  if (auth && !auth.ok) return c.json({ error: auth.error }, auth.status);
  const ownerId = auth?.ok ? auth.scope.dataOwnerId : OWNER_ORG_FREE;
  const isPremium = ownerId === OWNER_ORG_PREMIUM;
  const billingRow = aiJobRepo.getBilling(ownerId);
  return c.json({
    isPremium: Boolean(isPremium),
    tier: isPremium ? 'premium' : 'free',
    generationsUsed: billingRow.aiCount,
    freeLimit: billingRow.aiLimit,
    creditsRemaining: Math.max(0, billingRow.aiLimit + billingRow.extraCredits - billingRow.aiCount),
  });
});

// Controllable deterministic Neon AI Gateway latch for Playwright Durable AI E2E tests (zero waitForTimeout!)
let aiGateHeld = false;
let aiGateCallCount = 0;
let aiGateLastUserPrompt = '';
const aiGateWaiters: Array<() => void> = [];

function waitForAiGate(): Promise<void> {
  if (!aiGateHeld) return Promise.resolve();
  return new Promise<void>((resolve) => {
    aiGateWaiters.push(resolve);
  });
}

function releaseAiGate(keepHeld = false): number {
  aiGateHeld = keepHeld;
  const count = aiGateWaiters.length;
  while (aiGateWaiters.length > 0) {
    const fn = aiGateWaiters.shift();
    fn?.();
  }
  return count;
}

app.post('/api/__test__/reset-ai-jobs', (c) => {
  aiJobRepo.clear();
  aiJobRepo.setBilling(OWNER_ORG_FREE, { isPremium: false, aiCount: 0, aiLimit: 100, extraCredits: 0 });
  aiJobRepo.setBilling(OWNER_ORG_PREMIUM, { isPremium: true, aiCount: 0, aiLimit: 100, extraCredits: 0 });
  aiJobRepo.setBilling(OWNER_ORG_BETA, { isPremium: false, aiCount: 0, aiLimit: 100, extraCredits: 0 });
  return c.json({ ok: true });
});

app.get('/api/__test__/room-peers', (c) => {
  const boardOwnerId = c.req.query('ownerId') ?? OWNER_ORG_PREMIUM;
  const boardId = c.req.query('boardId') ?? '';
  return c.json({
    boardOwnerId,
    boardId,
    activeHumanPeers: boardId ? roomManager.getActiveHumanPeerCount(boardOwnerId, boardId) : 0,
    hasActiveRoom: boardId ? roomManager.hasActiveRoom(boardOwnerId, boardId) : false,
  });
});

app.get('/api/__test__/ai-gate', (c) => {
  return c.json({
    held: aiGateHeld,
    pendingCount: aiGateWaiters.length,
    callCount: aiGateCallCount,
    lastUserPrompt: aiGateLastUserPrompt,
  });
});

app.post('/api/__test__/ai-gate', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    action?: 'hold' | 'release' | 'reset';
    keepHeld?: boolean;
  };
  if (body.action === 'hold') {
    aiGateHeld = true;
  } else if (body.action === 'release') {
    releaseAiGate(Boolean(body.keepHeld));
  } else if (body.action === 'reset') {
    releaseAiGate(false);
    aiGateCallCount = 0;
    aiGateLastUserPrompt = '';
  }
  return c.json({
    ok: true,
    held: aiGateHeld,
    pendingCount: aiGateWaiters.length,
    callCount: aiGateCallCount,
    lastUserPrompt: aiGateLastUserPrompt,
  });
});

// In-memory list endpoints (avoids Drizzle DB dependency in E2E server) registered BEFORE boards/articles routes.
app.get('/api/boards', async (c) => {
  const auth = await authenticate(c.req.header('authorization'), c.req.query('workspaceId'));
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const projectId = (c.req.query('projectId') || 'default').trim();
  const list = Array.from(boardsByKey.values())
    .filter(
      (b) =>
        b.userId === auth.scope.dataOwnerId &&
        b.workspaceId === auth.scope.workspaceId &&
        b.projectId === projectId,
    )
    .map((b) => ({
      boardId: b.boardId,
      workspaceId: b.workspaceId,
      projectId: b.projectId,
      name: b.name,
      referencedArticleIds: [],
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
    }));
  return c.json({ boards: list });
});

app.get('/api/articles', async (c) => {
  const auth = await authenticate(c.req.header('authorization'), c.req.query('workspaceId'));
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const projectId = (c.req.query('projectId') || 'default').trim();
  const list = Array.from(articlesByKey.values())
    .filter(
      (a) =>
        a.userId === auth.scope.dataOwnerId &&
        a.workspaceId === auth.scope.workspaceId &&
        a.projectId === projectId,
    )
    .map((a) => ({
      articleId: a.articleId,
      workspaceId: a.workspaceId,
      projectId: a.projectId,
      title: a.title,
      excerpt: a.excerpt,
      boardId: a.boardId,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    }));
  return c.json({ articles: list });
});

app.get('/api/agents', async (c) => {
  const auth = await authenticate(c.req.header('authorization'), c.req.query('workspaceId'));
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  return c.json({ agents: [] });
});

// Deterministic offline AI stub so E2E tests exercise the REAL Draft routing & merge logic!
const e2eAiDeps: CanvasAiDeps = {
  getGatewayConfig: () => ({
    baseUrl: 'https://e2e-gateway.ai.c-5.ap-southeast-1.aws.neon.tech',
    token: 'nt_test_e2e_deterministic_key',
  }),
  moderate: async () => 'allow',
  enforceUsage: async () => undefined,
  resolveGenerationAgent: async (_userId, agentId) => ({
    agentId: agentId || 'default',
    name: 'E2E AI Assistant',
    description: 'Deterministic E2E AI agent',
    prompt: 'Generate structured diagrams.',
    layout: 'generic',
  }),
  callAiGateway: async (context, init) => {
    const reqPath = context.req.path;
    let payload: unknown;

    if (reqPath.endsWith('/ai-cluster')) {
      let itemIds: string[] = [];
      try {
        const parsed = JSON.parse(String(init.body ?? '{}')) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        const userMsg = parsed.messages?.find((m) => m.role === 'user')?.content ?? '';
        const matches = Array.from(userMsg.matchAll(/"id"\s*:\s*"([^"]+)"/g)).map((m) => m[1]);
        itemIds = matches;
      } catch {
        itemIds = [];
      }
      payload = {
        clusters: [
          {
            title: 'AI Cluster Group',
            color: '#fef08a',
            itemIds,
          },
        ],
        summary: 'Grouped selected items automatically.',
        actionItems: ['Review grouped cards'],
      };
    } else if (reqPath.endsWith('/ai-synthesize-article')) {
      payload = {
        title: 'AI Synthesized Architecture Spec',
        markdown: '# Architecture Overview\n\n- Edge gateway routes traffic\n- Workers execute async jobs',
      };
    } else {
      payload = {
        name: 'AI Generated Flow',
        type: 'flowchart',
        nodes: [
          { id: 'ai-gateway', title: 'API Gateway', description: 'Auth & Rate Limit', kind: 'gateway' },
          { id: 'ai-worker', title: 'Async Worker', description: 'Job Runner', kind: 'service' },
        ],
        edges: [{ from: 'ai-gateway', to: 'ai-worker', label: 'enqueue' }],
      };
    }

    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(payload) } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  },
};

// In-memory MCP backend backed by the SAME boardsByKey / articlesByKey / roomManager stores.
const mcpBackend: McpWorkspaceBackend = {
  async searchWorkspace() {
    return [];
  },
  async listBoards(scope, projectId) {
    return Array.from(boardsByKey.values())
      .filter(
        (b) =>
          b.userId === scope.dataOwnerId &&
          b.workspaceId === scope.workspaceId &&
          (!projectId || b.projectId === normalizeProjectId(projectId)),
      )
      .map((b) => ({
        workspaceId: b.workspaceId,
        projectId: b.projectId,
        boardId: b.boardId,
        name: b.name,
        revision: b.revision,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
      }));
  },
  async getBoard(scope, boardId) {
    const row = boardsByKey.get(`${scope.dataOwnerId}:${boardId}`);
    if (!row) return null;
    return {
      userId: row.userId,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
      boardId: row.boardId,
      name: row.name,
      snapshot: (row.snapshot ?? {}) as Record<string, unknown>,
      revision: row.revision,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  },
  async saveBoard(scope, input) {
    const res = await saveBoard({
      userId: scope.dataOwnerId,
      workspaceId: scope.workspaceId,
      projectId: input.projectId,
      boardId: input.boardId,
      name: input.name,
      snapshot: input.snapshot,
      baseRevision: input.baseRevision,
    });
    if (!res.ok) return { ok: false, revision: res.revision };
    await roomManager.applyServerSnapshotToRoom(scope.dataOwnerId, input.boardId, input.snapshot, {
      workspaceId: scope.workspaceId,
      projectId: input.projectId,
      name: input.name,
      actorUserId: scope.actorUserId,
      revision: res.revision,
    });
    return { ok: true, revision: res.revision };
  },
  async listArticles(scope, projectId) {
    return Array.from(articlesByKey.values())
      .filter(
        (a) =>
          a.userId === scope.dataOwnerId &&
          a.workspaceId === scope.workspaceId &&
          (!projectId || a.projectId === normalizeProjectId(projectId)),
      )
      .map((a) => ({
        workspaceId: a.workspaceId,
        projectId: a.projectId,
        articleId: a.articleId,
        title: a.title,
        excerpt: a.excerpt,
        boardId: a.boardId,
        createdAt: a.createdAt ?? new Date(),
        updatedAt: a.updatedAt ?? new Date(),
      }));
  },
  async getArticle(scope, articleId) {
    const row = articlesByKey.get(`${scope.dataOwnerId}:${articleId}`);
    if (!row) return null;
    return {
      userId: row.userId,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
      articleId: row.articleId,
      title: row.title,
      excerpt: row.excerpt,
      content: row.content,
      html: row.html,
      boardId: row.boardId,
      createdAt: row.createdAt ?? new Date(),
      updatedAt: row.updatedAt ?? new Date(),
    };
  },
  async upsertArticle(scope, input) {
    const now = new Date();
    await upsertArticle({
      userId: scope.dataOwnerId,
      workspaceId: scope.workspaceId,
      projectId: input.projectId,
      articleId: input.articleId,
      title: input.title,
      excerpt: input.excerpt,
      content: input.content,
      html: input.html,
      boardId: input.boardId,
      createdAt: now,
      updatedAt: now,
    });
    await roomManager.applyExternalArticleUpdate(scope.dataOwnerId, input.articleId, {
      title: input.title,
      excerpt: input.excerpt,
      content: input.content,
      html: input.html,
      boardId: input.boardId,
      actorUserId: scope.actorUserId,
    });
    return {
      articleId: input.articleId,
      title: input.title,
      excerpt: input.excerpt,
    };
  },
};

// Deterministic offline Neon AI Gateway handler used by both local durable runners & legacy sync routes.
const e2eCallAiGatewayChat = async (input: AiGatewayChatRequest): Promise<AiGatewayChatResult> => {
  const sys = input.messages.find((m) => m.role === 'system')?.content ?? '';
  const userContent = input.messages.find((m) => m.role === 'user')?.content ?? '';
  aiGateCallCount += 1;
  aiGateLastUserPrompt = userContent;
  await waitForAiGate();

  let payload: unknown;
  if (sys.includes('thematic clusters')) {
    const matches = Array.from(userContent.matchAll(/"id"\s*:\s*"([^"]+)"/g)).map((m) => m[1]);
    payload = {
      clusters: [
        {
          title: 'AI Cluster Group',
          color: '#fef08a',
          itemIds: matches,
        },
      ],
      summary: 'Grouped selected items automatically.',
      actionItems: ['Review grouped cards'],
    };
  } else if (sys.includes('long-form Markdown article')) {
    payload = {
      title: 'AI Synthesized Architecture Spec',
      excerpt: 'Overview of edge gateway and async workers.',
      markdown: '# Architecture Overview\n\n- Edge gateway routes traffic\n- Workers execute async jobs',
    };
  } else if (sys.includes('Schema: {"title":"short title"')) {
    payload = {
      title: 'AI Generated Document',
      excerpt: 'Deterministic E2E generated document.',
      content: '# AI Generated Document\n\nGenerated via durable worker.',
    };
  } else if (userContent.includes('reviewerFeedback')) {
    let feedback = 'Revised';
    try {
      const parsed = JSON.parse(userContent) as { reviewerFeedback?: string };
      if (typeof parsed.reviewerFeedback === 'string' && parsed.reviewerFeedback.trim()) {
        feedback = parsed.reviewerFeedback.trim();
      }
    } catch {
      // ignore parse fallback
    }
    const includesRedis = /redis/i.test(feedback);
    payload = {
      name: includesRedis ? 'AI Generated Flow (with Redis)' : 'AI Generated Flow (Revised)',
      type: 'flowchart',
      nodes: [
        { id: 'ai-gateway', title: 'API Gateway', description: 'Auth & Rate Limit', kind: 'gateway' },
        ...(includesRedis
          ? [{ id: 'ai-redis', title: 'Redis Cache', description: 'Low-latency Cache', kind: 'cache' }]
          : [{ id: 'ai-revised', title: feedback.slice(0, 36), description: 'Reviewer Revision', kind: 'service' }]),
        { id: 'ai-worker', title: 'Async Worker', description: 'Job Runner', kind: 'service' },
      ],
      edges: includesRedis
        ? [
            { from: 'ai-gateway', to: 'ai-redis', label: 'cache lookup' },
            { from: 'ai-redis', to: 'ai-worker', label: 'enqueue' },
          ]
        : [
            { from: 'ai-gateway', to: 'ai-revised', label: 'route' },
            { from: 'ai-revised', to: 'ai-worker', label: 'enqueue' },
          ],
    };
  } else {
    payload = {
      name: 'AI Generated Flow',
      type: 'flowchart',
      nodes: [
        { id: 'ai-gateway', title: 'API Gateway', description: 'Auth & Rate Limit', kind: 'gateway' },
        { id: 'ai-worker', title: 'Async Worker', description: 'Job Runner', kind: 'service' },
      ],
      edges: [{ from: 'ai-gateway', to: 'ai-worker', label: 'enqueue' }],
    };
  }

  return {
    content: JSON.stringify(payload),
    model: 'gemini-3-flash',
  };
};

// Wire in-process internal AI job routes + all 6 Durable AI local runners onto `jobDispatcher` (`AC-DW-09`)
const localInternalSecret = createEphemeralLocalInternalSecret();
const internalAiJobsRoutes = createInternalAiJobsRoutes({
  aiJobService,
  draftService,
  versionService,
  roomManager,
  saveBoard: saveBoardForDraftMerge,
  loadBoard: async (boardOwnerId, boardId) => {
    const row = boardsByKey.get(`${boardOwnerId}:${boardId}`);
    if (!row) return null;
    return {
      snapshot: row.snapshot as Record<string, unknown>,
      revision: row.revision,
      name: row.name,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
    };
  },
  upsertArticle: async (params) => {
    await upsertArticle({
      userId: params.userId,
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      articleId: params.articleId,
      title: params.title,
      excerpt: params.excerpt,
      content: params.content,
      html: params.html,
      boardId: params.boardId,
      createdAt: params.now,
      updatedAt: params.now,
    });
  },
  resolveAgent: async (_userId, agentId) => ({
    agentId: agentId || 'default',
    name: 'E2E AI Assistant',
    description: 'Deterministic E2E AI agent',
    prompt: 'Generate structured diagrams.',
    layout: 'generic',
  }),
  getSecret: () => localInternalSecret,
});

registerAllLocalJobRunners({
  dispatcher: jobDispatcher,
  api: createLocalInternalApiFromRoutes(internalAiJobsRoutes, {
    secret: localInternalSecret,
  }),
  callAiGatewayChat: e2eCallAiGatewayChat,
  retryBaseDelayMs: 1,
});

// Mount REAL production routes!
const collabRoutes = createCollaborationRoutes({
  accessService,
  authenticate,
  ticketStore,
  roomManager,
  verifyOrgMembership,
});
const boardsRoutes = createBoardsRoutes({
  authenticate,
  resolveAccess: accessService.resolveBoardAccess,
  saveBoard,
  deleteBoard,
  saveShareState,
  roomManager,
  draftService,
  aiJobService,
  jobDispatcher,
  aiDeps: e2eAiDeps,
});
const articlesRoutes = createArticlesRoutes({
  authenticate,
  accessService,
  roomManager,
  loadArticle,
  upsertArticle,
  deleteArticle,
  aiJobService,
  jobDispatcher,
  aiDeps: e2eAiDeps,
});
const commentRoutes = createBoardCommentsRoutes({
  service: commentService,
  authenticate,
  resolveAccess: accessService.resolveBoardAccess,
  onCommentEvent: (boardOwnerId, targetBoardId, payload) => {
    roomManager.broadcastCommentEvent(boardOwnerId, targetBoardId, payload);
  },
});
const versionRoutes = createBoardVersionsRoutes({
  service: versionService,
  authenticate,
  resolveAccess: accessService.resolveBoardAccess,
  saveBoard,
  roomManager,
});
const draftRoutes = createBoardDraftsRoutes({
  service: draftService,
  versionService,
  authenticate,
  resolveAccess: accessService.resolveBoardAccess,
  saveBoard: saveBoardForDraftMerge,
  upsertArticle: async (params) => {
    const now = new Date();
    await upsertArticle({
      userId: params.userId,
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      articleId: params.articleId,
      title: params.title,
      excerpt: params.excerpt,
      content: params.content,
      html: params.html,
      boardId: params.boardId,
      createdAt: now,
      updatedAt: now,
    });
  },
  roomManager,
  aiJobService,
  jobDispatcher,
  moderate: async () => 'allow',
});
const aiJobsRoutes = createAiJobsRoutes({
  aiJobService,
  jobDispatcher,
  draftService,
  roomManager,
  authenticate,
  resolveAccess: accessService.resolveBoardAccess,
});
const apiTokensRoutes = createApiTokensRoutes({
  service: apiTokenService,
  authenticate,
  findWorkspaceDefaultMemberRole: accessRepo.findWorkspaceDefaultMemberRole,
});
const mcpRoutes = createMcpRoutes({
  backend: mcpBackend,
  authenticate,
  accessService,
  draftService,
  roomManager,
});

app.route('/api', collabRoutes);
app.route('/api', boardsRoutes);
app.route('/api', articlesRoutes);
app.route('/api', commentRoutes);
app.route('/api', versionRoutes);
app.route('/api', draftRoutes);
app.route('/api', aiJobsRoutes);
app.route('/api', internalAiJobsRoutes);
app.route('/api', apiTokensRoutes);
app.route('/api', mcpRoutes);
app.route('/', mcpRoutes);

const server = createCollabBunServer({
  port: 0,
  hostname: '127.0.0.1',
  fetchApp: (req) => app.fetch(req),
  roomManager,
  consumeTicket: (token, opts) => ticketStore.consumeTicket(token, opts),
  startHeartbeat: true,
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
