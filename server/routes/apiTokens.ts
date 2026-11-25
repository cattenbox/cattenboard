import * as Sentry from '@sentry/bun';
import { Hono } from 'hono';
import { logger } from '../logger';
import { defaultApiTokenService, type ApiTokenService } from '../lib/apiTokens';
import { getAuthScope } from '../lib/auth';

export type ApiTokensRoutesDeps = {
  service?: ApiTokenService;
  authenticate?: typeof getAuthScope;
};

export function createApiTokensRoutes(deps: ApiTokensRoutesDeps = {}) {
  const service = deps.service ?? defaultApiTokenService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const router = new Hono();

  router.get('/api-tokens', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const tokens = await service.listTokens(auth.scope.dataOwnerId, auth.scope.workspaceId);
      return context.json({ tokens });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list API tokens' }, 500);
    }
  });

  router.post('/api-tokens', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        name?: unknown;
        workspaceId?: unknown;
        expiresInDays?: unknown;
      };

      const requestedWorkspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : undefined;
      const auth = await authenticate(context.req.header('authorization'), requestedWorkspaceId);
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) {
        return context.json({ error: 'Token name is required' }, 400);
      }

      let expiresInDays: number | null = null;
      if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
        if (
          typeof body.expiresInDays !== 'number' ||
          !Number.isInteger(body.expiresInDays) ||
          body.expiresInDays < 1 ||
          body.expiresInDays > 3650
        ) {
          return context.json({ error: 'expiresInDays must be an integer between 1 and 3650' }, 400);
        }
        expiresInDays = body.expiresInDays;
      }

      const created = await service.createToken({
        userId: auth.scope.dataOwnerId,
        actorUserId: auth.scope.actorUserId,
        workspaceId: auth.scope.workspaceId,
        name,
        expiresInDays,
      });

      return context.json(created);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to create API token' }, 500);
    }
  });

  router.delete('/api-tokens/:tokenId', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const tokenId = context.req.param('tokenId').trim();
      if (!tokenId) {
        return context.json({ error: 'Invalid token ID' }, 400);
      }

      const revoked = await service.revokeToken(auth.scope.dataOwnerId, auth.scope.workspaceId, tokenId);
      if (!revoked) {
        return context.json({ error: 'API token not found' }, 404);
      }

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to revoke API token' }, 500);
    }
  });

  return router;
}

export const apiTokensRoutes = createApiTokensRoutes();
