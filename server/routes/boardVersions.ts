import * as Sentry from '@sentry/bun';
import { Hono } from 'hono';
import { parseBaseRevision, type SaveBoardInput, type SaveBoardResult } from '../boardSave';
import { defaultBoardVersionService, type BoardVersionService } from '../boardVersions';
import { getAuthScope } from '../lib/auth';
import { saveBoardSnapshot } from '../lib/services';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';

export type BoardVersionsRoutesDeps = {
  service?: BoardVersionService;
  authenticate?: typeof getAuthScope;
  saveBoard?: (input: SaveBoardInput) => Promise<SaveBoardResult>;
};

export function createBoardVersionsRoutes(deps: BoardVersionsRoutesDeps = {}) {
  const service = deps.service ?? defaultBoardVersionService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const saveBoard = deps.saveBoard ?? saveBoardSnapshot;
  const router = new Hono();

  router.get('/boards/:boardId/versions', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const versions = await service.listVersions(auth.scope.dataOwnerId, boardId);
      return context.json({ versions });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list board versions' }, 500);
    }
  });

  router.get('/boards/:boardId/versions/:versionId', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const versionId = context.req.param('versionId').trim();
      const version = await service.getVersion(auth.scope.dataOwnerId, boardId, versionId);
      if (!version) {
        return context.json({ error: 'Board version not found' }, 404);
      }

      return context.json({ version });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load board version' }, 500);
    }
  });

  router.post('/boards/:boardId/versions', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as { label?: unknown; workspaceId?: unknown };
      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const label = typeof body.label === 'string' ? body.label : undefined;
      const version = await service.createManualCheckpoint(auth.scope.dataOwnerId, boardId, label);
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
      };

      const base = parseBaseRevision(body.baseRevision);
      if (!base.ok) {
        return context.json({ error: 'Invalid base revision' }, 400);
      }

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const versionId = context.req.param('versionId').trim();
      const restored = await service.restoreVersion(
        auth.scope.dataOwnerId,
        boardId,
        versionId,
        base.baseRevision,
        saveBoard,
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
