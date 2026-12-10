import * as Sentry from '@sentry/bun';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  canEditBoard,
  FREE_ACTIVE_DRAFT_LIMIT,
  isActiveDraftStatus,
  isDraftStatus,
  type BoardRole,
  type DraftActorType,
  type DraftStatus,
} from '../../shared/collaboration';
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
  normalizeArticleDraftDiffs,
  type BoardDraftRecord,
  type BoardDraftService,
} from '../boardDrafts';
import { parseBaseRevision, type BaseRevision } from '../boardSave';
import { db } from '../db/client';
import { buildRlsContextFromAuth, type DbRlsContext } from '../db/rls';
import { agents, articles, assets, boards } from '../db/schema';
import { articleContentToHtml, textToArticleContent } from '../lib/articleContent';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import { trackAttributionMilestoneSafely } from '../lib/attribution';
import type { BoardLayoutCheckReport } from '../../shared/boardLayout';
import { checkBoardLayout, LayoutTargetNotFoundError } from '../lib/boardLayoutCheck';
import {
  PreviewTargetNotFoundError,
  renderBoardPreview,
  type BoardPreviewBBox,
  type BoardPreviewTheme,
} from '../lib/boardPreviewRender';
import type { BoardShape } from '../../src/types';
import { normalizeGeneratedDiagramContent, type GeneratedMindmapNode } from '../lib/diagram';
import { cloneShapeValue, extractShapesFromSnapshot } from '../lib/draftMerge';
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
        boardOwnerId: { type: 'string', description: 'Optional board owner/org ID for shared cross-org boards.' },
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
  {
    name: 'create_draft',
    description:
      'Create an isolated board draft cloned from the authoritative live board state so agents can edit, verify layout, and submit for human visual diff review without mutating the live canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Target board ID.' },
        boardOwnerId: { type: 'string', description: 'Optional board owner/org ID for shared cross-org boards.' },
        title: { type: 'string', description: 'Short draft title shown in the review drawer.' },
        summary: { type: 'string', description: 'Change summary explaining what this draft proposes.' },
        shapes: {
          type: 'array',
          description: 'Optional initial replacement shape list for the draft. Defaults to a clone of the live board shapes.',
          items: { type: 'object' },
        },
        articleDiffs: {
          type: 'array',
          description: 'Optional proposed article diff entries associated with this draft.',
          items: { type: 'object' },
        },
      },
      required: ['boardId'],
    },
  },
  {
    name: 'update_draft',
    description:
      'Update an existing editable draft by replacing shapes or applying incremental shape ops (addShapes, updateShapes, deleteShapeIds), articleDiffs, title, or summary.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Target board ID.' },
        draftId: { type: 'string', description: 'Draft ID to update.' },
        boardOwnerId: { type: 'string', description: 'Optional board owner/org ID for shared cross-org boards.' },
        title: { type: 'string', description: 'Optional updated draft title.' },
        summary: { type: 'string', description: 'Optional updated change summary.' },
        shapes: {
          type: 'array',
          description: 'Optional full replacement shape array for the draft.',
          items: { type: 'object' },
        },
        ops: {
          type: 'object',
          description: 'Optional incremental shape operations applied in order: deleteShapeIds, updateShapes, addShapes.',
          properties: {
            addShapes: { type: 'array', items: { type: 'object' } },
            updateShapes: { type: 'array', items: { type: 'object' } },
            deleteShapeIds: { type: 'array', items: { type: 'string' } },
          },
        },
        articleDiffs: {
          type: 'array',
          description: 'Optional replacement article diff entries.',
          items: { type: 'object' },
        },
      },
      required: ['boardId', 'draftId'],
    },
  },
  {
    name: 'list_drafts',
    description: 'List drafts on a board, optionally filtered by status.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Target board ID.' },
        boardOwnerId: { type: 'string', description: 'Optional board owner/org ID for shared cross-org boards.' },
        status: {
          type: 'string',
          enum: [
            'active',
            'editing',
            'ready_for_review',
            'changes_requested',
            'merged',
            'discarded',
            'pending_review',
            'rejected',
          ],
          description:
            'Optional status filter. Canonical values: active, editing, ready_for_review, changes_requested, merged, discarded (aliases pending_review and rejected are also accepted).',
        },
      },
      required: ['boardId'],
    },
  },
  {
    name: 'submit_draft',
    description:
      'Run deterministic layout checks on a draft, mark it ready_for_review, notify live collaborators, and return a clickable human visual diff review URL.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Target board ID.' },
        draftId: { type: 'string', description: 'Draft ID to submit for review.' },
        boardOwnerId: { type: 'string', description: 'Optional board owner/org ID for shared cross-org boards.' },
        title: { type: 'string', description: 'Optional final draft title.' },
        summary: { type: 'string', description: 'Optional final change summary.' },
      },
      required: ['boardId', 'draftId'],
    },
  },
  {
    name: 'check_board_layout',
    description:
      'Inspect a live board or draft with the deterministic layout check engine to detect node_overlap, text_overflow, frame_out_of_bounds, dangling_connector, and extreme_aspect_ratio issues with actionable fix suggestions.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Target board ID.' },
        draftId: { type: 'string', description: 'Optional draft ID to inspect instead of the live board.' },
        boardOwnerId: { type: 'string', description: 'Optional board owner/org ID for shared cross-org boards.' },
        frameId: { type: 'string', description: 'Optional frame ID to scope inspection to a specific frame.' },
      },
      required: ['boardId'],
    },
  },
  {
    name: 'render_board_preview',
    description:
      'Render a deterministic headless SVG-to-PNG preview (max 1280x800, zero external network fetches) of a live board or isolated draft so multimodal agents can visually inspect layout, hierarchy, and connector routing.',
    inputSchema: {
      type: 'object',
      properties: {
        boardId: { type: 'string', description: 'Board ID to render.' },
        draftId: {
          type: 'string',
          description: 'Optional isolated draft ID to preview instead of the live board.',
        },
        boardOwnerId: {
          type: 'string',
          description: 'Optional board owner user ID for cross-workspace shared boards.',
        },
        frameId: {
          type: 'string',
          description: 'Optional Frame shape ID to focus-crop the preview around.',
        },
        bbox: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
          required: ['x', 'y', 'width', 'height'],
          description: 'Optional world-coordinate bounding box crop.',
        },
        theme: {
          type: 'string',
          enum: ['light', 'dark'],
          description: 'Preview background theme (default: light).',
        },
      },
      required: ['boardId'],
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

export type McpRbacContext = {
  accessService?: BoardAccessService;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  draftService: BoardDraftService;
  roomManager: CollaborationRoomManager;
  getMaxActiveDrafts: (boardOwnerId: string, access?: Extract<ResolveBoardAccessResult, { ok: true }>) => Promise<number | null>;
};

const DEFAULT_PUBLIC_APP_URL = 'http://localhost:5173';
const MAX_DRAFT_SHAPES = 1000;

const VALID_BOARD_SHAPE_TYPES = new Set([
  'pen',
  'rectangle',
  'ellipse',
  'diamond',
  'sticky',
  'text',
  'connector',
  'image',
  'article',
  'frame',
  'bookmark',
  'video',
  'boardRef',
  'pdfPage',
]);

const HAS_CONTROL_CHAR_PATTERN = /[\r\n\u0000-\u001f\u007f]/;

function parseHttpBaseUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || HAS_CONTROL_CHAR_PATTERN.test(trimmed) || /\s/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveMcpPublicBaseUrl(): string {
  const fromEnv = parseHttpBaseUrl(process.env.PUBLIC_APP_URL);
  if (fromEnv) return fromEnv;

  const corsRaw = process.env.CORS_ORIGIN || process.env.CORS_ORIGINS;
  if (corsRaw) {
    for (const entry of corsRaw.split(',')) {
      const parsed = parseHttpBaseUrl(entry);
      if (parsed) return parsed;
    }
  }

  return DEFAULT_PUBLIC_APP_URL;
}

export function buildMcpDraftReviewUrl(params: {
  boardId: string;
  draftId: string;
  boardOwnerId: string;
  actorUserId?: string;
}): string {
  const baseUrl = resolveMcpPublicBaseUrl();
  const trimmedOwner = params.boardOwnerId.trim();
  const ownerQuery = trimmedOwner
    ? `&owner=${encodeURIComponent(trimmedOwner)}`
    : '';
  return `${baseUrl}/boards/${encodeURIComponent(params.boardId)}?draft=${encodeURIComponent(params.draftId)}${ownerQuery}`;
}

function buildMcpDraftRlsCtx(
  scope: AuthScope,
  boardOwnerId: string,
  access?: Extract<ResolveBoardAccessResult, { ok: true }>,
): DbRlsContext {
  if (scope.authType === 'api_token') {
    if (boardOwnerId !== scope.dataOwnerId) {
      throw new Error('Forbidden: API token cannot access another workspace');
    }
    return {
      ownerId: scope.dataOwnerId,
      actorUserId: scope.actorUserId,
      systemBypass: true,
    };
  }
  return buildRlsContextFromAuth(scope, {
    ownerId: boardOwnerId,
    orgRole: access?.role,
  });
}

function resolveMcpDraftActor(scope: AuthScope): {
  actorType: DraftActorType;
  actorUserId: string;
  actorName: string;
} {
  if (scope.authType === 'api_token') {
    return {
      actorType: 'mcp_agent',
      actorUserId: scope.actorUserId,
      actorName: scope.apiTokenName || scope.actorName || 'MCP Agent',
    };
  }
  return {
    actorType: 'human',
    actorUserId: scope.actorUserId,
    actorName: scope.actorName || 'Member',
  };
}

const DRAFT_SHAPE_STRING_FIELDS = [
  'id',
  'groupId',
  'frameId',
  '_z',
  'text',
  'title',
  'label',
  'excerpt',
  'excerptText',
  'description',
  'siteName',
  'name',
  'fileName',
  'stroke',
  'fill',
  'textColor',
  'fontFamily',
  'startBindingId',
  'endBindingId',
  'startBindingPoint',
  'endBindingPoint',
  'routing',
  'lineStyle',
  'arrowHead',
  'textAlign',
  'verticalAlign',
  'strokeStyle',
  'fileId',
  'assetId',
  'mimeType',
  'articleId',
  'targetBoardId',
  'url',
  'src',
  'posterUrl',
  'faviconUrl',
  'imageUrl',
  'dataUrl',
] as const;

const DRAFT_SHAPE_NUMERIC_FIELDS = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'opacity',
  'strokeWidth',
  'fontSize',
  'order',
  'pageNumber',
  'totalPages',
  'pageCount',
  'shapeCount',
  'naturalWidth',
  'naturalHeight',
  'duration',
] as const;

