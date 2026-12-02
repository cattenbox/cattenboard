import * as Sentry from '@sentry/bun';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { canEditBoard, FREE_ACTIVE_DRAFT_LIMIT, type BoardRole } from '../../shared/collaboration';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type BoardAccessService,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import {
  createBoardDraftService,
  createInMemoryBoardDraftRepository,
  defaultBoardDraftService,
  type BoardDraftService,
} from '../boardDrafts';
import { parseBaseRevision, type BaseRevision } from '../boardSave';
import { db } from '../db/client';
import { agents, articles, assets, boards } from '../db/schema';
import { articleContentToHtml, textToArticleContent } from '../lib/articleContent';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import { normalizeGeneratedDiagramContent, type GeneratedMindmapNode } from '../lib/diagram';
import { evaluateMcpWriteDraftPolicy } from '../lib/draftPolicy';
import {
  buildDiagramShapesForBoard,
  serializeBoardToMermaid,
  validateAndNormalizeAppendedShapes,
} from '../lib/mermaidBoard';
import { billingService, saveBoardSnapshot } from '../lib/services';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import {
  ensureDefaultProject,
  makeExcerpt,
  normalizeArticleId,
  normalizeBoardId,
  normalizeProjectId,
} from '../lib/validation';
import { logger } from '../logger';
import { filterSearchCandidates, normalizeSearchQuery, type SearchCandidate } from '../search';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SERVER_INFO = {
  name: 'cattenbox-mcp',
  version: '0.1.0',
};

export const MCP_TOOLS = [
  {
    name: 'search_workspace',
    description: 'Search boards, articles, agents, and image assets in the active Cattenbox workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query keywords.' },
        projectId: { type: 'string', description: 'Optional project ID filter.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_boards',
    description: 'List whiteboard canvases in the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID filter.' },
      },
    },
  },
  {
    name: 'read_board',
    description: 'Read a board metadata, current revision, shape summary, and Mermaid representation.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Board ID to inspect.' },
      },
      required: ['boardId'],
    },
  },
  {
    name: 'create_diagram_board',
    description: 'Create and save a new diagram board (flowchart, sequence, or mindmap) in the workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Title of the new board.' },
        projectId: { type: 'string', description: 'Optional target project ID.' },
        diagramType: {
          type: 'string',
          enum: ['flowchart', 'sequence', 'mindmap'],
          description: 'Diagram layout type.',
        },
        nodes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              kind: { type: 'string' },
              group: { type: 'string' },
            },
            required: ['title'],
          },
        },
        edges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from: { type: 'string' },
              to: { type: 'string' },
              label: { type: 'string' },
            },
            required: ['from', 'to'],
          },
        },
        participants: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              kind: { type: 'string' },
            },
            required: ['name'],
          },
        },
        messages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from: { type: 'string' },
              to: { type: 'string' },
              label: { type: 'string' },
              type: { type: 'string' },
            },
            required: ['from', 'to', 'label'],
          },
        },
        root: {
          type: 'object',
          description: 'Optional root tree node when diagramType is mindmap.',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            children: { type: 'array', items: { type: 'object' } },
          },
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'append_shapes_to_board',
    description: 'Append validated shapes (sticky, rectangle, frame, text, connector, bookmark) to an existing board.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Target board ID.' },
        baseRevision: { type: 'integer', description: 'Optional optimistic lock revision.' },
        shapes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              type: {
                type: 'string',
                enum: ['sticky', 'rectangle', 'frame', 'text', 'connector', 'bookmark'],
              },
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
              text: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              url: { type: 'string' },
              fill: { type: 'string' },
              stroke: { type: 'string' },
              points: { type: 'array', items: { type: 'number' } },
              startBindingId: { type: 'string' },
              endBindingId: { type: 'string' },
              label: { type: 'string' },
              frameId: { type: 'string' },
            },
            required: ['type'],
          },
        },
      },
      required: ['boardId', 'shapes'],
    },
  },
  {
    name: 'list_articles',
    description: 'List long-form articles in the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID filter.' },
      },
    },
  },
  {
    name: 'read_article',
    description: 'Read the full content and HTML of a saved article.',
    inputSchema: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: 'Article ID to read.' },
      },
      required: ['articleId'],
    },
  },
  {
    name: 'upsert_article',
    description: 'Create or update an article from Markdown content.',
    inputSchema: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: 'Optional article ID to update; generated when omitted.' },
        title: { type: 'string', description: 'Article title.' },
        markdown: { type: 'string', description: 'Markdown body content.' },
        boardId: { type: 'string', description: 'Optional linked board ID.' },
        projectId: { type: 'string', description: 'Optional project ID.' },
      },
      required: ['title', 'markdown'],
    },
  },
] as const;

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

