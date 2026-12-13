import * as Sentry from '@sentry/bun';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { canEditBoard } from '../../shared/collaboration';
import { db } from '../db/client';
import { afterCursor, cursorTime, parseProjectList, projectListPage } from '../projectList';
import { articles } from '../db/schema';
import { createAiGatewayTextStream } from '../aiGatewayStream';
import { buildPublicArticlePath, createPublicShareId } from '../publicArticles';
import { isSafeAiInput } from '../aiSafety';
import type { AiJobService } from '../aiJobs';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type BoardAccessService,
} from '../boardAccess';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { moderatePrompt } from '../creem';
import { logger } from '../logger';
import {
  normalizeBoardId,
  normalizeArticleId,
  normalizeProjectId,
  ensureDefaultProject,
  isArticleInput,
  extractEmbeddedBoardIds,
  makeExcerpt,
} from '../lib/validation';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import {
  createAiSelectionToDiagramHandler,
  enforceAiBoardPermission,
  type CanvasAiDeps,
} from '../lib/canvasAi';
import { readRequestedAgentId, resolveGenerationAgent, getGenerationInstruction } from '../lib/generationAgents';
import { textToArticleContent, articleContentToHtml } from '../lib/articleContent';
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
import type { JobDispatcher } from '../jobs/dispatcher';
import { enqueueAsyncAiJob, isAsyncAiRequest } from './aiJobs';

export type StoredArticleRow = {
  userId: string;
  workspaceId: string;
  projectId: string;
  articleId: string;
  title: string;
  excerpt: string;
  content: unknown;
  html: string;
  revision?: number;
  boardId: string | null;
  publicShareId?: string | null;
  publishedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
};

