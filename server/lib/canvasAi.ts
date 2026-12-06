import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/bun';
import type { Context } from 'hono';
import type { BoardAiClusterItem } from '../../shared/aiJobs';
import {
  canEditBoard,
  type ArticleDraftDiffEntry,
  type BoardDraftDetail,
} from '../../shared/collaboration';
import type { AiJobService } from '../aiJobs';
import { isSafeAiInput } from '../aiSafety';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import {
  defaultBoardDraftService,
  serializeBoardDraftDetail,
  type BoardDraftService,
} from '../boardDrafts';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { moderatePrompt } from '../creem';
import { buildRlsContextFromAuth } from '../db/rls';
import type { JobDispatcher } from '../jobs/dispatcher';
import { logger } from '../logger';
import { enqueueAsyncAiJob, isAsyncAiRequest } from '../routes/aiJobs';
import {
  enforceAiUsageLimit,
  fetchAiGatewayChat,
  respondWithGatewayUpstreamError,
} from './aiUsage';
import { articleContentToHtml, textToArticleContent } from './articleContent';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from './auth';
import { normalizeGeneratedDiagramContent, type GeneratedDiagramContent } from './diagram';
import { computeDraftThreeWayDiff, extractShapesFromSnapshot } from './draftMerge';
import { checkActiveDraftQuota, evaluateBuiltInAiDraftPolicy } from './draftPolicy';
import type { resolveGenerationAgent } from './generationAgents';
import { buildDiagramShapesForBoard } from './mermaidBoard';
import {
  buildNeonAiChatRequestBody,
  buildNeonAiGatewayHeaders,
  extractGatewayText,
  extractJsonObject,
  getNeonAiGatewayConfig,
  type NeonAiGatewayConfig,
} from './neonAiGateway';
import { makeExcerpt, normalizeArticleId, normalizeBoardId, normalizeProjectId } from './validation';

export const CLUSTER_COLOR_PALETTE = [
  '#fef08a',
  '#bfdbfe',
  '#bbf7d0',
  '#fbcfe8',
  '#ddd6fe',
  '#fed7aa',
];

export type ClusterInputItem = {
  id: string;
  text: string;
  type?: string;
};

export type ClusterGroup = {
  title: string;
  color: string;
  itemIds: string[];
};

export type ClusterResult = {
  clusters: ClusterGroup[];
  summary: string;
  actionItems: string[];
};

export type SynthesisNodeInput = {
  id: string;
  title: string;
  type?: string;
};

export type SynthesisEdgeInput = {
  from: string;
  to: string;
  label?: string;
};

export type SynthesizedArticleResult = {
  title: string;
  excerpt: string;
  markdown: string;
  content: ReturnType<typeof textToArticleContent>;
  html: string;
};

export type CanvasAiDeps = {
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  moderate?: typeof moderatePrompt;
  enforceUsage?: typeof enforceAiUsageLimit;
  callAiGateway?: typeof fetchAiGatewayChat;
  getGatewayConfig?: () => NeonAiGatewayConfig | null;
  resolveGenerationAgent?: typeof resolveGenerationAgent;
  draftService?: BoardDraftService;
  roomManager?: CollaborationRoomManager;
  aiJobService?: AiJobService;
  jobDispatcher?: JobDispatcher;
};

export type ResolvedAiDraftContext =
  | {
      ok: true;
      routeToDraft: false;
      access: Extract<ResolveBoardAccessResult, { ok: true }> | null;
      boardId: string | null;
    }
  | {
      ok: true;
      routeToDraft: true;
      reason: 'multiplayer_active' | 'user_preference';
      access: Extract<ResolveBoardAccessResult, { ok: true }>;
      boardId: string;
      shareToken?: string;
    }
  | {
      ok: false;
      response: Response;
    };

/**
 * Verifies board AI permissions, evaluates the built-in AI Draft routing policy,
 * and enforces the Free-tier active Draft cap BEFORE spending Neon AI Gateway credits.
 */