function buildMindmapRootFromNodesAndEdges(
  boardName: string,
  rawNodes: unknown[],
  rawEdges: unknown[],
): GeneratedMindmapNode {
  const nodes = rawNodes
    .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
    .map((n, idx) => ({
      id: typeof n.id === 'string' && n.id.trim() ? normalizeArticleId(n.id.trim()) : `node-${idx + 1}`,
      title: typeof n.title === 'string' && n.title.trim() ? n.title.trim() : `Item ${idx + 1}`,
      ...(typeof n.description === 'string' && n.description.trim()
        ? { description: n.description.trim() }
        : {}),
    }));

  if (nodes.length === 0) {
    return { id: 'root', title: boardName };
  }

  const childrenById = new Map<string, string[]>();
  const incomingCount = new Map<string, number>();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  for (const e of rawEdges) {
    if (!e || typeof e !== 'object') continue;
    const edge = e as { from?: unknown; to?: unknown };
    const from = typeof edge.from === 'string' ? normalizeArticleId(edge.from) : '';
    const to = typeof edge.to === 'string' ? normalizeArticleId(edge.to) : '';
    if (!nodeMap.has(from) || !nodeMap.has(to) || from === to) continue;
    childrenById.set(from, [...(childrenById.get(from) ?? []), to]);
    incomingCount.set(to, (incomingCount.get(to) ?? 0) + 1);
  }

  const rootCandidate = nodes.find((n) => (incomingCount.get(n.id) ?? 0) === 0) ?? nodes[0];
  const visited = new Set<string>([rootCandidate.id]);

  const buildSubtree = (id: string, depth: number): GeneratedMindmapNode => {
    const base = nodeMap.get(id)!;
    if (depth >= 4) return { ...base };
    const childIds = (childrenById.get(id) ?? []).filter((cid) => !visited.has(cid));
    childIds.forEach((cid) => visited.add(cid));
    const children = childIds.map((cid) => buildSubtree(cid, depth + 1));
    return {
      ...base,
      ...(children.length > 0 ? { children } : {}),
    };
  };

  const builtRoot = buildSubtree(rootCandidate.id, 0);
  // Attach any disconnected nodes directly under root
  const orphans = nodes.filter((n) => !visited.has(n.id));
  if (orphans.length > 0) {
    builtRoot.children = [...(builtRoot.children ?? []), ...orphans];
  }
  return builtRoot;
}

function toolSuccess(payload: unknown) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function toolError(message: string) {
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
    isError: true,
  };
}

type McpRbacContext = {
  accessService?: BoardAccessService;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  draftService: BoardDraftService;
  roomManager: CollaborationRoomManager;
  getMaxActiveDrafts: (boardOwnerId: string, access?: Extract<ResolveBoardAccessResult, { ok: true }>) => Promise<number | null>;
};