const DRAFT_SHAPE_BOOLEAN_FIELDS = ['locked', 'sharpCorners', 'loading'] as const;

function validateSafeShapeUrl(
  raw: unknown,
  options: { allowRelativePath: boolean; fieldLabel: string; index: number },
): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: `${options.fieldLabel} at index ${options.index} must be a string`,
    };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: `${options.fieldLabel} at index ${options.index} is required`,
    };
  }
  if (HAS_CONTROL_CHAR_PATTERN.test(trimmed) || trimmed.includes('\\')) {
    return {
      ok: false,
      error: `${options.fieldLabel} at index ${options.index} contains illegal characters`,
    };
  }
  if (options.allowRelativePath && trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) {
      return {
        ok: false,
        error: `${options.fieldLabel} at index ${options.index} cannot use protocol-relative URLs`,
      };
    }
    return { ok: true, url: trimmed };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: `Invalid ${options.fieldLabel} at index ${options.index}`,
    };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `${options.fieldLabel} at index ${options.index} must use http or https${options.allowRelativePath ? ' (or a safe / relative path)' : ''}`,
    };
  }
  return { ok: true, url: parsed.toString() };
}

function normalizePositiveGeometry(
  candidate: Record<string, unknown>,
  defaults: { width: number; height: number },
  index: number,
  shapeType: string,
): { ok: true } | { ok: false; error: string } {
  if (candidate.x === undefined || candidate.x === null) candidate.x = 0;
  if (candidate.y === undefined || candidate.y === null) candidate.y = 0;
  if (candidate.width === undefined || candidate.width === null) candidate.width = defaults.width;
  if (candidate.height === undefined || candidate.height === null) candidate.height = defaults.height;

  const w = candidate.width as number;
  const h = candidate.height as number;
  if (w <= 0 || h <= 0) {
    return {
      ok: false,
      error: `${shapeType} shape at index ${index} must have positive width and height`,
    };
  }
  return { ok: true };
}