export type ArticlesRoutesDeps = {
  authenticate?: typeof getAuthScope;
  accessService?: BoardAccessService;
  roomManager?: CollaborationRoomManager;
  loadArticle?: (ownerId: string, articleId: string) => Promise<StoredArticleRow | null>;
  upsertArticle?: (row: StoredArticleRow) => Promise<void>;
  deleteArticle?: (ownerId: string, articleId: string) => Promise<void>;
  aiJobService?: AiJobService;
  jobDispatcher?: JobDispatcher;
  aiDeps?: CanvasAiDeps;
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

function readBoardIdHint(context: Context, body?: Record<string, unknown>, articleBoardId?: string | null): string | undefined {
  if (typeof body?.boardId === 'string' && body.boardId.trim()) {
    return normalizeBoardId(body.boardId);
  }
  const fromQuery = (context.req.query('boardId') ?? '').trim();
  if (fromQuery) return normalizeBoardId(fromQuery);
  if (articleBoardId && articleBoardId.trim()) {
    return normalizeBoardId(articleBoardId);
  }
  return undefined;
}

async function defaultLoadArticle(ownerId: string, articleId: string): Promise<StoredArticleRow | null> {
  const [article] = await db
    .select()
    .from(articles)
    .where(and(eq(articles.userId, ownerId), eq(articles.articleId, articleId)))
    .limit(1);
  return article ?? null;
}

async function defaultUpsertArticle(row: StoredArticleRow): Promise<void> {
  const now = row.updatedAt ?? new Date();
  await db
    .insert(articles)
    .values({
      userId: row.userId,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
      articleId: row.articleId,
      title: row.title,
      excerpt: row.excerpt,
      content: row.content,
      html: row.html,
      boardId: row.boardId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [articles.userId, articles.articleId],
      set: {
        title: row.title,
        workspaceId: row.workspaceId,
        projectId: row.projectId,
        excerpt: row.excerpt,
        content: row.content,
        html: row.html,
        boardId: row.boardId,
        revision: sql`${articles.revision} + 1`,
        updatedAt: now,
      },
    });
}

async function defaultDeleteArticle(ownerId: string, articleId: string): Promise<void> {
  await db.delete(articles).where(and(eq(articles.userId, ownerId), eq(articles.articleId, articleId)));
}

export function createArticlesRoutes(deps: ArticlesRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const accessService = deps.accessService ?? defaultBoardAccessService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const loadArticle = deps.loadArticle ?? defaultLoadArticle;
  const upsertArticle = deps.upsertArticle ?? defaultUpsertArticle;
  const deleteArticle = deps.deleteArticle ?? defaultDeleteArticle;
  const router = new Hono();

  router.get('/articles', async (context) => {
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
          articleId: articles.articleId,
          workspaceId: articles.workspaceId,
          projectId: articles.projectId,
          title: articles.title,
          excerpt: articles.excerpt,
          boardId: articles.boardId,
          publicShareId: articles.publicShareId,
          publishedAt: articles.publishedAt,
          ...(options.includeReferences ? { content: articles.content } : {}),
          createdAt: articles.createdAt,
          updatedAt: articles.updatedAt,
          ...(options.limit ? { cursorTime: cursorTime(articles.updatedAt) } : {}),
        })
        .from(articles)
        .where(and(
          eq(articles.userId, userId),
          eq(articles.workspaceId, workspaceId),
          eq(articles.projectId, projectId),
          afterCursor(articles.updatedAt, articles.articleId, options.after),
        ));
      const rows = options.limit
        ? await query.orderBy(desc(articles.updatedAt), desc(articles.articleId)).limit(options.limit + 1)
        : await query.orderBy(desc(articles.updatedAt));
      const { items, pagination } = projectListPage(rows, options.limit, (row) => row.articleId);

      return context.json({
        ...pagination,
        articles: items.map((article) => ({
          articleId: article.articleId,
          workspaceId: article.workspaceId,
          projectId: article.projectId,
          title: article.title,
          excerpt: article.excerpt,
          boardId: article.boardId,
          publicShareId: article.publicShareId,
          publishedAt: article.publishedAt,
          ...(options.includeReferences && {
            embeddedBoardIds: Array.from(
              new Set([...(article.boardId ? [article.boardId] : []), ...extractEmbeddedBoardIds(article.content)]),
            ),
          }),
          createdAt: article.createdAt,
          updatedAt: article.updatedAt,
        })),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list articles' }, 500);
    }
  });

  router.get('/articles/:articleId', async (context) => {
    try {
      const authHeader = context.req.header('authorization');
      const shareToken = readShareToken(context);
      const requestedOwnerId = readRequestedOwnerId(context);
      const boardIdHint = readBoardIdHint(context);

      if (!authHeader?.trim() && !shareToken) {
        return context.json({ error: 'Unauthorized' }, 401);
      }

      let scope: AuthScope | null = null;
      if (authHeader?.trim()) {
        const auth = await authenticate(authHeader);
        if (!auth.ok) return context.json({ error: auth.error }, auth.status);
        scope = auth.scope;
      }

      const articleId = normalizeArticleId(context.req.param('articleId'));
      let targetOwnerId = scope?.dataOwnerId ?? '';
      let resolvedViaBoard = false;

      if (boardIdHint || shareToken || (requestedOwnerId && requestedOwnerId !== scope?.dataOwnerId)) {
        const boardAccess = await accessService.resolveArticleBoardAccess({
          articleId,
          boardId: boardIdHint,
          actor: scope,
          requestedOwnerId,
          shareToken,
        });
        if (!boardAccess) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        if (!boardAccess.ok) {
          return context.json({ error: boardAccess.error, code: boardAccess.code }, boardAccess.status);
        }
        targetOwnerId = boardAccess.boardOwnerId;
        resolvedViaBoard = true;
      }

      if (!targetOwnerId) {
        return context.json({ error: 'Unauthorized' }, 401);
      }

      const article = await loadArticle(targetOwnerId, articleId);
      if (!article) {
        return context.json({ error: 'No saved article' }, 404);
      }

      // Even when `?boardId=` was omitted, if the article belongs to a board, enforce board access
      // so revoked/downgraded users cannot bypass per-board access control.
      if (!resolvedViaBoard && article.boardId) {
        const boardAccess = await accessService.resolveBoardAccess({
          boardId: article.boardId,
          actor: scope,
          requestedOwnerId: targetOwnerId,
        });
        if (!boardAccess.ok && boardAccess.code !== 'board_not_found') {
          return context.json({ error: boardAccess.error, code: boardAccess.code }, boardAccess.status);
        }
      }

      return context.json({ article, boardOwnerId: targetOwnerId });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load article' }, 500);
    }
  });

  router.put('/articles/:articleId', async (context) => {
    try {
      const body = (await context.req.json()) as {
        article?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
      if (!isArticleInput(body.article)) {
        return context.json({ error: 'Invalid article' }, 400);
      }

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget ? body.article.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      if (auth.scope.authType === 'api_token' && auth.scope.apiTokenAllowDirectWrite === false) {
        return context.json(
          { error: 'Direct write is disabled for this API token', code: 'direct_write_disabled' },
          403,
        );
      }

      const articleId = normalizeArticleId(context.req.param('articleId'));
      const explicitBoardIdHint = readBoardIdHint(context, body, body.article.boardId);

      // Load existing article first so omitting `?boardId=` cannot bypass a per-board `viewer` downgrade!
      const lookupOwnerId = requestedOwnerId ?? auth.scope.dataOwnerId;
      const existingArticle = lookupOwnerId ? await loadArticle(lookupOwnerId, articleId) : null;
      const boardIdHint = explicitBoardIdHint ?? (existingArticle?.boardId ? normalizeBoardId(existingArticle.boardId) : undefined);

      let targetOwnerId = auth.scope.dataOwnerId;
      let targetWorkspaceId = auth.scope.workspaceId;
      let targetProjectId = normalizeProjectId(body.article.projectId);

      if (boardIdHint || shareToken || (requestedOwnerId && requestedOwnerId !== auth.scope.dataOwnerId)) {
        const boardAccess = await accessService.resolveArticleBoardAccess({
          articleId,
          boardId: boardIdHint,
          actor: auth.scope,
          requestedOwnerId,
          shareToken,
        });
        if (!boardAccess) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        if (!boardAccess.ok) {
          return context.json({ error: boardAccess.error, code: boardAccess.code }, boardAccess.status);
        }
        if (!canPerformBoardAction(boardAccess.role, 'edit')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        targetOwnerId = boardAccess.boardOwnerId;
        targetWorkspaceId = boardAccess.workspaceId;
        targetProjectId =
          boardAccess.boardOwnerId === auth.scope.dataOwnerId
            ? targetProjectId
            : boardAccess.projectId;
      } else {
        const defaultMemberRole = auth.scope.orgId
          ? await accessService.repo.findWorkspaceDefaultMemberRole(
              auth.scope.dataOwnerId,
              auth.scope.workspaceId,
            )
          : 'owner';
        if (!canEditBoard(resolveScopeDefaultBoardRole(auth.scope, defaultMemberRole))) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
      }

      const now = new Date();
      const title = body.article.title.trim();
      const excerpt = body.article.excerpt?.trim().slice(0, 240) || '';
      const boardId = body.article.boardId
        ? normalizeBoardId(body.article.boardId)
        : (boardIdHint ?? null);

      await upsertArticle({
        userId: targetOwnerId,
        workspaceId: targetWorkspaceId,
        projectId: targetProjectId,
        articleId,
        title,
        excerpt,
        content: body.article.content,
        html: body.article.html || '',
        boardId,
        updatedAt: now,
      });

      // Keep any live article Y.Doc in memory synchronized with REST PUT without triggering
      // a redundant 3-second re-projection overwrite.
      if (!deps.upsertArticle || deps.roomManager) {
        try {
          await roomManager.applyExternalArticleUpdate(targetOwnerId, articleId, {
            title,
            excerpt,
            content: body.article.content,
            html: body.article.html || '',
            boardId,
            actorUserId: auth.scope.actorUserId,
          });
        } catch (syncErr) {
          logger.warn({ err: syncErr, articleId }, 'Failed to sync REST article save to active collaboration room');
        }
      }

      return context.json({ ok: true, articleId, boardOwnerId: targetOwnerId });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to save article' }, 500);
    }
  });

  router.post('/articles/:articleId/share', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        workspaceId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
      };
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const requestedWorkspaceId =
        !requestedOwnerId && typeof body.workspaceId === 'string' ? body.workspaceId : undefined;
      const auth = await authenticate(context.req.header('authorization'), requestedWorkspaceId);
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const articleId = normalizeArticleId(context.req.param('articleId'));
      const existingArticle = await loadArticle(requestedOwnerId ?? auth.scope.dataOwnerId, articleId);
      const boardIdHint = readBoardIdHint(context, body, existingArticle?.boardId);

      let userId = auth.scope.dataOwnerId;
      let workspaceId = auth.scope.workspaceId;

      if (boardIdHint || (requestedOwnerId && requestedOwnerId !== auth.scope.dataOwnerId)) {
        const boardAccess = await accessService.resolveArticleBoardAccess({
          articleId,
          boardId: boardIdHint,
          actor: auth.scope,
          requestedOwnerId,
        });
        if (!boardAccess) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        if (!boardAccess.ok) {
          return context.json({ error: boardAccess.error, code: boardAccess.code }, boardAccess.status);
        }
        if (!canPerformBoardAction(boardAccess.role, 'manage_sharing')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        userId = boardAccess.boardOwnerId;
        workspaceId = boardAccess.workspaceId;
      } else {
        const defaultMemberRole = auth.scope.orgId
          ? await accessService.repo.findWorkspaceDefaultMemberRole(
              auth.scope.dataOwnerId,
              auth.scope.workspaceId,
            )
          : 'owner';
        if (!canPerformBoardAction(resolveScopeDefaultBoardRole(auth.scope, defaultMemberRole), 'manage_sharing')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
      }

      const [article] = await db
        .select({
          publicShareId: articles.publicShareId,
          publishedAt: articles.publishedAt,
        })
        .from(articles)
        .where(and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.articleId, articleId)))
        .limit(1);

      if (!article) {
        return context.json({ error: 'No saved article' }, 404);
      }

      const now = new Date();
      const publicShareId = article.publicShareId || createPublicShareId();
      await db
        .update(articles)
        .set({
          publicShareId,
          publishedAt: article.publishedAt || now,
          updatedAt: now,
        })
        .where(and(eq(articles.userId, userId), eq(articles.articleId, articleId)));

      return context.json({
        ok: true,
        publicShareId,
        publicPath: buildPublicArticlePath(publicShareId),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to share article' }, 500);
    }
  });

  router.delete('/articles/:articleId', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      if (auth.scope.authType === 'api_token' && auth.scope.apiTokenAllowDirectWrite === false) {
        return context.json(
          { error: 'Direct write is disabled for this API token', code: 'direct_write_disabled' },
          403,
        );
      }

      const articleId = normalizeArticleId(context.req.param('articleId'));
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const existingArticle = await loadArticle(requestedOwnerId ?? auth.scope.dataOwnerId, articleId);
      const boardIdHint = readBoardIdHint(context, undefined, existingArticle?.boardId);

      let targetOwnerId = auth.scope.dataOwnerId;
      if (boardIdHint || shareToken || (requestedOwnerId && requestedOwnerId !== auth.scope.dataOwnerId)) {
        const boardAccess = await accessService.resolveArticleBoardAccess({
          articleId,
          boardId: boardIdHint,
          actor: auth.scope,
          requestedOwnerId,
          shareToken,
        });
        if (!boardAccess) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        if (!boardAccess.ok) {
          return context.json({ error: boardAccess.error, code: boardAccess.code }, boardAccess.status);
        }
        if (!canPerformBoardAction(boardAccess.role, 'delete')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        targetOwnerId = boardAccess.boardOwnerId;
      } else {
        const defaultMemberRole = auth.scope.orgId
          ? await accessService.repo.findWorkspaceDefaultMemberRole(
              auth.scope.dataOwnerId,
              auth.scope.workspaceId,
            )
          : 'owner';
        if (!canPerformBoardAction(resolveScopeDefaultBoardRole(auth.scope, defaultMemberRole), 'edit')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
      }

      await deleteArticle(targetOwnerId, articleId);

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete article' }, 500);
    }
  });

  router.post('/articles/optimize-selection', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const gatewayConfig = deps.aiDeps?.getGatewayConfig?.() ?? getNeonAiGatewayConfig();
      if (!gatewayConfig) {
        return context.json({ error: 'Neon AI Gateway is not configured' }, 400);
      }

      const body = (await context.req.json()) as {
        text?: unknown;
        language?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
      const permissionError = await enforceAiBoardPermission(
        context,
        auth.scope,
        body,
        accessService.resolveBoardAccess,
      );
      if (permissionError) return permissionError;

      const userId = auth.scope.dataOwnerId;
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the input';

      if (!text) {
        return context.json({ error: 'Selected text is required' }, 400);
      }

      if (!isSafeAiInput(text)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      const usageLimitResponse = await enforceAiUsageLimit(context, userId);
      if (usageLimitResponse) return usageLimitResponse;

      const callAiGateway = deps.aiDeps?.callAiGateway ?? fetchAiGatewayChat;
      const response = await callAiGateway(
        context,
        {
          method: 'POST',
          headers: buildNeonAiGatewayHeaders(gatewayConfig.token),
          body: JSON.stringify(
            buildNeonAiChatRequestBody({
              messages: [
                {
                  role: 'system',
                  content: `You improve selected prose inside a long-form article. Rewrite for clarity, structure, flow, and precision. Preserve the original meaning, facts, formatting intent, and language. Use ${language}. Return only the improved replacement text, no markdown fences, no explanation.`,
                },
                {
                  role: 'user',
                  content: text,
                },
              ],
              stream: false,
            }),
          ),
        },
        gatewayConfig.baseUrl,
      );

      if (!response.ok) {
        return respondWithGatewayUpstreamError(context, response, 'Text optimization failed');
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const optimizedText = extractGatewayText(data.choices?.[0]?.message?.content).trim();

      if (!optimizedText) {
        return context.json({ error: 'Text optimization returned no content' }, 502);
      }

      return context.json({ text: optimizedText });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to optimize selected text' }, 500);
    }
  });

  router.post('/articles/generate-document', async (context) => {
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

      if (auth.scope.authType === 'api_token' && !auth.scope.apiTokenAllowDirectWrite) {
        return context.json(
          {
            error: 'API token requires allowDirectWrite for direct workspace creation',
            code: 'direct_write_disabled',
          },
          403,
        );
      }

      const rawBoardId = typeof body.boardId === 'string' ? body.boardId.trim() : '';
      let targetBoardId: string | null = null;
      let targetBoardOwnerId: string | null = null;

      if (rawBoardId) {
        const requestedOwnerId = readRequestedOwnerId(context, body);
        const shareToken = readShareToken(context, body);
        const isApiToken = auth.scope.authType === 'api_token';
        if (isApiToken && requestedOwnerId && requestedOwnerId !== auth.scope.dataOwnerId) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        const normalizedBoardId = normalizeBoardId(rawBoardId);
        const access = await accessService.resolveBoardAccess({
          boardId: normalizedBoardId,
          actor: auth.scope,
          requestedOwnerId: isApiToken ? auth.scope.dataOwnerId : requestedOwnerId,
          shareToken: isApiToken ? undefined : shareToken,
        });
        if (!access.ok) {
          return context.json({ error: access.error, code: access.code }, access.status);
        }
        if (isApiToken && access.boardOwnerId !== auth.scope.dataOwnerId) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        if (!canPerformBoardAction(access.role, 'ai')) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
        targetBoardId = normalizedBoardId;
        targetBoardOwnerId = access.boardOwnerId;
      } else {
        const permissionError = await enforceAiBoardPermission(
          context,
          auth.scope,
          body,
          accessService.resolveBoardAccess,
        );
        if (permissionError) return permissionError;
      }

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
        return enqueueAsyncAiJob({
          context,
          scope: auth.scope,
          body,
          taskType: 'article-generate-document',
          payload: {
            ownerId: userId,
            userId: auth.scope.actorUserId,
            workspaceId,
            projectId,
            boardId: targetBoardId,
            boardOwnerId: targetBoardOwnerId,
            ...(typeof body.language === 'string' ? { language: body.language } : {}),
            prompt,
            agentId: agentId ?? null,
          },
          boardId: targetBoardId,
          boardOwnerId: targetBoardOwnerId,
          workspaceId,
          projectId,
          totalSteps: 3,
          inputSummary: prompt.slice(0, 200),
          stepArtifacts: {
            agentId: agentId ?? null,
            language: typeof body.language === 'string' ? body.language : null,
          },
          aiJobService: deps.aiJobService ?? deps.aiDeps?.aiJobService,
          jobDispatcher: deps.jobDispatcher ?? deps.aiDeps?.jobDispatcher,
        });
      }

      const resolveAgent = deps.aiDeps?.resolveGenerationAgent ?? resolveGenerationAgent;
      const generationAgent = await resolveAgent(userId, agentId, workspaceId, projectId);
      const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the user request';

      const usageLimitResponse = await enforceAiUsageLimit(context, userId);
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
                  content: `${getGenerationInstruction(generationAgent, 'article')} Use ${language}. Return only valid JSON, no markdown fences, no commentary. Schema: {"title":"short title","excerpt":"one sentence summary","content":"Markdown article content"}.`,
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
        return respondWithGatewayUpstreamError(context, response, 'Article generation failed');
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const generated = JSON.parse(extractJsonObject(extractGatewayText(data.choices?.[0]?.message?.content))) as { title?: unknown; excerpt?: unknown; content?: unknown };
      const title = typeof generated.title === 'string' && generated.title.trim() ? generated.title.trim().slice(0, 120) : 'Generated article';
      const content = typeof generated.content === 'string' && generated.content.trim() ? generated.content.trim() : prompt;
      const excerpt = typeof generated.excerpt === 'string' && generated.excerpt.trim() ? generated.excerpt.trim().slice(0, 180) : makeExcerpt(content);
      const articleId = normalizeArticleId(`generated-${randomUUID()}`);
      const now = new Date();

      await db.insert(articles).values({
        userId,
        workspaceId,
        projectId,
        articleId,
        title,
        excerpt,
        content: textToArticleContent(content),
        html: articleContentToHtml(content),
        boardId: null,
        updatedAt: now,
      });

      return context.json({
        article: {
          articleId,
          title,
          excerpt,
          createdAt: now,
          updatedAt: now,
        },
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to generate article' }, 500);
    }
  });

  router.post('/articles/generate-content', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const gatewayConfig = deps.aiDeps?.getGatewayConfig?.() ?? getNeonAiGatewayConfig();
      if (!gatewayConfig) {
        return context.json({ error: 'Neon AI Gateway is not configured' }, 400);
      }

      const body = (await context.req.json()) as {
        instruction?: unknown;
        context?: unknown;
        language?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
      const permissionError = await enforceAiBoardPermission(
        context,
        auth.scope,
        body,
        accessService.resolveBoardAccess,
      );
      if (permissionError) return permissionError;

      const userId = auth.scope.dataOwnerId;
      const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
      const articleContext = typeof body.context === 'string' ? body.context.trim().slice(0, 3000) : '';
      const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the surrounding article';

      if (!instruction) {
        return context.json({ error: 'Instruction is required' }, 400);
      }

      if (!isSafeAiInput(instruction) || !isSafeAiInput(articleContext)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      const usageLimitResponse = await enforceAiUsageLimit(context, userId);
      if (usageLimitResponse) return usageLimitResponse;

      const callAiGateway = deps.aiDeps?.callAiGateway ?? fetchAiGatewayChat;
      const response = await callAiGateway(
        context,
        {
          method: 'POST',
          headers: buildNeonAiGatewayHeaders(gatewayConfig.token),
          body: JSON.stringify(
            buildNeonAiChatRequestBody({
              messages: [
                {
                  role: 'system',
                  content: `You write content inside a modern long-form document editor. Follow the user's instruction and use ${language}. Return raw Markdown only. Do not return JSON. Do not use keys such as "text", "title", or "content". Do not wrap the response in quotes. Do not add explanations. Use Markdown structure when helpful: #/##/### headings, bullet or numbered lists, blockquotes, Markdown tables, code fences, and horizontal rules. Do not wrap the whole response in a markdown fence unless the requested content itself is code.`,
                },
                {
                  role: 'user',
                  content: articleContext ? `Article context:\n${articleContext}\n\nInstruction:\n${instruction}` : instruction,
                },
              ],
              stream: true,
            }),
          ),
        },
        gatewayConfig.baseUrl,
      );

      if (!response.ok) {
        return respondWithGatewayUpstreamError(context, response, 'Content generation failed');
      }

      if (!response.body) {
        return context.json({ error: 'Content generation returned no stream' }, 502);
      }

      return new Response(createAiGatewayTextStream(response.body), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        },
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to generate article content' }, 500);
    }
  });

  const mergedAiDeps: CanvasAiDeps = {
    authenticate,
    resolveAccess: accessService.resolveBoardAccess,
    aiJobService: deps.aiJobService,
    jobDispatcher: deps.jobDispatcher,
    ...deps.aiDeps,
  };
  router.post('/articles/ai-selection-to-diagram', createAiSelectionToDiagramHandler(mergedAiDeps));

  return router;
}

export const articlesRoutes = createArticlesRoutes();
