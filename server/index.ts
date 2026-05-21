import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { verifyToken } from '@clerk/backend';
import { serve } from '@hono/node-server';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { db } from './db/client';
import { articles, assets, boards } from './db/schema';

const app = new Hono();
const port = Number(process.env.SERVER_PORT ?? 8787);

type BoardSnapshot = {
  version: 1;
  boardId?: string;
  name: string;
  savedAt: string;
  language: 'en' | 'zh';
  shapes: unknown[];
  viewport: {
    scale: number;
    position: {
      x: number;
      y: number;
    };
  };
};

type AssetKind = 'image' | 'video';

type AssetInput = {
  assetId?: string;
  kind: AssetKind;
  name: string;
  mimeType: string;
  dataUrl: string;
  prompt?: string;
};

type ArticleInput = {
  articleId?: string;
  title: string;
  excerpt?: string;
  content: unknown;
  html?: string;
  boardId?: string;
};

function isBoardSnapshot(value: unknown): value is BoardSnapshot {
  if (!value || typeof value !== 'object') return false;

  const snapshot = value as Partial<BoardSnapshot>;
  return (
    snapshot.version === 1 &&
    typeof snapshot.name === 'string' &&
    Array.isArray(snapshot.shapes) &&
    typeof snapshot.viewport?.scale === 'number' &&
    typeof snapshot.viewport.position?.x === 'number' &&
    typeof snapshot.viewport.position?.y === 'number'
  );
}

function normalizeBoardId(boardId: string) {
  return boardId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'default';
}

function normalizeAssetId(assetId: string) {
  return assetId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `asset-${Date.now()}`;
}

function normalizeArticleId(articleId: string) {
  return articleId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `article-${Date.now()}`;
}

function isAssetInput(value: unknown): value is AssetInput {
  if (!value || typeof value !== 'object') return false;

  const asset = value as Partial<AssetInput>;
  const expectedPrefix = asset.kind === 'image' ? 'data:image/' : asset.kind === 'video' ? 'data:video/' : undefined;

  return (
    (asset.kind === 'image' || asset.kind === 'video') &&
    typeof asset.name === 'string' &&
    asset.name.trim().length > 0 &&
    typeof asset.mimeType === 'string' &&
    typeof asset.dataUrl === 'string' &&
    Boolean(expectedPrefix && asset.dataUrl.startsWith(expectedPrefix))
  );
}

function isArticleInput(value: unknown): value is ArticleInput {
  if (!value || typeof value !== 'object') return false;

  const article = value as Partial<ArticleInput>;
  return typeof article.title === 'string' && article.title.trim().length > 0 && article.content !== undefined;
}

function extractReferencedArticleIds(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== 'object') return [];

  const shapes = (snapshot as { shapes?: unknown }).shapes;
  if (!Array.isArray(shapes)) return [];

  return Array.from(
    new Set(
      shapes
        .map((shape) => {
          if (!shape || typeof shape !== 'object') return undefined;
          const candidate = shape as { type?: unknown; articleId?: unknown };
          return candidate.type === 'article' && typeof candidate.articleId === 'string' ? candidate.articleId : undefined;
        })
        .filter((articleId): articleId is string => Boolean(articleId)),
    ),
  );
}

function extractEmbeddedBoardIds(content: unknown): string[] {
  const boardIds = new Set<string>();

  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;

    const item = node as { type?: unknown; attrs?: { boardId?: unknown }; content?: unknown };
    if (item.type === 'boardEmbed' && typeof item.attrs?.boardId === 'string') {
      boardIds.add(item.attrs.boardId);
    }

    if (Array.isArray(item.content)) {
      item.content.forEach(visit);
    }
  };

  visit(content);
  return Array.from(boardIds);
}

function getOpenRouterModalities() {
  const configured = process.env.OPENROUTER_IMAGE_MODALITIES?.split(',')
    .map((modality) => modality.trim())
    .filter(Boolean);

  return configured?.length ? configured : ['image'];
}

function readMessageContent(content: unknown) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';

  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const item = part as { text?: unknown; content?: unknown };
      return typeof item.text === 'string' ? item.text : typeof item.content === 'string' ? item.content : '';
    })
    .join('\n')
    .trim();
}

async function getUserId(authorization?: string) {
  const token = authorization?.replace(/^Bearer\s+/i, '');

  if (!token) {
    return undefined;
  }

  const payload = await verifyToken(token, {
    secretKey: process.env.CLERK_SECRET_KEY,
  });

  return payload.sub;
}

app.use(
  '*',
  cors({
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true,
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  }),
);

app.get('/health', (context) => context.json({ ok: true }));