function normalizeSingleDraftShape(
  raw: unknown,
  index: number,
  usedIds: Set<string>,
  options: { preserveExistingId?: boolean } = {},
): { ok: true; shape: Record<string, unknown> } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `Shape at index ${index} must be an object` };
  }
  const candidate = cloneShapeValue(raw as Record<string, unknown>);
  const type = typeof candidate.type === 'string' ? candidate.type.trim() : '';
  if (!VALID_BOARD_SHAPE_TYPES.has(type)) {
    return {
      ok: false,
      error: `Unsupported shape type "${type}" at index ${index}`,
    };
  }

  // Strip null/empty optional binding/container keys so patches can cleanly unbind.
  for (const nullableKey of ['frameId', 'groupId', 'startBindingId', 'endBindingId'] as const) {
    if (candidate[nullableKey] === null || candidate[nullableKey] === '') {
      delete candidate[nullableKey];
    }
  }

  // Strictly validate all string fields across all 14 shape variants.
  for (const field of DRAFT_SHAPE_STRING_FIELDS) {
    const val = candidate[field];
    if (val === undefined || val === null) {
      if (val === null) delete candidate[field];
      continue;
    }
    if (typeof val !== 'string') {
      return {
        ok: false,
        error: `Shape at index ${index} has invalid "${field}" (expected string)`,
      };
    }
  }

  // Strictly validate all numeric fields across all 14 shape variants.
  for (const field of DRAFT_SHAPE_NUMERIC_FIELDS) {
    const val = candidate[field];
    if (val === undefined || val === null) {
      if (val === null) delete candidate[field];
      continue;
    }
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return {
        ok: false,
        error: `Shape at index ${index} has invalid "${field}" (expected finite number)`,
      };
    }
  }

  // Strictly validate optional boolean fields.
  for (const field of DRAFT_SHAPE_BOOLEAN_FIELDS) {
    const val = candidate[field];
    if (val === undefined || val === null) {
      if (val === null) delete candidate[field];
      continue;
    }
    if (typeof val !== 'boolean') {
      return {
        ok: false,
        error: `Shape at index ${index} has invalid "${field}" (expected boolean)`,
      };
    }
  }

  let id =
    typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id.trim().slice(0, 120)
      : `${type}-${randomUUID().slice(0, 8)}`;
  if (!options.preserveExistingId) {
    while (usedIds.has(id)) {
      id = `${id}-${index + 1}`;
    }
  }
  usedIds.add(id);

  candidate.id = id;
  candidate.type = type;

  if (type === 'bookmark') {
    const urlCheck = validateSafeShapeUrl(candidate.url, {
      allowRelativePath: false,
      fieldLabel: 'Bookmark URL',
      index,
    });
    if (!urlCheck.ok) return urlCheck;
    candidate.url = urlCheck.url;
    const parsedUrl = new URL(urlCheck.url);

    for (const optUrlField of ['faviconUrl', 'imageUrl'] as const) {
      if (typeof candidate[optUrlField] === 'string' && candidate[optUrlField].trim()) {
        const optCheck = validateSafeShapeUrl(candidate[optUrlField], {
          allowRelativePath: true,
          fieldLabel: `Bookmark ${optUrlField}`,
          index,
        });
        if (!optCheck.ok) return optCheck;
        candidate[optUrlField] = optCheck.url;
      }
    }

    const geom = normalizePositiveGeometry(candidate, { width: 320, height: 140 }, index, type);
    if (!geom.ok) return geom;
    if (typeof candidate.title !== 'string' || !candidate.title.trim()) {
      candidate.title = parsedUrl.hostname;
    }
    if (typeof candidate.description !== 'string') candidate.description = '';
    return { ok: true, shape: candidate };
  }

  if (type === 'rectangle' || type === 'ellipse' || type === 'diamond') {
    if (candidate.x === undefined) candidate.x = 0;
    if (candidate.y === undefined) candidate.y = 0;
    if (candidate.width === undefined) candidate.width = 240;
    if (candidate.height === undefined) candidate.height = 120;
    if (typeof candidate.fill !== 'string' || !candidate.fill.trim()) candidate.fill = '#f8fafc';
    if (typeof candidate.stroke !== 'string' || !candidate.stroke.trim()) candidate.stroke = '#475569';
    if (candidate.strokeWidth === undefined) candidate.strokeWidth = 2;
    if (candidate.opacity === undefined) candidate.opacity = 1;
    return { ok: true, shape: candidate };
  }

  if (type === 'sticky') {
    if (candidate.x === undefined) candidate.x = 0;
    if (candidate.y === undefined) candidate.y = 0;
    if (candidate.width === undefined) candidate.width = 220;
    if (candidate.height === undefined) candidate.height = 180;
    if (typeof candidate.fill !== 'string' || !candidate.fill.trim()) candidate.fill = '#fef08a';
    if (typeof candidate.text !== 'string') candidate.text = '';
    return { ok: true, shape: candidate };
  }

  if (type === 'frame') {
    if (candidate.x === undefined) candidate.x = 0;
    if (candidate.y === undefined) candidate.y = 0;
    if (candidate.width === undefined) candidate.width = 640;
    if (candidate.height === undefined) candidate.height = 420;
    if (typeof candidate.title !== 'string' || !candidate.title.trim()) candidate.title = 'Frame';
    if (typeof candidate.fill !== 'string' || !candidate.fill.trim()) candidate.fill = '#f8fafc';
    if (typeof candidate.stroke !== 'string' || !candidate.stroke.trim()) candidate.stroke = '#cbd5e1';
    return { ok: true, shape: candidate };
  }

  if (type === 'text') {
    if (candidate.x === undefined) candidate.x = 0;
    if (candidate.y === undefined) candidate.y = 0;
    if (typeof candidate.text !== 'string') candidate.text = '';
    if (typeof candidate.fill !== 'string' || !candidate.fill.trim()) candidate.fill = '#0f172a';
    if (candidate.fontSize === undefined) {
      candidate.fontSize = 20;
    } else if ((candidate.fontSize as number) <= 0) {
      return { ok: false, error: `Text shape at index ${index} must have positive fontSize` };
    }
    return { ok: true, shape: candidate };
  }

  if (type === 'connector') {
    if (candidate.points !== undefined) {
      if (
        !Array.isArray(candidate.points) ||
        candidate.points.some((p) => typeof p !== 'number' || !Number.isFinite(p))
      ) {
        return {
          ok: false,
          error: `Connector shape at index ${index} has invalid points (expected array of finite numbers)`,
        };
      }
      if (candidate.points.length < 4 || candidate.points.length % 2 !== 0) {
        candidate.points = [0, 0, 160, 0];
      }
    } else {
      candidate.points = [0, 0, 160, 0];
    }
    if (typeof candidate.stroke !== 'string' || !candidate.stroke.trim()) candidate.stroke = '#475569';
    if (candidate.strokeWidth === undefined) candidate.strokeWidth = 2;
    return { ok: true, shape: candidate };
  }

  if (type === 'pen') {
    if (candidate.points !== undefined) {
      if (
        !Array.isArray(candidate.points) ||
        candidate.points.some((p) => typeof p !== 'number' || !Number.isFinite(p))
      ) {
        return {
          ok: false,
          error: `Pen shape at index ${index} has invalid points (expected array of finite numbers)`,
        };
      }
      if (candidate.points.length < 2 || candidate.points.length % 2 !== 0) {
        candidate.points = [0, 0, 10, 10];
      }
    } else {
      candidate.points = [0, 0, 10, 10];
    }
    if (typeof candidate.stroke !== 'string' || !candidate.stroke.trim()) candidate.stroke = '#0f172a';
    if (candidate.strokeWidth === undefined) candidate.strokeWidth = 2;
    return { ok: true, shape: candidate };
  }

  if (type === 'image') {
    const srcCheck = validateSafeShapeUrl(candidate.src, {
      allowRelativePath: true,
      fieldLabel: 'Image src',
      index,
    });
    if (!srcCheck.ok) return srcCheck;
    candidate.src = srcCheck.url;
    const geom = normalizePositiveGeometry(candidate, { width: 280, height: 180 }, index, type);
    if (!geom.ok) return geom;
    if (typeof candidate.name !== 'string' || !candidate.name.trim()) candidate.name = 'Image';
    if (candidate.opacity === undefined) candidate.opacity = 1;
    return { ok: true, shape: candidate };
  }

  if (type === 'video') {
    const srcCheck = validateSafeShapeUrl(candidate.src, {
      allowRelativePath: true,
      fieldLabel: 'Video src',
      index,
    });
    if (!srcCheck.ok) return srcCheck;
    candidate.src = srcCheck.url;
    if (typeof candidate.posterUrl === 'string' && candidate.posterUrl.trim()) {
      const posterCheck = validateSafeShapeUrl(candidate.posterUrl, {
        allowRelativePath: true,
        fieldLabel: 'Video posterUrl',
        index,
      });
      if (!posterCheck.ok) return posterCheck;
      candidate.posterUrl = posterCheck.url;
    }
    const geom = normalizePositiveGeometry(candidate, { width: 280, height: 170 }, index, type);
    if (!geom.ok) return geom;
    if (typeof candidate.name !== 'string' || !candidate.name.trim()) candidate.name = 'Video';
    if (candidate.opacity === undefined) candidate.opacity = 1;
    return { ok: true, shape: candidate };
  }

  if (type === 'article') {
    if (typeof candidate.articleId !== 'string' || !candidate.articleId.trim()) {
      return {
        ok: false,
        error: `Article shape at index ${index} requires a non-empty string articleId`,
      };
    }
    candidate.articleId = candidate.articleId.trim();
    const geom = normalizePositiveGeometry(candidate, { width: 282, height: 150 }, index, type);
    if (!geom.ok) return geom;
    if (typeof candidate.title !== 'string' || !candidate.title.trim()) {
      candidate.title = 'Untitled Article';
    }
    if (typeof candidate.excerpt !== 'string') candidate.excerpt = '';
    return { ok: true, shape: candidate };
  }

  if (type === 'boardRef') {
    if (typeof candidate.targetBoardId !== 'string' || !candidate.targetBoardId.trim()) {
      return {
        ok: false,
        error: `boardRef shape at index ${index} requires a non-empty string targetBoardId`,
      };
    }
    candidate.targetBoardId = candidate.targetBoardId.trim();
    const geom = normalizePositiveGeometry(candidate, { width: 260, height: 130 }, index, type);
    if (!geom.ok) return geom;
    if (typeof candidate.title !== 'string' || !candidate.title.trim()) {
      candidate.title = 'Linked Board';
    }
    return { ok: true, shape: candidate };
  }

  if (type === 'pdfPage') {
    if (typeof candidate.fileName !== 'string' || !candidate.fileName.trim()) {
      return {
        ok: false,
        error: `pdfPage shape at index ${index} requires a non-empty string fileName`,
      };
    }
    candidate.fileName = candidate.fileName.trim();
    for (const urlField of ['src', 'dataUrl'] as const) {
      if (typeof candidate[urlField] === 'string' && candidate[urlField].trim()) {
        const urlCheck = validateSafeShapeUrl(candidate[urlField], {
          allowRelativePath: true,
          fieldLabel: `pdfPage ${urlField}`,
          index,
        });
        if (!urlCheck.ok) return urlCheck;
        candidate[urlField] = urlCheck.url;
      }
    }
    const geom = normalizePositiveGeometry(candidate, { width: 260, height: 190 }, index, type);
    if (!geom.ok) return geom;
    if (candidate.pageNumber === undefined) {
      candidate.pageNumber = 1;
    } else if ((candidate.pageNumber as number) < 1) {
      return { ok: false, error: `pdfPage shape at index ${index} must have pageNumber >= 1` };
    }
    if (candidate.totalPages === undefined) {
      candidate.totalPages = Math.max(1, candidate.pageNumber as number);
    } else if ((candidate.totalPages as number) < 1) {
      return { ok: false, error: `pdfPage shape at index ${index} must have totalPages >= 1` };
    }
    if (typeof candidate.excerptText !== 'string') candidate.excerptText = '';
    return { ok: true, shape: candidate };
  }

  return { ok: true, shape: candidate };
}

