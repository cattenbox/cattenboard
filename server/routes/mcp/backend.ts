import { and, desc, eq } from 'drizzle-orm';
import type { BaseRevision } from '../../boardSave';
import { db } from '../../db/client';
import { agents, articles, assets, boards } from '../../db/schema';
import type { AuthScope } from '../../lib/auth';
import { saveBoardSnapshot } from '../../lib/services';
import { defaultCollaborationRoomManager } from '../../collaboration/roomManager';
import { ensureDefaultProject, normalizeProjectId } from '../../lib/validation';
import { logger } from '../../logger';
import { filterSearchCandidates, normalizeSearchQuery, type SearchCandidate } from '../../search';

export type McpBoardStored = {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  name: string;
  snapshot: Record<string, unknown>;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
};

export type McpArticleStored = {
  userId: string;
  workspaceId: string;
  projectId: string;
  articleId: string;
  title: string;
  excerpt: string;
  content: unknown;
  html: string;
  boardId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export interface McpWorkspaceBackend {
  searchWorkspace(scope: AuthScope, query: string, projectId?: string): Promise<unknown[]>;
  listBoards(scope: AuthScope, projectId?: string): Promise<Array<Omit<McpBoardStored, 'snapshot' | 'userId'>>>;
  getBoard(scope: AuthScope, boardId: string): Promise<McpBoardStored | null>;
  saveBoard(
    scope: AuthScope,
    input: {
      boardId: string;
      projectId: string;
      name: string;
      snapshot: Record<string, unknown>;
      baseRevision: BaseRevision;
    },
  ): Promise<{ ok: true; revision: number } | { ok: false; revision: number }>;
  listArticles(scope: AuthScope, projectId?: string): Promise<Array<Omit<McpArticleStored, 'content' | 'html' | 'userId'>>>;
  getArticle(scope: AuthScope, articleId: string): Promise<McpArticleStored | null>;
  upsertArticle(
    scope: AuthScope,
    input: {
      articleId: string;
      projectId: string;
      title: string;
      excerpt: string;
      content: unknown;
      html: string;
      boardId: string | null;
    },
  ): Promise<{ articleId: string; title: string; excerpt: string }>;
}

export function createDrizzleMcpWorkspaceBackend(): McpWorkspaceBackend {
  return {
    async searchWorkspace(scope, query, projectId) {
      const normalized = normalizeSearchQuery(query);
      if (!normalized) return [];

      const userId = scope.dataOwnerId;
      const workspaceId = scope.workspaceId;
      await ensureDefaultProject(userId, workspaceId);

      const boardFilter = projectId
        ? and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.projectId, normalizeProjectId(projectId)))
        : and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId));

      const articleFilter = projectId
        ? and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.projectId, normalizeProjectId(projectId)))
        : and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId));

      const agentFilter = projectId
        ? and(eq(agents.userId, userId), eq(agents.workspaceId, workspaceId), eq(agents.projectId, normalizeProjectId(projectId)))
        : and(eq(agents.userId, userId), eq(agents.workspaceId, workspaceId));

      const [savedBoards, savedArticles, savedAgents, savedAssets] = await Promise.all([
        db.select().from(boards).where(boardFilter),
        db.select().from(articles).where(articleFilter),
        db.select().from(agents).where(agentFilter),
        db.select().from(assets).where(and(eq(assets.userId, userId), eq(assets.kind, 'image'))),
      ]);

      const candidates: SearchCandidate[] = [
        ...savedBoards.map((b): SearchCandidate => ({
          kind: 'board',
          id: b.boardId,
          title: b.name,
          description: 'Board',
          fields: [JSON.stringify(b.snapshot).slice(0, 8000)],
          updatedAt: b.updatedAt,
          meta: { boardId: b.boardId, workspaceId: b.workspaceId, projectId: b.projectId },
        })),
        ...savedArticles.map((a): SearchCandidate => ({
          kind: 'article',
          id: a.articleId,
          title: a.title,
          description: a.excerpt,
          fields: [a.html],
          updatedAt: a.updatedAt,
          meta: { articleId: a.articleId, workspaceId: a.workspaceId, projectId: a.projectId },
        })),
        ...savedAgents.map((ag): SearchCandidate => ({
          kind: 'agent',
          id: ag.agentId,
          title: ag.name,
          description: ag.description,
          fields: [ag.prompt],
          updatedAt: ag.updatedAt,
          meta: { agentId: ag.agentId, workspaceId: ag.workspaceId, projectId: ag.projectId },
        })),
        ...savedAssets.map((as): SearchCandidate => ({
          kind: 'image',
          id: as.assetId,
          title: as.name,
          description: as.prompt || as.mimeType,
          fields: [as.mimeType],
          updatedAt: as.updatedAt,
          meta: { assetId: as.assetId, mimeType: as.mimeType },
        })),
      ];

      return filterSearchCandidates(candidates, normalized, 15);
    },

    async listBoards(scope, projectId) {
      const userId = scope.dataOwnerId;
      const workspaceId = scope.workspaceId;
      await ensureDefaultProject(userId, workspaceId);

      const condition = projectId
        ? and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.projectId, normalizeProjectId(projectId)))
        : and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId));

      return db
        .select({
          workspaceId: boards.workspaceId,
          projectId: boards.projectId,
          boardId: boards.boardId,
          name: boards.name,
          revision: boards.revision,
          createdAt: boards.createdAt,
          updatedAt: boards.updatedAt,
        })
        .from(boards)
        .where(condition)
        .orderBy(desc(boards.updatedAt));
    },

    async getBoard(scope, boardId) {
      const [row] = await db
        .select()
        .from(boards)
        .where(and(eq(boards.userId, scope.dataOwnerId), eq(boards.boardId, boardId)))
        .limit(1);
      if (!row) return null;
      return {
        userId: row.userId,
        workspaceId: row.workspaceId,
        projectId: row.projectId,
        boardId: row.boardId,
        name: row.name,
        snapshot: (row.snapshot ?? {}) as Record<string, unknown>,
        revision: row.revision,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    },

    async saveBoard(scope, input) {
      await ensureDefaultProject(scope.dataOwnerId, scope.workspaceId);
      const res = await saveBoardSnapshot({
        userId: scope.dataOwnerId,
        workspaceId: scope.workspaceId,
        projectId: input.projectId,
        boardId: input.boardId,
        name: input.name,
        snapshot: input.snapshot,
        baseRevision: input.baseRevision,
      });
      if (!res.ok) return { ok: false, revision: res.revision };
      try {
        await defaultCollaborationRoomManager.applyServerSnapshotToRoom(
          scope.dataOwnerId,
          input.boardId,
          input.snapshot,
          {
            workspaceId: scope.workspaceId,
            projectId: input.projectId,
            name: input.name,
            actorUserId: scope.actorUserId,
            revision: res.revision,
          },
        );
      } catch (syncErr) {
        logger.warn({ err: syncErr, boardId: input.boardId }, 'Failed to sync MCP board save to active collaboration room');
      }
      return { ok: true, revision: res.revision };
    },

    async listArticles(scope, projectId) {
      const userId = scope.dataOwnerId;
      const workspaceId = scope.workspaceId;
      await ensureDefaultProject(userId, workspaceId);

      const condition = projectId
        ? and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.projectId, normalizeProjectId(projectId)))
        : and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId));

      return db
        .select({
          workspaceId: articles.workspaceId,
          projectId: articles.projectId,
          articleId: articles.articleId,
          title: articles.title,
          excerpt: articles.excerpt,
          boardId: articles.boardId,
          createdAt: articles.createdAt,
          updatedAt: articles.updatedAt,
        })
        .from(articles)
        .where(condition)
        .orderBy(desc(articles.updatedAt));
    },

    async getArticle(scope, articleId) {
      const [row] = await db
        .select()
        .from(articles)
        .where(and(eq(articles.userId, scope.dataOwnerId), eq(articles.articleId, articleId)))
        .limit(1);
      if (!row) return null;
      return {
        userId: row.userId,
        workspaceId: row.workspaceId,
        projectId: row.projectId,
        articleId: row.articleId,
        title: row.title,
        excerpt: row.excerpt,
        content: row.content,
        html: row.html,
        boardId: row.boardId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    },

    async upsertArticle(scope, input) {
      const now = new Date();
      await ensureDefaultProject(scope.dataOwnerId, scope.workspaceId);
      await db
        .insert(articles)
        .values({
          userId: scope.dataOwnerId,
          workspaceId: scope.workspaceId,
          projectId: input.projectId,
          articleId: input.articleId,
          title: input.title,
          excerpt: input.excerpt,
          content: input.content,
          html: input.html,
          boardId: input.boardId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [articles.userId, articles.articleId],
          set: {
            workspaceId: scope.workspaceId,
            projectId: input.projectId,
            title: input.title,
            excerpt: input.excerpt,
            content: input.content,
            html: input.html,
            boardId: input.boardId,
            updatedAt: now,
          },
        });

      try {
        await defaultCollaborationRoomManager.applyExternalArticleUpdate(
          scope.dataOwnerId,
          input.articleId,
          {
            title: input.title,
            excerpt: input.excerpt,
            content: input.content,
            html: input.html,
            boardId: input.boardId,
            actorUserId: scope.actorUserId,
          },
        );
      } catch (syncErr) {
        logger.warn({ err: syncErr, articleId: input.articleId }, 'Failed to sync MCP article save to active collaboration room');
      }

      return {
        articleId: input.articleId,
        title: input.title,
        excerpt: input.excerpt,
      };
    },
  };
}

