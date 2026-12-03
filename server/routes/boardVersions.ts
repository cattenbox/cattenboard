import * as Sentry from '@sentry/bun';
import { Hono, type Context } from 'hono';
import { getBoardRoleCapabilities } from '../../shared/collaboration';
import { buildCollaborationEntitlements, hasPremiumPlan } from '../billing';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import { parseBaseRevision, type SaveBoardInput, type SaveBoardResult } from '../boardSave';
import {
  defaultBoardVersionService,
  type BoardVersionService,
  type VersionActorProvenance,
} from '../boardVersions';
import { computeDraftThreeWayDiff, extractShapesFromSnapshot } from '../lib/draftMerge';
import { deriveAuthorName } from '../boardComments';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import { saveBoardSnapshot } from '../lib/services';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';

export type BoardSnapshotRoomSyncFn = (params: {
  boardOwnerId: string;
  boardId: string;
  snapshot: unknown;
  actorUserId?: string;
  revision?: number;
}) => Promise<void> | void;

export type BoardVersionsRoutesDeps = {
  service?: BoardVersionService;
  authenticate?: typeof getAuthScope;
  saveBoard?: (input: SaveBoardInput) => Promise<SaveBoardResult>;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  roomManager?: CollaborationRoomManager;
  onBoardSnapshotSynced?: BoardSnapshotRoomSyncFn;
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

function createScopeFallbackResolver(): (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult> {
  return async (input) => {
    const actor = input.actor as AuthScope | null | undefined;
    if (!actor?.actorUserId || !actor.dataOwnerId) {
      return { ok: false, status: 401, code: 'login_required', error: 'Unauthorized' };
    }
    const role = resolveScopeDefaultBoardRole(actor);
    const isPremium = hasPremiumPlan(actor.claims ?? {});
    const entitlements = buildCollaborationEntitlements(isPremium);
    const capabilities = getBoardRoleCapabilities(role);
    const now = new Date();
    return {
      ok: true,
      boardOwnerId: actor.dataOwnerId,
      boardId: input.boardId,
      workspaceId: actor.workspaceId,
      projectId: 'default',
      role,
      via: 'owner_workspace',
      shareLinkId: null,
      capabilities,
      entitlements,
      isOwnerWorkspacePremium: isPremium,
      isAuthenticated: true,
      canView: capabilities.canView,
      canEdit: capabilities.canEdit,
      canComment: capabilities.canComment,
      canManageSharing: capabilities.canManageSharing,
      canDelete: capabilities.canDelete,
      board: {
        userId: actor.dataOwnerId,
        workspaceId: actor.workspaceId,
        projectId: 'default',
        boardId: input.boardId,
        name: '',
        revision: 1,
        snapshot: {},
        publicShareId: null,
        sharedAt: null,
        shareIncludesArticles: false,
        allowPublicComments: false,
        createdAt: now,
        updatedAt: now,
      },
    };
  };
}

export function createBoardVersionsRoutes(deps: BoardVersionsRoutesDeps = {}) {
  const service = deps.service ?? defaultBoardVersionService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const saveBoard = deps.saveBoard ?? saveBoardSnapshot;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const resolveAccess =
    deps.resolveAccess ??
    (deps.service ? createScopeFallbackResolver() : defaultBoardAccessService.resolveBoardAccess);
  const syncRestoredSnapshot: BoardSnapshotRoomSyncFn =
    deps.onBoardSnapshotSynced ??
    (async ({ boardOwnerId, boardId, snapshot, actorUserId, revision }) => {
      if (deps.service && !roomManager.hasActiveRoom(boardOwnerId, boardId)) {
        return;
      }
      await roomManager.applyServerSnapshotToRoom(
        boardOwnerId,
        boardId,
        snapshot,
        { actorUserId, revision },
      );
    });
  const router = new Hono();

  router.get('/boards/:boardId/versions', async (context) => {
    try {
      const authHeader = context.req.header('authorization');
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);
      let scope: AuthScope | null = null;
      if (authHeader?.trim()) {
        const auth = await authenticate(
          authHeader,
          !isCrossTarget ? context.req.query('workspaceId') : undefined,
        );
        if (!auth.ok) return context.json({ error: auth.error }, auth.status);
        scope = auth.scope;
      } else if (!shareToken) {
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

      const allVersions = await service.listVersions(access.boardOwnerId, boardId);
      const visibleLimit = access.entitlements.maxVisibleVersions;
      const visibleVersions = allVersions.slice(0, visibleLimit);

      return context.json({
        versions: visibleVersions,
        visibleLimit,
        totalVersions: allVersions.length,
        truncated: allVersions.length > visibleLimit,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list board versions' }, 500);
    }
  });

  router.get('/boards/:boardId/versions/:versionId', async (context) => {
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
      const versionId = context.req.param('versionId').trim();
      const access = await resolveAccess({
        boardId,
        actor: scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }

      const visibility = await service.checkVersionVisibility(
        access.boardOwnerId,
        boardId,
        versionId,
        access.entitlements.maxVisibleVersions,
      );
      if (visibility === 'not_found') {
        return context.json({ error: 'Board version not found' }, 404);
      }
      if (visibility === 'exceeds_limit') {
        return context.json(
          {
            error: `Upgrade to Premium to view versions beyond the latest ${access.entitlements.maxVisibleVersions}`,
            code: 'upgrade_required',
            feature: 'version_history',
            limit: access.entitlements.maxVisibleVersions,
          },
          402,
        );
      }

      const version = await service.getVersion(access.boardOwnerId, boardId, versionId);
      if (!version) {
        return context.json({ error: 'Board version not found' }, 404);
      }

      // Compute an optional diff against the current board state so the frontend
      // can preview what restoring this version would change.
      let currentShapes = extractShapesFromSnapshot(access.board.snapshot);
      let currentMainRevision = access.board.revision;
      if (roomManager.hasActiveRoom(access.boardOwnerId, boardId)) {
        const authoritative = await roomManager.getAuthoritativeBoardSnapshot(
          access.boardOwnerId,
          boardId,
        );
        if (authoritative) {
          currentShapes = extractShapesFromSnapshot(authoritative.snapshot);
          currentMainRevision = authoritative.revision;
        }
      }
      const versionShapes = extractShapesFromSnapshot(version.snapshot);
      const diffAgainstCurrent = computeDraftThreeWayDiff({
        baseShapes: currentShapes,
        draftShapes: versionShapes,
        mainShapes: currentShapes,
        currentMainRevision,
      });

      return context.json({ version, diffAgainstCurrent });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load board version' }, 500);
    }
  });

  router.post('/boards/:boardId/versions', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        label?: unknown;
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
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
      if (!canPerformBoardAction(access.role, 'edit')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const label = typeof body.label === 'string' ? body.label : undefined;
      const actor: VersionActorProvenance = {
        actorType: auth.scope.authType === 'api_token' ? 'mcp_agent' : 'human',
        actorUserId: auth.scope.actorUserId,
        actorName:
          auth.scope.authType === 'api_token'
            ? (auth.scope.apiTokenName || 'MCP Agent')
            : deriveAuthorName(auth.scope.actorName, auth.scope.claims),
      };
      const version = await service.createManualCheckpoint(access.boardOwnerId, boardId, label, actor);
      if (!version) {
        return context.json({ error: 'No saved board' }, 404);
      }

      return context.json({ version });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to create board checkpoint' }, 500);
    }
  });

  router.post('/boards/:boardId/versions/:versionId/restore', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        baseRevision?: unknown;
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };

      const base = parseBaseRevision(body.baseRevision);
      if (!base.ok) {
        return context.json({ error: 'Invalid base revision' }, 400);
      }

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const versionId = context.req.param('versionId').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'restore_version')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }
      if (auth.scope.authType === 'api_token' && auth.scope.apiTokenAllowDirectWrite === false) {
        return context.json(
          { error: 'Direct write is disabled for this API token', code: 'direct_write_disabled' },
          403,
        );
      }

      // Enforce active room concurrent editor seat limit so overflow viewers cannot bypass
      // the 3-editor cap via REST version restore.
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

      const visibility = await service.checkVersionVisibility(
        access.boardOwnerId,
        boardId,
        versionId,
        access.entitlements.maxVisibleVersions,
      );
      if (visibility === 'exceeds_limit') {
        return context.json(
          {
            error: `Upgrade to Premium to restore versions beyond the latest ${access.entitlements.maxVisibleVersions}`,
            code: 'upgrade_required',
            feature: 'version_history',
            limit: access.entitlements.maxVisibleVersions,
          },
          402,
        );
      }

      const restoreActor: VersionActorProvenance = {
        actorType: auth.scope.authType === 'api_token' ? 'mcp_agent' : 'human',
        actorUserId: auth.scope.actorUserId,
        actorName:
          auth.scope.authType === 'api_token'
            ? (auth.scope.apiTokenName || 'MCP Agent')
            : deriveAuthorName(auth.scope.actorName, auth.scope.claims),
      };
      const restored = await service.restoreVersion(
        access.boardOwnerId,
        boardId,
        versionId,
        base.baseRevision,
        saveBoard,
        restoreActor,
      );

      if (restored.status === 'not_found') {
        return context.json({ error: 'Board or version not found' }, 404);
      }

      if (restored.status === 'conflict') {
        return context.json(
          {
            error: 'board_conflict',
            revision: restored.revision,
            updatedAt: restored.updatedAt.toISOString(),
          },
          409,
        );
      }

      try {
        await syncRestoredSnapshot({
          boardOwnerId: access.boardOwnerId,
          boardId,
          snapshot: restored.snapshot,
          actorUserId: auth.scope.actorUserId,
          revision: restored.revision,
        });
      } catch (syncErr) {
        logger.warn({ err: syncErr, boardId }, 'Failed to sync restored board snapshot to active collaboration room');
      }

      return context.json({
        ok: true,
        snapshot: restored.snapshot,
        revision: restored.revision,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to restore board version' }, 500);
    }
  });

  return router;
}

export const boardVersionsRoutes = createBoardVersionsRoutes();
