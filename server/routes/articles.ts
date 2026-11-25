import * as Sentry from '@sentry/bun';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client';
import { articles } from '../db/schema';
import { createOpenRouterTextStream } from '../openRouterStream';
import { buildPublicArticlePath, createPublicShareId } from '../publicArticles';
import { isSafeAiInput } from '../aiSafety';
import { moderatePrompt } from '../creem';
import { logger } from '../logger';
import { normalizeBoardId, normalizeArticleId, normalizeProjectId, ensureDefaultProject, isArticleInput, extractEmbeddedBoardIds, makeExcerpt } from '../lib/validation';
import { getAuthScope, getUserId } from '../lib/auth';
import { createAiSelectionToDiagramHandler } from '../lib/canvasAi';
import { readRequestedAgentId, resolveGenerationAgent, getGenerationInstruction } from '../lib/generationAgents';
import { textToArticleContent, articleContentToHtml } from '../lib/articleContent';
import { readMessageContent, extractJsonObject } from '../lib/openRouter';
import { enforceAiUsageLimit, fetchOpenRouter } from '../lib/aiUsage';

export const articlesRoutes = new Hono();

articlesRoutes.get('/articles', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(context.req.query('projectId'));
    await ensureDefaultProject(userId, workspaceId);
    const savedArticles = await db
      .select({
        articleId: articles.articleId,
        workspaceId: articles.workspaceId,
        projectId: articles.projectId,
        title: articles.title,
        excerpt: articles.excerpt,
        boardId: articles.boardId,
        publicShareId: articles.publicShareId,
        publishedAt: articles.publishedAt,
        content: articles.content,
        createdAt: articles.createdAt,
        updatedAt: articles.updatedAt,
      })
      .from(articles)
      .where(and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.projectId, projectId)))
      .orderBy(desc(articles.updatedAt));

    return context.json({
      articles: savedArticles.map((article) => ({
        articleId: article.articleId,
        workspaceId: article.workspaceId,
        projectId: article.projectId,
        title: article.title,
        excerpt: article.excerpt,
        boardId: article.boardId,
        publicShareId: article.publicShareId,
        publishedAt: article.publishedAt,
        embeddedBoardIds: Array.from(new Set([...(article.boardId ? [article.boardId] : []), ...extractEmbeddedBoardIds(article.content)])),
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

articlesRoutes.get('/articles/:articleId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const articleId = normalizeArticleId(context.req.param('articleId'));
    const [article] = await db
      .select()
      .from(articles)
      .where(and(eq(articles.userId, userId), eq(articles.articleId, articleId)))
      .limit(1);

    if (!article) {
      return context.json({ error: 'No saved article' }, 404);
    }

    return context.json({ article });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load article' }, 500);
  }
});

articlesRoutes.put('/articles/:articleId', async (context) => {
  try {
    const body = (await context.req.json()) as { article?: unknown };
    if (!isArticleInput(body.article)) {
      return context.json({ error: 'Invalid article' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), body.article.workspaceId);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const now = new Date();
    const userId = auth.scope.dataOwnerId;
    const articleId = normalizeArticleId(context.req.param('articleId'));
    const title = body.article.title.trim();
    const excerpt = body.article.excerpt?.trim().slice(0, 240) || '';
    const boardId = body.article.boardId ? normalizeBoardId(body.article.boardId) : null;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(body.article.projectId);

    await db
      .insert(articles)
      .values({
        userId,
        workspaceId,
        projectId,
        articleId,
        title,
        excerpt,
        content: body.article.content,
        html: body.article.html || '',
        boardId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [articles.userId, articles.articleId],
        set: {
          title,
          workspaceId,
          projectId,
          excerpt,
          content: body.article.content,
          html: body.article.html || '',
          boardId,
          updatedAt: now,
        },
      });

    return context.json({ ok: true, articleId });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to save article' }, 500);
  }
});

articlesRoutes.post('/articles/:articleId/share', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { workspaceId?: unknown };
    const requestedWorkspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : undefined;
    const auth = await getAuthScope(context.req.header('authorization'), requestedWorkspaceId);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const articleId = normalizeArticleId(context.req.param('articleId'));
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

articlesRoutes.delete('/articles/:articleId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const articleId = normalizeArticleId(context.req.param('articleId'));
    await db.delete(articles).where(and(eq(articles.userId, userId), eq(articles.articleId, articleId)));

    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to delete article' }, 500);
  }
});

articlesRoutes.post('/articles/optimize-selection', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { text?: unknown; language?: unknown };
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

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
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
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Text optimization failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const optimizedText = readMessageContent(data.choices?.[0]?.message?.content);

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

articlesRoutes.post('/articles/generate-document', async (context) => {
  try {
    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { prompt?: unknown; language?: unknown; agent?: unknown; agentId?: unknown; workspaceId?: unknown; projectId?: unknown };
    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : undefined);
    const agentId = readRequestedAgentId(body);
    const generationAgent = await resolveGenerationAgent(userId, agentId, workspaceId, projectId);
    const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the user request';

    if (!prompt) {
      return context.json({ error: 'Prompt is required' }, 400);
    }

    if (!isSafeAiInput(prompt)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    if ((await moderatePrompt(prompt)) !== 'allow') {
      return context.json({ error: 'prompt_rejected' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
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
        response_format: { type: 'json_object' },
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Article generation failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const generated = JSON.parse(extractJsonObject(readMessageContent(data.choices?.[0]?.message?.content))) as { title?: unknown; excerpt?: unknown; content?: unknown };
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

articlesRoutes.post('/articles/generate-content', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { instruction?: unknown; context?: unknown; language?: unknown };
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

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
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
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Content generation failed' }, 502);
    }

    if (!response.body) {
      return context.json({ error: 'Content generation returned no stream' }, 502);
    }

    return new Response(createOpenRouterTextStream(response.body), {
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

articlesRoutes.post('/articles/ai-selection-to-diagram', createAiSelectionToDiagramHandler());
