import * as Sentry from '@sentry/bun';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { canEditBoard, type BoardRole } from '../../shared/collaboration';
import { defaultBoardAccessService } from '../boardAccess';
import { db } from '../db/client';
import { agents } from '../db/schema';
import { createOpenRouterTextStream } from '../openRouterStream';
import { isSafeAiInput } from '../aiSafety';
import { moderatePrompt } from '../creem';
import { logger } from '../logger';
import { normalizeAgentId, normalizeProjectId, ensureDefaultProject, isAgentInput, makeExcerpt } from '../lib/validation';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import { readMessageContent, extractJsonObject } from '../lib/openRouter';
import { enforceAiUsageLimit, fetchOpenRouter } from '../lib/aiUsage';

export type AgentsRoutesDeps = {
  authenticate?: typeof getAuthScope;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
};

export function createAgentsRoutes(deps: AgentsRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const findDefaultRole =
    deps.findWorkspaceDefaultMemberRole ??
    defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole;
  const router = new Hono();

  const requireWorkspaceEditor = async (
    authHeader?: string,
    requestedWorkspaceId?: string,
    options: { requireDirectWrite?: boolean } = {},
  ): Promise<{ ok: true; scope: AuthScope } | { ok: false; status: 401 | 403 | 503; error: string; code?: string }> => {
    const auth = await authenticate(authHeader, requestedWorkspaceId);
    if (!auth.ok) return auth;
    const defaultRole = auth.scope.orgId
      ? await findDefaultRole(auth.scope.dataOwnerId, auth.scope.workspaceId)
      : ('owner' as BoardRole);
    const effectiveRole = resolveScopeDefaultBoardRole(auth.scope, defaultRole);
    if (!canEditBoard(effectiveRole)) {
      return { ok: false, status: 403, error: 'Forbidden', code: 'forbidden' };
    }
    if (
      options.requireDirectWrite &&
      auth.scope.authType === 'api_token' &&
      auth.scope.apiTokenAllowDirectWrite === false
    ) {
      return {
        ok: false,
        status: 403,
        error: 'Direct write is disabled for this API token',
        code: 'direct_write_disabled',
      };
    }
    return { ok: true, scope: auth.scope };
  };

  router.get('/agents', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const userId = auth.scope.dataOwnerId;
      const workspaceId = auth.scope.workspaceId;
      const projectId = normalizeProjectId(context.req.query('projectId'));
      await ensureDefaultProject(userId, workspaceId);
      const savedAgents = await db
        .select({
          agentId: agents.agentId,
          workspaceId: agents.workspaceId,
          projectId: agents.projectId,
          name: agents.name,
          description: agents.description,
          createdAt: agents.createdAt,
          updatedAt: agents.updatedAt,
        })
        .from(agents)
        .where(and(eq(agents.userId, userId), eq(agents.workspaceId, workspaceId), eq(agents.projectId, projectId)))
        .orderBy(desc(agents.updatedAt));

      return context.json({
        agents: savedAgents.map((agent) => ({
          ...agent,
          layout: 'generic',
          builtin: false,
        })),
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list agents' }, 500);
    }
  });

  router.post('/agents/optimize-prompt', async (context) => {
    try {
      const auth = await requireWorkspaceEditor(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
      }
      const userId = auth.scope.dataOwnerId;

      if (!process.env.OPENROUTER_API_KEY) {
        return context.json({ error: 'OpenRouter API key is not configured' }, 400);
      }

      const body = (await context.req.json()) as { name?: unknown; prompt?: unknown; language?: unknown; stream?: unknown };
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 6000) : '';
      const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the input';
      const shouldStream = body.stream === true;

      if (!name && !prompt) {
        return context.json({ error: 'Agent prompt or name is required' }, 400);
      }

      if (!isSafeAiInput(name) || !isSafeAiInput(prompt)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderatePrompt(prompt || name)) !== 'allow') {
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
              content: shouldStream
                ? `You design reusable AI agents for a project workspace. Improve the draft into a complete system prompt that defines role, expertise, process, output format, constraints, refusal/clarification behavior, and quality bar. Use ${language}. Return only the finished system prompt as plain text. Do not return JSON, markdown fences, labels, or commentary.`
                : `You design reusable AI agents for a project workspace. Improve the draft into a strong system prompt that defines role, expertise, process, output format, constraints, refusal/clarification behavior, and quality bar. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Schema: {"name":"short agent name","prompt":"complete system prompt"}.`,
            },
            {
              role: 'user',
              content: `Current name: ${name || '(none)'}\n\nCurrent prompt:\n${prompt || '(draft one from the name)'}`,
            },
          ],
          ...(shouldStream ? {} : { response_format: { type: 'json_object' } }),
          stream: shouldStream,
        }),
      });

      if (!response.ok) {
        const message = await response.text();
        logger.error(message);
        return context.json({ error: 'Agent prompt optimization failed' }, 502);
      }

      if (shouldStream) {
        if (!response.body) {
          return context.json({ error: 'Agent prompt optimization returned no stream' }, 502);
        }

        return new Response(createOpenRouterTextStream(response.body), {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-Accel-Buffering': 'no',
          },
        });
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const optimized = JSON.parse(extractJsonObject(readMessageContent(data.choices?.[0]?.message?.content))) as { name?: unknown; prompt?: unknown };
      const optimizedPrompt = typeof optimized.prompt === 'string' && optimized.prompt.trim() ? optimized.prompt.trim() : prompt;
      const optimizedName = typeof optimized.name === 'string' && optimized.name.trim() ? optimized.name.trim().slice(0, 120) : name || 'Custom agent';

      if (!optimizedPrompt) {
        return context.json({ error: 'Agent prompt optimization returned no prompt' }, 502);
      }

      return context.json({
        agent: {
          name: optimizedName,
          prompt: optimizedPrompt,
        },
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to optimize agent prompt' }, 500);
    }
  });

  router.get('/agents/:agentId', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);
      const userId = auth.scope.dataOwnerId;

      const agentId = normalizeAgentId(context.req.param('agentId'));
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.userId, userId), eq(agents.agentId, agentId)))
        .limit(1);

      if (!agent) return context.json({ error: 'No saved agent' }, 404);

      return context.json({ agent: { ...agent, layout: 'generic', builtin: false } });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load agent' }, 500);
    }
  });

  router.put('/agents/:agentId', async (context) => {
    try {
      const body = (await context.req.json()) as { agent?: unknown };
      if (!isAgentInput(body.agent)) {
        return context.json({ error: 'Invalid agent' }, 400);
      }

      const auth = await requireWorkspaceEditor(
        context.req.header('authorization'),
        body.agent.workspaceId,
        { requireDirectWrite: true },
      );
      if (!auth.ok) {
        return context.json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
      }

      const now = new Date();
      const userId = auth.scope.dataOwnerId;
      const agentId = normalizeAgentId(context.req.param('agentId'));
      const workspaceId = auth.scope.workspaceId;
      const projectId = normalizeProjectId(body.agent.projectId);
      const name = body.agent.name.trim().slice(0, 120);
      const prompt = body.agent.prompt.trim();
      const description = body.agent.description?.trim().slice(0, 240) || makeExcerpt(prompt);

      await db
        .insert(agents)
        .values({
          userId,
          workspaceId,
          projectId,
          agentId,
          name,
          description,
          prompt,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [agents.userId, agents.agentId],
          set: {
            workspaceId,
            projectId,
            name,
            description,
            prompt,
            updatedAt: now,
          },
        });

      return context.json({ ok: true, agentId });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to save agent' }, 500);
    }
  });

  router.delete('/agents/:agentId', async (context) => {
    try {
      const auth = await requireWorkspaceEditor(context.req.header('authorization'), undefined, {
        requireDirectWrite: true,
      });
      if (!auth.ok) {
        return context.json({ error: auth.error, ...(auth.code ? { code: auth.code } : {}) }, auth.status);
      }
      const userId = auth.scope.dataOwnerId;

      const agentId = normalizeAgentId(context.req.param('agentId'));
      await db.delete(agents).where(and(eq(agents.userId, userId), eq(agents.agentId, agentId)));

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete agent' }, 500);
    }
  });

  return router;
}

export const agentsRoutes = createAgentsRoutes();
