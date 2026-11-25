import * as Sentry from '@sentry/bun';
import { Hono, type Context } from 'hono';
import {
  defaultBoardCommentService,
  type BoardCommentService,
  type CreateCommentPayload,
} from '../boardComments';
import { getAuthScope } from '../lib/auth';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';

export type BoardCommentsRoutesDeps = {
  service?: BoardCommentService;
  authenticate?: typeof getAuthScope;
};

export function createBoardCommentsRoutes(deps: BoardCommentsRoutesDeps = {}) {
  const service = deps.service ?? defaultBoardCommentService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const router = new Hono();

  router.get('/boards/:boardId/comments', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const comments = await service.listOwnerComments(auth.scope.dataOwnerId, boardId);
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
      };
      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const created = await service.createOwnerComment(
        auth.scope.dataOwnerId,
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
      };
      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const commentId = (context.req.param('commentId') ?? '').trim();
      const updated = await service.updateOwnerComment(
        auth.scope.dataOwnerId,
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
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const commentId = (context.req.param('commentId') ?? '').trim();
      const deleted = await service.deleteOwnerComment(auth.scope.dataOwnerId, boardId, commentId);
      if (!deleted) {
        return context.json({ error: 'Comment not found' }, 404);
      }

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete board comment' }, 500);
    }
  });

  // Shared board comment endpoints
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
