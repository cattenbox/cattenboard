import * as Sentry from '@sentry/bun';
import { Hono, type Context } from 'hono';
import { getBoardRoleCapabilities, type CommentControlEvent } from '../../shared/collaboration';
import { buildCollaborationEntitlements, hasPremiumPlan } from '../billing';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import {
  defaultBoardCommentService,
  type BoardCommentService,
  type CreateCommentPayload,
} from '../boardComments';
import { defaultCollaborationRoomManager } from '../collaboration/roomManager';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';

export type BoardCommentBroadcastFn = (
  boardOwnerId: string,
  boardId: string,
  payload: Omit<CommentControlEvent, 'type' | 'boardId'> & { boardId?: string },
) => void;

export type BoardCommentsRoutesDeps = {
  service?: BoardCommentService;
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  onCommentEvent?: BoardCommentBroadcastFn;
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

export function createBoardCommentsRoutes(deps: BoardCommentsRoutesDeps = {}) {
  const service = deps.service ?? defaultBoardCommentService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess =
    deps.resolveAccess ??
    (deps.service ? createScopeFallbackResolver() : defaultBoardAccessService.resolveBoardAccess);
  const broadcastComment: BoardCommentBroadcastFn =
    deps.onCommentEvent ??
    ((boardOwnerId, boardId, payload) => {
      defaultCollaborationRoomManager.broadcastCommentEvent(boardOwnerId, boardId, payload);
    });
  const router = new Hono();

  router.get('/boards/:boardId/comments', async (context) => {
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

      const comments = await service.listOwnerComments(access.boardOwnerId, boardId);
      return context.json({ comments });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list board comments' }, 500);
    }
  });

  router.post('/boards/:boardId/comments', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as CreateCommentPayload & {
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
      if (!canPerformBoardAction(access.role, 'comment')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const created = await service.createOwnerComment(
        access.boardOwnerId,
        boardId,
        auth.scope.actorUserId,
        auth.scope.claims,
        body,
      );

      if (created.status === 'bad_request') {
        return context.json({ error: created.error }, 400);
      }
      if (created.status === 'not_found') {
        return context.json({ error: created.error }, 404);
      }

      broadcastComment(access.boardOwnerId, boardId, {
        action: 'created',
        boardId,
        commentId: created.comment.commentId,
        comment: created.comment as unknown as Record<string, unknown>,
      });

      return context.json({ comment: created.comment });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to create board comment' }, 500);
    }
  });

  const handleUpdateComment = async (context: Context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        resolved?: unknown;
        reaction?: unknown;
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

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const commentId = (context.req.param('commentId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'comment')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const updated = await service.updateOwnerComment(
        access.boardOwnerId,
        boardId,
        commentId,
        body,
      );

      if (updated.status === 'bad_request') {
        return context.json({ error: updated.error }, 400);
      }
      if (updated.status === 'not_found') {
        return context.json({ error: updated.error }, 404);
      }

      broadcastComment(access.boardOwnerId, boardId, {
        action: 'updated',
        boardId,
        commentId: updated.comment.commentId,
        comment: updated.comment as unknown as Record<string, unknown>,
      });

      return context.json({ comment: updated.comment });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update board comment' }, 500);
    }
  };

  router.put('/boards/:boardId/comments/:commentId', handleUpdateComment);
  router.patch('/boards/:boardId/comments/:commentId', handleUpdateComment);

  router.delete('/boards/:boardId/comments/:commentId', async (context) => {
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
      const commentId = (context.req.param('commentId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'comment')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      if (access.role === 'commenter') {
        const existing = await service.getOwnerComment(access.boardOwnerId, boardId, commentId);
        if (!existing) {
          return context.json({ error: 'Comment not found' }, 404);
        }
        if (existing.authorUserId !== auth.scope.actorUserId) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
      }

      const deleted = await service.deleteOwnerComment(access.boardOwnerId, boardId, commentId);
      if (!deleted) {
        return context.json({ error: 'Comment not found' }, 404);
      }

      broadcastComment(access.boardOwnerId, boardId, {
        action: 'deleted',
        boardId,
        commentId,
      });

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete board comment' }, 500);
    }
  });

  // Shared board comment endpoints (legacy public read-only board share with signed-in comments)
  router.get('/public-boards/:shareId/comments', async (context) => {
    try {
      const shareId = context.req.param('shareId').trim();
      const result = await service.listPublicBoardComments(shareId);
      if (result.status === 'not_found') {
        return context.json({ error: 'Not found' }, 404);
      }
      return context.json({ comments: result.comments });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load public board comments' }, 500);
    }
  });

  router.post('/public-boards/:shareId/comments', async (context) => {
    try {
      // Strictly require signed-in authentication — never allow anonymous guest comments.
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error }, auth.status);
      }

      const shareId = context.req.param('shareId').trim();
      const body = (await context.req.json().catch(() => ({}))) as CreateCommentPayload;

      const created = await service.createPublicBoardComment(
        shareId,
        auth.scope.actorUserId,
        auth.scope.claims,
        body,
      );

      if (created.status === 'not_found') {
        return context.json({ error: created.error }, 404);
      }
      if (created.status === 'forbidden') {
        return context.json({ error: created.error }, 403);
      }
      if (created.status === 'bad_request') {
        return context.json({ error: created.error }, 400);
      }

      return context.json({ comment: created.comment });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to post public board comment' }, 500);
    }
  });

  router.delete('/public-boards/:shareId/comments/:commentId', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error }, auth.status);
      }

      const shareId = context.req.param('shareId').trim();
      const commentId = context.req.param('commentId').trim();
      const outcome = await service.deletePublicBoardComment(
        shareId,
        auth.scope.actorUserId,
        auth.scope.dataOwnerId,
        commentId,
      );

      if (outcome === 'not_found') {
        return context.json({ error: 'Not found' }, 404);
      }
      if (outcome === 'forbidden') {
        return context.json({ error: 'Forbidden' }, 403);
      }

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete public board comment' }, 500);
    }
  });

  return router;
}

export const boardCommentsRoutes = createBoardCommentsRoutes();