export async function resolveBuiltInAiDraftContext(
  context: Context,
  scope: AuthScope,
  body: Record<string, unknown>,
  deps: {
    resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
    draftService?: BoardDraftService;
    roomManager?: CollaborationRoomManager;
  } = {},
): Promise<ResolvedAiDraftContext> {
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const draftService = deps.draftService ?? defaultBoardDraftService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;

  const rawBoardId = typeof body.boardId === 'string' ? body.boardId.trim() : '';
  if (!rawBoardId) {
    if (!canEditBoard(resolveScopeDefaultBoardRole(scope))) {
      return {
        ok: false,
        response: context.json({ error: 'Forbidden', code: 'forbidden' }, 403),
      };
    }
    return { ok: true, routeToDraft: false, access: null, boardId: null };
  }

  const requestedOwnerId =
    typeof body.boardOwnerId === 'string' && body.boardOwnerId.trim()
      ? body.boardOwnerId.trim()
      : typeof body.ownerId === 'string' && body.ownerId.trim()
        ? body.ownerId.trim()
        : (
            context.req.query('owner') ??
            context.req.query('boardOwnerId') ??
            context.req.header('x-board-owner-id') ??
            ''
          ).trim() || undefined;
  const shareToken =
    typeof body.shareToken === 'string' && body.shareToken.trim()
      ? body.shareToken.trim()
      : (
          context.req.query('share') ??
          context.req.query('shareToken') ??
          context.req.header('x-share-token') ??
          ''
        ).trim() || undefined;

  const isApiToken = scope.authType === 'api_token';
  if (isApiToken && requestedOwnerId && requestedOwnerId !== scope.dataOwnerId) {
    return {
      ok: false,
      response: context.json({ error: 'Forbidden', code: 'forbidden' }, 403),
    };
  }

  const boardId = normalizeBoardId(rawBoardId);
  const access = await resolveAccess({
    boardId,
    actor: scope,
    requestedOwnerId: isApiToken ? scope.dataOwnerId : requestedOwnerId,
    shareToken: isApiToken ? undefined : shareToken,
  });
  if (!access.ok) {
    return {
      ok: false,
      response: context.json({ error: access.error, code: access.code }, access.status),
    };
  }
  if (isApiToken && access.boardOwnerId !== scope.dataOwnerId) {
    return {
      ok: false,
      response: context.json({ error: 'Forbidden', code: 'forbidden' }, 403),
    };
  }
  if (!canPerformBoardAction(access.role, 'ai')) {
    return {
      ok: false,
      response: context.json({ error: 'Forbidden', code: 'forbidden' }, 403),
    };
  }

  const forceDraftForApiToken = isApiToken && !scope.apiTokenAllowDirectWrite;
  const activeHumanPeers = roomManager.getActiveHumanPeerCount(access.boardOwnerId, boardId);
  const policy = evaluateBuiltInAiDraftPolicy({
    activeHumanPeers,
    preferDraft: body.preferDraft === true || forceDraftForApiToken,
  });

  if (!policy.routeToDraft) {
    return { ok: true, routeToDraft: false, access, boardId };
  }

  // Enforce Free-tier active draft quota BEFORE consuming Neon AI Gateway credits.
  const rlsCtx = isApiToken
    ? {
        ownerId: access.boardOwnerId,
        actorUserId: scope.actorUserId,
        systemBypass: true,
      }
    : buildRlsContextFromAuth(scope, {
        ownerId: access.boardOwnerId,
        orgRole: access.role,
        shareToken,
      });
  const activeDraftCount = await draftService.countActiveDrafts(
    access.boardOwnerId,
    boardId,
    rlsCtx,
  );
  const quota = checkActiveDraftQuota({
    activeDraftCount,
    maxActiveDrafts: access.entitlements.maxActiveDrafts,
  });
  if (!quota.allowed) {
    return {
      ok: false,
      response: context.json(
        {
          error: quota.error,
          code: quota.error,
          maxActiveDrafts: quota.maxActiveDrafts,
        },
        402,
      ),
    };
  }

  return {
    ok: true,
    routeToDraft: true,
    reason: policy.reason as 'multiplayer_active' | 'user_preference',
    access,
    boardId,
    shareToken,
  };
}

