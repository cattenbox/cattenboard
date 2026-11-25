import * as Sentry from '@sentry/bun';
import { Hono } from 'hono';
import { logger } from '../logger';
import { getAuthScope } from '../lib/auth';
import {
  extractUnfurlMetadata,
  fetchSafeUrl,
  UnsafeUrlError,
  type DnsLookupFn,
} from '../lib/linkSafety';

export type UnfurlRoutesDeps = {
  authenticate?: typeof getAuthScope;
  lookupFn?: DnsLookupFn;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
};

export function createUnfurlRoutes(deps: UnfurlRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const router = new Hono();

  router.post('/links/unfurl', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        url?: unknown;
        extractArticle?: unknown;
        workspaceId?: unknown;
      };

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const url = typeof body.url === 'string' ? body.url.trim() : '';
      if (!url) {
        return context.json({ error: 'URL is required' }, 400);
      }

      const extractArticle = body.extractArticle === true;

      const fetched = await fetchSafeUrl(url, {
        lookupFn: deps.lookupFn,
        fetchFn: deps.fetchFn,
        timeoutMs: deps.timeoutMs ?? 4_000,
        maxBytes: deps.maxBytes ?? 512 * 1024,
        maxRedirects: 3,
      });

      if (fetched.status < 200 || fetched.status >= 400) {
        return context.json({ error: `Upstream responded with status ${fetched.status}` }, 502);
      }

      const metadata = extractUnfurlMetadata(fetched.bodyText, fetched.finalUrl, { extractArticle });
      return context.json(metadata);
    } catch (error) {
      if (error instanceof UnsafeUrlError) {
        return context.json({ error: error.message }, 400);
      }
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        return context.json({ error: 'Link unfurl timed out' }, 504);
      }
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to unfurl link' }, 502);
    }
  });

  return router;
}

export const unfurlRoutes = createUnfurlRoutes();