function validateAndNormalizeDraftShapes(
  rawShapes: unknown,
): { ok: true; shapes: Record<string, unknown>[] } | { ok: false; error: string } {
  if (!Array.isArray(rawShapes)) {
    return { ok: false, error: 'shapes must be an array' };
  }
  if (rawShapes.length > MAX_DRAFT_SHAPES) {
    return { ok: false, error: `Draft cannot exceed ${MAX_DRAFT_SHAPES} shapes` };
  }
  const usedIds = new Set<string>();
  const normalized: Record<string, unknown>[] = [];
  for (let i = 0; i < rawShapes.length; i += 1) {
    const res = normalizeSingleDraftShape(rawShapes[i], i, usedIds);
    if (!res.ok) return res;
    normalized.push(res.shape);
  }
  return { ok: true, shapes: normalized };
}

function applyDraftShapeOps(
  currentShapes: readonly Record<string, unknown>[],
  rawOps: unknown,
): { ok: true; shapes: Record<string, unknown>[] } | { ok: false; error: string } {
  if (!rawOps || typeof rawOps !== 'object' || Array.isArray(rawOps)) {
    return { ok: false, error: 'ops must be an object' };
  }
  const ops = rawOps as {
    deleteShapeIds?: unknown;
    updateShapes?: unknown;
    addShapes?: unknown;
  };

  let nextShapes = currentShapes.map((s) => cloneShapeValue(s));

  // 1. deleteShapeIds
  if (ops.deleteShapeIds !== undefined) {
    if (!Array.isArray(ops.deleteShapeIds)) {
      return { ok: false, error: 'ops.deleteShapeIds must be an array of shape IDs' };
    }
    const toDelete = new Set<string>();
    for (const rawId of ops.deleteShapeIds) {
      if (typeof rawId === 'string' && rawId.trim()) {
        toDelete.add(rawId.trim());
      }
    }
    if (toDelete.size > 0) {
      nextShapes = nextShapes.filter((shape) => {
        const id = typeof shape.id === 'string' ? shape.id : '';
        return !toDelete.has(id);
      });
    }
  }

  // 2. updateShapes (shallow merge by id, preserving id)
  if (ops.updateShapes !== undefined) {
    if (!Array.isArray(ops.updateShapes)) {
      return { ok: false, error: 'ops.updateShapes must be an array of shape patch objects' };
    }
    const indexById = new Map<string, number>();
    nextShapes.forEach((shape, idx) => {
      if (typeof shape.id === 'string') indexById.set(shape.id, idx);
    });

    for (let i = 0; i < ops.updateShapes.length; i += 1) {
      const rawPatch = ops.updateShapes[i];
      if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
        return { ok: false, error: `ops.updateShapes[${i}] must be an object` };
      }
      const patch = rawPatch as Record<string, unknown>;
      const targetId = typeof patch.id === 'string' ? patch.id.trim() : '';
      if (!targetId) {
        return { ok: false, error: `ops.updateShapes[${i}] requires a non-empty string id` };
      }
      const existingIdx = indexById.get(targetId);
      if (existingIdx === undefined) {
        return { ok: false, error: `Shape "${targetId}" not found in draft` };
      }
      const merged: Record<string, unknown> = {
        ...nextShapes[existingIdx],
        ...cloneShapeValue(patch),
        id: targetId,
      };
      const normalized = normalizeSingleDraftShape(merged, i, new Set<string>(), {
        preserveExistingId: true,
      });
      if (!normalized.ok) return normalized;
      nextShapes[existingIdx] = normalized.shape;
    }
  }

  // 3. addShapes
  if (ops.addShapes !== undefined) {
    if (!Array.isArray(ops.addShapes)) {
      return { ok: false, error: 'ops.addShapes must be an array of shape objects' };
    }
    if (nextShapes.length + ops.addShapes.length > MAX_DRAFT_SHAPES) {
      return { ok: false, error: `Draft cannot exceed ${MAX_DRAFT_SHAPES} shapes` };
    }
    const usedIds = new Set<string>();
    for (const shape of nextShapes) {
      if (typeof shape.id === 'string') usedIds.add(shape.id);
    }
    for (let i = 0; i < ops.addShapes.length; i += 1) {
      const normalized = normalizeSingleDraftShape(ops.addShapes[i], i, usedIds);
      if (!normalized.ok) return normalized;
      nextShapes.push(normalized.shape);
    }
  }

  return { ok: true, shapes: nextShapes };
}

function mapDraftListStatusFilter(
  raw: unknown,
): { ok: true; status: DraftStatus | 'active' | undefined } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, status: undefined };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'status must be a string' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, status: undefined };
  if (trimmed === 'active') return { ok: true, status: 'active' };
  if (trimmed === 'pending_review') return { ok: true, status: 'ready_for_review' };
  if (trimmed === 'rejected') return { ok: true, status: 'changes_requested' };
  if (isDraftStatus(trimmed)) return { ok: true, status: trimmed };
  return {
    ok: false,
    error: `Invalid status filter "${trimmed}". Expected one of: active, editing, ready_for_review, changes_requested, merged, discarded`,
  };
}

