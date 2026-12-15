import { resourcesRoutes } from './routes/resources';
import { AuthUpstreamError } from './clerkAuth';
import { and, eq, isNotNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serveStatic } from 'hono/bun';
import { cors } from 'hono/cors';
import { db } from './db/client';
import { articles, boards } from './db/schema';
import {
  buildRobots,
  buildSitemap,
  injectArticleContent,
  renderLandingMeta,
  renderPublicBoardHtml,
  type PublicArticle,
  type SitemapArticle,
} from './seo';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from './logger';
import { rateLimit, readTrustedProxyHops } from './rateLimit';
import { requestBodyLimit } from './bodyLimits';
import { securityHeaders } from './securityHeaders';
import { aiUsageRefund, jobDispatcher } from './lib/services';
import { LocalAsyncJobDispatcher } from './jobs/dispatcher';
import { INTERNAL_SIGNATURE_HEADER, INTERNAL_TIMESTAMP_HEADER } from './jobs/internalAuth';
import {
  createEphemeralLocalInternalSecret,
  createLocalInternalApiFromRoutes,
  registerAllLocalJobRunners,
} from './jobs/localRunners';
import { billingRoutes } from './routes/billing';
import { workspacesRoutes } from './routes/workspaces';
import { agentsRoutes } from './routes/agents';
import { boardsRoutes } from './routes/boards';
import { articlesRoutes } from './routes/articles';
import { publicRoutes } from './routes/public';
import { assetsRoutes } from './routes/assets';
import { boardFilesRoutes } from './routes/boardFiles';
import { apiTokensRoutes } from './routes/apiTokens';
import { mcpRoutes } from './routes/mcp';
import { unfurlRoutes } from './routes/unfurl';
import { boardVersionsRoutes } from './routes/boardVersions';
import { boardCommentsRoutes } from './routes/boardComments';
import { boardDraftsRoutes } from './routes/boardDrafts';
import { collaborationRoutes } from './routes/collaboration';
import { aiJobsRoutes } from './routes/aiJobs';
import { attributionRoutes } from './routes/attribution';
import { createInternalAiJobsRoutes, internalAiJobsRoutes } from './routes/internalAiJobs';

// Block automated scanner probes before they hit CORS, rate-limit, or auth.
// These paths never exist in our app; early-returning avoids Sentry noise.
const SCANNER_PATH_RE = /\.(php|asp|aspx|jsp|cgi|env|git|bak|sql|ini|log|yml|yaml|toml|config|conf|old|orig|save|swp|dist|DS_Store)$/i;
const SCANNER_PREFIX_RE = /^\/(wp-|xmlrpc|phpmyadmin|admin\.php|setup\.php|install\.php|schedule\.php|verify$|actuator|api-docs|swagger|solr|manager|console|jmx-console|invoker|status$|server-status|server-info|cgi-bin|\.env|\.git)/i;

const HASHED_ASSET_RE = /-[A-Za-z0-9_-]{8,}\.(js|css|woff2|png|svg|webp|jpg|jpeg|gif)$/i;

const API_ONLY_PREFIXES = [
  '/api/',
  '/resources/',
  '/internal/',
  '/ai-jobs/',
  '/ws/',
  '/board-files/',
  '/public-boards/',
  '/public-articles/',
  '/share-links/',
  '/billing/',
  '/links/',
  '/attribution/',
];

const API_ONLY_EXACT = new Set([
  '/api',
  '/ai-jobs',
  '/health',
  '/mcp',
  '/search',
  '/workspaces',
  '/projects',
  '/api-tokens',
  '/sitemap.xml',
  '/robots.txt',
]);

function isInternalApiPath(path: string): boolean {
  return path.startsWith('/internal/') || path.startsWith('/api/internal/');
}

/**
 * Distinguishes top-level browser HTML page navigations (e.g. refreshing `/boards/123`
 * or `/articles/456` on a single-origin Railway deploy) from programmatic API `fetch()` calls.
 */