function computeShapesBoundingBox(shapes: readonly Record<string, unknown>[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of shapes) {
    const x = typeof shape.x === 'number' && Number.isFinite(shape.x) ? shape.x : null;
    const y = typeof shape.y === 'number' && Number.isFinite(shape.y) ? shape.y : null;
    if (x !== null && y !== null) {
      const w = typeof shape.width === 'number' && Number.isFinite(shape.width) ? shape.width : 160;
      const h = typeof shape.height === 'number' && Number.isFinite(shape.height) ? shape.height : 80;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    } else if (Array.isArray(shape.points)) {
      const pts = shape.points as unknown[];
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const px = pts[i];
        const py = pts[i + 1];
        if (typeof px === 'number' && typeof py === 'number') {
          minX = Math.min(minX, px);
          minY = Math.min(minY, py);
          maxX = Math.max(maxX, px);
          maxY = Math.max(maxY, py);
        }
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function offsetShapesForPlacement(
  shapes: readonly Record<string, unknown>[],
  dx: number,
  dy: number,
  existingIds: Set<string>,
): Record<string, unknown>[] {
  const idMap = new Map<string, string>();
  for (const shape of shapes) {
    const origId = typeof shape.id === 'string' && shape.id ? shape.id : `ai-${randomUUID().slice(0, 8)}`;
    let nextId = origId;
    while (existingIds.has(nextId)) {
      nextId = `${origId}-${randomUUID().slice(0, 6)}`;
    }
    existingIds.add(nextId);
    idMap.set(origId, nextId);
  }

  return shapes.map((shape) => {
    const origId = typeof shape.id === 'string' ? shape.id : '';
    const next: Record<string, unknown> = {
      ...shape,
      id: idMap.get(origId) ?? `ai-${randomUUID().slice(0, 8)}`,
    };
    if (typeof next.x === 'number') next.x = next.x + dx;
    if (typeof next.y === 'number') next.y = next.y + dy;
    if (Array.isArray(next.points)) {
      next.points = (next.points as number[]).map((v, idx) => (idx % 2 === 0 ? v + dx : v + dy));
    }
    if (typeof next.startBindingId === 'string' && idMap.has(next.startBindingId)) {
      next.startBindingId = idMap.get(next.startBindingId);
    }
    if (typeof next.endBindingId === 'string' && idMap.has(next.endBindingId)) {
      next.endBindingId = idMap.get(next.endBindingId);
    }
    if (typeof next.frameId === 'string' && idMap.has(next.frameId)) {
      next.frameId = idMap.get(next.frameId);
    }
    return next;
  });
}

export async function saveBuiltInAiDraft(params: {
  scope: AuthScope;
  access: Extract<ResolveBoardAccessResult, { ok: true }>;
  boardId: string;
  shareToken?: string;
  title: string;
  summary: string;
  buildDraft: (baseSnapshot: Record<string, unknown>, baseShapes: Record<string, unknown>[]) => {
    draftShapes: Record<string, unknown>[];
    articleDiffs?: ArticleDraftDiffEntry[] | null;
  };
  draftService?: BoardDraftService;
  roomManager?: CollaborationRoomManager;
}): Promise<
  | { ok: true; draft: BoardDraftDetail; activeDraftCount: number }
  | { ok: false; status: 402; error: 'draft_limit_reached'; maxActiveDrafts: number }
> {
  const draftService = params.draftService ?? defaultBoardDraftService;
  const roomManager = params.roomManager ?? defaultCollaborationRoomManager;

  let baseSnapshot: Record<string, unknown>;
  let baseRevision: number;
  if (roomManager.hasActiveRoom(params.access.boardOwnerId, params.boardId)) {
    const live = await roomManager.getAuthoritativeBoardSnapshot(
      params.access.boardOwnerId,
      params.boardId,
    );
    if (live) {
      baseSnapshot = live.snapshot;
      baseRevision = live.revision;
    } else {
      baseSnapshot = (params.access.board.snapshot ?? { shapes: [] }) as Record<string, unknown>;
      baseRevision = params.access.board.revision;
    }
  } else {
    baseSnapshot = (params.access.board.snapshot ?? { shapes: [] }) as Record<string, unknown>;
    baseRevision = params.access.board.revision;
  }

  const baseShapes = extractShapesFromSnapshot(baseSnapshot);
  const { draftShapes, articleDiffs = null } = params.buildDraft(baseSnapshot, baseShapes);
  const draftSnapshot: Record<string, unknown> = {
    ...baseSnapshot,
    shapes: draftShapes,
    savedAt: new Date().toISOString(),
  };

  const isApiToken = params.scope.authType === 'api_token';
  const rlsCtx = isApiToken
    ? {
        ownerId: params.access.boardOwnerId,
        actorUserId: params.scope.actorUserId,
        systemBypass: true,
      }
    : buildRlsContextFromAuth(params.scope, {
        ownerId: params.access.boardOwnerId,
        orgRole: params.access.role,
        shareToken: params.shareToken,
      });

  const created = await draftService.createDraft({
    boardOwnerId: params.access.boardOwnerId,
    boardId: params.boardId,
    baseRevision,
    baseSnapshot,
    draftSnapshot,
    articleDiffs,
    title: params.title,
    summary: params.summary,
    status: 'ready_for_review',
    actorType: isApiToken ? 'mcp_agent' : 'ai_builtin',
    actorUserId: params.scope.actorUserId,
    actorName: isApiToken ? params.scope.apiTokenName || 'MCP Agent' : 'Cattenbox AI',
    maxActiveDrafts: params.access.entitlements.maxActiveDrafts,
    rlsCtx,
  });

  if (!created.ok) {
    return created;
  }

  const diffPlan = computeDraftThreeWayDiff({
    baseShapes,
    draftShapes,
    mainShapes: baseShapes,
    currentMainRevision: baseRevision,
  });
  const detail = serializeBoardDraftDetail(created.record, diffPlan);

  roomManager.broadcastDraftEvent(params.access.boardOwnerId, params.boardId, {
    action: 'ready_for_review',
    draft: created.summary,
    activeDraftCount: created.activeDraftCount,
  });

  return {
    ok: true,
    draft: detail,
    activeDraftCount: created.activeDraftCount,
  };
}

export function buildDiagramDraftShapes(
  baseShapes: Record<string, unknown>[],
  diagram: GeneratedDiagramContent,
): Record<string, unknown>[] {
  const generatedShapes = buildDiagramShapesForBoard(diagram);
  const existingBox = computeShapesBoundingBox(baseShapes);
  const generatedBox = computeShapesBoundingBox(generatedShapes);
  let dx = 0;
  let dy = 0;
  if (existingBox && generatedBox) {
    dx = existingBox.maxX + 120 - generatedBox.minX;
    dy = existingBox.minY - generatedBox.minY;
  }
  const existingIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  const placed = offsetShapesForPlacement(generatedShapes, dx, dy, existingIds);
  return [...baseShapes, ...placed];
}

export function buildClusterDraftShapes(
  baseShapes: Record<string, unknown>[],
  clusterResult: ClusterResult,
): Record<string, unknown>[] {
  const existingIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  const shapeById = new Map<string, Record<string, unknown>>();
  for (const s of baseShapes) {
    if (typeof s.id === 'string' && s.id) {
      shapeById.set(s.id, { ...s });
    }
  }

  const existingBox = computeShapesBoundingBox(baseShapes);
  const originX = existingBox ? existingBox.minX : 0;
  const originY = existingBox ? existingBox.maxY + 120 : 0;
  const FRAME_PADDING = 28;
  const FRAME_HEADER_H = 44;
  const CARD_GAP = 20;
  const FRAME_GAP = 48;

  const newFrames: Record<string, unknown>[] = [];
  let cursorX = originX;

  clusterResult.clusters.forEach((group, groupIdx) => {
    const members = group.itemIds
      .map((id) => shapeById.get(id))
      .filter((s): s is Record<string, unknown> => Boolean(s));
    if (members.length === 0) return;

    let frameId = `ai-cluster-frame-${groupIdx + 1}`;
    while (existingIds.has(frameId)) {
      frameId = `ai-cluster-frame-${groupIdx + 1}-${randomUUID().slice(0, 6)}`;
    }
    existingIds.add(frameId);

    const cols = Math.min(2, members.length);
    const cellW = 220;
    const cellH = 160;
    const rows = Math.ceil(members.length / cols);
    const frameW = FRAME_PADDING * 2 + cols * cellW + (cols - 1) * CARD_GAP;
    const frameH = FRAME_HEADER_H + FRAME_PADDING + rows * cellH + (rows - 1) * CARD_GAP + FRAME_PADDING;

    newFrames.push({
      id: frameId,
      type: 'frame',
      x: cursorX,
      y: originY,
      width: frameW,
      height: frameH,
      title: group.title,
      fill: group.color,
      stroke: '#94a3b8',
      opacity: 0.35,
    });

    members.forEach((member, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      shapeById.set(member.id as string, {
        ...member,
        x: cursorX + FRAME_PADDING + col * (cellW + CARD_GAP),
        y: originY + FRAME_HEADER_H + row * (cellH + CARD_GAP),
        frameId,
      });
    });

    cursorX += frameW + FRAME_GAP;
  });

  return [...newFrames, ...Array.from(shapeById.values())];
}

export function buildSynthesizedArticleDraft(
  baseShapes: Record<string, unknown>[],
  synthesized: SynthesizedArticleResult,
): { draftShapes: Record<string, unknown>[]; articleDiffs: ArticleDraftDiffEntry[] } {
  const articleId = normalizeArticleId(`article-${randomUUID().slice(0, 8)}`);
  const existingIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  let cardId = `article-card-${articleId}`;
  while (existingIds.has(cardId)) {
    cardId = `article-card-${randomUUID().slice(0, 8)}`;
  }

  const existingBox = computeShapesBoundingBox(baseShapes);
  const cardX = existingBox ? existingBox.maxX + 80 : 0;
  const cardY = existingBox ? existingBox.minY : 0;

  const articleCard: Record<string, unknown> = {
    id: cardId,
    type: 'article',
    x: cardX,
    y: cardY,
    width: 300,
    height: 170,
    articleId,
    title: synthesized.title,
    excerpt: synthesized.excerpt,
  };

  return {
    draftShapes: [...baseShapes, articleCard],
    articleDiffs: [
      {
        articleId,
        title: synthesized.title,
        baseMarkdown: '',
        draftMarkdown: synthesized.markdown,
        draftContentJson: synthesized.content,
      },
    ],
  };
}

export async function enforceAiBoardPermission(
  context: Context,
  scope: AuthScope,
  body: Record<string, unknown>,
  resolveAccess: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult> = defaultBoardAccessService.resolveBoardAccess,
) {
  const rawBoardId = typeof body.boardId === 'string' ? body.boardId.trim() : '';
  if (rawBoardId) {
    const requestedOwnerId =
      typeof body.boardOwnerId === 'string' && body.boardOwnerId.trim()
        ? body.boardOwnerId.trim()
        : typeof body.ownerId === 'string' && body.ownerId.trim()
          ? body.ownerId.trim()
          : (
              context.req.query('owner') ??
              context.req.query('boardOwnerId') ??
              context.req.header('x-board-owner-id') ??
              ''
            ).trim() || undefined;
    const shareToken =
      typeof body.shareToken === 'string' && body.shareToken.trim()
        ? body.shareToken.trim()
        : (context.req.query('share') ?? context.req.query('shareToken') ?? context.req.header('x-share-token') ?? '').trim() || undefined;

    const isApiToken = scope.authType === 'api_token';
    if (isApiToken && requestedOwnerId && requestedOwnerId !== scope.dataOwnerId) {
      return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
    }

    const access = await resolveAccess({
      boardId: normalizeBoardId(rawBoardId),
      actor: scope,
      requestedOwnerId: isApiToken ? scope.dataOwnerId : requestedOwnerId,
      shareToken: isApiToken ? undefined : shareToken,
    });
    if (!access.ok) {
      return context.json({ error: access.error, code: access.code }, access.status);
    }
    if (isApiToken && access.boardOwnerId !== scope.dataOwnerId) {
      return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
    }
    if (!canPerformBoardAction(access.role, 'ai')) {
      return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
    }
    return null;
  }

  if (!canEditBoard(resolveScopeDefaultBoardRole(scope))) {
    return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
  }
  return null;
}

const MINDMAP_SCHEMA_SPEC =
  '{"name":"short title","type":"mindmap","root":{"id":"root","title":"central topic","description":"optional short summary","children":[{"id":"branch-1","title":"branch title","description":"optional detail","children":[{"id":"leaf-1","title":"sub-point"}]}]}}';

const SEQUENCE_SCHEMA_SPEC =
  '{"name":"short title","type":"sequence","participants":[{"id":"stable-id","name":"participant name","description":"optional short role","kind":"client|gateway|service|database|cache|queue|external"}],"messages":[{"from":"participant id","to":"participant id","label":"short message/action","type":"request|response|async"}]}';

const FLOWCHART_SCHEMA_SPEC =
  '{"name":"short diagram title","type":"flowchart","nodes":[{"id":"stable-id","title":"short node label","description":"short text inside the box","kind":"client|gateway|service|database|cache|queue|external|risk","group":"optional layer/group"}],"edges":[{"from":"source node id","to":"target node id","label":"short flow label"}]}';

export function buildBoardGenerationSystemPrompt(agentInstruction: string, language: string): string {
  return `${agentInstruction} Use ${language}. Return only valid JSON, no markdown fences, no commentary. Generate a visual diagram only, not article cards or long documents. Choose the correct diagram type from the user's request. If the user asks for 思维导图, mind map, mindmap, or 脑图, return this exact mindmap schema: ${MINDMAP_SCHEMA_SPEC}. For mindmaps create 3 to 6 main branches under root and 1 to 4 concise sub-items per branch. If the user asks for 时序图, sequence diagram, sequence, interaction flow, login timeline, or API call order, return this exact sequence schema: ${SEQUENCE_SCHEMA_SPEC}. For sequence diagrams create 3 to 7 participants and 6 to 16 ordered messages; messages must be in chronological top-to-bottom order. Otherwise return this flowchart schema: ${FLOWCHART_SCHEMA_SPEC}. For flowcharts create 5 to 10 visual nodes and 5 to 14 meaningful edges. Keep all text concise so it fits inside shapes.`;
}

export function buildSelectionToDiagramSystemPrompt(
  diagramType: 'flowchart' | 'sequence' | 'mindmap' | undefined,
  language: string,
): string {
  if (diagramType === 'mindmap') {
    return `You convert selected article prose into a clear hierarchical mindmap. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: ${MINDMAP_SCHEMA_SPEC}. Create 3 to 6 main branches under root and 1 to 4 concise sub-items per branch.`;
  }
  if (diagramType === 'sequence') {
    return `You convert selected article prose into a chronological sequence diagram. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: ${SEQUENCE_SCHEMA_SPEC}. Create 2 to 7 participants and 4 to 16 ordered messages.`;
  }
  if (diagramType === 'flowchart') {
    return `You convert selected article prose into a visual flowchart. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: ${FLOWCHART_SCHEMA_SPEC}. Create 4 to 10 visual nodes and meaningful directed edges.`;
  }
  return `You convert selected article prose into the best matching visual diagram (flowchart, sequence, or mindmap). Use ${language}. Return only valid JSON, no markdown fences, no commentary. For mindmaps use ${MINDMAP_SCHEMA_SPEC}. For chronological actor interactions use ${SEQUENCE_SCHEMA_SPEC}. Otherwise use ${FLOWCHART_SCHEMA_SPEC}. Keep all labels concise.`;
}

export function parseClusterItems(raw: unknown): ClusterInputItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: ClusterInputItem[] = [];

  for (const entry of raw.slice(0, 100)) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { id?: unknown; text?: unknown; type?: unknown };
    const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 120) : '';
    const text = typeof candidate.text === 'string' ? candidate.text.trim().slice(0, 1000) : '';
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      text,
      ...(typeof candidate.type === 'string' && candidate.type.trim()
        ? { type: candidate.type.trim().slice(0, 40) }
        : {}),
    });
  }

  return items;
}

