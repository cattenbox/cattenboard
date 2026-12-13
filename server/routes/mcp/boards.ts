import { randomUUID } from 'node:crypto';
import { parseBaseRevision } from '../../boardSave';
import { trackAttributionMilestoneSafely } from '../../lib/attribution';
import { normalizeGeneratedDiagramContent, type GeneratedMindmapNode } from '../../lib/diagram';
import {
  buildDiagramShapesForBoard,
  serializeBoardToMermaid,
  validateAndNormalizeAppendedShapes,
} from '../../lib/mermaidBoard';
import { normalizeArticleId, normalizeBoardId, normalizeProjectId } from '../../lib/validation';
import {
  buildMcpDraftRlsCtx, resolveMcpWritePolicy,
  checkMcpWorkspaceWrite,
  checkMcpBoardAction,
  loadMcpAuthoritativeBoard,
} from './access';
import { type McpToolContext, type McpToolArgs, type McpTool, toolSuccess, toolError } from './tool';

export const boardTools = [
  {
    name: 'list_boards',
    description: 'List whiteboard canvases in the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID filter.' },
      },
    },
    execute: listBoards,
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
    execute: readBoard,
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
    execute: createDiagramBoard,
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
    execute: appendShapesToBoard,
  },
] as const satisfies readonly McpTool[];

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

async function listBoards({ backend, scope }: McpToolContext, args: McpToolArgs) {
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

async function readBoard({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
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

async function createDiagramBoard({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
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

async function appendShapesToBoard({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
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

  const policy = resolveMcpWritePolicy(scope, rbac, targetOwnerId, boardId, args.forceDraft === true);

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
