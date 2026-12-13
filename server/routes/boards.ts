import * as Sentry from '@sentry/bun';
import { and, desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { canEditBoard } from '../../shared/collaboration';
import { db } from '../db/client';
import { afterCursor, cursorTime, parseProjectList, projectListPage } from '../projectList';
import { withSystemRlsContext } from '../db/rls';
import {
  boardDrafts,
  boardMembers,
  boards,
  boardShareLinks,
  boardYjsDocs,
  boardYjsUpdates,
} from '../db/schema';
import {
  applyShareReset,
  applyShareToggle,
  serializeBoardShare,
  type BoardShareState,
} from '../publicBoards';
import { isSafeAiInput } from '../aiSafety';
import type { AiJobService } from '../aiJobs';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  emitBoardPermissionChanged,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import { moderatePrompt } from '../creem';
import { logger } from '../logger';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { parseBaseRevision, type SaveBoardInput, type SaveBoardResult } from '../boardSave';
import { saveBoardSnapshot } from '../lib/services';
import {
  isBoardSnapshot,
  normalizeBoardId,
  normalizeProjectId,
  ensureDefaultProject,
} from '../lib/validation';
import { normalizeReferencedArticleIds, referencedArticleIdsExpression } from '../boardArticleRefs';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import {
  buildBoardGenerationSystemPrompt,
  buildDiagramDraftShapes,
  createAiClusterHandler,
  createAiSynthesizeArticleHandler,
  resolveBuiltInAiDraftContext,
  saveBuiltInAiDraft,
  type CanvasAiDeps,
} from '../lib/canvasAi';
import { defaultBoardDraftService, type BoardDraftService } from '../boardDrafts';
import type { JobDispatcher } from '../jobs/dispatcher';
import { normalizeGeneratedDiagramContent } from '../lib/diagram';
import { readRequestedAgentId, resolveGenerationAgent, getGenerationInstruction } from '../lib/generationAgents';
import {
  buildNeonAiChatRequestBody,
  buildNeonAiGatewayHeaders,
  extractGatewayText,
  extractJsonObject,
  getNeonAiGatewayConfig,
} from '../lib/neonAiGateway';
import {
  enforceAiUsageLimit,
  fetchAiGatewayChat,
  respondWithGatewayUpstreamError,
} from '../lib/aiUsage';
import { enqueueAsyncAiJob, isAsyncAiRequest } from './aiJobs';
import { trackAttributionMilestoneSafely } from '../lib/attribution';

export type BoardsRoutesDeps = {
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  saveBoard?: (input: SaveBoardInput) => Promise<SaveBoardResult>;
  deleteBoard?: (ownerId: string, boardId: string) => Promise<void>;
  saveShareState?: (ownerId: string, boardId: string, state: BoardShareState) => Promise<void>;
  roomManager?: CollaborationRoomManager;
  draftService?: BoardDraftService;
  aiJobService?: AiJobService;
  jobDispatcher?: JobDispatcher;
  aiDeps?: CanvasAiDeps;
  onBoardSnapshotSynced?: (params: {
    boardOwnerId: string;
    boardId: string;
    workspaceId: string;
    projectId: string;
    name: string;
    snapshot: unknown;
    actorUserId?: string;
    revision?: number;
  }) => Promise<void> | void;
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

async function defaultDeleteBoard(userId: string, boardId: string) {
  await withSystemRlsContext(async (tx) => {
    await tx
      .delete(boardYjsUpdates)
      .where(
        and(
          eq(boardYjsUpdates.boardOwnerId, userId),
          eq(boardYjsUpdates.docType, 'board'),
          eq(boardYjsUpdates.docId, boardId),
        ),
      );
    await tx
      .delete(boardYjsDocs)
      .where(
        and(
          eq(boardYjsDocs.boardOwnerId, userId),
          eq(boardYjsDocs.docType, 'board'),
          eq(boardYjsDocs.docId, boardId),
        ),
      );
    await tx
      .delete(boardMembers)
      .where(and(eq(boardMembers.boardOwnerId, userId), eq(boardMembers.boardId, boardId)));
    await tx
      .delete(boardShareLinks)
      .where(and(eq(boardShareLinks.boardOwnerId, userId), eq(boardShareLinks.boardId, boardId)));
    await tx
      .delete(boardDrafts)
      .where(and(eq(boardDrafts.boardOwnerId, userId), eq(boardDrafts.boardId, boardId)));
    await tx.delete(boards).where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));
  });
}