export function normalizeClusterResponse(raw: unknown, validItems: ClusterInputItem[]): ClusterResult | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const payload = raw as { clusters?: unknown; summary?: unknown; actionItems?: unknown };
  const validIds = new Set(validItems.map((item) => item.id));
  const assignedIds = new Set<string>();

  const rawClusters = Array.isArray(payload.clusters) ? payload.clusters : [];
  const clusters: ClusterGroup[] = [];

  for (let i = 0; i < rawClusters.length && clusters.length < 12; i += 1) {
    const item = rawClusters[i];
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { title?: unknown; color?: unknown; itemIds?: unknown };
    const title = typeof candidate.title === 'string' ? candidate.title.trim().slice(0, 80) : '';
    if (!title) continue;

    const itemIds = (Array.isArray(candidate.itemIds) ? candidate.itemIds : [])
      .filter((id): id is string => typeof id === 'string')
      .map((id) => id.trim())
      .filter((id) => validIds.has(id) && !assignedIds.has(id));

    if (itemIds.length === 0) continue;
    for (const id of itemIds) assignedIds.add(id);

    const color =
      typeof candidate.color === 'string' && /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$/.test(candidate.color.trim())
        ? candidate.color.trim()
        : CLUSTER_COLOR_PALETTE[clusters.length % CLUSTER_COLOR_PALETTE.length];

    clusters.push({ title, color, itemIds });
  }

  const unassigned = validItems.map((i) => i.id).filter((id) => !assignedIds.has(id));
  if (clusters.length === 0 && validItems.length > 0) {
    clusters.push({
      title: 'General',
      color: CLUSTER_COLOR_PALETTE[0],
      itemIds: validItems.map((i) => i.id),
    });
  } else if (unassigned.length > 0 && clusters.length < 12) {
    clusters.push({
      title: 'Other',
      color: CLUSTER_COLOR_PALETTE[clusters.length % CLUSTER_COLOR_PALETTE.length],
      itemIds: unassigned,
    });
  }

  const summary =
    typeof payload.summary === 'string' && payload.summary.trim()
      ? payload.summary.trim().slice(0, 1200)
      : `Grouped ${validItems.length} items into ${clusters.length} theme${clusters.length === 1 ? '' : 's'}.`;

  const actionItems = (Array.isArray(payload.actionItems) ? payload.actionItems : [])
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 12);

  return { clusters, summary, actionItems };
}

