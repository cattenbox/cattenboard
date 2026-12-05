import * as Sentry from '@sentry/bun';
import { sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import type { AiJobPublicSummary } from '../../shared/aiJobs';
import {
  isDraftStatus,
  type ArticleDraftDiffEntry,
  type DraftActorType,
  type DraftEventAction,
  type DraftStatus,
} from '../../shared/collaboration';
import {
  serializeAiJobPublicSummary,
  withAiJobLock,
  type AiJobService,
} from '../aiJobs';
import { isSafeAiInput } from '../aiSafety';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import { deriveAuthorName } from '../boardComments';
import {
  defaultBoardDraftService,
  normalizeArticleDraftDiffs,
  serializeBoardDraftDetail,
  type BoardDraftService,
} from '../boardDrafts';
import { createBoardSaver, type SaveBoardInput, type SaveBoardResult } from '../boardSave';
import { defaultBoardVersionService, type BoardVersionService } from '../boardVersions';
import {
  defaultCollaborationRoomManager,
  type ApplyDraftMergeArticleUpdate,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { db } from '../db/client';
import { buildRlsContextFromAuth, type DbRlsContext } from '../db/rls';
import { articles } from '../db/schema';
import { moderatePrompt } from '../creem';
import type { JobDispatcher } from '../jobs/dispatcher';
import { articleContentToHtml, textToArticleContent } from '../lib/articleContent';
import { getAuthScope, type AuthScope } from '../lib/auth';
import {
  aiJobService as defaultAiJobService,
  jobDispatcher as defaultJobDispatcher,
} from '../lib/services';
import {
  buildDraftMergePlan,
  computeDraftThreeWayDiff,
  extractShapesFromSnapshot,
  type ConflictResolution,
} from '../lib/draftMerge';
import { ensureDefaultProject, makeExcerpt, normalizeArticleId, normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';

export type DraftArticleUpsertFn = (params: {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  articleId: string;
  title: string;
  excerpt: string;
  content: unknown;
  html: string;
}) => Promise<void>;

export type BoardDraftsRoutesDeps = {
  service?: BoardDraftService;
  versionService?: BoardVersionService;
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  saveBoard?: (input: SaveBoardInput) => Promise<SaveBoardResult>;
  upsertArticle?: DraftArticleUpsertFn;
  roomManager?: CollaborationRoomManager;
  aiJobService?: AiJobService;
  jobDispatcher?: JobDispatcher;
  moderate?: typeof moderatePrompt;
};

function readRequestedOwnerId(context: Context, body?: Record<string, unknown>): string | undefined {
  const fromBody =
    typeof body?.boardOwnerId === 'string'
      ? body.boardOwnerId.trim()
      : typeof body?.ownerId === 'string'
        ? body.ownerId.trim()
        : '';
  if (fromBody) return fromBody;
  const fromQuery = (context.req.query('owner') ?? context.req.query('boardOwnerId') ?? '').trim();
  if (fromQuery) return fromQuery;
  const fromHeader = (context.req.header('x-board-owner-id') ?? '').trim();
  return fromHeader || undefined;
}

function readShareToken(context: Context, body?: Record<string, unknown>): string | undefined {
  const fromBody = typeof body?.shareToken === 'string' ? body.shareToken.trim() : '';
  if (fromBody) return fromBody;
  const fromQuery = (context.req.query('share') ?? context.req.query('shareToken') ?? '').trim();
  if (fromQuery) return fromQuery;
  const fromHeader = (context.req.header('x-share-token') ?? '').trim();
  return fromHeader || undefined;
}

function parseStringArray(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function parseConflictResolutions(raw: unknown): Record<string, ConflictResolution> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, ConflictResolution> = {};
  for (const [shapeId, choice] of Object.entries(raw as Record<string, unknown>)) {
    if (choice === 'keep_main' || choice === 'accept_draft') {
      out[shapeId] = choice;
    }
  }
  return out;
}

function resolveDraftActor(
  scope: AuthScope,
  body?: Record<string, unknown>,
): { actorType: DraftActorType; actorUserId: string; actorName: string } {
  if (scope.authType === 'api_token') {
    return {
      actorType: 'mcp_agent',
      actorUserId: scope.actorUserId,
      actorName:
        (typeof body?.actorName === 'string' && body.actorName.trim()) ||
        scope.apiTokenName ||
        'MCP Agent',
    };
  }
  const requestedType =
    body?.actorType === 'ai_builtin'
      ? 'ai_builtin'
      : body?.actorType === 'mcp_agent'
        ? 'mcp_agent'
        : 'human';
  const defaultName =
    requestedType === 'ai_builtin'
      ? 'Cattenbox AI'
      : deriveAuthorName(scope.actorName, scope.claims);
  const actorName =
    typeof body?.actorName === 'string' && body.actorName.trim()
      ? body.actorName.trim().slice(0, 120)
      : defaultName;
  return {
    actorType: requestedType,
    actorUserId: scope.actorUserId,
    actorName,
  };
}

function buildDraftRlsCtx(
  scope: AuthScope | null,
  access: Extract<ResolveBoardAccessResult, { ok: true }>,
  shareToken?: string,
): DbRlsContext {
  // API tokens & share links may not have a Clerk orgRole claim; let RLS match via
  // systemBypass ONLY when authType === 'api_token' (already verified by resolveBoardAccess),
  // otherwise pass full actor + orgRole + shareToken transaction-local RLS context.
  if (scope?.authType === 'api_token') {
    return {
      ownerId: access.boardOwnerId,
      actorUserId: scope.actorUserId,
      systemBypass: true,
    };
  }
  return buildRlsContextFromAuth(scope, {
    ownerId: access.boardOwnerId,
    orgRole: access.role,
    shareToken,
  });
}

async function defaultUpsertMergedArticle(params: {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  articleId: string;
  title: string;
  excerpt: string;
  content: unknown;
  html: string;
}) {
  const now = new Date();
  await ensureDefaultProject(params.userId, params.workspaceId);
  await db
    .insert(articles)
    .values({
      userId: params.userId,
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      articleId: params.articleId,
      title: params.title,
      excerpt: params.excerpt,
      content: params.content,
      html: params.html,
      boardId: params.boardId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [articles.userId, articles.articleId],
      set: {
        workspaceId: params.workspaceId,
        projectId: params.projectId,
        title: params.title,
        excerpt: params.excerpt,
        content: params.content,
        html: params.html,
        boardId: params.boardId,
        revision: sql`${articles.revision} + 1`,
        updatedAt: now,
      },
    });
}

// Default board saver for draft merges suppresses the unattributed auto-checkpoint
// because the merge handler always writes an attributed `board_versions` checkpoint
// with `actorType`, `actorUserId`, `actorName`, `changeSummary`, and `sourceDraftId`.
const defaultDraftMergeBoardSaver = createBoardSaver(db, {
  onSaved: async () => {},
});

export function createBoardDraftsRoutes(deps: BoardDraftsRoutesDeps = {}) {
  const service = deps.service ?? defaultBoardDraftService;
  const versionService = deps.versionService ?? defaultBoardVersionService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const saveBoard = deps.saveBoard ?? defaultDraftMergeBoardSaver;
  const upsertArticle = deps.upsertArticle ?? defaultUpsertMergedArticle;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const aiJobService = deps.aiJobService ?? defaultAiJobService;
  const jobDispatcher = deps.jobDispatcher ?? defaultJobDispatcher;
  const moderate = deps.moderate ?? moderatePrompt;
  const router = new Hono();

  const closeDraftWaitpoint = async (
    sourceJobId: string | null | undefined,
    outcome: 'merged' | 'discarded',
    actorUserId: string,
  ) => {
    if (!sourceJobId) return;
    try {
      await withAiJobLock(sourceJobId, async () => {
        const sourceJob = await aiJobService.getJobById(sourceJobId);
        if (!sourceJob) return;
        const wasInFlight = sourceJob.status === 'running' || sourceJob.status === 'queued';
        const triggerRunId = sourceJob.triggerRunId;
        const pendingTokenId = sourceJob.waitpointTokenId;
        await aiJobService.completeWaitpointTerminal(sourceJob.jobId, outcome);
        if (wasInFlight && triggerRunId) {
          await jobDispatcher.cancelRun(triggerRunId).catch((err) => {
            logger.warn(
              { err, sourceJobId: sourceJob.jobId, triggerRunId, outcome },
              'Failed to cancel in-flight revision run while closing draft waitpoint',
            );
          });
        }
        if (pendingTokenId) {
          await jobDispatcher
            .resumeWaitpoint(pendingTokenId, {
              action: outcome,
              actorUserId,
            })
            .catch((err) => {
              logger.warn(
                { err, sourceJobId: sourceJob.jobId, outcome },
                'Failed to complete waitpoint token cleanly',
              );
            });
        }
      });
    } catch (err) {
      logger.warn({ err, sourceJobId, outcome }, 'Failed to close AI job waitpoint');
    }
  };

  const loadAuthoritativeMain = async (
    access: Extract<ResolveBoardAccessResult, { ok: true }>,
  ): Promise<{
    snapshot: Record<string, unknown>;
    revision: number;
    name: string;
    workspaceId: string;
    projectId: string;
  }> => {
    if (roomManager.hasActiveRoom(access.boardOwnerId, access.boardId)) {
      const live = await roomManager.getAuthoritativeBoardSnapshot(
        access.boardOwnerId,
        access.boardId,
      );
      if (live) {
        return {
          snapshot: live.snapshot,
          revision: live.revision,
          name: live.name || access.board.name,
          workspaceId: live.workspaceId || access.workspaceId,
          projectId: live.projectId || access.projectId,
        };
      }
    }
    const rawSnapshot =
      access.board.snapshot && typeof access.board.snapshot === 'object' && !Array.isArray(access.board.snapshot)
        ? (access.board.snapshot as Record<string, unknown>)
        : { version: 1, boardId: access.boardId, name: access.board.name, shapes: [] };
    return {
      snapshot: rawSnapshot,
      revision: access.board.revision,
      name: access.board.name,
      workspaceId: access.workspaceId,
      projectId: access.projectId,
    };
  };

  // GET /boards/:boardId/drafts
  router.get('/boards/:boardId/drafts', async (context) => {
    try {
      const authHeader = context.req.header('authorization');
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      let scope: AuthScope | null = null;
      if (authHeader?.trim() || !shareToken) {
        const auth = await authenticate(
          authHeader,
          !isCrossTarget ? context.req.query('workspaceId') : undefined,
        );
        if (!auth.ok) return context.json({ error: auth.error }, auth.status);
        scope = auth.scope;
      }

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'view')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const rawStatus = context.req.query('status')?.trim();
      let statusFilter: DraftStatus | 'active' | undefined;
      if (rawStatus === 'active') {
        statusFilter = 'active';
      } else if (rawStatus && isDraftStatus(rawStatus)) {
        statusFilter = rawStatus;
      }

      const rlsCtx = buildDraftRlsCtx(scope, access, shareToken);
      const { drafts, activeDraftCount } = await service.listDrafts(
        access.boardOwnerId,
        boardId,
        { status: statusFilter, rlsCtx },
      );

      return context.json({
        drafts,
        activeDraftCount,
        maxActiveDrafts: access.entitlements.maxActiveDrafts,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list board drafts' }, 500);
    }
  });

  // GET /boards/:boardId/drafts/:draftId
  router.get('/boards/:boardId/drafts/:draftId', async (context) => {
    try {
      const authHeader = context.req.header('authorization');
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      let scope: AuthScope | null = null;
      if (authHeader?.trim() || !shareToken) {
        const auth = await authenticate(
          authHeader,
          !isCrossTarget ? context.req.query('workspaceId') : undefined,
        );
        if (!auth.ok) return context.json({ error: auth.error }, auth.status);
        scope = auth.scope;
      }

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const draftId = (context.req.param('draftId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'view')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const rlsCtx = buildDraftRlsCtx(scope, access, shareToken);
      const record = await service.getDraft(access.boardOwnerId, boardId, draftId, rlsCtx);
      if (!record) {
        return context.json({ error: 'Draft not found' }, 404);
      }

      const main = await loadAuthoritativeMain(access);
      const diffPlan = computeDraftThreeWayDiff({
        baseShapes: extractShapesFromSnapshot(record.baseSnapshot),
        draftShapes: extractShapesFromSnapshot(record.draftSnapshot),
        mainShapes: extractShapesFromSnapshot(main.snapshot),
        currentMainRevision: main.revision,
      });

      return context.json({
        draft: serializeBoardDraftDetail(record, diffPlan),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load board draft' }, 500);
    }
  });

  // POST /boards/:boardId/drafts
  router.post('/boards/:boardId/drafts', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as Record<string, unknown>;
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      // Note: api_token with allowDirectWrite === false IS permitted to create/edit isolated Drafts!
      if (!canPerformBoardAction(access.role, 'edit')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const main = await loadAuthoritativeMain(access);
      const baseSnapshot =
        body.baseSnapshot && typeof body.baseSnapshot === 'object'
          ? body.baseSnapshot
          : main.snapshot;
      const draftSnapshot =
        body.draftSnapshot && typeof body.draftSnapshot === 'object'
          ? body.draftSnapshot
          : baseSnapshot;
      const baseRevision =
        typeof body.baseRevision === 'number' && Number.isInteger(body.baseRevision) && body.baseRevision >= 1
          ? body.baseRevision
          : main.revision;

      const status: 'editing' | 'ready_for_review' =
        body.status === 'ready_for_review' ? 'ready_for_review' : 'editing';
      const actor = resolveDraftActor(auth.scope, body);
      const rlsCtx = buildDraftRlsCtx(auth.scope, access, shareToken);

      const created = await service.createDraft({
        boardOwnerId: access.boardOwnerId,
        boardId,
        baseRevision,
        baseSnapshot,
        draftSnapshot,
        articleDiffs: normalizeArticleDraftDiffs(body.articleDiffs),
        title: typeof body.title === 'string' ? body.title : '',
        summary: typeof body.summary === 'string' ? body.summary : '',
        status,
        actorType: actor.actorType,
        actorUserId: actor.actorUserId,
        actorName: actor.actorName,
        layoutReport: body.layoutReport ?? null,
        maxActiveDrafts: access.entitlements.maxActiveDrafts,
        rlsCtx,
      });

      if (!created.ok) {
        return context.json(
          {
            error: created.error,
            code: created.error,
            maxActiveDrafts: created.maxActiveDrafts,
          },
          402,
        );
      }

      const diffPlan = computeDraftThreeWayDiff({
        baseShapes: extractShapesFromSnapshot(created.record.baseSnapshot),
        draftShapes: extractShapesFromSnapshot(created.record.draftSnapshot),
        mainShapes: extractShapesFromSnapshot(main.snapshot),
        currentMainRevision: main.revision,
      });

      const action: DraftEventAction =
        status === 'ready_for_review' ? 'ready_for_review' : 'created';
      roomManager.broadcastDraftEvent(access.boardOwnerId, boardId, {
        action,
        draft: created.summary,
        activeDraftCount: created.activeDraftCount,
      });

      return context.json(
        {
          draft: serializeBoardDraftDetail(created.record, diffPlan),
          activeDraftCount: created.activeDraftCount,
          maxActiveDrafts: access.entitlements.maxActiveDrafts,
        },
        201,
      );
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to create board draft' }, 500);
    }
  });

  // PATCH & PUT /boards/:boardId/drafts/:draftId
  const handleUpdateDraft = async (context: Context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as Record<string, unknown>;
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const draftId = (context.req.param('draftId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'edit')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      let nextStatus: 'editing' | 'ready_for_review' | 'changes_requested' | undefined;
      if (body.status !== undefined) {
        if (
          body.status !== 'editing' &&
          body.status !== 'ready_for_review' &&
          body.status !== 'changes_requested'
        ) {
          return context.json(
            { error: 'Invalid draft status transition; use /merge or DELETE to finalize drafts' },
            400,
          );
        }
        nextStatus = body.status;
      }

      const hasSnapshotUpdate = Boolean(body.draftSnapshot && typeof body.draftSnapshot === 'object');
      const rlsCtx = buildDraftRlsCtx(auth.scope, access, shareToken);
      const updated = await service.updateDraft(
        access.boardOwnerId,
        boardId,
        draftId,
        {
          ...(hasSnapshotUpdate ? { draftSnapshot: body.draftSnapshot } : {}),
          ...(body.articleDiffs !== undefined
            ? { articleDiffs: normalizeArticleDraftDiffs(body.articleDiffs) }
            : {}),
          ...(typeof body.title === 'string' ? { title: body.title } : {}),
          ...(typeof body.summary === 'string' ? { summary: body.summary } : {}),
          ...(nextStatus !== undefined ? { status: nextStatus } : {}),
          ...(body.layoutReport !== undefined
            ? { layoutReport: body.layoutReport }
            : hasSnapshotUpdate
              ? { layoutReport: null }
              : {}),
          ...(body.reviewNote !== undefined
            ? { reviewNote: typeof body.reviewNote === 'string' ? body.reviewNote : null }
            : {}),
        },
        rlsCtx,
      );

      if (!updated.ok) {
        return context.json({ error: updated.error, code: updated.error }, updated.status);
      }

      const main = await loadAuthoritativeMain(access);
      const diffPlan = computeDraftThreeWayDiff({
        baseShapes: extractShapesFromSnapshot(updated.record.baseSnapshot),
        draftShapes: extractShapesFromSnapshot(updated.record.draftSnapshot),
        mainShapes: extractShapesFromSnapshot(main.snapshot),
        currentMainRevision: main.revision,
      });

      const action: DraftEventAction =
        nextStatus === 'ready_for_review'
          ? 'ready_for_review'
          : nextStatus === 'changes_requested'
            ? 'changes_requested'
            : 'updated';
      roomManager.broadcastDraftEvent(access.boardOwnerId, boardId, {
        action,
        draft: updated.summary,
        activeDraftCount: updated.activeDraftCount,
      });

      return context.json({
        draft: serializeBoardDraftDetail(updated.record, diffPlan),
        activeDraftCount: updated.activeDraftCount,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update board draft' }, 500);
    }
  };

  router.patch('/boards/:boardId/drafts/:draftId', handleUpdateDraft);
  router.put('/boards/:boardId/drafts/:draftId', handleUpdateDraft);

  // POST /boards/:boardId/drafts/:draftId/merge
  router.post('/boards/:boardId/drafts/:draftId/merge', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as Record<string, unknown>;
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const draftId = (context.req.param('draftId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'edit')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      // Prevent untrusted API tokens (allowDirectWrite === false) from self-merging their own drafts!
      if (auth.scope.authType === 'api_token' && auth.scope.apiTokenAllowDirectWrite === false) {
        return context.json(
          {
            error: 'Human approval is required to merge drafts into the live board',
            code: 'human_approval_required',
          },
          403,
        );
      }

      // Enforce active collaboration room concurrent editor seat cap (block readonly_overflow).
      const seatCheck = roomManager.canActorEditInActiveRoom(
        access.boardOwnerId,
        boardId,
        auth.scope.actorUserId,
      );
      if (!seatCheck.allowed) {
        return context.json(
          { error: 'seat_limit_exceeded', code: 'seat_limit_exceeded' },
          409,
        );
      }

      const rlsCtx = buildDraftRlsCtx(auth.scope, access, shareToken);
      const draft = await service.getDraft(access.boardOwnerId, boardId, draftId, rlsCtx);
      if (!draft) {
        return context.json({ error: 'Draft not found' }, 404);
      }
      if (draft.status === 'merged') {
        return context.json({ error: 'draft_already_merged', code: 'draft_already_merged' }, 409);
      }
      if (draft.status === 'discarded') {
        return context.json({ error: 'draft_discarded', code: 'draft_discarded' }, 409);
      }

      const main = await loadAuthoritativeMain(access);
      const plan = buildDraftMergePlan({
        baseShapes: extractShapesFromSnapshot(draft.baseSnapshot),
        draftShapes: extractShapesFromSnapshot(draft.draftSnapshot),
        mainShapes: extractShapesFromSnapshot(main.snapshot),
        currentMainRevision: main.revision,
        acceptedShapeIds: parseStringArray(body.acceptedShapeIds),
        excludedShapeIds: parseStringArray(body.excludedShapeIds),
        conflictResolutions: parseConflictResolutions(body.conflictResolutions),
      });

      if (!plan.ok) {
        return context.json(
          {
            error: 'unresolved_draft_conflicts',
            code: 'unresolved_draft_conflicts',
            unresolvedConflicts: plan.unresolvedConflicts,
            diffPlan: plan.diff,
          },
          409,
        );
      }

      // Select accepted article diffs (if any)
      const acceptedArticleIds = parseStringArray(body.acceptedArticleIds);
      const excludedArticleIds = parseStringArray(body.excludedArticleIds);
      const acceptedArticleSet = acceptedArticleIds ? new Set(acceptedArticleIds) : null;
      const excludedArticleSet = excludedArticleIds ? new Set(excludedArticleIds) : null;
      const selectedArticleDiffs: ArticleDraftDiffEntry[] = (draft.articleDiffs ?? []).filter(
        (entry) => {
          if (acceptedArticleSet && !acceptedArticleSet.has(entry.articleId)) return false;
          if (excludedArticleSet && excludedArticleSet.has(entry.articleId)) return false;
          return true;
        },
      );

      const now = new Date();
      const mergedSnapshot: Record<string, unknown> = {
        ...main.snapshot,
        version: 1,
        boardId,
        workspaceId: main.workspaceId,
        projectId: main.projectId,
        name: main.name,
        savedAt: now.toISOString(),
        shapes: plan.nextShapes,
      };

      const saveRes = await saveBoard({
        userId: access.boardOwnerId,
        workspaceId: main.workspaceId,
        projectId: main.projectId,
        boardId,
        name: main.name,
        snapshot: mergedSnapshot,
        baseRevision: undefined,
      });

      if (!saveRes.ok) {
        return context.json(
          {
            error: 'board_conflict',
            revision: saveRes.revision,
            updatedAt: saveRes.updatedAt.toISOString(),
          },
          409,
        );
      }

      // Persist accepted article diffs & prepare Yjs updates
      const articleUpdates: ApplyDraftMergeArticleUpdate[] = [];
      for (const entry of selectedArticleDiffs) {
        const articleId = normalizeArticleId(entry.articleId);
        const content =
          entry.draftContentJson && typeof entry.draftContentJson === 'object'
            ? entry.draftContentJson
            : textToArticleContent(entry.draftMarkdown);
        const html = articleContentToHtml(entry.draftMarkdown);
        const excerpt = makeExcerpt(entry.draftMarkdown);
        await upsertArticle({
          userId: access.boardOwnerId,
          workspaceId: main.workspaceId,
          projectId: main.projectId,
          boardId,
          articleId,
          title: entry.title,
          excerpt,
          content,
          html,
        });
        articleUpdates.push({
          articleId,
          title: entry.title,
          excerpt,
          content,
          html,
          boardId,
        });
      }

      // Apply merged shapes & articles atomically inside ONE `DRAFT_MERGE_ORIGIN` Yjs transaction
      if (!deps.saveBoard || roomManager.hasActiveRoom(access.boardOwnerId, boardId) || articleUpdates.length > 0) {
        try {
          await roomManager.applyDraftMerge(access.boardOwnerId, boardId, {
            nextShapes: plan.nextShapes,
            upsertShapes: plan.upsertShapes,
            deleteShapeIds: plan.deleteShapeIds,
            name: main.name,
            workspaceId: main.workspaceId,
            projectId: main.projectId,
            revision: saveRes.revision,
            actorUserId: auth.scope.actorUserId,
            skipProjection: true,
            articleUpdates,
          });
        } catch (syncErr) {
          logger.warn({ err: syncErr, boardId, draftId }, 'Failed to sync draft merge into active room');
        }
      }

      const appliedSummary = {
        ...plan.appliedSummary,
        ...(selectedArticleDiffs.length > 0 ? { articlesChanged: selectedArticleDiffs.length } : {}),
      };

      // Record an attributed version checkpoint in `board_versions` (AC-16).
      const checkpointLabel = draft.title
        ? `Merged draft: ${draft.title}`.slice(0, 120)
        : `Merged ${draft.actorType === 'mcp_agent' ? 'Agent' : draft.actorType === 'ai_builtin' ? 'AI' : 'Draft'} proposal`;

      const versionRecord = await versionService.recordCheckpointIfNeeded({
        userId: access.boardOwnerId,
        boardId,
        revision: saveRes.revision,
        snapshot: mergedSnapshot,
        checkpointLabel,
        actorType: draft.actorType,
        actorUserId: draft.actorUserId,
        actorName: draft.actorName,
        changeSummary: appliedSummary,
        sourceDraftId: draft.draftId,
        force: true,
        now,
      });

      const mergedVersionId = versionRecord?.versionId ?? null;
      const marked = await service.markMerged(
        access.boardOwnerId,
        boardId,
        draftId,
        mergedVersionId,
        rlsCtx,
      );

      if (marked) {
        roomManager.broadcastDraftEvent(access.boardOwnerId, boardId, {
          action: 'merged',
          draft: marked.summary,
          activeDraftCount: marked.activeDraftCount,
          revision: saveRes.revision,
        });
      }

      await closeDraftWaitpoint(draft.sourceJobId, 'merged', auth.scope.actorUserId);

      return context.json({
        ok: true,
        draft: marked?.summary ?? null,
        revision: saveRes.revision,
        mergedVersionId,
        version: versionRecord,
        appliedSummary,
        snapshot: mergedSnapshot,
        activeDraftCount: marked?.activeDraftCount ?? 0,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to merge board draft' }, 500);
    }
  });

  // POST /boards/:boardId/drafts/:draftId/reject
  router.post('/boards/:boardId/drafts/:draftId/reject', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as Record<string, unknown>;
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const draftId = (context.req.param('draftId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'edit')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const rlsCtx = buildDraftRlsCtx(auth.scope, access, shareToken);
      if (body.discard === true) {
        const discarded = await service.discardDraft(
          access.boardOwnerId,
          boardId,
          draftId,
          rlsCtx,
        );
        if (!discarded.ok) {
          return context.json({ error: discarded.error, code: discarded.error }, discarded.status);
        }

        roomManager.broadcastDraftEvent(access.boardOwnerId, boardId, {
          action: 'discarded',
          draft: discarded.summary,
          activeDraftCount: discarded.activeDraftCount,
        });

        await closeDraftWaitpoint(discarded.record.sourceJobId, 'discarded', auth.scope.actorUserId);

        return context.json({
          ok: true,
          draft: discarded.summary,
          activeDraftCount: discarded.activeDraftCount,
        });
      }

      const rawNote =
        typeof body.reviewNote === 'string'
          ? body.reviewNote
          : typeof body.note === 'string'
            ? body.note
            : null;
      const trimmedNote = rawNote ? rawNote.trim() : '';

      const existingDraft = await service.getDraft(access.boardOwnerId, boardId, draftId, rlsCtx);
      if (!existingDraft) {
        return context.json({ error: 'Draft not found', code: 'Draft not found' }, 404);
      }

      if (existingDraft.sourceJobId && trimmedNote) {
        if (!isSafeAiInput(trimmedNote)) {
          return context.json({ error: 'security_threat', code: 'security_threat' }, 400);
        }
        if ((await moderate(trimmedNote)) !== 'allow') {
          return context.json({ error: 'prompt_rejected', code: 'prompt_rejected' }, 400);
        }
      }

      const rejected = await service.rejectDraft(
        access.boardOwnerId,
        boardId,
        draftId,
        rawNote,
        rlsCtx,
      );
      if (!rejected.ok) {
        return context.json({ error: rejected.error, code: rejected.error }, rejected.status);
      }

      roomManager.broadcastDraftEvent(access.boardOwnerId, boardId, {
        action: 'changes_requested',
        draft: rejected.summary,
        activeDraftCount: rejected.activeDraftCount,
      });

      let resumedJob: AiJobPublicSummary | null = null;
      let autoRevisionExhausted = false;

      if (rejected.record.sourceJobId && trimmedNote) {
        const sourceJob = await aiJobService.getJobById(rejected.record.sourceJobId);
        if (sourceJob) {
          if (sourceJob.waitpointTokenId) {
            const tokenId = sourceJob.waitpointTokenId;
            const consumed = await aiJobService.consumeWaitpointForRevision(
              sourceJob.jobId,
              tokenId,
            );
            if (consumed.ok) {
              await aiJobService
                .updateJobProgress(sourceJob.jobId, {
                  stepArtifactsPatch: {
                    [`reviewNote_r${consumed.job.revisionCount}`]: trimmedNote,
                    lastReviewNote: trimmedNote,
                  },
                })
                .catch(() => {});
              try {
                await jobDispatcher.resumeWaitpoint(tokenId, {
                  action: 'revise',
                  reviewNote: trimmedNote,
                  actorUserId: auth.scope.actorUserId,
                });
              } catch (resumeErr) {
                logger.error(
                  { err: resumeErr, sourceJobId: sourceJob.jobId, draftId, tokenId },
                  'Failed to resume AI revision waitpoint; rolling back consumption',
                );
                await aiJobService
                  .rollbackWaitpointConsumption(sourceJob.jobId, tokenId)
                  .catch((rbErr) => {
                    logger.warn(
                      { err: rbErr, sourceJobId: sourceJob.jobId },
                      'Failed to roll back waitpoint consumption',
                    );
                  });
                const restoredDraft = await service
                  .updateDraft(
                    access.boardOwnerId,
                    boardId,
                    draftId,
                    { status: 'ready_for_review' },
                    rlsCtx,
                  )
                  .catch(() => null);
                if (restoredDraft?.ok) {
                  roomManager.broadcastDraftEvent(access.boardOwnerId, boardId, {
                    action: 'ready_for_review',
                    draft: restoredDraft.summary,
                    activeDraftCount: restoredDraft.activeDraftCount,
                  });
                }
                return context.json(
                  {
                    error: 'Failed to resume AI revision worker',
                    code: 'waitpoint_resume_failed',
                  },
                  502,
                );
              }
              let publicAccessToken: string | null = null;
              if (consumed.job.executionMode === 'trigger' && consumed.job.triggerRunId) {
                publicAccessToken = await jobDispatcher
                  .createReadToken(consumed.job.triggerRunId, '15m')
                  .catch(() => null);
              }
              resumedJob = serializeAiJobPublicSummary(consumed.job, { publicAccessToken });
            } else if (consumed.reason === 'max_revisions_exceeded') {
              autoRevisionExhausted = true;
              await aiJobService.completeWaitpointTerminal(sourceJob.jobId, 'discarded');
              await jobDispatcher
                .resumeWaitpoint(tokenId, {
                  action: 'discarded',
                  actorUserId: auth.scope.actorUserId,
                })
                .catch((err) => {
                  logger.warn(
                    { err, sourceJobId: sourceJob.jobId },
                    'Failed to close exhausted waitpoint token',
                  );
                });
            }
          } else if (sourceJob.revisionCount >= sourceJob.maxRevisions) {
            autoRevisionExhausted = true;
          }
        }
      }

      return context.json({
        ok: true,
        draft: rejected.summary,
        activeDraftCount: rejected.activeDraftCount,
        ...(rejected.record.sourceJobId
          ? { resumedJob, autoRevisionExhausted }
          : {}),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to request changes on draft' }, 500);
    }
  });

  // DELETE /boards/:boardId/drafts/:draftId
  router.delete('/boards/:boardId/drafts/:draftId', async (context) => {
    try {
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget ? context.req.query('workspaceId') : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const draftId = (context.req.param('draftId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'edit')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const rlsCtx = buildDraftRlsCtx(auth.scope, access, shareToken);
      const discarded = await service.discardDraft(
        access.boardOwnerId,
        boardId,
        draftId,
        rlsCtx,
      );
      if (!discarded.ok) {
        return context.json({ error: discarded.error, code: discarded.error }, discarded.status);
      }

      roomManager.broadcastDraftEvent(access.boardOwnerId, boardId, {
        action: 'discarded',
        draft: discarded.summary,
        activeDraftCount: discarded.activeDraftCount,
      });

      await closeDraftWaitpoint(discarded.record.sourceJobId, 'discarded', auth.scope.actorUserId);

      return context.json({
        ok: true,
        draftId,
        draft: discarded.summary,
        activeDraftCount: discarded.activeDraftCount,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to discard board draft' }, 500);
    }
  });

  return router;
}

export const boardDraftsRoutes = createBoardDraftsRoutes();