export function isSpaDocumentNavigation(req: {
  method: string;
  path: string;
  header: (name: string) => string | undefined;
}): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const path = req.path;

  if (API_ONLY_EXACT.has(path)) return false;
  if (API_ONLY_PREFIXES.some((prefix) => path.startsWith(prefix))) return false;
  if (path.endsWith('/meta')) return false;

  // Authenticated fetch/MCP clients carry Authorization; browser page loads never do.
  if (req.header('authorization')) return false;

  if (req.header('sec-fetch-mode') === 'navigate' || req.header('sec-fetch-dest') === 'document') {
    return true;
  }

  const accept = req.header('accept') ?? '';
  return accept.includes('text/html');
}

export function buildAllowedOrigins(env: Record<string, string | undefined> = process.env): Set<string> {
  const configuredOrigins = new Set(
    env.CORS_ORIGINS
      ? env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
      : ['http://localhost:5173', 'http://127.0.0.1:5173'],
  );
  if (env.RAILWAY_PUBLIC_DOMAIN) {
    configuredOrigins.add(`https://${env.RAILWAY_PUBLIC_DOMAIN.trim()}`);
  }
  if (env.PUBLIC_APP_URL) {
    try {
      configuredOrigins.add(new URL(env.PUBLIC_APP_URL.trim()).origin);
    } catch {
      // Ignore malformed PUBLIC_APP_URL
    }
  }
  return configuredOrigins;
}

function readHeaderValue(headers: Headers | Record<string, string | undefined> | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name);
  }
  const lower = name.toLowerCase();
  for (const [key, val] of Object.entries(headers as Record<string, string | undefined>)) {
    if (key.toLowerCase() === lower && typeof val === 'string') return val;
  }
  return null;
}