async function checkMcpWorkspaceWrite(
  scope: AuthScope,
  rbac: McpRbacContext,
  options: { allowDraftToken?: boolean } = {},
): Promise<string | null> {
  if (!options.allowDraftToken && scope.authType === 'api_token' && scope.apiTokenAllowDirectWrite === false) {
    return 'Forbidden: direct write is disabled for this API token';
  }
  const defaultRole =
    scope.orgId && rbac.findWorkspaceDefaultMemberRole
      ? await rbac.findWorkspaceDefaultMemberRole(scope.dataOwnerId, scope.workspaceId)
      : ('editor' as BoardRole);
  const effectiveRole = resolveScopeDefaultBoardRole(scope, defaultRole);
  if (!canEditBoard(effectiveRole)) {
    return 'Forbidden: write permission required';
  }
  return null;
}

async function checkMcpBoardAction(
  scope: AuthScope,
  boardId: string,
  action: 'view' | 'edit',
  rbac: McpRbacContext,
  options: { allowDraftToken?: boolean } = {},
): Promise<{ error: string | null; access?: Extract<ResolveBoardAccessResult, { ok: true }> }> {
  if (action === 'edit' && !options.allowDraftToken) {
    if (scope.authType === 'api_token' && scope.apiTokenAllowDirectWrite === false) {
      return { error: 'Forbidden: direct write is disabled for this API token' };
    }
  }
  if (rbac.accessService) {
    const access = await rbac.accessService.resolveBoardAccess({
      boardId,
      actor: scope,
      requestedOwnerId: scope.dataOwnerId,
    });
    if (!access.ok) {
      if (access.code === 'board_not_found') {
        const err = action === 'edit' ? await checkMcpWorkspaceWrite(scope, rbac, options) : null;
        return { error: err };
      }
      return { error: `Forbidden: ${access.error}` };
    }
    if (!canPerformBoardAction(access.role, action)) {
      return { error: `Forbidden: ${action} permission required on board "${boardId}"` };
    }
    return { error: null, access };
  }
  if (action === 'edit') {
    return { error: await checkMcpWorkspaceWrite(scope, rbac, options) };
  }
  return { error: null };
}

function extractArticleBaseMarkdown(article: McpArticleStored | null): string {
  if (!article) return '';
  if (typeof article.html === 'string' && article.html.trim()) {
    return article.html
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '# $1\n\n')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '## $1\n\n')
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '### $1\n\n')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();
  }
  return article.excerpt || '';
}