export function createInMemoryMcpWorkspaceBackend(): McpWorkspaceBackend {
  const boardStore = new Map<string, McpBoardStored>();
  const articleStore = new Map<string, McpArticleStored>();

  return {
    async searchWorkspace(scope, query, projectId) {
      const normalized = normalizeSearchQuery(query);
      if (!normalized) return [];

      const candidates: SearchCandidate[] = [];
      for (const b of boardStore.values()) {
        if (b.userId !== scope.dataOwnerId || b.workspaceId !== scope.workspaceId) continue;
        if (projectId && b.projectId !== normalizeProjectId(projectId)) continue;
        candidates.push({
          kind: 'board',
          id: b.boardId,
          title: b.name,
          description: 'Board',
          fields: [JSON.stringify(b.snapshot)],
          updatedAt: b.updatedAt,
          meta: { boardId: b.boardId, workspaceId: b.workspaceId, projectId: b.projectId },
        });
      }
      for (const a of articleStore.values()) {
        if (a.userId !== scope.dataOwnerId || a.workspaceId !== scope.workspaceId) continue;
        if (projectId && a.projectId !== normalizeProjectId(projectId)) continue;
        candidates.push({
          kind: 'article',
          id: a.articleId,
          title: a.title,
          description: a.excerpt,
          fields: [a.html],
          updatedAt: a.updatedAt,
          meta: { articleId: a.articleId, workspaceId: a.workspaceId, projectId: a.projectId },
        });
      }
      return filterSearchCandidates(candidates, normalized, 15);
    },

    async listBoards(scope, projectId) {
      return Array.from(boardStore.values())
        .filter(
          (b) =>
            b.userId === scope.dataOwnerId &&
            b.workspaceId === scope.workspaceId &&
            (!projectId || b.projectId === normalizeProjectId(projectId)),
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .map(({ userId: _u, snapshot: _s, ...rest }) => rest);
    },

    async getBoard(scope, boardId) {
      return boardStore.get(`${scope.dataOwnerId}:${boardId}`) ?? null;
    },

    async saveBoard(scope, input) {
      const key = `${scope.dataOwnerId}:${input.boardId}`;
      const existing = boardStore.get(key);
      const now = new Date();

      if (input.baseRevision !== undefined) {
        if (input.baseRevision === 0 && existing) {
          return { ok: false, revision: existing.revision };
        }
        if (input.baseRevision > 0 && existing && existing.revision !== input.baseRevision) {
          return { ok: false, revision: existing.revision };
        }
      }

      const nextRevision = existing ? existing.revision + 1 : 1;
      boardStore.set(key, {
        userId: scope.dataOwnerId,
        workspaceId: scope.workspaceId,
        projectId: input.projectId,
        boardId: input.boardId,
        name: input.name,
        snapshot: input.snapshot,
        revision: nextRevision,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
      return { ok: true, revision: nextRevision };
    },

    async listArticles(scope, projectId) {
      return Array.from(articleStore.values())
        .filter(
          (a) =>
            a.userId === scope.dataOwnerId &&
            a.workspaceId === scope.workspaceId &&
            (!projectId || a.projectId === normalizeProjectId(projectId)),
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .map(({ userId: _u, content: _c, html: _h, ...rest }) => rest);
    },

    async getArticle(scope, articleId) {
      return articleStore.get(`${scope.dataOwnerId}:${articleId}`) ?? null;
    },

    async upsertArticle(scope, input) {
      const key = `${scope.dataOwnerId}:${input.articleId}`;
      const existing = articleStore.get(key);
      const now = new Date();
      articleStore.set(key, {
        userId: scope.dataOwnerId,
        workspaceId: scope.workspaceId,
        projectId: input.projectId,
        articleId: input.articleId,
        title: input.title,
        excerpt: input.excerpt,
        content: input.content,
        html: input.html,
        boardId: input.boardId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
      return {
        articleId: input.articleId,
        title: input.title,
        excerpt: input.excerpt,
      };
    },
  };
}