export function parseSynthesisNodesAndEdges(body: {
  nodes?: unknown;
  edges?: unknown;
}): { nodes: SynthesisNodeInput[]; edges: SynthesisEdgeInput[] } {
  const rawNodes = Array.isArray(body.nodes) ? body.nodes : [];
  const seenNodeIds = new Set<string>();
  const nodes: SynthesisNodeInput[] = [];

  for (const entry of rawNodes.slice(0, 120)) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { id?: unknown; title?: unknown; text?: unknown; type?: unknown };
    const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 120) : '';
    const title =
      typeof candidate.title === 'string' && candidate.title.trim()
        ? candidate.title.trim().slice(0, 600)
        : typeof candidate.text === 'string' && candidate.text.trim()
          ? candidate.text.trim().slice(0, 600)
          : '';
    if (!id || !title || seenNodeIds.has(id)) continue;
    seenNodeIds.add(id);
    nodes.push({
      id,
      title,
      ...(typeof candidate.type === 'string' && candidate.type.trim()
        ? { type: candidate.type.trim().slice(0, 40) }
        : {}),
    });
  }

  const rawEdges = Array.isArray(body.edges) ? body.edges : [];
  const edges: SynthesisEdgeInput[] = [];
  for (const entry of rawEdges.slice(0, 200)) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { from?: unknown; to?: unknown; label?: unknown };
    const from = typeof candidate.from === 'string' ? candidate.from.trim() : '';
    const to = typeof candidate.to === 'string' ? candidate.to.trim() : '';
    if (!from || !to) continue;
    edges.push({
      from,
      to,
      ...(typeof candidate.label === 'string' && candidate.label.trim()
        ? { label: candidate.label.trim().slice(0, 120) }
        : {}),
    });
  }

  return { nodes, edges };
}

export function normalizeSynthesizedArticle(
  raw: unknown,
  fallbackTitle = 'Board Synthesis',
): SynthesizedArticleResult | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { title?: unknown; markdown?: unknown; content?: unknown; excerpt?: unknown };

  const markdown =
    typeof candidate.markdown === 'string' && candidate.markdown.trim()
      ? candidate.markdown.trim()
      : typeof candidate.content === 'string' && candidate.content.trim()
        ? candidate.content.trim()
        : '';

  if (!markdown) return undefined;

  const title =
    typeof candidate.title === 'string' && candidate.title.trim()
      ? candidate.title.trim().slice(0, 120)
      : fallbackTitle.trim().slice(0, 120) || 'Board Synthesis';

  const excerpt =
    typeof candidate.excerpt === 'string' && candidate.excerpt.trim()
      ? candidate.excerpt.trim().slice(0, 240)
      : makeExcerpt(markdown);

  return {
    title,
    excerpt,
    markdown,
    content: textToArticleContent(markdown),
    html: articleContentToHtml(markdown),
  };
}