async function resolveMcpFallbackRole(
  scope: AuthScope,
  rbac: McpRbacContext,
): Promise<BoardRole> {
  const defaultRole =
    scope.orgId && rbac.findWorkspaceDefaultMemberRole
      ? await rbac.findWorkspaceDefaultMemberRole(scope.dataOwnerId, scope.workspaceId)
      : ('editor' as BoardRole);
  return resolveScopeDefaultBoardRole(scope, defaultRole);
}

async function checkMcpWorkspaceWrite(
  scope: AuthScope,
  rbac: McpRbacContext,
  options: { allowDraftToken?: boolean } = {},
): Promise<string | null> {
  if (!options.allowDraftToken && scope.authType === 'api_token' && scope.apiTokenAllowDirectWrite === false) {
    return 'Forbidden: direct write is disabled for this API token';
  }
  const effectiveRole = await resolveMcpFallbackRole(scope, rbac);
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
  options: {
    allowDraftToken?: boolean;
    boardOwnerId?: string;
    requireExistingBoard?: boolean;
  } = {},
): Promise<{ error: string | null; access?: Extract<ResolveBoardAccessResult, { ok: true }> }> {
  if (action === 'edit' && !options.allowDraftToken) {
    if (scope.authType === 'api_token' && scope.apiTokenAllowDirectWrite === false) {
      return { error: 'Forbidden: direct write is disabled for this API token' };
    }
  }
  const explicitOwnerId =
    typeof options.boardOwnerId === 'string' && options.boardOwnerId.trim()
      ? options.boardOwnerId.trim()
      : undefined;

  if (scope.authType === 'api_token') {
    if (explicitOwnerId && explicitOwnerId !== scope.dataOwnerId) {
      return {
        error:
          'Forbidden: API token is strictly scoped to its workspace and cannot access another workspace',
      };
    }
  }

  // Workspace API tokens MUST always pin requestedOwnerId to scope.dataOwnerId (never undefined)
  // so resolveBoardAccess cannot fall back via listMembersForActor to a collaborator board in another workspace.
  const requestedOwnerId =
    scope.authType === 'api_token' ? scope.dataOwnerId : explicitOwnerId;

  if (rbac.accessService) {
    const access = await rbac.accessService.resolveBoardAccess({
      boardId,
      actor: scope,
      requestedOwnerId,
    });
    if (!access.ok) {
      if (access.code === 'board_not_found') {
        if (options.requireExistingBoard) {
          return { error: `Board "${boardId}" not found` };
        }
        const err = action === 'edit' ? await checkMcpWorkspaceWrite(scope, rbac, options) : null;
        return { error: err };
      }
      return { error: `Forbidden: ${access.error}` };
    }
    if (scope.authType === 'api_token' && access.boardOwnerId !== scope.dataOwnerId) {
      return {
        error: 'Forbidden: API token is strictly scoped to its workspace',
      };
    }
    if (!canPerformBoardAction(access.role, action)) {
      return { error: `Forbidden: ${action} permission required on board "${boardId}"` };
    }
    return { error: null, access };
  }

  if (requestedOwnerId && requestedOwnerId !== scope.dataOwnerId) {
    return { error: 'Forbidden: cross-tenant board access denied' };
  }
  if (action === 'edit') {
    return { error: await checkMcpWorkspaceWrite(scope, rbac, options) };
  }
  return { error: null };
}

type LoadedMcpBoard = {
  boardId: string;
  boardOwnerId: string;
  workspaceId: string;
  projectId: string;
  name: string;
  snapshot: Record<string, unknown>;
  revision: number;
  updatedAt: Date;
  source: 'live_room' | 'board_snapshot';
};

async function loadMcpAuthoritativeBoard(params: {
  scope: AuthScope;
  boardId: string;
  backend: McpWorkspaceBackend;
  rbac: McpRbacContext;
  access?: Extract<ResolveBoardAccessResult, { ok: true }>;
}): Promise<LoadedMcpBoard | null> {
  const { scope, boardId, backend, rbac, access } = params;
  const targetOwnerId = access?.boardOwnerId ?? scope.dataOwnerId;

  let stored: {
    workspaceId: string;
    projectId: string;
    name: string;
    snapshot: Record<string, unknown>;
    revision: number;
    updatedAt: Date;
  } | null = null;

  if (access?.board) {
    const rawSnap =
      access.board.snapshot && typeof access.board.snapshot === 'object' && !Array.isArray(access.board.snapshot)
        ? (access.board.snapshot as Record<string, unknown>)
        : { version: 1, boardId, name: access.board.name, shapes: [] };
    stored = {
      workspaceId: access.workspaceId,
      projectId: access.projectId,
      name: access.board.name,
      snapshot: rawSnap,
      revision: access.board.revision,
      updatedAt: access.board.updatedAt,
    };
  } else {
    const fromBackend = await backend.getBoard(scope, boardId);
    if (fromBackend) {
      stored = {
        workspaceId: fromBackend.workspaceId,
        projectId: fromBackend.projectId,
        name: fromBackend.name,
        snapshot: fromBackend.snapshot,
        revision: fromBackend.revision,
        updatedAt: fromBackend.updatedAt,
      };
    }
  }

  if (rbac.roomManager.hasActiveRoom(targetOwnerId, boardId)) {
    const live = await rbac.roomManager.getAuthoritativeBoardSnapshot(targetOwnerId, boardId);
    if (live) {
      return {
        boardId,
        boardOwnerId: targetOwnerId,
        workspaceId: live.workspaceId || stored?.workspaceId || scope.workspaceId,
        projectId: live.projectId || stored?.projectId || 'default',
        name: live.name || stored?.name || boardId,
        snapshot: live.snapshot,
        revision: live.revision,
        updatedAt: stored?.updatedAt ?? new Date(),
        source: 'live_room',
      };
    }
  }

  if (!stored) return null;
  return {
    boardId,
    boardOwnerId: targetOwnerId,
    ...stored,
    source: 'board_snapshot',
  };
}

export type ResolveMcpBoardOrDraftShapesInput = {
  scope: AuthScope;
  boardId: string;
  draftId?: string;
  boardOwnerId?: string;
  deps: {
    backend: McpWorkspaceBackend;
    rbac: McpRbacContext;
  };
};