app.get('/boards', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const savedBoards = await db
      .select({
        boardId: boards.boardId,
        name: boards.name,
        snapshot: boards.snapshot,
        createdAt: boards.createdAt,
        updatedAt: boards.updatedAt,
      })
      .from(boards)
      .where(eq(boards.userId, userId));

    return context.json({
      boards: savedBoards.map((board) => ({
        boardId: board.boardId,
        name: board.name,
        referencedArticleIds: extractReferencedArticleIds(board.snapshot),
        createdAt: board.createdAt,
        updatedAt: board.updatedAt,
      })),
    });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to list boards' }, 500);
  }
});

app.get('/boards/:boardId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const boardId = normalizeBoardId(context.req.param('boardId'));
    const [board] = await db
      .select()
      .from(boards)
      .where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)))
      .limit(1);

    if (!board) {
      return context.json({ error: 'No saved board' }, 404);
    }

    return context.json({ snapshot: board.snapshot });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to load board' }, 500);
  }
});

app.put('/boards/:boardId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const body = (await context.req.json()) as { snapshot?: unknown };
    const snapshot = body.snapshot;
    const boardId = normalizeBoardId(context.req.param('boardId'));

    if (!isBoardSnapshot(snapshot)) {
      return context.json({ error: 'Invalid board snapshot' }, 400);
    }

    await db
      .insert(boards)
      .values({
        userId,
        boardId,
        name: snapshot.name,
        snapshot: { ...snapshot, boardId },
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [boards.userId, boards.boardId],
        set: {
          name: snapshot.name,
          snapshot: { ...snapshot, boardId },
          updatedAt: new Date(),
        },
      });

    return context.json({ ok: true });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to save board' }, 500);
  }
});

app.delete('/boards/:boardId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const boardId = normalizeBoardId(context.req.param('boardId'));
    await db.delete(boards).where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));

    return context.json({ ok: true });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to delete board' }, 500);
  }
});

app.get('/articles', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const savedArticles = await db
      .select({
        articleId: articles.articleId,
        title: articles.title,
        excerpt: articles.excerpt,
        boardId: articles.boardId,
        content: articles.content,
        createdAt: articles.createdAt,
        updatedAt: articles.updatedAt,
      })
      .from(articles)
      .where(eq(articles.userId, userId))
      .orderBy(desc(articles.updatedAt));

    return context.json({
      articles: savedArticles.map((article) => ({
        articleId: article.articleId,
        title: article.title,
        excerpt: article.excerpt,
        boardId: article.boardId,
        embeddedBoardIds: Array.from(new Set([...(article.boardId ? [article.boardId] : []), ...extractEmbeddedBoardIds(article.content)])),
        createdAt: article.createdAt,
        updatedAt: article.updatedAt,
      })),
    });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to list articles' }, 500);
  }
});

app.get('/articles/:articleId', async (context) => {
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
    console.error(error);
    return context.json({ error: 'Failed to load article' }, 500);
  }
});

app.put('/articles/:articleId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const body = (await context.req.json()) as { article?: unknown };
    if (!isArticleInput(body.article)) {
      return context.json({ error: 'Invalid article' }, 400);
    }

    const now = new Date();
    const articleId = normalizeArticleId(context.req.param('articleId'));
    const title = body.article.title.trim();
    const excerpt = body.article.excerpt?.trim().slice(0, 240) || '';
    const boardId = body.article.boardId ? normalizeBoardId(body.article.boardId) : null;

    await db
      .insert(articles)
      .values({
        userId,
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
          excerpt,
          content: body.article.content,
          html: body.article.html || '',
          boardId,
          updatedAt: now,
        },
      });

    return context.json({ ok: true, articleId });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to save article' }, 500);
  }
});

app.delete('/articles/:articleId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const articleId = normalizeArticleId(context.req.param('articleId'));
    await db.delete(articles).where(and(eq(articles.userId, userId), eq(articles.articleId, articleId)));

    return context.json({ ok: true });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to delete article' }, 500);
  }
});

app.post('/articles/optimize-selection', async (context) => {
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

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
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
      console.error(message);
      return context.json({ error: 'Text optimization failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const optimizedText = readMessageContent(data.choices?.[0]?.message?.content);

    if (!optimizedText) {
      return context.json({ error: 'Text optimization returned no content' }, 502);
    }

    return context.json({ text: optimizedText });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to optimize selected text' }, 500);
  }
});

app.post('/articles/generate-content', async (context) => {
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

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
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
            content: `You write content inside a modern long-form document editor. Follow the user's instruction, use ${language}, and return only Markdown content with no explanation. Use Markdown structure when helpful: #/##/### headings, bullet or numbered lists, blockquotes, code fences, and horizontal rules. Do not wrap the whole response in a markdown fence unless the requested content itself is code.`,
          },
          {
            role: 'user',
            content: articleContext ? `Article context:\n${articleContext}\n\nInstruction:\n${instruction}` : instruction,
          },
        ],
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      console.error(message);
      return context.json({ error: 'Content generation failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const generatedText = readMessageContent(data.choices?.[0]?.message?.content);

    if (!generatedText) {
      return context.json({ error: 'Content generation returned no content' }, 502);
    }

    return context.json({ text: generatedText });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to generate article content' }, 500);
  }
});

