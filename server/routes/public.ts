import * as Sentry from '@sentry/bun';
import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { db } from '../db/client';
import { articles, boards } from '../db/schema';
import { canReadSharedArticle, isBoardShareId, isBoardShared } from '../publicBoards';
import { logger } from '../logger';
import { normalizeArticleId } from '../lib/validation';

export const publicRoutes = new Hono();

publicRoutes.get('/public-articles/:shareId', async (context) => {
  try {
    const shareId = context.req.param('shareId').trim();
    if (!/^article_[a-f0-9]{32}$/.test(shareId)) {
      return context.json({ error: 'No public article' }, 404);
    }

    const [article] = await db
      .select({
        articleId: articles.articleId,
        title: articles.title,
        excerpt: articles.excerpt,
        content: articles.content,
        html: articles.html,
        publicShareId: articles.publicShareId,
        publishedAt: articles.publishedAt,
        createdAt: articles.createdAt,
        updatedAt: articles.updatedAt,
      })
      .from(articles)
      .where(eq(articles.publicShareId, shareId))
      .limit(1);

    if (!article || !article.publishedAt) {
      return context.json({ error: 'No public article' }, 404);
    }

    return context.json({ article });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public article' }, 500);
  }
});

const publicNotFound = (context: Context) => context.json({ error: 'Not found' }, 404);

async function loadSharedBoard(shareId: string) {
  if (!isBoardShareId(shareId)) return null;
  const [board] = await db
    .select({
      userId: boards.userId,
      boardId: boards.boardId,
      name: boards.name,
      snapshot: boards.snapshot,
      updatedAt: boards.updatedAt,
      publicShareId: boards.publicShareId,
      sharedAt: boards.sharedAt,
      shareIncludesArticles: boards.shareIncludesArticles,
      allowPublicComments: boards.allowPublicComments,
    })
    .from(boards)
    .where(eq(boards.publicShareId, shareId))
    .limit(1);
  return board && isBoardShared(board) ? board : null;
}

publicRoutes.get('/public-boards/:shareId', async (context) => {
  try {
    const board = await loadSharedBoard(context.req.param('shareId').trim());
    if (!board) return publicNotFound(context);

    return context.json({
      board: {
        name: board.name,
        snapshot: board.snapshot,
        updatedAt: board.updatedAt.toISOString(),
        shareIncludesArticles: board.shareIncludesArticles,
        allowPublicComments: Boolean(board.allowPublicComments),
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public board' }, 500);
  }
});

publicRoutes.get('/public-boards/:shareId/articles/:articleId', async (context) => {
  try {
    const board = await loadSharedBoard(context.req.param('shareId').trim());
    const articleId = normalizeArticleId(context.req.param('articleId'));
    if (!board || !canReadSharedArticle(board, articleId)) return publicNotFound(context);

    const [article] = await db
      .select({ title: articles.title, html: articles.html, updatedAt: articles.updatedAt })
      .from(articles)
      .where(and(eq(articles.userId, board.userId), eq(articles.articleId, articleId)))
      .limit(1);
    if (!article) return publicNotFound(context);

    return context.json({ article: { title: article.title, html: article.html, updatedAt: article.updatedAt.toISOString() } });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public article' }, 500);
  }
});

// Article meta endpoint for Cloudflare Pages OG injection
publicRoutes.get('/public/articles/:shareId/meta', async (context) => {
  try {
    const shareId = context.req.param('shareId');
    const article = await db.query.articles.findFirst({
      where: eq(articles.publicShareId, decodeURIComponent(shareId)),
      columns: { title: true, excerpt: true },
    });
    if (article) {
      return context.json({ title: article.title, excerpt: article.excerpt });
    }
  } catch {
    // fall through
  }
  return context.json({ error: 'Not found' }, 404);
});

// Board meta endpoint for Cloudflare Pages OG injection
publicRoutes.get('/public/boards/:shareId/meta', async (context) => {
  try {
    const board = await loadSharedBoard(decodeURIComponent(context.req.param('shareId')));
    if (board) return context.json({ title: board.name });
  } catch {
    // fall through
  }
  return context.json({ error: 'Not found' }, 404);
});