async function executeMcpTool(
  backend: McpWorkspaceBackend,
  scope: AuthScope,
  toolName: string,
  args: Record<string, unknown>,
  rbac: McpRbacContext,
) {
  switch (toolName) {
    case 'search_workspace': {
      const query = typeof args.query === 'string' ? args.query : '';
      if (!query.trim()) return toolError('query is required');
      const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId : undefined;
      const results = await backend.searchWorkspace(scope, query, projectId);
      return toolSuccess({ results });
    }

    case 'list_boards': {
      const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId : undefined;
      const list = await backend.listBoards(scope, projectId);
      return toolSuccess({
        boards: list.map((b) => ({
          ...b,
          createdAt: b.createdAt.toISOString(),
          updatedAt: b.updatedAt.toISOString(),
        })),
      });
    }

    case 'read_board': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');
      const normalizedBoardId = normalizeBoardId(rawBoardId);
      const rbacCheck = await checkMcpBoardAction(scope, normalizedBoardId, 'view', rbac);
      if (rbacCheck.error) return toolError(rbacCheck.error);
      const board = await backend.getBoard(scope, normalizedBoardId);
      if (!board) return toolError(`Board "${rawBoardId}" not found`);

      const { summary, mermaid } = serializeBoardToMermaid(board.snapshot);
      return toolSuccess({
        boardId: board.boardId,
        name: board.name,
        workspaceId: board.workspaceId,
        projectId: board.projectId,
        revision: board.revision,
        updatedAt: board.updatedAt.toISOString(),
        summary,
        mermaid,
      });
    }

    case 'create_diagram_board': {
      const rbacErr = await checkMcpWorkspaceWrite(scope, rbac);
      if (rbacErr) return toolError(rbacErr);

      const name = typeof args.name === 'string' ? args.name.trim().slice(0, 120) : '';
      if (!name) return toolError('name is required');

      const projectId = normalizeProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
      const diagramType =
        args.diagramType === 'sequence' || args.diagramType === 'mindmap' || args.diagramType === 'flowchart'
          ? args.diagramType
          : undefined;

      let candidateDiagram: Record<string, unknown> = {
        name,
        type: diagramType,
        nodes: args.nodes,
        edges: args.edges,
        participants: args.participants,
        messages: args.messages,
        root: args.root,
      };

      if (diagramType === 'mindmap' && !args.root) {
        candidateDiagram = {
          ...candidateDiagram,
          root: buildMindmapRootFromNodesAndEdges(
            name,
            Array.isArray(args.nodes) ? args.nodes : [],
            Array.isArray(args.edges) ? args.edges : [],
          ),
        };
      }

      const normalizedDiagram = normalizeGeneratedDiagramContent(candidateDiagram);
      const shapes = normalizedDiagram ? buildDiagramShapesForBoard(normalizedDiagram) : [];

      const boardId = normalizeBoardId(`board-${randomUUID().slice(0, 8)}`);
      const snapshot: Record<string, unknown> = {
        version: 1,
        boardId,
        workspaceId: scope.workspaceId,
        projectId,
        name,
        savedAt: new Date().toISOString(),
        language: 'en',
        shapes,
        viewport: {
          scale: 1,
          position: { x: 0, y: 0 },
        },
      };

      const saved = await backend.saveBoard(scope, {
        boardId,
        projectId,
        name,
        snapshot,
        baseRevision: 0,
      });

      if (!saved.ok) {
        return toolError('Failed to save newly created diagram board');
      }

      return toolSuccess({
        boardId,
        name,
        revision: saved.revision,
        shapeCount: shapes.length,
      });
    }

    case 'append_shapes_to_board': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');
      const boardId = normalizeBoardId(rawBoardId);

      // Do NOT pre-reject api_token with allowDirectWrite === false: it routes into an isolated Draft!
      const rbacCheck = await checkMcpBoardAction(scope, boardId, 'edit', rbac, {
        allowDraftToken: true,
      });
      if (rbacCheck.error) return toolError(rbacCheck.error);

      const baseCheck = parseBaseRevision(args.baseRevision);
      if (!baseCheck.ok) return toolError('Invalid baseRevision');

      const targetOwnerId = rbacCheck.access?.boardOwnerId ?? scope.dataOwnerId;
      const existing = await backend.getBoard(scope, boardId);
      if (!existing) return toolError(`Board "${rawBoardId}" not found`);

      let authoritativeSnapshot = existing.snapshot;
      let authoritativeRevision = existing.revision;
      if (rbac.roomManager.hasActiveRoom(targetOwnerId, boardId)) {
        const live = await rbac.roomManager.getAuthoritativeBoardSnapshot(targetOwnerId, boardId);
        if (live) {
          authoritativeSnapshot = live.snapshot;
          authoritativeRevision = live.revision;
        }
      }

      const activeHumanPeers = rbac.roomManager.getActiveHumanPeerCount(targetOwnerId, boardId);
      const policy = evaluateMcpWriteDraftPolicy({
        isNewBoardCreation: false,
        activeHumanPeers,
        allowDirectWrite:
          scope.authType === 'api_token' ? scope.apiTokenAllowDirectWrite === true : true,
        forceDraft: args.forceDraft === true,
      });

      const existingShapes = Array.isArray(authoritativeSnapshot.shapes)
        ? (authoritativeSnapshot.shapes as unknown[])
        : [];

      if (policy.routeToDraft) {
        const existingDraft = await rbac.draftService.repo.findActiveEditingByActor(
          targetOwnerId,
          boardId,
          scope.actorUserId,
          'mcp_agent',
        );
        const seedShapes =
          existingDraft &&
          existingDraft.draftSnapshot &&
          typeof existingDraft.draftSnapshot === 'object' &&
          Array.isArray((existingDraft.draftSnapshot as { shapes?: unknown }).shapes)
            ? ((existingDraft.draftSnapshot as { shapes: unknown[] }).shapes)
            : existingShapes;

        const validated = validateAndNormalizeAppendedShapes(args.shapes, seedShapes);
        if (!validated.ok) return toolError(validated.error);

        const mergedDraftShapes = [...seedShapes, ...validated.shapes];
        const nextDraftSnapshot: Record<string, unknown> = {
          ...authoritativeSnapshot,
          version: 1,
          boardId,
          workspaceId: existing.workspaceId,
          projectId: existing.projectId,
          name: existing.name,
          savedAt: new Date().toISOString(),
          language: authoritativeSnapshot.language === 'zh' ? 'zh' : 'en',
          shapes: mergedDraftShapes,
          viewport:
            authoritativeSnapshot.viewport && typeof authoritativeSnapshot.viewport === 'object'
              ? authoritativeSnapshot.viewport
              : { scale: 1, position: { x: 0, y: 0 } },
        };

        const maxActiveDrafts = await rbac.getMaxActiveDrafts(targetOwnerId, rbacCheck.access);
        const actorName = scope.apiTokenName || scope.actorName || 'MCP Agent';
        const savedDraft = await rbac.draftService.upsertAgentDraft({
          boardOwnerId: targetOwnerId,
          boardId,
          baseRevision: authoritativeRevision,
          baseSnapshot: authoritativeSnapshot,
          draftSnapshot: nextDraftSnapshot,
          title:
            typeof args.title === 'string' && args.title.trim()
              ? args.title.trim()
              : `${actorName}: append ${validated.shapes.length} shape${validated.shapes.length === 1 ? '' : 's'}`,
          summary:
            typeof args.summary === 'string' && args.summary.trim()
              ? args.summary.trim()
              : `Proposed appending ${validated.shapes.length} shape${validated.shapes.length === 1 ? '' : 's'} to ${existing.name || boardId}`,
          status: 'ready_for_review',
          actorType: 'mcp_agent',
          actorUserId: scope.actorUserId,
          actorName,
          maxActiveDrafts,
        });

        if (!savedDraft.ok) {
          return toolError(
            `draft_limit_reached: Free workspace allows at most ${savedDraft.maxActiveDrafts} active draft per board`,
          );
        }

        rbac.roomManager.broadcastDraftEvent(targetOwnerId, boardId, {
          action: 'ready_for_review',
          draft: savedDraft.summary,
          activeDraftCount: savedDraft.activeDraftCount,
        });

        const draftId = savedDraft.summary.draftId;
        return toolSuccess({
          boardId,
          routedToDraft: true,
          reason: policy.reason,
          draftId,
          reviewUrl: `/boards/${encodeURIComponent(boardId)}?draft=${encodeURIComponent(draftId)}`,
          appendedCount: validated.shapes.length,
          totalShapes: mergedDraftShapes.length,
          baseRevision: authoritativeRevision,
          draft: savedDraft.summary,
        });
      }

      const validated = validateAndNormalizeAppendedShapes(args.shapes, existingShapes);
      if (!validated.ok) return toolError(validated.error);

      const mergedShapes = [...existingShapes, ...validated.shapes];
      const nextSnapshot: Record<string, unknown> = {
        ...existing.snapshot,
        version: 1,
        boardId,
        workspaceId: existing.workspaceId,
        projectId: existing.projectId,
        name: existing.name,
        savedAt: new Date().toISOString(),
        language: existing.snapshot.language === 'zh' ? 'zh' : 'en',
        shapes: mergedShapes,
        viewport:
          existing.snapshot.viewport && typeof existing.snapshot.viewport === 'object'
            ? existing.snapshot.viewport
            : { scale: 1, position: { x: 0, y: 0 } },
      };

      const saveRes = await backend.saveBoard(scope, {
        boardId,
        projectId: existing.projectId,
        name: existing.name,
        snapshot: nextSnapshot,
        baseRevision: baseCheck.baseRevision ?? existing.revision,
      });

      if (!saveRes.ok) {
        return toolError(`Revision conflict: board is currently at revision ${saveRes.revision}`);
      }

      return toolSuccess({
        boardId,
        appendedCount: validated.shapes.length,
        totalShapes: mergedShapes.length,
        revision: saveRes.revision,
      });
    }

    case 'list_articles': {
      const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId : undefined;
      const list = await backend.listArticles(scope, projectId);
      return toolSuccess({
        articles: list.map((a) => ({
          ...a,
          createdAt: a.createdAt.toISOString(),
          updatedAt: a.updatedAt.toISOString(),
        })),
      });
    }

    case 'read_article': {
      const rawArticleId = typeof args.articleId === 'string' ? args.articleId.trim() : '';
      if (!rawArticleId) return toolError('articleId is required');
      const article = await backend.getArticle(scope, normalizeArticleId(rawArticleId));
      if (!article) return toolError(`Article "${rawArticleId}" not found`);

      if (article.boardId) {
        const rbacCheck = await checkMcpBoardAction(scope, article.boardId, 'view', rbac);
        if (rbacCheck.error) return toolError(rbacCheck.error);
      }

      return toolSuccess({
        articleId: article.articleId,
        title: article.title,
        excerpt: article.excerpt,
        content: article.content,
        html: article.html,
        boardId: article.boardId,
        workspaceId: article.workspaceId,
        projectId: article.projectId,
        createdAt: article.createdAt.toISOString(),
        updatedAt: article.updatedAt.toISOString(),
      });
    }

    case 'upsert_article': {
      const title = typeof args.title === 'string' ? args.title.trim().slice(0, 180) : '';
      if (!title) return toolError('title is required');
      if (typeof args.markdown !== 'string') return toolError('markdown must be a string');

      const markdown = args.markdown;
      const articleId =
        typeof args.articleId === 'string' && args.articleId.trim()
          ? normalizeArticleId(args.articleId.trim())
          : normalizeArticleId(`article-${randomUUID()}`);
      const projectId = normalizeProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
      const requestedBoardId =
        typeof args.boardId === 'string' && args.boardId.trim()
          ? normalizeBoardId(args.boardId.trim())
          : null;

      const existingArticle = await backend.getArticle(scope, articleId);
      const effectiveBoardId = requestedBoardId ?? existingArticle?.boardId ?? null;

      const content = textToArticleContent(markdown);
      const html = articleContentToHtml(markdown);
      const excerpt = makeExcerpt(markdown);

      if (effectiveBoardId) {
        const rbacCheck = await checkMcpBoardAction(scope, effectiveBoardId, 'edit', rbac, {
          allowDraftToken: true,
        });
        if (rbacCheck.error) return toolError(rbacCheck.error);

        const targetOwnerId = rbacCheck.access?.boardOwnerId ?? scope.dataOwnerId;
        const activeHumanPeers = rbac.roomManager.getActiveHumanPeerCount(
          targetOwnerId,
          effectiveBoardId,
        );
        const policy = evaluateMcpWriteDraftPolicy({
          isNewBoardCreation: false,
          activeHumanPeers,
          allowDirectWrite:
            scope.authType === 'api_token' ? scope.apiTokenAllowDirectWrite === true : true,
          forceDraft: args.forceDraft === true,
        });

        if (policy.routeToDraft) {
          const linkedBoard = await backend.getBoard(scope, effectiveBoardId);
          if (!linkedBoard) {
            return toolError(`Board "${effectiveBoardId}" not found`);
          }
          let baseSnapshot = linkedBoard.snapshot;
          let baseRevision = linkedBoard.revision;
          if (rbac.roomManager.hasActiveRoom(targetOwnerId, effectiveBoardId)) {
            const live = await rbac.roomManager.getAuthoritativeBoardSnapshot(
              targetOwnerId,
              effectiveBoardId,
            );
            if (live) {
              baseSnapshot = live.snapshot;
              baseRevision = live.revision;
            }
          }

          const baseMarkdown = extractArticleBaseMarkdown(existingArticle);
          const maxActiveDrafts = await rbac.getMaxActiveDrafts(targetOwnerId, rbacCheck.access);
          const actorName = scope.apiTokenName || scope.actorName || 'MCP Agent';
          const savedDraft = await rbac.draftService.upsertAgentDraft({
            boardOwnerId: targetOwnerId,
            boardId: effectiveBoardId,
            baseRevision,
            baseSnapshot,
            draftSnapshot: baseSnapshot,
            articleDiffs: [
              {
                articleId,
                title,
                ...(existingArticle ? { baseTitle: existingArticle.title } : {}),
                baseMarkdown,
                draftMarkdown: markdown,
                ...(existingArticle ? { baseContentJson: existingArticle.content } : {}),
                draftContentJson: content,
              },
            ],
            title: `${actorName}: ${existingArticle ? 'update' : 'create'} article "${title}"`.slice(0, 140),
            summary: excerpt || `Proposed article update for "${title}"`,
            status: 'ready_for_review',
            actorType: 'mcp_agent',
            actorUserId: scope.actorUserId,
            actorName,
            maxActiveDrafts,
          });

          if (!savedDraft.ok) {
            return toolError(
              `draft_limit_reached: Free workspace allows at most ${savedDraft.maxActiveDrafts} active draft per board`,
            );
          }

          rbac.roomManager.broadcastDraftEvent(targetOwnerId, effectiveBoardId, {
            action: 'ready_for_review',
            draft: savedDraft.summary,
            activeDraftCount: savedDraft.activeDraftCount,
          });

          const draftId = savedDraft.summary.draftId;
          return toolSuccess({
            ok: true,
            articleId,
            title,
            excerpt,
            boardId: effectiveBoardId,
            routedToDraft: true,
            reason: policy.reason,
            draftId,
            reviewUrl: `/boards/${encodeURIComponent(effectiveBoardId)}?draft=${encodeURIComponent(draftId)}`,
            draft: savedDraft.summary,
          });
        }
      } else {
        const rbacErr = await checkMcpWorkspaceWrite(scope, rbac);
        if (rbacErr) return toolError(rbacErr);
      }

      const saved = await backend.upsertArticle(scope, {
        articleId,
        projectId,
        title,
        excerpt,
        content,
        html,
        boardId: effectiveBoardId,
      });

      return toolSuccess({ ok: true, ...saved });
    }

    default:
      return null;
  }
}

