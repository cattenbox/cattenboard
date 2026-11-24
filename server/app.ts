import { AuthUpstreamError } from './clerkAuth';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import { cors } from 'hono/cors';
import { db } from './db/client';
import { articles } from './db/schema';
import { renderPublicArticleHtml } from './seo';
import { readFileSync, existsSync } from 'node:fs';
import { logger } from './logger';
import { rateLimit } from './rateLimit';
import { requestBodyLimit } from './bodyLimits';
import { securityHeaders } from './securityHeaders';
import { aiUsageRefund } from './lib/services';
import { billingRoutes } from './routes/billing';
import { workspacesRoutes } from './routes/workspaces';
import { agentsRoutes } from './routes/agents';
import { boardsRoutes } from './routes/boards';
import { articlesRoutes } from './routes/articles';
import { publicRoutes } from './routes/public';
import { assetsRoutes } from './routes/assets';
import { boardFilesRoutes } from './routes/boardFiles';

export const app = new Hono();

app.onError((error, context) => {
  if (error instanceof AuthUpstreamError) {
    return context.json({ error: 'Authentication service unavailable' }, 503);
  }
  logger.error({ err: error, path: context.req.path }, 'Unhandled request error');
  return context.json({ error: 'Internal server error' }, 500);
});

app.use('*', securityHeaders);

// Block automated scanner probes before they hit CORS, rate-limit, or auth.
// These paths never exist in our app; early-returning avoids Sentry noise.
const SCANNER_PATH_RE = /\.(php|asp|aspx|jsp|cgi|env|git|bak|sql|ini|log|yml|yaml|toml|config|conf|old|orig|save|swp|dist|DS_Store)$/i;
const SCANNER_PREFIX_RE = /^\/(wp-|xmlrpc|phpmyadmin|admin\.php|setup\.php|install\.php|schedule\.php|verify$|actuator|api-docs|swagger|solr|manager|console|jmx-console|invoker|status$|server-status|server-info|cgi-bin|\.env|\.git)/i;

app.use('*', async (c, next) => {
  const path = c.req.path;
  if (SCANNER_PATH_RE.test(path) || SCANNER_PREFIX_RE.test(path)) {
    return c.text('', 404);
  }
  await next();
});

const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  : ['http://localhost:5173', 'http://127.0.0.1:5173'];

app.use(
  '*',
  cors({
    origin: allowedOrigins,
    credentials: true,
    allowHeaders: ['Content-Type', 'Authorization', 'baggage', 'sentry-trace'],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  }),
);

// General rate limit: 200 requests per minute
app.use('*', rateLimit({ windowMs: 60_000, max: 200 }));

// Reject oversized bodies before any handler buffers them.
app.use('*', requestBodyLimit);

const AI_ENDPOINTS = [
  '/boards/generate-content',
  '/articles/generate-document',
  '/articles/generate-content',
  '/assets/generate-image',
  '/agents/optimize-prompt',
  '/articles/optimize-selection',
  '/assets/optimize-prompt',
];

for (const path of AI_ENDPOINTS) {
  // Stricter limit on AI generation endpoints: 20 per minute
  app.use(path, rateLimit({ windowMs: 60_000, max: 20 }));
  // Give the generation back when the request fails after being charged.
  app.use(path, aiUsageRefund.refundOnFailure);
}

app.use('/public-boards/*', rateLimit({ windowMs: 60_000, max: 60 }));

app.use('/public/boards/*', rateLimit({ windowMs: 60_000, max: 60 }));

app.use('*', async (c, next) => {
  const start = Date.now();
  await next();
  const duration = Date.now() - start;
  logger.info({
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    duration,
  }, `${c.req.method} ${c.req.path} ${c.res.status} ${duration}ms`);
});

app.get('/health', (context) => context.json({ ok: true }));

app.route('/', billingRoutes);
app.route('/', workspacesRoutes);
app.route('/', agentsRoutes);
app.route('/', boardsRoutes);
app.route('/', articlesRoutes);
app.route('/', publicRoutes);
app.route('/', assetsRoutes);
app.route('/', boardFilesRoutes);

// Serve frontend only when dist/ exists (skipped in API-only deploys)
if (existsSync('./dist/index.html')) {
  app.use('/assets/*', serveStatic({ root: './dist' }));
  app.use('/favicon.ico', serveStatic({ root: './dist' }));

  const indexHtml = readFileSync('./dist/index.html', 'utf-8');

  // Dynamic OG tags for public articles (for social media crawlers)
  app.get('/public/articles/:shareId', async (context) => {
    try {
      const shareId = context.req.param('shareId');
      const article = await db.query.articles.findFirst({
        where: eq(articles.publicShareId, decodeURIComponent(shareId)),
        columns: { title: true, excerpt: true, publicShareId: true },
      });
      if (article) {
        return context.html(renderPublicArticleHtml(indexHtml, article));
      }
    } catch {
      // Fall through to default SPA
    }
    return context.html(indexHtml);
  });

  // Static pages
  app.get('/terms.html', serveStatic({ path: './dist/terms.html' }));
  app.get('/privacy.html', serveStatic({ path: './dist/privacy.html' }));
  app.get('/aup.html', serveStatic({ path: './dist/aup.html' }));

  // SPA catch-all
  app.get('*', (context) => context.html(indexHtml));
}
