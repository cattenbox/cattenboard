import 'dotenv/config';
import { verifyToken } from '@clerk/backend';
import { serve } from '@hono/node-server';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { db } from './db/client';
import { boards } from './db/schema';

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
    allowMethods: ['GET', 'PUT', 'OPTIONS'],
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
        createdAt: boards.createdAt,
        updatedAt: boards.updatedAt,
      })
      .from(boards)
      .where(eq(boards.userId, userId));

    return context.json({
      boards: savedBoards,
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

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Whiteboard API listening on http://localhost:${info.port}`);
  },
);