export function createAiClusterHandler(deps: CanvasAiDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const moderate = deps.moderate ?? moderatePrompt;
  const enforceUsage = deps.enforceUsage ?? enforceAiUsageLimit;
  const callAiGateway = deps.callAiGateway ?? fetchAiGatewayChat;
  const getGatewayConfig = deps.getGatewayConfig ?? (() => getNeonAiGatewayConfig());
  const draftService = deps.draftService ?? defaultBoardDraftService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;

  return async (context: Context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        items?: unknown;
        language?: unknown;
        workspaceId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
        preferDraft?: unknown;
        async?: unknown;
        idempotencyKey?: unknown;
      };
      const asyncMode = isAsyncAiRequest(context, body);
      const gatewayConfig = getGatewayConfig();
      if (!asyncMode && !gatewayConfig) {
        return context.json({ error: 'Neon AI Gateway is not configured' }, 400);
      }

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const draftCtx = await resolveBuiltInAiDraftContext(context, auth.scope, body, {
        resolveAccess,
        draftService,
        roomManager,
      });
      if (!draftCtx.ok) return draftCtx.response;

      const items = parseClusterItems(body.items);
      if (items.length === 0) {
        return context.json({ error: 'At least one item with text is required' }, 400);
      }

      const combinedText = items.map((item) => item.text).join('\n');
      if (!isSafeAiInput(combinedText)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderate(combinedText)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      if (asyncMode) {
        if (!draftCtx.boardId) {
          return context.json({ error: 'boardId is required for async clustering' }, 400);
        }
        const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : undefined);
        const forceDraftForApiToken =
          auth.scope.authType === 'api_token' && !auth.scope.apiTokenAllowDirectWrite;
        const effectivePreferDraft = body.preferDraft === true || forceDraftForApiToken;
        const clusterPayloadItems: BoardAiClusterItem[] = items.map((item) => ({
          id: item.id,
          type: item.type ?? 'sticky',
          text: item.text,
        }));
        return enqueueAsyncAiJob({
          context,
          scope: auth.scope,
          body,
          taskType: 'board-ai-cluster',
          payload: {
            ownerId: auth.scope.dataOwnerId,
            userId: auth.scope.actorUserId,
            workspaceId: auth.scope.workspaceId,
            projectId,
            boardId: draftCtx.boardId,
            boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
            preferDraft: effectivePreferDraft,
            ...(typeof body.language === 'string' ? { language: body.language } : {}),
            items: clusterPayloadItems,
          },
          boardId: draftCtx.boardId,
          boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
          workspaceId: auth.scope.workspaceId,
          projectId,
          totalSteps: 3,
          inputSummary: `Cluster ${items.length} canvas items`,
          stepArtifacts: {
            preferDraft: effectivePreferDraft,
            ...(forceDraftForApiToken
              ? {
                  actorType: 'mcp_agent',
                  actorName: auth.scope.apiTokenName || 'MCP Agent',
                }
              : {}),
            language: typeof body.language === 'string' ? body.language : null,
          },
          aiJobService: deps.aiJobService,
          jobDispatcher: deps.jobDispatcher,
        });
      }

      const usageLimitResponse = await enforceUsage(context, auth.scope.dataOwnerId);
      if (usageLimitResponse) return usageLimitResponse;

      const language =
        body.language === 'en'
          ? 'English'
          : body.language === 'zh'
            ? 'Chinese'
            : 'the same language as the canvas items';

      const response = await callAiGateway(
        context,
        {
          method: 'POST',
          headers: buildNeonAiGatewayHeaders(gatewayConfig!.token),
          body: JSON.stringify(
            buildNeonAiChatRequestBody({
              messages: [
                {
                  role: 'system',
                  content: `You organize whiteboard sticky notes and cards into thematic clusters. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: {"clusters":[{"title":"short theme name","color":"#fef08a|#bfdbfe|#bbf7d0|#fbcfe8|#ddd6fe|#fed7aa","itemIds":["item-id"]}],"summary":"2-3 sentence synthesis","actionItems":["concrete follow-up action"]}. Every input item id should appear in at most one cluster.`,
                },
                {
                  role: 'user',
                  content: JSON.stringify({ items }),
                },
              ],
              responseFormat: { type: 'json_object' },
              stream: false,
            }),
          ),
        },
        gatewayConfig!.baseUrl,
      );

      if (!response.ok) {
        return respondWithGatewayUpstreamError(context, response, 'Canvas clustering failed');
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const rawJson = JSON.parse(extractJsonObject(extractGatewayText(data.choices?.[0]?.message?.content)));
      const normalized = normalizeClusterResponse(rawJson, items);

      if (!normalized) {
        return context.json({ error: 'Canvas clustering returned invalid content' }, 502);
      }

      if (draftCtx.routeToDraft) {
        const saved = await saveBuiltInAiDraft({
          scope: auth.scope,
          access: draftCtx.access,
          boardId: draftCtx.boardId,
          shareToken: draftCtx.shareToken,
          title: 'AI Cluster Proposal',
          summary: normalized.summary,
          buildDraft: (_baseSnap, baseShapes) => ({
            draftShapes: buildClusterDraftShapes(baseShapes, normalized),
          }),
          draftService,
          roomManager,
        });
        if (!saved.ok) {
          return context.json(
            {
              error: saved.error,
              code: saved.error,
              maxActiveDrafts: saved.maxActiveDrafts,
            },
            402,
          );
        }
        return context.json({
          ...normalized,
          routedToDraft: true,
          draftReason: draftCtx.reason,
          draft: saved.draft,
          activeDraftCount: saved.activeDraftCount,
        });
      }

      return context.json(normalized);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to cluster canvas items' }, 500);
    }
  };
}