function resolveForwardedOrigin(
  reqUrl: string,
  reqHeaders: Headers | Record<string, string | undefined> | undefined,
  env: Record<string, string | undefined>,
): string | null {
  if (readTrustedProxyHops(env.TRUSTED_PROXY_HOPS) <= 0) return null;
  const rawProto = readHeaderValue(reqHeaders, 'x-forwarded-proto');
  const rawHost = readHeaderValue(reqHeaders, 'x-forwarded-host');
  if (!rawProto && !rawHost) return null;

  try {
    const parsed = new URL(reqUrl);
    const proto = (rawProto?.split(',')[0]?.trim().toLowerCase() || parsed.protocol.replace(':', ''));
    if (proto !== 'http' && proto !== 'https') return null;
    const host = rawHost?.split(',')[0]?.trim() || parsed.host;
    if (!host || /[\s/@\\]/.test(host)) return null;
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

/**
 * Validates WebSocket upgrade `Origin` header consistently with HTTP CORS policy.
 * Honors `X-Forwarded-Proto` and `X-Forwarded-Host` when `TRUSTED_PROXY_HOPS > 0`
 * so TLS-terminating reverse proxies (Railway, Cloudflare, Traefik) upgrade cleanly.
 * Non-browser clients without an `Origin` header are allowed (they still must present
 * a valid one-time WS ticket).
 */
export function isAllowedWsOrigin(
  origin: string | null,
  reqUrl: string,
  env: Record<string, string | undefined> = process.env,
  reqHeaders?: Headers | Record<string, string | undefined>,
): boolean {
  if (!origin) return true;
  const configuredOrigins = buildAllowedOrigins(env);
  if (configuredOrigins.has(origin)) return true;
  try {
    if (origin === new URL(reqUrl).origin) return true;
  } catch {
    // Ignore malformed URLs
  }
  const forwardedOrigin = resolveForwardedOrigin(reqUrl, reqHeaders, env);
  if (forwardedOrigin && origin === forwardedOrigin) return true;
  return false;
}

export type CreateAppOptions = {
  distDir?: string;
  findPublicArticle?: (shareId: string) => Promise<PublicArticle | null>;
  findPublicBoard?: (shareId: string) => Promise<{ name: string; publicShareId: string } | null>;
  listSitemapArticles?: () => Promise<SitemapArticle[]>;
};

let defaultLocalRunnersWired = false;

/**
 * Automatically wires all 6 in-process Durable AI job runners onto the default
 * `LocalAsyncJobDispatcher` when `TRIGGER_SECRET_KEY` is not set (`AC-DW-09`).
 * Uses a dedicated local-only HMAC secret so local dev works with zero Trigger env vars.
 */
export function ensureDefaultLocalJobRunnersRegistered(): void {
  if (defaultLocalRunnersWired) return;
  if (!(jobDispatcher instanceof LocalAsyncJobDispatcher)) return;
  if (jobDispatcher.hasHandler('board-ai-generate')) {
    defaultLocalRunnersWired = true;
    return;
  }

  const localSecret = createEphemeralLocalInternalSecret();
  const localInternalRouter = createInternalAiJobsRoutes({
    getSecret: () => localSecret,
  });
  const localApi = createLocalInternalApiFromRoutes(localInternalRouter, {
    secret: localSecret,
  });

  registerAllLocalJobRunners({
    dispatcher: jobDispatcher,
    api: localApi,
  });
  defaultLocalRunnersWired = true;
}

export function createApp(options: CreateAppOptions = {}) {
  ensureDefaultLocalJobRunnersRegistered();
  const distDir = options.distDir ?? './dist';
  const indexHtmlPath = join(distDir, 'index.html');

  const findPublicArticle =
    options.findPublicArticle ??
    (async (shareId: string) => {
      const row = await db.query.articles.findFirst({
        where: and(eq(articles.publicShareId, shareId), isNotNull(articles.publishedAt)),
        columns: {
          title: true,
          excerpt: true,
          html: true,
          publicShareId: true,
          publishedAt: true,
          updatedAt: true,
        },
      });
      return row && row.publicShareId
        ? {
            title: row.title,
            excerpt: row.excerpt,
            html: row.html,
            publicShareId: row.publicShareId,
            publishedAt: row.publishedAt,
            updatedAt: row.updatedAt,
          }
        : null;
    });

  const listSitemapArticles =
    options.listSitemapArticles ??
    (async () => {
      const rows = await db
        .select({ publicShareId: articles.publicShareId, updatedAt: articles.updatedAt })
        .from(articles)
        .where(and(isNotNull(articles.publishedAt), isNotNull(articles.publicShareId)));
      return rows
        .filter((r): r is { publicShareId: string; updatedAt: Date } => Boolean(r.publicShareId))
        .map((r) => ({ publicShareId: r.publicShareId, updatedAt: r.updatedAt }));
    });

  const findPublicBoard =
    options.findPublicBoard ??
    (async (shareId: string) => {
      const row = await db.query.boards.findFirst({
        where: and(eq(boards.publicShareId, shareId), isNotNull(boards.sharedAt)),
        columns: { name: true, publicShareId: true },
      });
      return row && row.publicShareId ? { name: row.name, publicShareId: row.publicShareId } : null;
    });

  const app = new Hono();

  app.onError((error, context) => {
    if (error instanceof AuthUpstreamError) {
      return context.json({ error: 'Authentication service unavailable' }, 503);
    }
    logger.error({ err: error, path: context.req.path }, 'Unhandled request error');
    return context.json({ error: 'Internal server error' }, 500);
  });

  app.use('*', securityHeaders);

  app.use('*', async (c, next) => {
    const path = c.req.path;
    if (SCANNER_PATH_RE.test(path) || SCANNER_PREFIX_RE.test(path)) {
      return c.text('', 404);
    }
    await next();
  });

  const configuredOrigins = buildAllowedOrigins();

  app.use(
    '*',
    cors({
      origin: (origin, c) => {
        if (!origin) return undefined;
        if (configuredOrigins.has(origin)) return origin;
        try {
          if (origin === new URL(c.req.url).origin) return origin;
        } catch {
          // Ignore malformed request URLs
        }
        const forwardedOrigin = resolveForwardedOrigin(c.req.url, c.req.raw.headers, process.env);
        if (forwardedOrigin && origin === forwardedOrigin) return origin;
        return undefined;
      },
      credentials: true,
      allowHeaders: [
        'Content-Type',
        'Authorization',
        'Idempotency-Key',
        'X-AI-Execution-Mode',
        'X-Share-Token',
        'X-Board-Owner-Id',
        'X-Workspace-Id',
        'baggage',
        'sentry-trace',
      ],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  // General rate limit: 200 requests per minute; HMAC-authenticated internal worker callbacks
  // use a dedicated generous bucket so shared Trigger.dev NAT IPs are never throttled.
  // Fast-reject unauthenticated /internal/* requests BEFORE rate limiting or buffering request bodies.
  const INTERNAL_BODY_LIMIT = 12 * 1024 * 1024;
  const publicGeneralRateLimit = rateLimit({ windowMs: 60_000, max: 200 });
  const internalCallbackRateLimit = rateLimit({ windowMs: 60_000, max: 2000 });
  app.use('*', async (c, next) => {
    if (isInternalApiPath(c.req.path)) {
      const ts = c.req.header(INTERNAL_TIMESTAMP_HEADER)?.trim();
      const sig = c.req.header(INTERNAL_SIGNATURE_HEADER)?.trim();
      if (!ts || !sig) {
        return c.json({ error: 'Missing internal authentication headers' }, 401);
      }
      return internalCallbackRateLimit(c, next);
    }
    return publicGeneralRateLimit(c, next);
  });

  // Reject oversized bodies before any handler buffers them.
  const internalBodyLimit = bodyLimit({
    maxSize: INTERNAL_BODY_LIMIT,
    onError: (c) => c.json({ error: 'payload_too_large', maxBytes: INTERNAL_BODY_LIMIT }, 413),
  });
  app.use('*', async (c, next) => {
    if (isInternalApiPath(c.req.path)) {
      const contentLengthHeader = c.req.header('content-length');
      if (contentLengthHeader) {
        const declaredLength = Number(contentLengthHeader);
        if (Number.isFinite(declaredLength) && declaredLength > INTERNAL_BODY_LIMIT) {
          return c.json({ error: 'payload_too_large', maxBytes: INTERNAL_BODY_LIMIT }, 413);
        }
      }
      return internalBodyLimit(c, next);
    }
    return requestBodyLimit(c, next);
  });

  const AI_ENDPOINTS = [
    '/boards/generate-content',
    '/boards/ai-cluster',
    '/boards/ai-synthesize-article',
    '/articles/generate-document',
    '/articles/generate-content',
    '/articles/ai-selection-to-diagram',
    '/assets/generate-image',
    '/agents/optimize-prompt',
    '/articles/optimize-selection',
    '/assets/optimize-prompt',
  ];

  for (const path of AI_ENDPOINTS) {
    for (const prefix of ['', '/api']) {
      // Stricter limit on AI generation endpoints: 20 per minute
      app.use(`${prefix}${path}`, rateLimit({ windowMs: 60_000, max: 20 }));
      // Give the generation back when the request fails after being charged.
      app.use(`${prefix}${path}`, aiUsageRefund.refundOnFailure);
    }
  }

  for (const prefix of ['', '/api']) {
    app.post(`${prefix}/public-boards/:shareId/comments`, rateLimit({ windowMs: 60_000, max: 15 }));
    app.use(`${prefix}/public-boards/*`, rateLimit({ windowMs: 60_000, max: 60 }));
    app.use(`${prefix}/public/boards/*`, rateLimit({ windowMs: 60_000, max: 60 }));
  }

  app.use('*', async (c, next) => {
    const start = Date.now();
    await next();
    const duration = Date.now() - start;
    logger.info(
      {
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        duration,
      },
      `${c.req.method} ${c.req.path} ${c.res.status} ${duration}ms`,
    );
  });

  app.get('/health', (context) => context.json({ ok: true }));
  app.get('/api/health', (context) => context.json({ ok: true }));

  app.get('/sitemap.xml', async (context) => {
    const publishedArticles = await listSitemapArticles();
    return context.body(buildSitemap(publishedArticles), 200, {
      'Content-Type': 'application/xml; charset=utf-8',
    });
  });

  app.get('/robots.txt', (context) => {
    return context.body(buildRobots(), 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    });
  });

  const apiRoutes = new Hono();
  apiRoutes.route('/', billingRoutes);
  apiRoutes.route('/', workspacesRoutes);
  apiRoutes.route('/', agentsRoutes);
  apiRoutes.route('/', collaborationRoutes);
  apiRoutes.route('/', boardsRoutes);
  apiRoutes.route('/', articlesRoutes);
  apiRoutes.route('/', publicRoutes);
  apiRoutes.route('/', resourcesRoutes);
  apiRoutes.route('/', assetsRoutes);
  apiRoutes.route('/', boardFilesRoutes);
  apiRoutes.route('/', apiTokensRoutes);
  apiRoutes.route('/', mcpRoutes);
  apiRoutes.route('/', unfurlRoutes);
  apiRoutes.route('/', boardVersionsRoutes);
  apiRoutes.route('/', boardCommentsRoutes);
  apiRoutes.route('/', boardDraftsRoutes);
  apiRoutes.route('/', aiJobsRoutes);
  apiRoutes.route('/', attributionRoutes);
  apiRoutes.route('/', internalAiJobsRoutes);

  // Canonical same-origin prefix for single-service Railway deployments (zero path overlap with SPA routes).
  app.route('/api', apiRoutes);

  // Serve built Vite SPA when dist/index.html is present.
  const hasFrontendBuild = existsSync(indexHtmlPath);
  const indexHtml = hasFrontendBuild ? readFileSync(indexHtmlPath, 'utf-8') : null;

  if (indexHtml !== null) {
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.status === 200) {
        c.header(
          'Cache-Control',
          HASHED_ASSET_RE.test(c.req.path) ? 'public, max-age=31536000, immutable' : 'public, max-age=86400',
        );
      }
    });
    app.use('/assets/*', serveStatic({ root: distDir }));
    app.use('/favicon.ico', serveStatic({ root: distDir }));
    app.get('/terms.html', serveStatic({ path: join(distDir, 'terms.html') }));
    app.get('/privacy.html', serveStatic({ path: join(distDir, 'privacy.html') }));
    app.get('/aup.html', serveStatic({ path: join(distDir, 'aup.html') }));

    // Dedicated landing page SEO meta + SoftwareApplication JSON-LD.
    app.get('/', (context) => {
      context.header('Cache-Control', 'no-cache');
      return context.html(renderLandingMeta(indexHtml));
    });

    // Dynamic SEO (SSR article body + Open Graph + JSON-LD) for public shared articles & boards.
    app.get('/public/articles/:shareId', async (context) => {
      context.header('Cache-Control', 'no-cache');
      try {
        const shareId = decodeURIComponent(context.req.param('shareId'));
        const article = await findPublicArticle(shareId);
        if (article) {
          return context.html(injectArticleContent(indexHtml, article));
        }
      } catch {
        // Fall through to default SPA shell
      }
      return context.html(indexHtml);
    });

    app.get('/public/boards/:shareId', async (context) => {
      context.header('Cache-Control', 'no-cache');
      try {
        const shareId = decodeURIComponent(context.req.param('shareId'));
        const board = await findPublicBoard(shareId);
        if (board) {
          return context.html(renderPublicBoardHtml(indexHtml, board));
        }
      } catch {
        // Fall through to default SPA shell
      }
      return context.html(indexHtml);
    });

    // Serve SPA index.html for top-level browser navigations on overlapping paths
    // (/boards/:id, /articles/:id, /agents/:id, /assets) before root-level API routes run.
    app.use('*', async (c, next) => {
      if (isSpaDocumentNavigation(c.req)) {
        c.header('Cache-Control', 'no-cache');
        return c.html(indexHtml);
      }
      await next();
    });
  }

  // Backward-compatible root API mount (local dev VITE_API_ENDPOINT=http://localhost:8787,
  // POST /mcp, POST /billing/webhook, GET /board-files/:ownerId/:fileId, and existing tests).
  app.route('/', apiRoutes);

  if (indexHtml !== null) {
    app.get('*', (context) => {
      context.header('Cache-Control', 'no-cache');
      return context.html(indexHtml);
    });
  }

  return app;
}

export const app = createApp();
