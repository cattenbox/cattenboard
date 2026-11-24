import * as Sentry from '@sentry/bun';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client';
import { boards } from '../db/schema';
import { applyShareReset, applyShareToggle, serializeBoardShare, type BoardShareState } from '../publicBoards';
import { isSafeAiInput } from '../aiSafety';
import { moderatePrompt } from '../creem';
import { logger } from '../logger';
import { parseBaseRevision } from '../boardSave';
import { saveBoardSnapshot } from '../lib/services';
import { isBoardSnapshot, normalizeBoardId, normalizeProjectId, ensureDefaultProject } from '../lib/validation';
import { normalizeReferencedArticleIds, referencedArticleIdsExpression } from '../boardArticleRefs';
import { getAuthScope, getUserId } from '../lib/auth';
import { normalizeGeneratedDiagramContent } from '../lib/diagram';
import { readRequestedAgentId, resolveGenerationAgent, getGenerationInstruction } from '../lib/generationAgents';
import { readMessageContent, extractJsonObject } from '../lib/openRouter';
import { enforceAiUsageLimit, fetchOpenRouter } from '../lib/aiUsage';

export const boardsRoutes = new Hono();

boardsRoutes.get('/boards', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(context.req.query('projectId'));
    await ensureDefaultProject(userId, workspaceId);
    const savedBoards = await db
      .select({
        boardId: boards.boardId,
        workspaceId: boards.workspaceId,
        projectId: boards.projectId,
        name: boards.name,
        referencedArticleIdsJson: referencedArticleIdsExpression(),
        createdAt: boards.createdAt,
        updatedAt: boards.updatedAt,
      })
      .from(boards)
      .where(and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.projectId, projectId)));

    return context.json({
      boards: savedBoards.map((board) => ({
        boardId: board.boardId,
        workspaceId: board.workspaceId,
        projectId: board.projectId,
        name: board.name,
        referencedArticleIds: normalizeReferencedArticleIds(board.referencedArticleIdsJson),
        createdAt: board.createdAt,
        updatedAt: board.updatedAt,
      })),
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to list boards' }, 500);
  }
});

boardsRoutes.get('/boards/:boardId', async (context) => {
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

    return context.json({
      snapshot: { ...(board.snapshot as object), workspaceId: board.workspaceId, projectId: board.projectId },
      revision: board.revision,
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load board' }, 500);
  }
});

boardsRoutes.put('/boards/:boardId', async (context) => {
  try {
    const body = (await context.req.json()) as { snapshot?: unknown; workspaceId?: unknown; projectId?: unknown; baseRevision?: unknown };
    const snapshot = body.snapshot;
    const boardId = normalizeBoardId(context.req.param('boardId'));

    if (!isBoardSnapshot(snapshot)) {
      return context.json({ error: 'Invalid board snapshot' }, 400);
    }

    const base = parseBaseRevision(body.baseRevision);
    if (!base.ok) {
      return context.json({ error: 'Invalid base revision' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : snapshot.workspaceId);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : snapshot.projectId);

    const result = await saveBoardSnapshot({
      userId,
      workspaceId,
      projectId,
      boardId,
      name: snapshot.name,
      snapshot: { ...snapshot, boardId, workspaceId, projectId },
      baseRevision: base.baseRevision,
    });

    if (!result.ok) {
      return context.json(
        { error: 'board_conflict', revision: result.revision, updatedAt: result.updatedAt.toISOString() },
        409,
      );
    }

    return context.json({ ok: true, revision: result.revision });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to save board' }, 500);
  }
});

boardsRoutes.delete('/boards/:boardId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const boardId = normalizeBoardId(context.req.param('boardId'));
    await db.delete(boards).where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));

    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to delete board' }, 500);
  }
});

async function loadBoardShareState(userId: string, workspaceId: string, boardId: string): Promise<BoardShareState | null> {
  const [board] = await db
    .select({
      publicShareId: boards.publicShareId,
      sharedAt: boards.sharedAt,
      shareIncludesArticles: boards.shareIncludesArticles,
    })
    .from(boards)
    .where(and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.boardId, boardId)))
    .limit(1);
  return board ?? null;
}