export function createAiSynthesizeArticleHandler(deps: CanvasAiDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const moderate = deps.moderate ?? moderatePrompt;
  const enforceUsage = deps.enforceUsage ?? enforceAiUsageLimit;
  const callAiGateway = deps.callAiGateway ?? fetchAiGatewayChat;
  const getGatewayConfig = deps.getGatewayConfig ?? (() => getNeonAiGatewayConfig());
  const draftService = deps.draftService ?? defaultBoardDraftService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;

  return async (context: Context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        boardName?: unknown;
        nodes?: unknown;
        edges?: unknown;
        instruction?: unknown;
        language?: unknown;
        workspaceId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
        preferDraft?: unknown;
        async?: unknown;
        idempotencyKey?: unknown;
      };
      const asyncMode = isAsyncAiRequest(context, body);
      const gatewayConfig = getGatewayConfig();
      if (!asyncMode && !gatewayConfig) {
        return context.json({ error: 'Neon AI Gateway is not configured' }, 400);
      }

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const draftCtx = await resolveBuiltInAiDraftContext(context, auth.scope, body, {
        resolveAccess,
        draftService,
        roomManager,
      });
      if (!draftCtx.ok) return draftCtx.response;

      const { nodes, edges } = parseSynthesisNodesAndEdges(body);
      if (nodes.length === 0) {
        return context.json({ error: 'At least one node is required' }, 400);
      }

      const boardName = typeof body.boardName === 'string' ? body.boardName.trim().slice(0, 120) : '';
      const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 1000) : '';

      const combinedText = [
        boardName,
        instruction,
        ...nodes.map((n) => n.title),
        ...edges.map((e) => e.label ?? ''),
      ]
        .filter(Boolean)
        .join('\n');

      if (!isSafeAiInput(combinedText)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderate(combinedText)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      if (asyncMode) {
        const forceDraftForApiToken =
          auth.scope.authType === 'api_token' && !auth.scope.apiTokenAllowDirectWrite;
        if (forceDraftForApiToken && !draftCtx.boardId) {
          return context.json(
            {
              error: 'API token requires allowDirectWrite for direct workspace creation',
              code: 'direct_write_disabled',
            },
            403,
          );
        }
        const effectivePreferDraft = body.preferDraft === true || forceDraftForApiToken;
        const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : undefined);
        return enqueueAsyncAiJob({
          context,
          scope: auth.scope,
          body,
          taskType: 'board-ai-synthesize-article',
          payload: {
            ownerId: auth.scope.dataOwnerId,
            userId: auth.scope.actorUserId,
            workspaceId: auth.scope.workspaceId,
            projectId,
            boardId: draftCtx.boardId,
            boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
            preferDraft: effectivePreferDraft,
            ...(typeof body.language === 'string' ? { language: body.language } : {}),
            ...(boardName ? { boardName } : {}),
            ...(instruction ? { instruction } : {}),
            nodes: nodes.map((n) => ({
              id: n.id,
              type: n.type ?? 'node',
              title: n.title,
            })),
            edges,
          },
          boardId: draftCtx.boardId,
          boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
          workspaceId: auth.scope.workspaceId,
          projectId,
          totalSteps: 3,
          inputSummary: (boardName || instruction || nodes[0]?.title || 'Synthesize article').slice(0, 200),
          stepArtifacts: {
            preferDraft: effectivePreferDraft,
            ...(forceDraftForApiToken
              ? {
                  actorType: 'mcp_agent',
                  actorName: auth.scope.apiTokenName || 'MCP Agent',
                }
              : {}),
            language: typeof body.language === 'string' ? body.language : null,
          },
          aiJobService: deps.aiJobService,
          jobDispatcher: deps.jobDispatcher,
        });
      }

      const usageLimitResponse = await enforceUsage(context, auth.scope.dataOwnerId);
      if (usageLimitResponse) return usageLimitResponse;

      const language =
        body.language === 'en'
          ? 'English'
          : body.language === 'zh'
            ? 'Chinese'
            : 'the same language as the board nodes';

      const response = await callAiGateway(
        context,
        {
          method: 'POST',
          headers: buildNeonAiGatewayHeaders(gatewayConfig!.token),
          body: JSON.stringify(
            buildNeonAiChatRequestBody({
              messages: [
                {
                  role: 'system',
                  content: `You synthesize structured whiteboard nodes and connections into a well-organized long-form Markdown article (PRD, design doc, or structured notes). Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: {"title":"clear document title","excerpt":"one sentence summary","markdown":"structured Markdown document using ## headings, bullet lists, and tables when helpful"}.`,
                },
                {
                  role: 'user',
                  content: JSON.stringify({
                    boardName: boardName || undefined,
                    instruction: instruction || undefined,
                    nodes,
                    edges,
                  }),
                },
              ],
              responseFormat: { type: 'json_object' },
              stream: false,
            }),
          ),
        },
        gatewayConfig!.baseUrl,
      );

      if (!response.ok) {
        return respondWithGatewayUpstreamError(context, response, 'Article synthesis failed');
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const rawJson = JSON.parse(extractJsonObject(extractGatewayText(data.choices?.[0]?.message?.content)));
      const synthesized = normalizeSynthesizedArticle(rawJson, boardName || 'Board Synthesis');

      if (!synthesized) {
        return context.json({ error: 'Article synthesis returned invalid content' }, 502);
      }

      if (draftCtx.routeToDraft) {
        const saved = await saveBuiltInAiDraft({
          scope: auth.scope,
          access: draftCtx.access,
          boardId: draftCtx.boardId,
          shareToken: draftCtx.shareToken,
          title: `AI Article: ${synthesized.title}`.slice(0, 140),
          summary: synthesized.excerpt,
          buildDraft: (_baseSnap, baseShapes) =>
            buildSynthesizedArticleDraft(baseShapes, synthesized),
          draftService,
          roomManager,
        });
        if (!saved.ok) {
          return context.json(
            {
              error: saved.error,
              code: saved.error,
              maxActiveDrafts: saved.maxActiveDrafts,
            },
            402,
          );
        }
        return context.json({
          ...synthesized,
          routedToDraft: true,
          draftReason: draftCtx.reason,
          draft: saved.draft,
          activeDraftCount: saved.activeDraftCount,
        });
      }

      return context.json(synthesized);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to synthesize article from board' }, 500);
    }
  };
}

