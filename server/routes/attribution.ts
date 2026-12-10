import * as Sentry from '@sentry/bun';
import { Hono } from 'hono';
import { logger } from '../logger';
import { rateLimit } from '../rateLimit';
import { getAuthScope } from '../lib/auth';
import {
  defaultAttributionService,
  isAttributionStatsAdminAuthorized,
  type AttributionService,
  type AttributionTouchInput,
} from '../lib/attribution';

export type AttributionRoutesDeps = {
  service?: AttributionService;
  authenticate?: typeof getAuthScope;
  env?: Record<string, string | undefined>;
};

export function createAttributionRoutes(deps: AttributionRoutesDeps = {}) {
  const service = deps.service ?? defaultAttributionService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const router = new Hono();

  const visitLimiter = rateLimit({ windowMs: 60_000, max: 30 });

  router.post('/attribution/visit', visitLimiter, async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as AttributionTouchInput;
      let ownHost: string | undefined;
      try {
        ownHost = new URL(context.req.url).hostname;
      } catch {
        ownHost = undefined;
      }
      const recorded = await service.recordVisit(body, ownHost);
      return context.json({ ok: true, ref: recorded.ref });
    } catch (error) {
      logger.warn({ err: error }, 'Failed to record attribution visit');
      return context.json({ ok: false }, 202);
    }
  });

  router.post('/attribution/identify', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      if (!auth.scope.actorUserId || auth.scope.actorUserId.startsWith('org_')) {
        return context.json({ error: 'User identity required' }, 400);
      }

      const body = (await context.req.json().catch(() => ({}))) as AttributionTouchInput;
      let ownHost: string | undefined;
      try {
        ownHost = new URL(context.req.url).hostname;
      } catch {
        ownHost = undefined;
      }
      const identified = await service.identifyUser(auth.scope.actorUserId, body, ownHost);
      return context.json({ ok: true, ref: identified.ref });
    } catch (error) {
      logger.error({ err: error }, 'Failed to identify user attribution');
      Sentry.captureException(error);
      return context.json({ error: 'Failed to record attribution' }, 500);
    }
  });

  router.get('/attribution/summary', async (context) => {
    try {
      const env = deps.env ?? process.env;
      const authHeader = context.req.header('authorization');

      let authorized = isAttributionStatsAdminAuthorized({
        authorizationHeader: authHeader,
        env,
      });

      if (!authorized && authHeader && env.ADMIN_USER_IDS?.trim()) {
        const auth = await authenticate(authHeader);
        if (auth.ok) {
          authorized = isAttributionStatsAdminAuthorized({
            actorUserId: auth.scope.actorUserId,
            env,
          });
        }
      }

      if (!authorized) {
        return context.json({ error: 'Unauthorized' }, 401);
      }

      const daysParam = Number(context.req.query('days') ?? '30');
      const windowDays = Number.isFinite(daysParam) && daysParam > 0 ? daysParam : 30;
      const report = await service.getSummary(windowDays);
      return context.json(report);
    } catch (error) {
      logger.error({ err: error }, 'Failed to build attribution summary');
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load attribution summary' }, 500);
    }
  });

  return router;
}

export const attributionRoutes = createAttributionRoutes();