async function defaultSaveBoardShareState(userId: string, boardId: string, state: BoardShareState) {
  await db
    .update(boards)
    .set({
      publicShareId: state.publicShareId,
      sharedAt: state.sharedAt,
      shareIncludesArticles: state.shareIncludesArticles,
      allowPublicComments: state.allowPublicComments ?? false,
    })
    .where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));
}

export function createBoardsRoutes(deps: BoardsRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const saveBoard = deps.saveBoard ?? saveBoardSnapshot;
  const deleteBoard = deps.deleteBoard ?? defaultDeleteBoard;
  const saveBoardShareState = deps.saveShareState ?? defaultSaveBoardShareState;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const draftService = deps.draftService ?? deps.aiDeps?.draftService ?? defaultBoardDraftService;
  const syncSavedSnapshot =
    deps.onBoardSnapshotSynced ??
    (async (params: {
      boardOwnerId: string;
      boardId: string;
      workspaceId: string;
      projectId: string;
      name: string;
      snapshot: unknown;
      actorUserId?: string;
      revision?: number;
    }) => {
      if (deps.saveBoard && !roomManager.hasActiveRoom(params.boardOwnerId, params.boardId)) {
        return;
      }
      await roomManager.applyServerSnapshotToRoom(
        params.boardOwnerId,
        params.boardId,
        params.snapshot,
        {
          workspaceId: params.workspaceId,
          projectId: params.projectId,
          name: params.name,
          actorUserId: params.actorUserId,
          revision: params.revision,
        },
      );
    });
  const router = new Hono();

  router.get('/boards', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const options = parseProjectList(context.req.query());
      if (!options) return context.json({ error: 'Invalid list parameters' }, 400);

      const userId = auth.scope.dataOwnerId;
      const workspaceId = auth.scope.workspaceId;
      const projectId = normalizeProjectId(context.req.query('projectId'));
      await ensureDefaultProject(userId, workspaceId);
      const query = db
        .select({
          boardId: boards.boardId,
          workspaceId: boards.workspaceId,
          projectId: boards.projectId,
          name: boards.name,
          ...(options.includeReferences ? { referencedArticleIdsJson: referencedArticleIdsExpression() } : {}),
          createdAt: boards.createdAt,
          updatedAt: boards.updatedAt,
          ...(options.limit ? { cursorTime: cursorTime(boards.updatedAt) } : {}),
        })
        .from(boards)
        .where(and(
          eq(boards.userId, userId),
          eq(boards.workspaceId, workspaceId),
          eq(boards.projectId, projectId),
          afterCursor(boards.updatedAt, boards.boardId, options.after),
        ));
      const rows = options.limit
        ? await query.orderBy(desc(boards.updatedAt), desc(boards.boardId)).limit(options.limit + 1)
        : await query;
      const { items, pagination } = projectListPage(rows, options.limit, (row) => row.boardId);

      return context.json({
        ...pagination,
        boards: items.map((board) => ({
          boardId: board.boardId,
          workspaceId: board.workspaceId,
          projectId: board.projectId,
          name: board.name,
          ...(options.includeReferences && {
            referencedArticleIds: normalizeReferencedArticleIds(board.referencedArticleIdsJson),
          }),
          createdAt: board.createdAt,
          updatedAt: board.updatedAt,
        })),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list boards' }, 500);
    }
  });

  router.get('/boards/:boardId', async (context) => {
    try {
      const authHeader = context.req.header('authorization');
      const shareToken = readShareToken(context);

      // Preserve exact legacy 401 response for unauthenticated API calls without a share token.
      if (!authHeader?.trim() && !shareToken) {
        return context.json({ error: 'Unauthorized' }, 401);
      }

      let scope: AuthScope | null = null;
      if (authHeader?.trim()) {
        const auth = await authenticate(authHeader);
        if (!auth.ok) return context.json({ error: auth.error }, auth.status);
        scope = auth.scope;
      }

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: scope,
        requestedOwnerId: readRequestedOwnerId(context),
        shareToken,
      });

      if (!access.ok) {
        return context.json(
          {
            error: access.error,
            code: access.code,
            ...(access.requiredRole ? { requiredRole: access.requiredRole } : {}),
          },
          access.status,
        );
      }

      const board = access.board;
      return context.json({
        snapshot: { ...(board.snapshot as object), workspaceId: board.workspaceId, projectId: board.projectId },
        revision: board.revision,
        boardOwnerId: access.boardOwnerId,
        access: {
          role: access.role,
          via: access.via,
          shareLinkId: access.shareLinkId,
          canEdit: access.canEdit,
          canComment: access.canComment,
          canManageSharing: access.canManageSharing,
          canDelete: access.canDelete,
          entitlements: access.entitlements,
        },
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load board' }, 500);
    }
  });

  router.put('/boards/:boardId', async (context) => {
    try {
      const body = (await context.req.json()) as {
        snapshot?: unknown;
        workspaceId?: unknown;
        projectId?: unknown;
        baseRevision?: unknown;
        checkpointLabel?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
      const snapshot = body.snapshot;
      const boardId = normalizeBoardId(context.req.param('boardId'));

      if (!isBoardSnapshot(snapshot)) {
        return context.json({ error: 'Invalid board snapshot' }, 400);
      }

      const base = parseBaseRevision(body.baseRevision);
      if (!base.ok) {
        return context.json({ error: 'Invalid base revision' }, 400);
      }

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isExplicitCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isExplicitCrossTarget && typeof body.workspaceId === 'string'
          ? body.workspaceId
          : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });

      let targetOwnerId = auth.scope.dataOwnerId;
      let targetWorkspaceId = auth.scope.workspaceId;
      let targetProjectId = normalizeProjectId(
        typeof body.projectId === 'string' ? body.projectId : snapshot.projectId,
      );

      if (access.ok) {
        if (!canPerformBoardAction(access.role, 'edit')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        targetOwnerId = access.boardOwnerId;
        targetWorkspaceId = access.workspaceId;
        targetProjectId =
          access.boardOwnerId === auth.scope.dataOwnerId
            ? targetProjectId
            : access.projectId;
      } else if (
        access.code === 'board_not_found' &&
        (!requestedOwnerId || requestedOwnerId === auth.scope.dataOwnerId)
      ) {
        // Creating a brand-new board in the caller's own workspace.
        const defaultRole = resolveScopeDefaultBoardRole(auth.scope);
        if (!canEditBoard(defaultRole)) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
      } else {
        return context.json(
          {
            error: access.error,
            code: access.code,
            ...(access.requiredRole ? { requiredRole: access.requiredRole } : {}),
          },
          access.status,
        );
      }

      if (auth.scope.authType === 'api_token' && auth.scope.apiTokenAllowDirectWrite === false) {
        return context.json(
          { error: 'Direct write is disabled for this API token', code: 'direct_write_disabled' },
          403,
        );
      }

      const checkpointLabel = typeof body.checkpointLabel === 'string' ? body.checkpointLabel : undefined;

      const savedSnapshot = {
        ...snapshot,
        boardId,
        workspaceId: targetWorkspaceId,
        projectId: targetProjectId,
      };

      const result = await saveBoard({
        userId: targetOwnerId,
        workspaceId: targetWorkspaceId,
        projectId: targetProjectId,
        boardId,
        name: snapshot.name,
        snapshot: savedSnapshot,
        baseRevision: base.baseRevision,
        checkpointLabel,
      });

      if (!result.ok) {
        return context.json(
          { error: 'board_conflict', revision: result.revision, updatedAt: result.updatedAt.toISOString() },
          409,
        );
      }

      trackAttributionMilestoneSafely(auth.scope.actorUserId, 'first_board');

      try {
        await syncSavedSnapshot({
          boardOwnerId: targetOwnerId,
          boardId,
          workspaceId: targetWorkspaceId,
          projectId: targetProjectId,
          name: snapshot.name,
          snapshot: savedSnapshot,
          actorUserId: auth.scope.actorUserId,
          revision: result.revision,
        });
      } catch (syncErr) {
        logger.warn({ err: syncErr, boardId }, 'Failed to sync REST board save to active collaboration room');
      }

      return context.json({ ok: true, revision: result.revision, boardOwnerId: targetOwnerId });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to save board' }, 500);
    }
  });

  router.delete('/boards/:boardId', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });

      if (access.ok) {
        if (!canPerformBoardAction(access.role, 'delete')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        // Evict active room and cancel pending projections BEFORE deleting DB rows so
        // no stale 3s projection can resurrect the deleted board or keep WS peers connected.
        if (roomManager.hasActiveRoom(access.boardOwnerId, boardId)) {
          await roomManager.evictRoomForBoardDeletion(access.boardOwnerId, boardId);
        } else if (!deps.deleteBoard) {
          await roomManager.evictRoomForBoardDeletion(access.boardOwnerId, boardId);
        }
        await deleteBoard(access.boardOwnerId, boardId);
        return context.json({ ok: true });
      }

      if (
        access.code === 'board_not_found' &&
        (!requestedOwnerId || requestedOwnerId === auth.scope.dataOwnerId)
      ) {
        if (!canPerformBoardAction(resolveScopeDefaultBoardRole(auth.scope), 'delete')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        return context.json({ ok: true });
      }

      return context.json({ error: access.error, code: access.code }, access.status);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete board' }, 500);
    }
  });

  router.get('/boards/:boardId/share', async (context) => {
    try {
      const requestedOwnerId = readRequestedOwnerId(context);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId ? context.req.query('workspaceId') : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken: readShareToken(context),
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      return context.json(
        serializeBoardShare({
          publicShareId: access.board.publicShareId,
          sharedAt: access.board.sharedAt,
          shareIncludesArticles: access.board.shareIncludesArticles,
          allowPublicComments: access.board.allowPublicComments,
        }),
      );
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load board share' }, 500);
    }
  });

  router.put('/boards/:boardId/share', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        enabled?: unknown;
        includeArticles?: unknown;
        allowPublicComments?: unknown;
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
      };
      if (typeof body.enabled !== 'boolean') {
        return context.json({ error: 'enabled must be a boolean' }, 400);
      }
      if (body.includeArticles !== undefined && typeof body.includeArticles !== 'boolean') {
        return context.json({ error: 'includeArticles must be a boolean' }, 400);
      }
      if (body.allowPublicComments !== undefined && typeof body.allowPublicComments !== 'boolean') {
        return context.json({ error: 'allowPublicComments must be a boolean' }, 400);
      }

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      if (roomManager.hasActiveRoom(access.boardOwnerId, boardId)) {
        await roomManager.flushRoomById(access.boardOwnerId, boardId);
      }

      const now = new Date();
      const current: BoardShareState = {
        publicShareId: access.board.publicShareId,
        sharedAt: access.board.sharedAt,
        shareIncludesArticles: access.board.shareIncludesArticles,
        allowPublicComments: access.board.allowPublicComments,
      };
      const next = applyShareToggle(
        current,
        {
          enabled: body.enabled,
          includeArticles: body.includeArticles,
          allowPublicComments: body.allowPublicComments,
        },
        now,
      );
      await saveBoardShareState(access.boardOwnerId, boardId, next);

      if (!body.enabled) {
        emitBoardPermissionChanged({
          boardOwnerId: access.boardOwnerId,
          boardId,
          reason: 'public_share_disabled',
          newRole: null,
          actorUserId: auth.scope.actorUserId,
          timestamp: now,
        });
      }

      return context.json(serializeBoardShare(next));
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update board share' }, 500);
    }
  });

  router.post('/boards/:boardId/share/reset', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
      };
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      if (roomManager.hasActiveRoom(access.boardOwnerId, boardId)) {
        await roomManager.flushRoomById(access.boardOwnerId, boardId);
      }

      const now = new Date();
      const current: BoardShareState = {
        publicShareId: access.board.publicShareId,
        sharedAt: access.board.sharedAt,
        shareIncludesArticles: access.board.shareIncludesArticles,
        allowPublicComments: access.board.allowPublicComments,
      };
      const next = applyShareReset(current);
      await saveBoardShareState(access.boardOwnerId, boardId, next);

      emitBoardPermissionChanged({
        boardOwnerId: access.boardOwnerId,
        boardId,
        reason: 'public_share_reset',
        newRole: null,
        actorUserId: auth.scope.actorUserId,
        timestamp: now,
      });

      return context.json(serializeBoardShare(next));
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to reset board share' }, 500);
    }
  });

  router.post('/boards/generate-content', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        prompt?: unknown;
        language?: unknown;
        agent?: unknown;
        agentId?: unknown;
        workspaceId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
        preferDraft?: unknown;
        async?: unknown;
        idempotencyKey?: unknown;
      };
      const asyncMode = isAsyncAiRequest(context, body);
      const gatewayConfig = deps.aiDeps?.getGatewayConfig?.() ?? getNeonAiGatewayConfig();
      if (!asyncMode && !gatewayConfig) {
        return context.json({ error: 'Neon AI Gateway is not configured' }, 400);
      }

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const draftCtx = await resolveBuiltInAiDraftContext(context, auth.scope, body, {
        resolveAccess,
        draftService,
        roomManager,
      });
      if (!draftCtx.ok) return draftCtx.response;

      const userId = auth.scope.dataOwnerId;
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const workspaceId = auth.scope.workspaceId;
      const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : undefined);
      const agentId = readRequestedAgentId(body);

      if (!prompt) {
        return context.json({ error: 'Prompt is required' }, 400);
      }

      if (!isSafeAiInput(prompt)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      const moderate = deps.aiDeps?.moderate ?? moderatePrompt;
      if ((await moderate(prompt)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      if (asyncMode) {
        const forceDraftForApiToken =
          auth.scope.authType === 'api_token' && !auth.scope.apiTokenAllowDirectWrite;
        if (forceDraftForApiToken && !draftCtx.boardId) {
          return context.json(
            {
              error: 'API token requires allowDirectWrite for direct workspace creation',
              code: 'direct_write_disabled',
            },
            403,
          );
        }
        const effectivePreferDraft = body.preferDraft === true || forceDraftForApiToken;
        return enqueueAsyncAiJob({
          context,
          scope: auth.scope,
          body,
          taskType: 'board-ai-generate',
          payload: {
            ownerId: userId,
            userId: auth.scope.actorUserId,
            workspaceId,
            projectId,
            boardId: draftCtx.boardId,
            boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
            preferDraft: effectivePreferDraft,
            ...(typeof body.language === 'string' ? { language: body.language } : {}),
            prompt,
            agentId: agentId ?? null,
          },
          boardId: draftCtx.boardId,
          boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
          workspaceId,
          projectId,
          totalSteps: 3,
          inputSummary: prompt.slice(0, 200),
          stepArtifacts: {
            agentId: agentId ?? null,
            preferDraft: effectivePreferDraft,
            ...(forceDraftForApiToken
              ? {
                  actorType: 'mcp_agent',
                  actorName: auth.scope.apiTokenName || 'MCP Agent',
                }
              : {}),
            language: typeof body.language === 'string' ? body.language : null,
          },
          aiJobService: deps.aiJobService ?? deps.aiDeps?.aiJobService,
          jobDispatcher: deps.jobDispatcher ?? deps.aiDeps?.jobDispatcher,
        });
      }

      const resolveAgent = deps.aiDeps?.resolveGenerationAgent ?? resolveGenerationAgent;
      const generationAgent = await resolveAgent(userId, agentId, workspaceId, projectId);
      const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the user request';

      const enforceUsage = deps.aiDeps?.enforceUsage ?? enforceAiUsageLimit;
      const usageLimitResponse = await enforceUsage(context, userId);
      if (usageLimitResponse) return usageLimitResponse;

      const callAiGateway = deps.aiDeps?.callAiGateway ?? fetchAiGatewayChat;
      const response = await callAiGateway(
        context,
        {
          method: 'POST',
          headers: buildNeonAiGatewayHeaders(gatewayConfig!.token),
          body: JSON.stringify(
            buildNeonAiChatRequestBody({
              messages: [
                {
                  role: 'system',
                  content: buildBoardGenerationSystemPrompt(getGenerationInstruction(generationAgent, 'board'), language),
                },
                {
                  role: 'user',
                  content: prompt,
                },
              ],
              responseFormat: { type: 'json_object' },
              stream: false,
            }),
          ),
        },
        gatewayConfig!.baseUrl,
      );

      if (!response.ok) {
        return respondWithGatewayUpstreamError(context, response, 'Board generation failed');
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const content = extractGatewayText(data.choices?.[0]?.message?.content);
      const generatedBoard = normalizeGeneratedDiagramContent(JSON.parse(extractJsonObject(content)));

      if (!generatedBoard) {
        return context.json({ error: 'Board generation returned invalid content' }, 502);
      }

      const basePayload = {
        board: {
          name: generatedBoard.name,
          agent: generationAgent.agentId,
          agentId: generationAgent.agentId,
          agentName: generationAgent.name,
          agentLayout: generationAgent.layout,
          diagram: {
            type: generatedBoard.type,
            nodes: generatedBoard.nodes,
            edges: generatedBoard.edges,
            participants: generatedBoard.participants,
            messages: generatedBoard.messages,
            root: generatedBoard.root,
          },
        },
      };

      if (draftCtx.routeToDraft) {
        const saved = await saveBuiltInAiDraft({
          scope: auth.scope,
          access: draftCtx.access,
          boardId: draftCtx.boardId,
          shareToken: draftCtx.shareToken,
          title: generatedBoard.name || 'AI Diagram Proposal',
          summary: `Generated ${generatedBoard.type} diagram from prompt`,
          buildDraft: (_baseSnap, baseShapes) => ({
            draftShapes: buildDiagramDraftShapes(baseShapes, generatedBoard),
          }),
          draftService,
          roomManager,
        });
        if (!saved.ok) {
          return context.json(
            {
              error: saved.error,
              code: saved.error,
              maxActiveDrafts: saved.maxActiveDrafts,
            },
            402,
          );
        }
        return context.json({
          ...basePayload,
          routedToDraft: true,
          draftReason: draftCtx.reason,
          draft: saved.draft,
          activeDraftCount: saved.activeDraftCount,
        });
      }

      return context.json(basePayload);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to generate board content' }, 500);
    }
  });

  const mergedAiDeps: CanvasAiDeps = {
    authenticate,
    resolveAccess,
    roomManager,
    draftService,
    aiJobService: deps.aiJobService,
    jobDispatcher: deps.jobDispatcher,
    ...deps.aiDeps,
  };
  router.post('/boards/ai-cluster', createAiClusterHandler(mergedAiDeps));
  router.post('/boards/ai-synthesize-article', createAiSynthesizeArticleHandler(mergedAiDeps));

  return router;
}

export const boardsRoutes = createBoardsRoutes();
