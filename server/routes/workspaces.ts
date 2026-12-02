import * as Sentry from '@sentry/bun';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { canEditBoard, isBoardRole, type BoardRole } from '../../shared/collaboration';
import { defaultBoardAccessService } from '../boardAccess';
import { db } from '../db/client';
import { agents, articles, assets, boards, projects, workspaces } from '../db/schema';
import { filterSearchCandidates, normalizeSearchQuery, type SearchCandidate } from '../search';
import { logger } from '../logger';
import { normalizeProjectId, ensureDefaultProject } from '../lib/validation';
import { getAuthScope, resolveScopeDefaultBoardRole } from '../lib/auth';

export type WorkspacesRoutesDeps = {
  authenticate?: typeof getAuthScope;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  updateWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string, role: BoardRole) => Promise<void>;
};

export function createWorkspacesRoutes(deps: WorkspacesRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const findDefaultRole =
    deps.findWorkspaceDefaultMemberRole ??
    defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole;
  const updateDefaultRole =
    deps.updateWorkspaceDefaultMemberRole ??
    (async (ownerId: string, workspaceId: string, role: BoardRole) => {
      const now = new Date();
      await db
        .insert(workspaces)
        .values({
          userId: ownerId,
          workspaceId,
          name: workspaceId === 'default' ? 'Workspace' : workspaceId,
          defaultMemberRole: role,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [workspaces.userId, workspaces.workspaceId],
          set: {
            defaultMemberRole: role,
            updatedAt: now,
          },
        });
    });

  const router = new Hono();

  router.get('/workspaces', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const now = new Date().toISOString();
      return context.json({
        workspaces: [
          {
            workspaceId: auth.scope.workspaceId,
            name: auth.scope.orgSlug || 'Workspace',
            createdAt: now,
            updatedAt: now,
          },
        ],
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list workspaces' }, 500);
    }
  });

  router.post('/workspaces', async (context) => {
    return context.json({ error: 'Workspaces are managed by Clerk organizations' }, 410);
  });

  router.patch('/workspaces/settings', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        workspaceId?: unknown;
        defaultMemberRole?: unknown;
      };
      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      if (auth.scope.authType === 'api_token') {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const currentDefault = await findDefaultRole(auth.scope.dataOwnerId, auth.scope.workspaceId);
      const effectiveRole = resolveScopeDefaultBoardRole(auth.scope, currentDefault);
      if (effectiveRole !== 'owner') {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      if (!isBoardRole(body.defaultMemberRole) || body.defaultMemberRole === 'owner') {
        return context.json(
          { error: 'defaultMemberRole must be editor, commenter, or viewer' },
          400,
        );
      }

      await updateDefaultRole(auth.scope.dataOwnerId, auth.scope.workspaceId, body.defaultMemberRole);
      return context.json({
        ok: true,
        workspaceId: auth.scope.workspaceId,
        defaultMemberRole: body.defaultMemberRole,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update workspace settings' }, 500);
    }
  });

  router.get('/projects', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const userId = auth.scope.dataOwnerId;
      const workspaceId = auth.scope.workspaceId;
      await ensureDefaultProject(userId, workspaceId);
      const savedProjects = await db
        .select()
        .from(projects)
        .where(and(eq(projects.userId, userId), eq(projects.workspaceId, workspaceId)))
        .orderBy(desc(projects.updatedAt));
      return context.json({ projects: savedProjects });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list projects' }, 500);
    }
  });

  router.post('/projects', async (context) => {
    try {
      const body = (await context.req.json()) as { name?: unknown; workspaceId?: unknown };
      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const defaultRole = await findDefaultRole(auth.scope.dataOwnerId, auth.scope.workspaceId);
      const effectiveRole = resolveScopeDefaultBoardRole(auth.scope, defaultRole);
      if (!canEditBoard(effectiveRole)) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }
      if (auth.scope.authType === 'api_token' && auth.scope.apiTokenAllowDirectWrite === false) {
        return context.json(
          { error: 'Direct write is disabled for this API token', code: 'direct_write_disabled' },
          403,
        );
      }

      const userId = auth.scope.dataOwnerId;
      const workspaceId = auth.scope.workspaceId;
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'Project';
      const projectId = normalizeProjectId(`project-${randomUUID()}`);
      const now = new Date();
      await ensureDefaultProject(userId, workspaceId);
      await db.insert(projects).values({ userId, workspaceId, projectId, name, updatedAt: now });
      return context.json({ project: { userId, workspaceId, projectId, name, createdAt: now, updatedAt: now } });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to create project' }, 500);
    }
  });

  router.get('/search', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'), context.req.query('workspaceId'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const query = normalizeSearchQuery(context.req.query('q') ?? '');
      if (!query) return context.json({ results: [] });

      const userId = auth.scope.dataOwnerId;
      const workspaceId = auth.scope.workspaceId;
      const projectId = normalizeProjectId(context.req.query('projectId'));
      await ensureDefaultProject(userId, workspaceId);

      const [savedBoards, savedArticles, savedAgents, savedImageAssets] = await Promise.all([
        db
          .select({
            boardId: boards.boardId,
            workspaceId: boards.workspaceId,
            projectId: boards.projectId,
            name: boards.name,
            snapshot: boards.snapshot,
            updatedAt: boards.updatedAt,
          })
          .from(boards)
          .where(and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.projectId, projectId))),
        db
          .select({
            articleId: articles.articleId,
            workspaceId: articles.workspaceId,
            projectId: articles.projectId,
            title: articles.title,
            excerpt: articles.excerpt,
            html: articles.html,
            updatedAt: articles.updatedAt,
          })
          .from(articles)
          .where(and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.projectId, projectId))),
        db
          .select({
            agentId: agents.agentId,
            workspaceId: agents.workspaceId,
            projectId: agents.projectId,
            name: agents.name,
            description: agents.description,
            prompt: agents.prompt,
            updatedAt: agents.updatedAt,
          })
          .from(agents)
          .where(and(eq(agents.userId, userId), eq(agents.workspaceId, workspaceId), eq(agents.projectId, projectId))),
        db
          .select({
            assetId: assets.assetId,
            name: assets.name,
            mimeType: assets.mimeType,
            dataUrl: assets.dataUrl,
            prompt: assets.prompt,
            updatedAt: assets.updatedAt,
          })
          .from(assets)
          .where(and(eq(assets.userId, userId), eq(assets.kind, 'image'))),
      ]);

      const candidates: SearchCandidate[] = [
        ...savedBoards.map((board): SearchCandidate => ({
          kind: 'board',
          id: board.boardId,
          title: board.name,
          description: 'Board',
          fields: [JSON.stringify(board.snapshot).slice(0, 8000)],
          updatedAt: board.updatedAt,
          meta: {
            boardId: board.boardId,
            workspaceId: board.workspaceId,
            projectId: board.projectId,
          },
        })),
        ...savedArticles.map((article): SearchCandidate => ({
          kind: 'article',
          id: article.articleId,
          title: article.title,
          description: article.excerpt,
          fields: [article.html],
          updatedAt: article.updatedAt,
          meta: {
            articleId: article.articleId,
            workspaceId: article.workspaceId,
            projectId: article.projectId,
          },
        })),
        ...savedImageAssets.map((asset): SearchCandidate => ({
          kind: 'image',
          id: asset.assetId,
          title: asset.name,
          description: asset.prompt || asset.mimeType,
          fields: [asset.mimeType],
          updatedAt: asset.updatedAt,
          meta: {
            assetId: asset.assetId,
            mimeType: asset.mimeType,
            dataUrl: asset.dataUrl,
          },
        })),
        ...savedAgents.map((agent): SearchCandidate => ({
          kind: 'agent',
          id: agent.agentId,
          title: agent.name,
          description: agent.description,
          fields: [agent.prompt],
          updatedAt: agent.updatedAt,
          meta: {
            agentId: agent.agentId,
            workspaceId: agent.workspaceId,
            projectId: agent.projectId,
          },
        })),
      ];

      return context.json({ results: filterSearchCandidates(candidates, query, 12) });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to search workspace' }, 500);
    }
  });

  return router;
}

export const workspacesRoutes = createWorkspacesRoutes();