app.get('/assets', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const savedAssets = await db
      .select({
        assetId: assets.assetId,
        kind: assets.kind,
        name: assets.name,
        mimeType: assets.mimeType,
        dataUrl: assets.dataUrl,
        prompt: assets.prompt,
        createdAt: assets.createdAt,
        updatedAt: assets.updatedAt,
      })
      .from(assets)
      .where(eq(assets.userId, userId))
      .orderBy(desc(assets.updatedAt));

    return context.json({ assets: savedAssets });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to list assets' }, 500);
  }
});

app.post('/assets', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const body = (await context.req.json()) as { asset?: unknown };
    if (!isAssetInput(body.asset)) {
      return context.json({ error: 'Invalid asset' }, 400);
    }

    const now = new Date();
    const assetId = normalizeAssetId(body.asset.assetId || `asset-${randomUUID()}`);

    await db
      .insert(assets)
      .values({
        userId,
        assetId,
        kind: body.asset.kind,
        name: body.asset.name.trim(),
        mimeType: body.asset.mimeType,
        dataUrl: body.asset.dataUrl,
        prompt: body.asset.prompt?.trim() || null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [assets.userId, assets.assetId],
        set: {
          kind: body.asset.kind,
          name: body.asset.name.trim(),
          mimeType: body.asset.mimeType,
          dataUrl: body.asset.dataUrl,
          prompt: body.asset.prompt?.trim() || null,
          updatedAt: now,
        },
      });

    return context.json({ ok: true, assetId });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to save asset' }, 500);
  }
});

app.delete('/assets/:assetId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const assetId = normalizeAssetId(context.req.param('assetId'));
    await db.delete(assets).where(and(eq(assets.userId, userId), eq(assets.assetId, assetId)));

    return context.json({ ok: true });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to delete asset' }, 500);
  }
});

app.post('/assets/optimize-prompt', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { prompt?: unknown };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

    if (!prompt) {
      return context.json({ error: 'Prompt is required' }, 400);
    }

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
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
            content:
              'Rewrite the user prompt into a concise, vivid image generation prompt. Preserve the original intent. Return only the improved prompt, no markdown, no explanation.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      console.error(message);
      return context.json({ error: 'Prompt optimization failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const optimizedPrompt = readMessageContent(data.choices?.[0]?.message?.content);

    if (!optimizedPrompt) {
      return context.json({ error: 'Prompt optimization returned no prompt' }, 502);
    }

    return context.json({ prompt: optimizedPrompt });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to optimize prompt' }, 500);
  }
});

app.post('/assets/generate-image', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { prompt?: unknown; size?: unknown };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const aspectRatio = body.size === '1024x1536' ? '2:3' : body.size === '1536x1024' ? '3:2' : '1:1';

    if (!prompt) {
      return context.json({ error: 'Prompt is required' }, 400);
    }

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_IMAGE_MODEL || 'google/gemini-2.5-flash-image',
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
        modalities: getOpenRouterModalities(),
        image_config: {
          aspect_ratio: aspectRatio,
        },
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      console.error(message);
      return context.json({ error: 'Image generation failed' }, 502);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          images?: Array<{
            image_url?: {
              url?: string;
            };
            imageUrl?: {
              url?: string;
            };
          }>;
        };
      }>;
    };
    const dataUrl = data.choices?.[0]?.message?.images?.[0]?.image_url?.url || data.choices?.[0]?.message?.images?.[0]?.imageUrl?.url;

    if (!dataUrl?.startsWith('data:image/')) {
      return context.json({ error: 'Image generation returned no image' }, 502);
    }

    const now = new Date();
    const assetId = normalizeAssetId(`generated-${randomUUID()}`);
    const name = prompt.slice(0, 60) || 'Generated image';
    const mimeType = dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/png';

    await db.insert(assets).values({
      userId,
      assetId,
      kind: 'image',
      name,
      mimeType,
      dataUrl,
      prompt,
      updatedAt: now,
    });

    return context.json({
      asset: {
        assetId,
        kind: 'image',
        name,
        mimeType,
        dataUrl,
        prompt,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    });
  } catch (error) {
    console.error(error);
    return context.json({ error: 'Failed to generate image' }, 500);
  }
});

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Whiteboard API listening on http://localhost:${info.port}`);
  },
);