export function createAiSelectionToDiagramHandler(deps: CanvasAiDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const moderate = deps.moderate ?? moderatePrompt;
  const enforceUsage = deps.enforceUsage ?? enforceAiUsageLimit;
  const callAiGateway = deps.callAiGateway ?? fetchAiGatewayChat;
  const getGatewayConfig = deps.getGatewayConfig ?? (() => getNeonAiGatewayConfig());
  const draftService = deps.draftService ?? defaultBoardDraftService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;

  return async (context: Context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        text?: unknown;
        diagramType?: unknown;
        language?: unknown;
        workspaceId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
        preferDraft?: unknown;
        async?: unknown;
        idempotencyKey?: unknown;
      };
      const asyncMode = isAsyncAiRequest(context, body);
      const gatewayConfig = getGatewayConfig();
      if (!asyncMode && !gatewayConfig) {
        return context.json({ error: 'Neon AI Gateway is not configured' }, 400);
      }

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const draftCtx = await resolveBuiltInAiDraftContext(context, auth.scope, body, {
        resolveAccess,
        draftService,
        roomManager,
      });
      if (!draftCtx.ok) return draftCtx.response;

      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) {
        return context.json({ error: 'Selected text is required' }, 400);
      }

      let diagramType: 'flowchart' | 'sequence' | 'mindmap' | undefined;
      if (body.diagramType !== undefined && body.diagramType !== null) {
        if (
          body.diagramType !== 'flowchart' &&
          body.diagramType !== 'sequence' &&
          body.diagramType !== 'mindmap'
        ) {
          return context.json({ error: 'diagramType must be flowchart, sequence, or mindmap' }, 400);
        }
        diagramType = body.diagramType;
      }

      if (!isSafeAiInput(text)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderate(text)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      if (asyncMode) {
        const forceDraftForApiToken =
          auth.scope.authType === 'api_token' && !auth.scope.apiTokenAllowDirectWrite;
        if (forceDraftForApiToken && !draftCtx.boardId) {
          return context.json(
            {
              error: 'API token requires allowDirectWrite for direct workspace creation',
              code: 'direct_write_disabled',
            },
            403,
          );
        }
        const effectivePreferDraft = body.preferDraft === true || forceDraftForApiToken;
        const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : undefined);
        return enqueueAsyncAiJob({
          context,
          scope: auth.scope,
          body,
          taskType: 'article-selection-to-diagram',
          payload: {
            ownerId: auth.scope.dataOwnerId,
            userId: auth.scope.actorUserId,
            workspaceId: auth.scope.workspaceId,
            projectId,
            boardId: draftCtx.boardId,
            boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
            preferDraft: effectivePreferDraft,
            ...(typeof body.language === 'string' ? { language: body.language } : {}),
            text: text.slice(0, 8000),
            ...(diagramType ? { diagramType } : {}),
          },
          boardId: draftCtx.boardId,
          boardOwnerId: draftCtx.access?.boardOwnerId ?? null,
          workspaceId: auth.scope.workspaceId,
          projectId,
          totalSteps: 3,
          inputSummary: text.slice(0, 200),
          stepArtifacts: {
            preferDraft: effectivePreferDraft,
            ...(forceDraftForApiToken
              ? {
                  actorType: 'mcp_agent',
                  actorName: auth.scope.apiTokenName || 'MCP Agent',
                }
              : {}),
            diagramType: diagramType ?? null,
            language: typeof body.language === 'string' ? body.language : null,
          },
          aiJobService: deps.aiJobService,
          jobDispatcher: deps.jobDispatcher,
        });
      }

      const usageLimitResponse = await enforceUsage(context, auth.scope.dataOwnerId);
      if (usageLimitResponse) return usageLimitResponse;

      const language =
        body.language === 'en'
          ? 'English'
          : body.language === 'zh'
            ? 'Chinese'
            : 'the same language as the selected text';

      const response = await callAiGateway(
        context,
        {
          method: 'POST',
          headers: buildNeonAiGatewayHeaders(gatewayConfig!.token),
          body: JSON.stringify(
            buildNeonAiChatRequestBody({
              messages: [
                {
                  role: 'system',
                  content: buildSelectionToDiagramSystemPrompt(diagramType, language),
                },
                {
                  role: 'user',
                  content: text.slice(0, 8000),
                },
              ],
              responseFormat: { type: 'json_object' },
              stream: false,
            }),
          ),
        },
        gatewayConfig!.baseUrl,
      );

      if (!response.ok) {
        return respondWithGatewayUpstreamError(context, response, 'Diagram generation failed');
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const rawJson = JSON.parse(extractJsonObject(extractGatewayText(data.choices?.[0]?.message?.content)));
      const generatedBoard = normalizeGeneratedDiagramContent(rawJson);

      if (!generatedBoard) {
        return context.json({ error: 'Diagram generation returned invalid content' }, 502);
      }

      const basePayload = {
        board: {
          name: generatedBoard.name,
          diagram: {
            type: generatedBoard.type,
            nodes: generatedBoard.nodes,
            edges: generatedBoard.edges,
            participants: generatedBoard.participants,
            messages: generatedBoard.messages,
            root: generatedBoard.root,
          },
        },
      };

      if (draftCtx.routeToDraft) {
        const saved = await saveBuiltInAiDraft({
          scope: auth.scope,
          access: draftCtx.access,
          boardId: draftCtx.boardId,
          shareToken: draftCtx.shareToken,
          title: generatedBoard.name || 'AI Diagram Proposal',
          summary: `Generated ${generatedBoard.type} diagram from article selection`,
          buildDraft: (_baseSnap, baseShapes) => ({
            draftShapes: buildDiagramDraftShapes(baseShapes, generatedBoard),
          }),
          draftService,
          roomManager,
        });
        if (!saved.ok) {
          return context.json(
            {
              error: saved.error,
              code: saved.error,
              maxActiveDrafts: saved.maxActiveDrafts,
            },
            402,
          );
        }
        return context.json({
          ...basePayload,
          routedToDraft: true,
          draftReason: draftCtx.reason,
          draft: saved.draft,
          activeDraftCount: saved.activeDraftCount,
        });
      }

      return context.json(basePayload);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to generate diagram from selection' }, 500);
    }
  };
}