type JsonRpcMessage = {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
};

type JsonRpcResponse = {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

function normalizeRpcId(id: unknown): string | number | null {
  if (typeof id === 'string' || typeof id === 'number') return id;
  return null;
}

async function handleSingleRpcMessage(
  msg: unknown,
  scope: AuthScope,
  backend: McpWorkspaceBackend,
  rbac: McpRbacContext,
): Promise<JsonRpcResponse | null> {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  const rpc = msg as JsonRpcMessage;
  const isNotification = rpc.id === undefined;
  const id = normalizeRpcId(rpc.id);

  if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string' || !rpc.method) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    };
  }

  if (rpc.method === 'notifications/initialized' || rpc.method.startsWith('notifications/')) {
    if (isNotification) return null;
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (isNotification) {
    return null;
  }

  switch (rpc.method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: {},
          },
          serverInfo: MCP_SERVER_INFO,
        },
      };

    case 'ping':
      return {
        jsonrpc: '2.0',
        id,
        result: {},
      };

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };

    case 'tools/call': {
      const params =
        rpc.params && typeof rpc.params === 'object' && !Array.isArray(rpc.params)
          ? (rpc.params as { name?: unknown; arguments?: unknown })
          : {};

      const toolName = typeof params.name === 'string' ? params.name : '';
      if (!toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing tool name in params.name' },
        };
      }

      const toolArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};

      const toolResult = await executeMcpTool(backend, scope, toolName, toolArgs, rbac);
      if (toolResult === null) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: toolResult,
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${rpc.method}` },
      };
  }
}

export type McpRoutesDeps = {
  backend?: McpWorkspaceBackend;
  authenticate?: typeof getAuthScope;
  accessService?: BoardAccessService;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  draftService?: BoardDraftService;
  roomManager?: CollaborationRoomManager;
  getEntitlements?: (boardOwnerId: string) => Promise<{ maxActiveDrafts: number | null }>;
};

export function createMcpRoutes(deps: McpRoutesDeps = {}) {
  const backend = deps.backend ?? createDrizzleMcpWorkspaceBackend();
  const authenticate = deps.authenticate ?? getAuthScope;
  const draftService =
    deps.draftService ??
    (deps.backend
      ? createBoardDraftService(createInMemoryBoardDraftRepository())
      : defaultBoardDraftService);
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const rbac: McpRbacContext = {
    accessService: deps.accessService ?? (deps.backend ? undefined : defaultBoardAccessService),
    findWorkspaceDefaultMemberRole:
      deps.findWorkspaceDefaultMemberRole ??
      deps.accessService?.repo.findWorkspaceDefaultMemberRole ??
      (deps.backend ? undefined : defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole),
    draftService,
    roomManager,
    getMaxActiveDrafts: async (boardOwnerId, access) => {
      if (deps.getEntitlements) {
        const ent = await deps.getEntitlements(boardOwnerId);
        return ent.maxActiveDrafts;
      }
      if (access) {
        return access.entitlements.maxActiveDrafts;
      }
      if (deps.backend) {
        return FREE_ACTIVE_DRAFT_LIMIT;
      }
      const ent = await billingService.getCollaborationEntitlements(boardOwnerId);
      return ent.maxActiveDrafts;
    },
  };
  const router = new Hono();

  router.get('/mcp', (context) => {
    return context.json({ error: 'SSE GET stream not enabled; use POST /mcp' }, 405);
  });

  router.post('/mcp', async (context) => {
    try {
      const auth = await authenticate(
        context.req.header('authorization'),
        context.req.header('x-workspace-id') ?? context.req.query('workspaceId'),
      );

      if (!auth.ok) {
        return context.json(
          {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32001,
              message: auth.error,
            },
          },
          auth.status,
        );
      }

      let payload: unknown;
      try {
        payload = await context.req.json();
      } catch {
        return context.json(
          {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          },
          400,
        );
      }

      if (Array.isArray(payload)) {
        if (payload.length === 0) {
          return context.json(
            {
              jsonrpc: '2.0',
              id: null,
              error: { code: -32600, message: 'Invalid empty batch' },
            },
            400,
          );
        }

        const responses = (
          await Promise.all(payload.map((item) => handleSingleRpcMessage(item, auth.scope, backend, rbac)))
        ).filter((res): res is JsonRpcResponse => res !== null);

        if (responses.length === 0) {
          return context.body(null, 202);
        }
        return context.json(responses);
      }

      const response = await handleSingleRpcMessage(payload, auth.scope, backend, rbac);
      if (response === null) {
        return context.body(null, 202);
      }
      return context.json(response);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32603, message: 'Internal error' },
        },
        500,
      );
    }
  });

  return router;
}

export const mcpRoutes = createMcpRoutes();