export type ResolveMcpBoardOrDraftShapesResult =
  | {
      ok: true;
      boardId: string;
      boardOwnerId: string;
      boardName: string;
      revision: number;
      role: BoardRole;
      canEdit: boolean;
      source: 'draft' | 'live_room' | 'board_snapshot';
      shapes: Record<string, unknown>[];
      snapshot: Record<string, unknown>;
      draft?: BoardDraftRecord;
      access?: Extract<ResolveBoardAccessResult, { ok: true }>;
      rlsCtx: DbRlsContext;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Shared MCP RBAC + live-room/draft resolution helper used by `check_board_layout`
 * and exposed as the integration seam for Wave 2 `render_board_preview`.
 */
export async function resolveMcpBoardOrDraftShapes(
  input: ResolveMcpBoardOrDraftShapesInput,
): Promise<ResolveMcpBoardOrDraftShapesResult> {
  const rawBoardId = typeof input.boardId === 'string' ? input.boardId.trim() : '';
  if (!rawBoardId) return { ok: false, error: 'boardId is required' };
  const boardId = normalizeBoardId(rawBoardId);
  const requestedOwnerId =
    typeof input.boardOwnerId === 'string' && input.boardOwnerId.trim()
      ? input.boardOwnerId.trim()
      : undefined;

  const rbacCheck = await checkMcpBoardAction(input.scope, boardId, 'view', input.deps.rbac, {
    boardOwnerId: requestedOwnerId,
    requireExistingBoard: true,
  });
  if (rbacCheck.error) return { ok: false, error: rbacCheck.error };

  const boardOwnerId = rbacCheck.access?.boardOwnerId ?? input.scope.dataOwnerId;
  const role = rbacCheck.access?.role ?? (await resolveMcpFallbackRole(input.scope, input.deps.rbac));
  const canEdit = canEditBoard(role);
  const rlsCtx = buildMcpDraftRlsCtx(input.scope, boardOwnerId, rbacCheck.access);

  const trimmedDraftId =
    typeof input.draftId === 'string' && input.draftId.trim() ? input.draftId.trim() : undefined;

  if (trimmedDraftId) {
    const draft = await input.deps.rbac.draftService.getDraft(
      boardOwnerId,
      boardId,
      trimmedDraftId,
      rlsCtx,
    );
    if (!draft) {
      return { ok: false, error: `Draft "${trimmedDraftId}" not found on board "${rawBoardId}"` };
    }
    const snapshot =
      draft.draftSnapshot && typeof draft.draftSnapshot === 'object' && !Array.isArray(draft.draftSnapshot)
        ? (draft.draftSnapshot as Record<string, unknown>)
        : { version: 1, boardId, shapes: extractShapesFromSnapshot(draft.draftSnapshot) };
    const shapes = extractShapesFromSnapshot(draft.draftSnapshot);
    const boardName =
      (typeof snapshot.name === 'string' && snapshot.name.trim()) ||
      rbacCheck.access?.board.name ||
      draft.title ||
      boardId;
    return {
      ok: true,
      boardId,
      boardOwnerId,
      boardName,
      revision: draft.baseRevision,
      role,
      canEdit,
      source: 'draft',
      shapes,
      snapshot,
      draft,
      access: rbacCheck.access,
      rlsCtx,
    };
  }

  const board = await loadMcpAuthoritativeBoard({
    scope: input.scope,
    boardId,
    backend: input.deps.backend,
    rbac: input.deps.rbac,
    access: rbacCheck.access,
  });
  if (!board) {
    return { ok: false, error: `Board "${rawBoardId}" not found` };
  }
  const shapes = extractShapesFromSnapshot(board.snapshot);
  return {
    ok: true,
    boardId,
    boardOwnerId,
    boardName: board.name,
    revision: board.revision,
    role,
    canEdit,
    source: board.source,
    shapes,
    snapshot: board.snapshot,
    access: rbacCheck.access,
    rlsCtx,
  };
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
  if (
    scope.authType === 'api_token' &&
    typeof args.boardOwnerId === 'string' &&
    args.boardOwnerId.trim() &&
    args.boardOwnerId.trim() !== scope.dataOwnerId
  ) {
    return toolError(
      'Forbidden: API token is strictly scoped to its workspace and cannot access another workspace',
    );
  }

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
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;
      const rbacCheck = await checkMcpBoardAction(scope, normalizedBoardId, 'view', rbac, {
        boardOwnerId: requestedOwnerId,
        requireExistingBoard: true,
      });
      if (rbacCheck.error) return toolError(rbacCheck.error);
      const board = await loadMcpAuthoritativeBoard({
        scope,
        boardId: normalizedBoardId,
        backend,
        rbac,
        access: rbacCheck.access,
      });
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

      trackAttributionMilestoneSafely(scope.actorUserId, 'first_board');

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
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;

      // Do NOT pre-reject api_token with allowDirectWrite === false: it routes into an isolated Draft!
      const rbacCheck = await checkMcpBoardAction(scope, boardId, 'edit', rbac, {
        allowDraftToken: true,
        boardOwnerId: requestedOwnerId,
        requireExistingBoard: true,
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
        const rlsCtx = buildMcpDraftRlsCtx(scope, targetOwnerId, rbacCheck.access);
        const existingDraft = await rbac.draftService.repo.findActiveEditingByActor(
          targetOwnerId,
          boardId,
          scope.actorUserId,
          'mcp_agent',
          rlsCtx,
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
          rlsCtx,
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
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;

      const existingArticle = await backend.getArticle(scope, articleId);
      const effectiveBoardId = requestedBoardId ?? existingArticle?.boardId ?? null;

      const content = textToArticleContent(markdown);
      const html = articleContentToHtml(markdown);
      const excerpt = makeExcerpt(markdown);

      if (effectiveBoardId) {
        const rbacCheck = await checkMcpBoardAction(scope, effectiveBoardId, 'edit', rbac, {
          allowDraftToken: true,
          boardOwnerId: requestedOwnerId,
          requireExistingBoard: true,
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
          const rlsCtx = buildMcpDraftRlsCtx(scope, targetOwnerId, rbacCheck.access);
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
            rlsCtx,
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

    case 'create_draft': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');
      const boardId = normalizeBoardId(rawBoardId);
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;

      const rbacCheck = await checkMcpBoardAction(scope, boardId, 'edit', rbac, {
        allowDraftToken: true,
        boardOwnerId: requestedOwnerId,
        requireExistingBoard: true,
      });
      if (rbacCheck.error) return toolError(rbacCheck.error);

      const board = await loadMcpAuthoritativeBoard({
        scope,
        boardId,
        backend,
        rbac,
        access: rbacCheck.access,
      });
      if (!board) return toolError(`Board "${rawBoardId}" not found`);

      const baseSnapshot = cloneShapeValue(board.snapshot);
      let draftSnapshot: Record<string, unknown>;
      if (args.shapes !== undefined) {
        const validated = validateAndNormalizeDraftShapes(args.shapes);
        if (!validated.ok) return toolError(validated.error);
        draftSnapshot = {
          ...cloneShapeValue(board.snapshot),
          version: 1,
          boardId,
          workspaceId: board.workspaceId,
          projectId: board.projectId,
          name: board.name,
          savedAt: new Date().toISOString(),
          shapes: validated.shapes,
        };
      } else {
        draftSnapshot = cloneShapeValue(board.snapshot);
      }

      if (args.articleDiffs !== undefined && !Array.isArray(args.articleDiffs)) {
        return toolError('articleDiffs must be an array');
      }
      const articleDiffs =
        args.articleDiffs !== undefined ? normalizeArticleDraftDiffs(args.articleDiffs) : null;

      const actor = resolveMcpDraftActor(scope);
      const maxActiveDrafts = await rbac.getMaxActiveDrafts(board.boardOwnerId, rbacCheck.access);
      const rlsCtx = buildMcpDraftRlsCtx(scope, board.boardOwnerId, rbacCheck.access);

      const created = await rbac.draftService.createDraft({
        boardOwnerId: board.boardOwnerId,
        boardId,
        baseRevision: board.revision,
        baseSnapshot,
        draftSnapshot,
        articleDiffs,
        title: typeof args.title === 'string' ? args.title : '',
        summary: typeof args.summary === 'string' ? args.summary : '',
        status: 'editing',
        actorType: actor.actorType,
        actorUserId: actor.actorUserId,
        actorName: actor.actorName,
        maxActiveDrafts,
        rlsCtx,
      });

      if (!created.ok) {
        return toolError(
          `draft_limit_reached: Free workspace allows at most ${created.maxActiveDrafts} active draft per board. Update or discard the existing active draft, or upgrade to Premium for unlimited parallel drafts.`,
        );
      }

      rbac.roomManager.broadcastDraftEvent(board.boardOwnerId, boardId, {
        action: 'created',
        draft: created.summary,
        activeDraftCount: created.activeDraftCount,
      });

      const reviewUrl = buildMcpDraftReviewUrl({
        boardId,
        draftId: created.summary.draftId,
        boardOwnerId: board.boardOwnerId,
        actorUserId: scope.actorUserId,
      });

      return toolSuccess({
        draftId: created.summary.draftId,
        boardId,
        boardOwnerId: board.boardOwnerId,
        status: created.summary.status,
        baseRevision: created.summary.baseRevision,
        title: created.summary.title,
        summary: created.summary.summary,
        actorType: created.summary.actorType,
        actorName: created.summary.actorName,
        changeSummary: created.summary.changeSummary,
        reviewUrl,
        activeDraftCount: created.activeDraftCount,
      });
    }

    case 'update_draft': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');
      const draftId = typeof args.draftId === 'string' ? args.draftId.trim() : '';
      if (!draftId) return toolError('draftId is required');

      const boardId = normalizeBoardId(rawBoardId);
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;

      const rbacCheck = await checkMcpBoardAction(scope, boardId, 'edit', rbac, {
        allowDraftToken: true,
        boardOwnerId: requestedOwnerId,
        requireExistingBoard: true,
      });
      if (rbacCheck.error) return toolError(rbacCheck.error);

      const targetOwnerId = rbacCheck.access?.boardOwnerId ?? scope.dataOwnerId;
      const rlsCtx = buildMcpDraftRlsCtx(scope, targetOwnerId, rbacCheck.access);
      const existing = await rbac.draftService.getDraft(targetOwnerId, boardId, draftId, rlsCtx);
      if (!existing) {
        return toolError(`Draft "${draftId}" not found on board "${rawBoardId}"`);
      }

      if (existing.status === 'merged' || existing.status === 'discarded') {
        return toolError(`Draft "${draftId}" has status "${existing.status}" and cannot be edited`);
      }

      let nextShapes = extractShapesFromSnapshot(existing.draftSnapshot);
      let shapesChanged = false;

      if (args.shapes !== undefined) {
        const validated = validateAndNormalizeDraftShapes(args.shapes);
        if (!validated.ok) return toolError(validated.error);
        nextShapes = validated.shapes;
        shapesChanged = true;
      }

      if (args.ops !== undefined) {
        const applied = applyDraftShapeOps(nextShapes, args.ops);
        if (!applied.ok) return toolError(applied.error);
        nextShapes = applied.shapes;
        shapesChanged = true;
      }

      if (args.articleDiffs !== undefined && !Array.isArray(args.articleDiffs)) {
        return toolError('articleDiffs must be an array');
      }

      const existingSnapObj =
        existing.draftSnapshot &&
        typeof existing.draftSnapshot === 'object' &&
        !Array.isArray(existing.draftSnapshot)
          ? (existing.draftSnapshot as Record<string, unknown>)
          : { version: 1, boardId };

      const nextDraftSnapshot = shapesChanged
        ? {
            ...cloneShapeValue(existingSnapObj),
            version: 1,
            boardId,
            savedAt: new Date().toISOString(),
            shapes: nextShapes,
          }
        : undefined;

      const articleDiffsChanged = args.articleDiffs !== undefined;
      const nextStatus =
        shapesChanged || articleDiffsChanged ? ('editing' as const) : undefined;

      const updated = await rbac.draftService.updateDraft(
        targetOwnerId,
        boardId,
        draftId,
        {
          ...(nextDraftSnapshot !== undefined ? { draftSnapshot: nextDraftSnapshot } : {}),
          ...(articleDiffsChanged
            ? { articleDiffs: normalizeArticleDraftDiffs(args.articleDiffs) }
            : {}),
          ...(typeof args.title === 'string' ? { title: args.title } : {}),
          ...(typeof args.summary === 'string' ? { summary: args.summary } : {}),
          ...(nextStatus !== undefined ? { status: nextStatus } : {}),
          ...(shapesChanged ? { layoutReport: null } : {}),
        },
        rlsCtx,
      );

      if (!updated.ok) {
        return toolError(updated.error);
      }

      rbac.roomManager.broadcastDraftEvent(targetOwnerId, boardId, {
        action: 'updated',
        draft: updated.summary,
        activeDraftCount: updated.activeDraftCount,
      });

      const reviewUrl = buildMcpDraftReviewUrl({
        boardId,
        draftId: updated.summary.draftId,
        boardOwnerId: targetOwnerId,
        actorUserId: scope.actorUserId,
      });

      return toolSuccess({
        draftId: updated.summary.draftId,
        boardId,
        boardOwnerId: targetOwnerId,
        status: updated.summary.status,
        baseRevision: updated.summary.baseRevision,
        title: updated.summary.title,
        summary: updated.summary.summary,
        actorType: updated.summary.actorType,
        actorName: updated.summary.actorName,
        shapeCount: nextShapes.length,
        changeSummary: updated.summary.changeSummary,
        reviewUrl,
        updatedAt: updated.summary.updatedAt,
        activeDraftCount: updated.activeDraftCount,
      });
    }

    case 'list_drafts': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');
      const boardId = normalizeBoardId(rawBoardId);
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;

      const statusParsed = mapDraftListStatusFilter(args.status);
      if (!statusParsed.ok) return toolError(statusParsed.error);

      const rbacCheck = await checkMcpBoardAction(scope, boardId, 'view', rbac, {
        boardOwnerId: requestedOwnerId,
        requireExistingBoard: true,
      });
      if (rbacCheck.error) return toolError(rbacCheck.error);

      const targetOwnerId = rbacCheck.access?.boardOwnerId ?? scope.dataOwnerId;
      const rlsCtx = buildMcpDraftRlsCtx(scope, targetOwnerId, rbacCheck.access);

      const { drafts, activeDraftCount } = await rbac.draftService.listDrafts(
        targetOwnerId,
        boardId,
        {
          status: statusParsed.status,
          rlsCtx,
        },
      );

      return toolSuccess({
        boardId,
        boardOwnerId: targetOwnerId,
        activeDraftCount,
        drafts: drafts.map((draft) => ({
          draftId: draft.draftId,
          boardId: draft.boardId,
          boardOwnerId: draft.boardOwnerId,
          status: draft.status,
          title: draft.title,
          summary: draft.summary,
          actorType: draft.actorType,
          actorName: draft.actorName,
          baseRevision: draft.baseRevision,
          changeSummary: draft.changeSummary,
          layoutReport: draft.layoutReport ?? null,
          reviewNote: draft.reviewNote ?? null,
          reviewUrl: buildMcpDraftReviewUrl({
            boardId: draft.boardId,
            draftId: draft.draftId,
            boardOwnerId: draft.boardOwnerId,
            actorUserId: scope.actorUserId,
          }),
          createdAt: draft.createdAt,
          updatedAt: draft.updatedAt,
        })),
      });
    }

    case 'submit_draft': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');
      const draftId = typeof args.draftId === 'string' ? args.draftId.trim() : '';
      if (!draftId) return toolError('draftId is required');

      const boardId = normalizeBoardId(rawBoardId);
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;

      const rbacCheck = await checkMcpBoardAction(scope, boardId, 'edit', rbac, {
        allowDraftToken: true,
        boardOwnerId: requestedOwnerId,
        requireExistingBoard: true,
      });
      if (rbacCheck.error) return toolError(rbacCheck.error);

      const targetOwnerId = rbacCheck.access?.boardOwnerId ?? scope.dataOwnerId;
      const rlsCtx = buildMcpDraftRlsCtx(scope, targetOwnerId, rbacCheck.access);
      const existing = await rbac.draftService.getDraft(targetOwnerId, boardId, draftId, rlsCtx);
      if (!existing) {
        return toolError(`Draft "${draftId}" not found on board "${rawBoardId}"`);
      }

      if (existing.status !== 'editing' && existing.status !== 'ready_for_review') {
        return toolError(
          `Draft "${draftId}" has status "${existing.status}" and cannot be submitted directly. Only drafts in "editing" or "ready_for_review" status may be submitted.`,
        );
      }

      const draftShapes = extractShapesFromSnapshot(existing.draftSnapshot);
      let layoutReport: BoardLayoutCheckReport;
      try {
        layoutReport = checkBoardLayout(draftShapes);
      } catch (err) {
        logger.warn({ err, boardId, draftId }, 'Failed to run layout check during MCP submit_draft');
        return toolError(
          `Failed to check board layout before submit: ${err instanceof Error ? err.message : 'unexpected layout check error'}`,
        );
      }

      const updated = await rbac.draftService.updateDraft(
        targetOwnerId,
        boardId,
        draftId,
        {
          ...(typeof args.title === 'string' ? { title: args.title } : {}),
          ...(typeof args.summary === 'string' ? { summary: args.summary } : {}),
          status: 'ready_for_review',
          layoutReport,
        },
        rlsCtx,
      );

      if (!updated.ok) {
        return toolError(updated.error);
      }

      rbac.roomManager.broadcastDraftEvent(targetOwnerId, boardId, {
        action: 'ready_for_review',
        draft: updated.summary,
        activeDraftCount: updated.activeDraftCount,
      });

      const reviewUrl = buildMcpDraftReviewUrl({
        boardId,
        draftId: updated.summary.draftId,
        boardOwnerId: targetOwnerId,
        actorUserId: scope.actorUserId,
      });

      return toolSuccess({
        draftId: updated.summary.draftId,
        boardId,
        boardOwnerId: targetOwnerId,
        status: updated.summary.status,
        title: updated.summary.title,
        summary: updated.summary.summary,
        reviewUrl,
        changeSummary: updated.summary.changeSummary,
        layoutReport,
        activeDraftCount: updated.activeDraftCount,
      });
    }

    case 'check_board_layout': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');
      const draftId =
        typeof args.draftId === 'string' && args.draftId.trim() ? args.draftId.trim() : undefined;
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;

      let frameId: string | undefined;
      if (args.frameId !== undefined) {
        if (typeof args.frameId !== 'string' || !args.frameId.trim()) {
          return toolError('frameId must be a non-empty string when provided');
        }
        frameId = args.frameId.trim();
      }

      const resolved = await resolveMcpBoardOrDraftShapes({
        scope,
        boardId: rawBoardId,
        draftId,
        boardOwnerId: requestedOwnerId,
        deps: { backend, rbac },
      });
      if (!resolved.ok) return toolError(resolved.error);

      let report: BoardLayoutCheckReport;
      try {
        report = checkBoardLayout(resolved.shapes, frameId !== undefined ? { frameId } : {});
      } catch (err) {
        if (err instanceof LayoutTargetNotFoundError) {
          return toolError(err.message);
        }
        logger.warn({ err, boardId: resolved.boardId, draftId }, 'Failed to run MCP check_board_layout');
        return toolError(
          `Failed to check board layout: ${err instanceof Error ? err.message : 'unexpected layout check error'}`,
        );
      }

      if (
        !frameId &&
        resolved.draft &&
        resolved.canEdit &&
        isActiveDraftStatus(resolved.draft.status)
      ) {
        await rbac.draftService.updateDraft(
          resolved.boardOwnerId,
          resolved.boardId,
          resolved.draft.draftId,
          { layoutReport: report },
          resolved.rlsCtx,
        );
      }

      return toolSuccess({
        ...report,
        boardId: resolved.boardId,
        boardOwnerId: resolved.boardOwnerId,
        ...(resolved.draft ? { draftId: resolved.draft.draftId } : {}),
        ...(frameId ? { frameId } : {}),
      });
    }

    case 'render_board_preview': {
      const rawBoardId = typeof args.boardId === 'string' ? args.boardId.trim() : '';
      if (!rawBoardId) return toolError('boardId is required');

      const draftId =
        typeof args.draftId === 'string' && args.draftId.trim() ? args.draftId.trim() : undefined;
      const requestedOwnerId =
        typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
          ? args.boardOwnerId.trim()
          : undefined;
      const frameId =
        typeof args.frameId === 'string' && args.frameId.trim() ? args.frameId.trim() : undefined;

      let resolvedTheme: BoardPreviewTheme = 'light';
      if (args.theme !== undefined) {
        if (args.theme !== 'light' && args.theme !== 'dark') {
          return toolError('theme must be "light" or "dark"');
        }
        resolvedTheme = args.theme;
      }

      let parsedBBox: BoardPreviewBBox | undefined;
      if (args.bbox !== undefined) {
        if (!args.bbox || typeof args.bbox !== 'object' || Array.isArray(args.bbox)) {
          return toolError(
            'bbox must be an object with finite numeric properties { x, y, width, height } and width > 0, height > 0',
          );
        }
        const candidate = args.bbox as Record<string, unknown>;
        const x = candidate.x;
        const y = candidate.y;
        const width = candidate.width;
        const height = candidate.height;
        if (
          typeof x !== 'number' ||
          !Number.isFinite(x) ||
          typeof y !== 'number' ||
          !Number.isFinite(y) ||
          typeof width !== 'number' ||
          !Number.isFinite(width) ||
          typeof height !== 'number' ||
          !Number.isFinite(height) ||
          width <= 0 ||
          height <= 0
        ) {
          return toolError(
            'bbox must have finite numeric x, y, width, height with width > 0 and height > 0',
          );
        }
        parsedBBox = { x, y, width, height };
      }

      const resolved = await resolveMcpBoardOrDraftShapes({
        scope,
        boardId: rawBoardId,
        draftId,
        boardOwnerId: requestedOwnerId,
        deps: { backend, rbac },
      });
      if (!resolved.ok) return toolError(resolved.error);

      try {
        const preview = await renderBoardPreview(resolved.shapes as BoardShape[], {
          frameId,
          bbox: parsedBBox,
          theme: resolvedTheme,
        });

        const resolvedDraftId = resolved.draft?.draftId;
        return {
          content: [
            {
              type: 'image',
              data: preview.pngBase64,
              mimeType: 'image/png',
            },
            {
              type: 'text',
              text: JSON.stringify(
                {
                  boardId: resolved.boardId,
                  draftId: resolvedDraftId ?? null,
                  width: preview.width,
                  height: preview.height,
                  shapeCount: preview.shapeCount,
                  croppedBy: preview.croppedBy,
                  theme: resolvedTheme,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        if (err instanceof PreviewTargetNotFoundError) {
          return toolError(err.message);
        }
        logger.warn({ err, boardId: resolved.boardId, draftId }, 'Failed to render MCP board preview');
        return toolError(
          `Failed to render board preview: ${err instanceof Error ? err.message : 'unexpected render error'}`,
        );
      }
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

      const toolResult = await executeMcpTool(
        backend,
        scope,
        toolName,
        toolArgs,
        rbac,
      );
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
          await Promise.all(
            payload.map((item) =>
              handleSingleRpcMessage(item, auth.scope, backend, rbac),
            ),
          )
        ).filter((res): res is JsonRpcResponse => res !== null);

        if (responses.length === 0) {
          return context.body(null, 202);
        }
        return context.json(responses);
      }

      const response = await handleSingleRpcMessage(
        payload,
        auth.scope,
        backend,
        rbac,
      );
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