async function saveBoardShareState(userId: string, boardId: string, state: BoardShareState) {
  await db
    .update(boards)
    .set({
      publicShareId: state.publicShareId,
      sharedAt: state.sharedAt,
      shareIncludesArticles: state.shareIncludesArticles,
    })
    .where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));
}

boardsRoutes.get('/boards/:boardId/share', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const boardId = normalizeBoardId(context.req.param('boardId'));
    const state = await loadBoardShareState(auth.scope.dataOwnerId, auth.scope.workspaceId, boardId);
    if (!state) return context.json({ error: 'No saved board' }, 404);

    return context.json(serializeBoardShare(state));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load board share' }, 500);
  }
});

boardsRoutes.put('/boards/:boardId/share', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { enabled?: unknown; includeArticles?: unknown; workspaceId?: unknown };
    if (typeof body.enabled !== 'boolean') {
      return context.json({ error: 'enabled must be a boolean' }, 400);
    }
    if (body.includeArticles !== undefined && typeof body.includeArticles !== 'boolean') {
      return context.json({ error: 'includeArticles must be a boolean' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const boardId = normalizeBoardId(context.req.param('boardId'));
    const current = await loadBoardShareState(userId, auth.scope.workspaceId, boardId);
    if (!current) return context.json({ error: 'No saved board' }, 404);

    const next = applyShareToggle(current, { enabled: body.enabled, includeArticles: body.includeArticles }, new Date());
    await saveBoardShareState(userId, boardId, next);

    return context.json(serializeBoardShare(next));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to update board share' }, 500);
  }
});

boardsRoutes.post('/boards/:boardId/share/reset', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { workspaceId?: unknown };
    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const boardId = normalizeBoardId(context.req.param('boardId'));
    const current = await loadBoardShareState(userId, auth.scope.workspaceId, boardId);
    if (!current) return context.json({ error: 'No saved board' }, 404);

    const next = applyShareReset(current);
    await saveBoardShareState(userId, boardId, next);

    return context.json(serializeBoardShare(next));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to reset board share' }, 500);
  }
});

boardsRoutes.post('/boards/generate-content', async (context) => {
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
            content: `${getGenerationInstruction(generationAgent, 'board')} Use ${language}. Return only valid JSON, no markdown fences, no commentary. Generate a visual diagram only, not article cards or long documents. Choose the correct diagram type from the user's request. If the user asks for 时序图, sequence diagram, sequence, interaction flow, login timeline, or API call order, return this exact sequence schema: {"name":"short title","type":"sequence","participants":[{"id":"stable-id","name":"participant name","description":"optional short role","kind":"client|gateway|service|database|cache|queue|external"}],"messages":[{"from":"participant id","to":"participant id","label":"short message/action","type":"request|response|async"}]}. For sequence diagrams create 3 to 7 participants and 6 to 16 ordered messages; messages must be in chronological top-to-bottom order. Otherwise return this flowchart schema: {"name":"short diagram title","type":"flowchart","nodes":[{"id":"stable-id","title":"short node label","description":"short text inside the box","kind":"client|gateway|service|database|cache|queue|external|risk","group":"optional layer/group"}],"edges":[{"from":"source node id","to":"target node id","label":"short flow label"}]}. For flowcharts create 5 to 10 visual nodes and 5 to 14 meaningful edges. Keep all text concise so it fits inside shapes.`,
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
      return context.json({ error: 'Board generation failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = readMessageContent(data.choices?.[0]?.message?.content);
    const generatedBoard = normalizeGeneratedDiagramContent(JSON.parse(extractJsonObject(content)));

    if (!generatedBoard) {
      return context.json({ error: 'Board generation returned invalid content' }, 502);
    }

    return context.json({
      board: {
        name: generatedBoard.name,
        agent: generationAgent.agentId,
        agentId: generationAgent.agentId,
        agentName: generationAgent.name,
        agentLayout: generationAgent.layout,
        diagram: {
          type: generatedBoard.type,
          nodes: generatedBoard.nodes,
          edges: generatedBoard.edges,
          participants: generatedBoard.participants,
          messages: generatedBoard.messages,
        },
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to generate board content' }, 500);
  }
});
