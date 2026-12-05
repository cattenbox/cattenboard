import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/bun';
import { and, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  isAiJobStatus,
  isAiJobTaskType,
  isTerminalAiJobStatus,
  type AiJobCommittedMode,
  type AiJobTaskType,
  type InternalJobCommitRequest,
  type InternalJobCommitResponse,
  type InternalJobContextResponse,
  type InternalJobFailRequest,
  type InternalPresignedAssetUpload,
} from '../../shared/aiJobs';
import type { ArticleDraftDiffEntry } from '../../shared/collaboration';
import {
  serializeAiJobPublicSummary,
  withAiJobLock,
  type AiJobRecord,
  type AiJobService,
} from '../aiJobs';
import { resolveAssetType, type AssetType } from '../assetTypes';
import {
  defaultBoardDraftService,
  normalizeArticleDraftDiffs,
  type BoardDraftService,
} from '../boardDrafts';
import { createBoardSaver, type SaveBoardInput, type SaveBoardResult } from '../boardSave';
import { defaultBoardVersionService, type BoardVersionService } from '../boardVersions';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { db } from '../db/client';
import { withSystemRlsContext } from '../db/rls';
import { agents, articles, assets, boards, projects } from '../db/schema';
import { verifyHonoInternalRequest } from '../jobs/internalAuth';
import { articleContentToHtml, textToArticleContent } from '../lib/articleContent';
import {
  buildClusterDraftShapes,
  buildDiagramDraftShapes,
  buildSynthesizedArticleDraft,
  normalizeSynthesizedArticle,
  type ClusterResult,
} from '../lib/canvasAi';
import { normalizeGeneratedDiagramContent } from '../lib/diagram';
import { extractShapesFromSnapshot } from '../lib/draftMerge';
import { evaluateBuiltInAiDraftPolicy } from '../lib/draftPolicy';
import {
  getGenerationInstruction,
  type GenerationAgentDefinition,
  type resolveGenerationAgent,
} from '../lib/generationAgents';
import {
  resolveSafeUrl,
  UnsafeUrlError,
  type DnsLookupFn,
} from '../lib/linkSafety';
import { buildDiagramShapesForBoard } from '../lib/mermaidBoard';
import { aiJobService as defaultAiJobService } from '../lib/services';
import {
  makeExcerpt,
  normalizeArticleId,
  normalizeAssetId,
  normalizeBoardId,
} from '../lib/validation';
import { logger } from '../logger';
import { isStorageEnabled, publicUrl, storageKeyForAsset, uploadAsset } from '../storage';

export type LoadedInternalBoardSnapshot = {
  snapshot: Record<string, unknown>;
  revision: number;
  name: string;
  workspaceId: string;
  projectId: string;
};

export type InternalArticleUpsertInput = {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string | null;
  articleId: string;
  title: string;
  excerpt: string;
  content: unknown;
  html: string;
  now: Date;
};

export type InternalAssetInsertInput = {
  userId: string;
  assetId: string;
  kind: 'image';
  name: string;
  mimeType: string;
  dataUrl: string;
  storageKey: string | null;
  prompt: string;
  now: Date;
};

export type InternalAssetStorageDeps = {
  isStorageEnabled: typeof isStorageEnabled;
  storageKeyForAsset: typeof storageKeyForAsset;
  publicUrl: typeof publicUrl;
  uploadAsset: typeof uploadAsset;
};

export type InternalAiJobsRoutesDeps = {
  aiJobService?: AiJobService;
  draftService?: BoardDraftService;
  versionService?: BoardVersionService;
  roomManager?: CollaborationRoomManager;
  saveBoard?: (input: SaveBoardInput) => Promise<SaveBoardResult>;
  loadBoard?: (boardOwnerId: string, boardId: string) => Promise<LoadedInternalBoardSnapshot | null>;
  upsertArticle?: (input: InternalArticleUpsertInput) => Promise<void>;
  insertAsset?: (input: InternalAssetInsertInput) => Promise<void>;
  resolveAgent?: typeof resolveGenerationAgent;
  storage?: InternalAssetStorageDeps;
  createPresignedAssetUpload?: (job: AiJobRecord) => Promise<InternalPresignedAssetUpload | null>;
  fetchImage?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  getSecret?: () => string | undefined;
  now?: () => Date;
};

const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const REMOTE_IMAGE_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_REMOTE_IMAGE_TYPES: Record<string, AssetType> = {
  'image/png': { kind: 'image', mimeType: 'image/png', extension: 'png' },
  'image/jpeg': { kind: 'image', mimeType: 'image/jpeg', extension: 'jpg' },
  'image/jpg': { kind: 'image', mimeType: 'image/jpeg', extension: 'jpg' },
  'image/gif': { kind: 'image', mimeType: 'image/gif', extension: 'gif' },
  'image/webp': { kind: 'image', mimeType: 'image/webp', extension: 'webp' },
};

async function defaultInternalSaveBoard(input: SaveBoardInput): Promise<SaveBoardResult> {
  return withSystemRlsContext(async (tx) => {
    const now = new Date();
    await tx
      .insert(projects)
      .values({
        userId: input.userId,
        workspaceId: input.workspaceId,
        projectId: input.projectId || 'default',
        name: 'General',
        updatedAt: now,
      })
      .onConflictDoNothing();
    const txSaver = createBoardSaver(tx as unknown as typeof db, {
      onSaved: async () => {},
    });
    return txSaver(input);
  });
}

async function defaultResolveInternalAgent(
  userId: string,
  agentId: string | undefined,
  workspaceId: string,
  projectId: string,
): Promise<GenerationAgentDefinition> {
  const defaultAgent: GenerationAgentDefinition = {
    agentId: 'default',
    name: 'AI Assistant',
    description: 'Generic AI assistant',
    prompt: 'You are a helpful assistant that designs and structures content.',
    layout: 'generic',
  };
  if (!agentId) return defaultAgent;

  return withSystemRlsContext(async (tx) => {
    const [agent] = await tx
      .select()
      .from(agents)
      .where(
        and(
          eq(agents.userId, userId),
          eq(agents.agentId, agentId),
          eq(agents.workspaceId, workspaceId),
          eq(agents.projectId, projectId),
        ),
      )
      .limit(1);
    if (!agent) return defaultAgent;
    return {
      agentId: agent.agentId,
      name: agent.name,
      description: agent.description,
      prompt: agent.prompt,
      layout: 'generic',
    };
  });
}

async function defaultLoadBoardFromDb(
  boardOwnerId: string,
  boardId: string,
): Promise<LoadedInternalBoardSnapshot | null> {
  return withSystemRlsContext(async (tx) => {
    const [row] = await tx
      .select()
      .from(boards)
      .where(and(eq(boards.userId, boardOwnerId), eq(boards.boardId, boardId)))
      .limit(1);
    if (!row) return null;
    const rawSnapshot =
      row.snapshot && typeof row.snapshot === 'object' && !Array.isArray(row.snapshot)
        ? (row.snapshot as Record<string, unknown>)
        : { version: 1, boardId, name: row.name, shapes: [] };
    return {
      snapshot: rawSnapshot,
      revision: row.revision,
      name: row.name,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
    };
  });
}

async function defaultUpsertInternalArticle(input: InternalArticleUpsertInput): Promise<void> {
  await withSystemRlsContext(async (tx) => {
    await tx
      .insert(projects)
      .values({
        userId: input.userId,
        workspaceId: input.workspaceId,
        projectId: input.projectId || 'default',
        name: 'General',
        updatedAt: input.now,
      })
      .onConflictDoNothing();
    await tx
      .insert(articles)
      .values({
        userId: input.userId,
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        articleId: input.articleId,
        title: input.title,
        excerpt: input.excerpt,
        content: input.content,
        html: input.html,
        boardId: input.boardId,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: [articles.userId, articles.articleId],
        set: {
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          title: input.title,
          excerpt: input.excerpt,
          content: input.content,
          html: input.html,
          boardId: input.boardId,
          revision: sql`${articles.revision} + 1`,
          updatedAt: input.now,
        },
      });
  });
}

async function defaultInsertInternalAsset(input: InternalAssetInsertInput): Promise<void> {
  await withSystemRlsContext(async (tx) => {
    await tx.insert(assets).values({
      userId: input.userId,
      assetId: input.assetId,
      kind: input.kind,
      name: input.name,
      mimeType: input.mimeType,
      dataUrl: input.dataUrl,
      storageKey: input.storageKey,
      prompt: input.prompt,
      updatedAt: input.now,
    });
  });
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function defaultTitleForTask(kind: AiJobTaskType, payload: Record<string, unknown>): string {
  const boardObj = asObject(payload.board);
  if (typeof payload.title === 'string' && payload.title.trim()) {
    return payload.title.trim().slice(0, 140);
  }
  if (typeof boardObj?.name === 'string' && boardObj.name.trim()) {
    return boardObj.name.trim().slice(0, 140);
  }
  switch (kind) {
    case 'board-ai-generate':
      return 'AI Diagram Proposal';
    case 'board-ai-cluster':
      return 'AI Cluster Proposal';
    case 'board-ai-synthesize-article':
      return 'AI Article Proposal';
    case 'article-selection-to-diagram':
      return 'AI Diagram Proposal';
    default:
      return 'AI Proposal';
  }
}

function defaultSummaryForTask(kind: AiJobTaskType, payload: Record<string, unknown>): string {
  if (typeof payload.summary === 'string' && payload.summary.trim()) {
    return payload.summary.trim().slice(0, 1000);
  }
  if (typeof payload.excerpt === 'string' && payload.excerpt.trim()) {
    return payload.excerpt.trim().slice(0, 1000);
  }
  switch (kind) {
    case 'board-ai-generate':
      return 'Generated diagram from prompt';
    case 'board-ai-cluster':
      return 'Clustered canvas items into thematic groups';
    case 'board-ai-synthesize-article':
      return 'Synthesized article from board nodes';
    case 'article-selection-to-diagram':
      return 'Generated diagram from article selection';
    default:
      return 'AI generated changes';
  }
}

function buildBoardCommitContent(
  kind: AiJobTaskType,
  baseShapes: Record<string, unknown>[],
  payload: Record<string, unknown>,
): {
  nextShapes: Record<string, unknown>[];
  articleDiffs: ArticleDraftDiffEntry[] | null;
} {
  const explicitArticleDiffs = normalizeArticleDraftDiffs(payload.articleDiffs);

  if (Array.isArray(payload.draftShapes)) {
    return {
      nextShapes: payload.draftShapes.filter(
        (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)),
      ),
      articleDiffs: explicitArticleDiffs,
    };
  }

  const draftSnap = asObject(payload.draftSnapshot);
  if (draftSnap && Array.isArray(draftSnap.shapes)) {
    return {
      nextShapes: extractShapesFromSnapshot(draftSnap),
      articleDiffs: explicitArticleDiffs,
    };
  }

  if (Array.isArray(payload.shapes)) {
    const incoming = payload.shapes.filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)),
    );
    if (payload.replaceShapes === true) {
      return { nextShapes: incoming, articleDiffs: explicitArticleDiffs };
    }
    const existingIds = new Set(
      baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
    );
    const merged = [...baseShapes];
    for (const shape of incoming) {
      const id = typeof shape.id === 'string' ? shape.id : '';
      if (id && existingIds.has(id)) {
        const idx = merged.findIndex((s) => s.id === id);
        if (idx >= 0) merged[idx] = shape;
      } else {
        merged.push(shape);
      }
    }
    // Keep frames ordered before non-frame shapes so cluster/diagram frames render behind children.
    const frames: Record<string, unknown>[] = [];
    const nonFrames: Record<string, unknown>[] = [];
    for (const shape of merged) {
      if (shape.type === 'frame') {
        frames.push(shape);
      } else {
        nonFrames.push(shape);
      }
    }
    return { nextShapes: [...frames, ...nonFrames], articleDiffs: explicitArticleDiffs };
  }

  if (kind === 'board-ai-generate' || kind === 'article-selection-to-diagram') {
    const boardObj = asObject(payload.board);
    const diagramCandidate =
      asObject(payload.diagram) ??
      asObject(boardObj?.diagram) ??
      payload;
    const normalizedDiagram = normalizeGeneratedDiagramContent(
      boardObj?.name && !diagramCandidate.name
        ? { ...diagramCandidate, name: boardObj.name }
        : diagramCandidate,
    );
    if (normalizedDiagram) {
      return {
        nextShapes: buildDiagramDraftShapes(baseShapes, normalizedDiagram),
        articleDiffs: explicitArticleDiffs,
      };
    }
  }

  if (kind === 'board-ai-cluster' && Array.isArray(payload.clusters)) {
    const clusterResult: ClusterResult = {
      clusters: payload.clusters as ClusterResult['clusters'],
      summary: typeof payload.summary === 'string' ? payload.summary : '',
      actionItems: Array.isArray(payload.actionItems)
        ? (payload.actionItems.filter((x): x is string => typeof x === 'string'))
        : [],
    };
    return {
      nextShapes: buildClusterDraftShapes(baseShapes, clusterResult),
      articleDiffs: explicitArticleDiffs,
    };
  }

  if (kind === 'board-ai-synthesize-article') {
    const articleCandidate = asObject(payload.article) ?? payload;
    const synthesized = normalizeSynthesizedArticle(articleCandidate);
    if (synthesized) {
      const built = buildSynthesizedArticleDraft(baseShapes, synthesized);
      return {
        nextShapes: built.draftShapes,
        articleDiffs: explicitArticleDiffs ?? built.articleDiffs,
      };
    }
  }

  return {
    nextShapes: baseShapes,
    articleDiffs: explicitArticleDiffs,
  };
}

type DirectCommitDelta = {
  addedShapes?: Record<string, unknown>[];
  updatedShapePatches?: Record<string, Record<string, unknown>>;
};

type PreviousShapeGeometry = {
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  frameId?: unknown;
};

function parseDirectCommitDelta(raw: unknown): DirectCommitDelta | null {
  const obj = asObject(raw);
  if (!obj) return null;
  const addedShapes = Array.isArray(obj.addedShapes)
    ? obj.addedShapes.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object' && !Array.isArray(item)),
      )
    : undefined;
  let updatedShapePatches: Record<string, Record<string, unknown>> | undefined;
  if (Array.isArray(obj.updatedShapePatches)) {
    const map: Record<string, Record<string, unknown>> = {};
    for (const entry of obj.updatedShapePatches) {
      const entryObj = asObject(entry);
      if (!entryObj) continue;
      const id = typeof entryObj.id === 'string' ? entryObj.id.trim() : '';
      if (!id) continue;
      const { id: _ignoredId, ...patchFields } = entryObj;
      if (Object.keys(patchFields).length > 0) {
        map[id] = patchFields;
      }
    }
    updatedShapePatches = map;
  } else {
    const rawPatches = asObject(obj.updatedShapePatches);
    if (rawPatches) {
      updatedShapePatches = {};
      for (const [id, patch] of Object.entries(rawPatches)) {
        const patchObj = asObject(patch);
        if (id && patchObj) {
          updatedShapePatches[id] = patchObj;
        }
      }
    }
  }
  if (!addedShapes && !updatedShapePatches) return null;
  return { addedShapes, updatedShapePatches };
}

function capturePreviousShapeState(
  liveShape: Record<string, unknown>,
  extraKeys: string[] = [],
): PreviousShapeGeometry & Record<string, unknown> {
  const prev: Record<string, unknown> = {
    x: liveShape.x,
    y: liveShape.y,
    width: liveShape.width,
    height: liveShape.height,
    frameId: liveShape.frameId ?? null,
  };
  for (const key of extraKeys) {
    if (!(key in prev)) {
      prev[key] = liveShape[key] ?? null;
    }
  }
  return prev;
}

function orderFramesFirst(shapes: Record<string, unknown>[]): Record<string, unknown>[] {
  const hasFrame = shapes.some((s) => s.type === 'frame');
  if (!hasFrame) return shapes;
  const frames: Record<string, unknown>[] = [];
  const nonFrames: Record<string, unknown>[] = [];
  for (const shape of shapes) {
    if (shape.type === 'frame') {
      frames.push(shape);
    } else {
      nonFrames.push(shape);
    }
  }
  return [...frames, ...nonFrames];
}

/**
 * Applies a non-destructive delta onto the live board shapes so shapes added or edited
 * mid-run by a human are preserved and shapes deleted mid-run are never resurrected.
 * Records `addedShapeIds` and pre-patch `previousShapesById` for accurate single-step Undo.
 */
function applyDirectBoardDelta(params: {
  kind: AiJobTaskType;
  liveShapes: Record<string, unknown>[];
  proposedShapes: Record<string, unknown>[];
  explicitDelta: DirectCommitDelta | null;
  initialShapeIds: Set<string>;
}): {
  nextShapes: Record<string, unknown>[];
  addedShapeIds: string[];
  previousShapesById: Record<string, Record<string, unknown>>;
} {
  const { kind, liveShapes, proposedShapes, explicitDelta, initialShapeIds } = params;
  const merged = liveShapes.map((shape) => ({ ...shape }));
  const liveIndexById = new Map<string, number>();
  for (let i = 0; i < merged.length; i += 1) {
    const id = typeof merged[i].id === 'string' ? (merged[i].id as string) : '';
    if (id) liveIndexById.set(id, i);
  }

  const addedShapeIds: string[] = [];
  const previousShapesById: Record<string, Record<string, unknown>> = {};
  const addedFrames: Record<string, unknown>[] = [];
  const addedNonFrames: Record<string, unknown>[] = [];

  if (explicitDelta) {
    if (explicitDelta.updatedShapePatches) {
      for (const [id, patch] of Object.entries(explicitDelta.updatedShapePatches)) {
        const idx = liveIndexById.get(id);
        if (idx === undefined) continue;
        const live = merged[idx];
        previousShapesById[id] = capturePreviousShapeState(live, Object.keys(patch));
        merged[idx] = { ...live, ...patch, id };
      }
    }
    if (explicitDelta.addedShapes) {
      for (const shape of explicitDelta.addedShapes) {
        const id = typeof shape.id === 'string' ? shape.id : '';
        if (id && liveIndexById.has(id)) continue;
        if (id) {
          addedShapeIds.push(id);
          liveIndexById.set(id, -1);
        }
        if (shape.type === 'frame') {
          addedFrames.push({ ...shape });
        } else {
          addedNonFrames.push({ ...shape });
        }
      }
    }
    const combined =
      addedFrames.length > 0
        ? orderFramesFirst([...addedFrames, ...merged, ...addedNonFrames])
        : [...merged, ...addedNonFrames];
    return { nextShapes: combined, addedShapeIds, previousShapesById };
  }

  for (const proposed of proposedShapes) {
    const id = typeof proposed.id === 'string' ? proposed.id : '';
    if (!id) {
      addedNonFrames.push({ ...proposed });
      continue;
    }

    const liveIdx = liveIndexById.get(id);
    if (liveIdx !== undefined) {
      if (liveIdx >= 0 && kind === 'board-ai-cluster') {
        const live = merged[liveIdx];
        const movedOrReframed =
          (proposed.x !== undefined && proposed.x !== live.x) ||
          (proposed.y !== undefined && proposed.y !== live.y) ||
          (proposed.width !== undefined && proposed.width !== live.width) ||
          (proposed.height !== undefined && proposed.height !== live.height) ||
          (proposed.frameId !== undefined && proposed.frameId !== live.frameId);
        if (movedOrReframed) {
          previousShapesById[id] = capturePreviousShapeState(live);
          const geoPatch: Record<string, unknown> = {};
          if (typeof proposed.x === 'number') geoPatch.x = proposed.x;
          if (typeof proposed.y === 'number') geoPatch.y = proposed.y;
          if (typeof proposed.width === 'number') geoPatch.width = proposed.width;
          if (typeof proposed.height === 'number') geoPatch.height = proposed.height;
          if (proposed.frameId !== undefined) geoPatch.frameId = proposed.frameId;
          merged[liveIdx] = { ...live, ...geoPatch };
        }
      }
      // For non-cluster tasks, never overwrite live human edits with stale context copies.
      continue;
    }

    // Shape existed at Round 0 start but is no longer on the live board -> user deleted it mid-run!
    if (initialShapeIds.has(id)) {
      continue;
    }

    addedShapeIds.push(id);
    liveIndexById.set(id, -1);
    if (proposed.type === 'frame') {
      addedFrames.push({ ...proposed });
    } else {
      addedNonFrames.push({ ...proposed });
    }
  }

  const combined =
    addedFrames.length > 0
      ? orderFramesFirst([...addedFrames, ...merged, ...addedNonFrames])
      : [...merged, ...addedNonFrames];
  return { nextShapes: combined, addedShapeIds, previousShapesById };
}

async function fetchSafeRemoteImageBytes(
  rawUrl: string,
  options: {
    fetchImpl?: typeof fetch;
    dnsLookup?: DnsLookupFn;
    maxBytes?: number;
  } = {},
): Promise<
  | { ok: true; buffer: Buffer; assetType: AssetType }
  | { ok: false; status: 400 | 413 | 502; error: string }
> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? MAX_REMOTE_IMAGE_BYTES;
  const maxRedirects = 3;
  let currentUrl = rawUrl.trim();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let validatedUrl: URL;
    try {
      const resolved = await resolveSafeUrl(currentUrl, options.dnsLookup);
      validatedUrl = resolved.url;
    } catch (err) {
      const msg = err instanceof UnsafeUrlError ? err.message : 'Unsafe remote image URL';
      return { ok: false, status: 400, error: msg };
    }

    if (validatedUrl.protocol !== 'https:') {
      return { ok: false, status: 400, error: 'Only https:// image URLs are allowed' };
    }

    let response: Response;
    try {
      response = await fetchFn(validatedUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Accept: 'image/png,image/jpeg,image/webp,image/gif,*/*;q=0.1',
        },
      });
    } catch {
      return { ok: false, status: 502, error: 'Failed to fetch remote image' };
    }

    if (REMOTE_IMAGE_REDIRECT_STATUSES.has(response.status)) {
      await response.body?.cancel().catch(() => {});
      if (hop >= maxRedirects) {
        return { ok: false, status: 400, error: 'Too many redirects while fetching image' };
      }
      const location = response.headers.get('location');
      if (!location) {
        return { ok: false, status: 400, error: 'Redirect missing Location header' };
      }
      try {
        currentUrl = new URL(location, validatedUrl).toString();
      } catch {
        return { ok: false, status: 400, error: 'Invalid redirect URL' };
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, status: 502, error: `Remote image returned HTTP ${response.status}` };
    }

    const rawContentType = (response.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() ?? '';
    const assetType = Object.hasOwn(ALLOWED_REMOTE_IMAGE_TYPES, rawContentType)
      ? ALLOWED_REMOTE_IMAGE_TYPES[rawContentType]
      : undefined;
    if (!assetType) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, status: 400, error: 'Unsupported remote image MIME type' };
    }

    const declaredLengthHeader = response.headers.get('content-length');
    if (declaredLengthHeader) {
      const declaredLength = Number(declaredLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await response.body?.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'Generated image exceeds 10MB limit' };
      }
    }

    if (!response.body) {
      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength === 0) {
        return { ok: false, status: 400, error: 'Remote image response was empty' };
      }
      if (arrayBuf.byteLength > maxBytes) {
        return { ok: false, status: 413, error: 'Generated image exceeds 10MB limit' };
      }
      return { ok: true, buffer: Buffer.from(arrayBuf), assetType };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413, error: 'Generated image exceeds 10MB limit' };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    if (totalBytes === 0) {
      return { ok: false, status: 400, error: 'Remote image response was empty' };
    }

    return { ok: true, buffer: Buffer.concat(chunks, totalBytes), assetType };
  }

  return { ok: false, status: 400, error: 'Too many redirects while fetching image' };
}

export function createInternalAiJobsRoutes(deps: InternalAiJobsRoutesDeps = {}) {
  const service = deps.aiJobService ?? defaultAiJobService;
  const draftService = deps.draftService ?? defaultBoardDraftService;
  const versionService = deps.versionService ?? defaultBoardVersionService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const saveBoard = deps.saveBoard ?? defaultInternalSaveBoard;
  const loadBoardFallback = deps.loadBoard ?? defaultLoadBoardFromDb;
  const upsertArticle = deps.upsertArticle ?? defaultUpsertInternalArticle;
  const insertAsset = deps.insertAsset ?? defaultInsertInternalAsset;
  const resolveAgent = deps.resolveAgent ?? defaultResolveInternalAgent;
  const storage: InternalAssetStorageDeps = deps.storage ?? {
    isStorageEnabled,
    storageKeyForAsset,
    publicUrl,
    uploadAsset,
  };
  const fetchImage = deps.fetchImage;
  const dnsLookup = deps.dnsLookup;
  const getSecret = deps.getSecret ?? (() => process.env.TRIGGER_INTERNAL_WEBHOOK_SECRET);
  const getNow = deps.now ?? (() => new Date());

  const router = new Hono();

  const verifyAuth = (context: Context, rawBody: string): Response | null => {
    const verification = verifyHonoInternalRequest(context, rawBody, {
      secret: getSecret(),
      nowMs: getNow().getTime(),
    });
    if (!verification.ok) {
      return context.json({ error: verification.error }, verification.status);
    }
    return null;
  };

  const loadAuthoritativeBoard = async (
    boardOwnerId: string,
    boardId: string,
  ): Promise<LoadedInternalBoardSnapshot | null> => {
    if (roomManager.hasActiveRoom(boardOwnerId, boardId)) {
      const live = await roomManager.getAuthoritativeBoardSnapshot(boardOwnerId, boardId);
      if (live) {
        return {
          snapshot: live.snapshot,
          revision: live.revision,
          name: live.name,
          workspaceId: live.workspaceId,
          projectId: live.projectId,
        };
      }
    }
    if (deps.loadBoard) {
      return deps.loadBoard(boardOwnerId, boardId);
    }
    const fromRoom = await roomManager
      .getAuthoritativeBoardSnapshot(boardOwnerId, boardId)
      .catch(() => null);
    if (fromRoom) {
      return {
        snapshot: fromRoom.snapshot,
        revision: fromRoom.revision,
        name: fromRoom.name,
        workspaceId: fromRoom.workspaceId,
        projectId: fromRoom.projectId,
      };
    }
    return loadBoardFallback(boardOwnerId, boardId);
  };

  // GET /internal/ai-jobs/:jobId/context
  router.get('/internal/ai-jobs/:jobId/context', async (context) => {
    try {
      const authError = verifyAuth(context, '');
      if (authError) return authError;

      const jobId = (context.req.param('jobId') ?? '').trim();
      if (!jobId) {
        return context.json({ error: 'Job ID is required' }, 400);
      }

      const job = await service.getJobById(jobId);
      if (!job) {
        return context.json({ error: 'Job not found' }, 404);
      }

      let activeHumanPeers: number | undefined;
      let boardName: string | null = null;
      let boardSnapshot: Record<string, unknown> | null = null;
      let baseRevision: number | null = null;
      let baseShapes: Record<string, unknown>[] | undefined;
      let draftSnapshot: Record<string, unknown> | null = null;

      if (job.boardId && job.boardOwnerId) {
        activeHumanPeers = roomManager.getActiveHumanPeerCount(job.boardOwnerId, job.boardId);
        const loaded = await loadAuthoritativeBoard(job.boardOwnerId, job.boardId);
        if (loaded) {
          boardName = loaded.name;
          boardSnapshot = loaded.snapshot;
          baseRevision = loaded.revision;
          baseShapes = extractShapesFromSnapshot(loaded.snapshot);
          if (!Array.isArray(job.stepArtifacts?.initialShapeIds) && !isTerminalAiJobStatus(job.status)) {
            const initialShapeIds = baseShapes
              .map((s) => (typeof s.id === 'string' ? s.id : ''))
              .filter(Boolean);
            await service
              .updateJobProgress(job.jobId, {
                stepArtifactsPatch: { initialShapeIds },
              })
              .catch(() => {});
          }
        } else {
          baseShapes = [];
        }

        if (job.draftId) {
          const existingDraft = await draftService.getDraft(
            job.boardOwnerId,
            job.boardId,
            job.draftId,
          );
          if (existingDraft && existingDraft.draftSnapshot && typeof existingDraft.draftSnapshot === 'object') {
            draftSnapshot = existingDraft.draftSnapshot as Record<string, unknown>;
          }
        }
      }

      const requestedAgentId =
        context.req.query('agentId')?.trim() ||
        (typeof job.stepArtifacts?.agentId === 'string' && job.stepArtifacts.agentId.trim()
          ? job.stepArtifacts.agentId.trim()
          : undefined);

      let agentPrompt: string | null = null;
      if (
        requestedAgentId ||
        job.taskType === 'board-ai-generate' ||
        job.taskType === 'article-generate-document'
      ) {
        try {
          const agent = await resolveAgent(
            job.ownerId,
            requestedAgentId,
            job.workspaceId,
            job.projectId,
          );
          agentPrompt = getGenerationInstruction(
            agent,
            job.taskType === 'article-generate-document' ? 'article' : 'board',
          );
        } catch (err) {
          logger.warn({ err, jobId, requestedAgentId }, 'Failed to resolve generation agent in internal context');
        }
      }

      let presignedAssetUpload: InternalPresignedAssetUpload | null = null;
      if (job.taskType === 'asset-generate-image' && deps.createPresignedAssetUpload) {
        presignedAssetUpload = await deps.createPresignedAssetUpload(job).catch(() => null);
      }

      const preferDraft =
        typeof job.stepArtifacts?.preferDraft === 'boolean'
          ? job.stepArtifacts.preferDraft
          : undefined;
      const isPremium =
        typeof job.stepArtifacts?.isPremium === 'boolean'
          ? job.stepArtifacts.isPremium
          : job.queueName === 'ai-premium'
            ? true
            : job.queueName === 'ai-free'
              ? false
              : !job.charged;

      const responsePayload: InternalJobContextResponse & {
        job: ReturnType<typeof serializeAiJobPublicSummary> & {
          queueName: string;
          isPremium: boolean;
        };
        boardSnapshot: Record<string, unknown> | null;
        baseRevision: number | null;
        agentInstruction: string | null;
        draftSnapshot: Record<string, unknown> | null;
      } = {
        jobId: job.jobId,
        taskType: job.taskType,
        status: job.status,
        ownerId: job.ownerId,
        userId: job.userId,
        boardOwnerId: job.boardOwnerId,
        boardId: job.boardId,
        workspaceId: job.workspaceId,
        projectId: job.projectId,
        queueName: job.queueName,
        isPremium,
        revisionCount: job.revisionCount,
        maxRevisions: job.maxRevisions,
        draftId: job.draftId,
        ...(preferDraft !== undefined ? { preferDraft } : {}),
        ...(activeHumanPeers !== undefined ? { activeHumanPeers } : {}),
        boardName,
        ...(baseShapes !== undefined ? { baseShapes } : {}),
        agentPrompt,
        stepArtifacts: job.stepArtifacts,
        presignedAssetUpload,
        job: {
          ...serializeAiJobPublicSummary(job),
          queueName: job.queueName,
          isPremium,
        },
        boardSnapshot,
        baseRevision,
        agentInstruction: agentPrompt,
        draftSnapshot,
      };

      return context.json(responsePayload);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load internal AI job context' }, 500);
    }
  });

  // POST /internal/ai-jobs/:jobId/progress
  router.post('/internal/ai-jobs/:jobId/progress', async (context) => {
    try {
      const rawBody = await context.req.text();
      const authError = verifyAuth(context, rawBody);
      if (authError) return authError;

      const jobId = (context.req.param('jobId') ?? '').trim();
      if (!jobId) {
        return context.json({ error: 'Job ID is required' }, 400);
      }

      let body: Record<string, unknown>;
      try {
        body = (rawBody.trim() ? JSON.parse(rawBody) : {}) as Record<string, unknown>;
      } catch {
        return context.json({ error: 'Invalid JSON body' }, 400);
      }

      const existing = await service.getJobById(jobId);
      if (!existing) {
        return context.json({ error: 'Job not found' }, 404);
      }
      if (existing.status === 'canceled' || existing.status === 'refunded') {
        return context.json({ ok: false, canceled: true, status: existing.status }, 409);
      }
      if (existing.status === 'completed') {
        return context.json({
          ok: true,
          job: serializeAiJobPublicSummary(existing),
        });
      }

      const updated = await service.updateJobProgress(jobId, {
        status: isAiJobStatus(body.status) ? body.status : 'running',
        ...(typeof body.currentStep === 'number' && Number.isFinite(body.currentStep)
          ? { currentStep: Math.max(0, Math.floor(body.currentStep)) }
          : {}),
        ...(typeof body.totalSteps === 'number' && Number.isFinite(body.totalSteps)
          ? { totalSteps: Math.max(1, Math.floor(body.totalSteps)) }
          : {}),
        ...(typeof body.stepLabel === 'string' ? { stepLabel: body.stepLabel } : {}),
        ...(body.stepArtifactsPatch && typeof body.stepArtifactsPatch === 'object' && !Array.isArray(body.stepArtifactsPatch)
          ? { stepArtifactsPatch: body.stepArtifactsPatch as Record<string, unknown> }
          : {}),
      });

      return context.json({
        ok: true,
        job: updated ? serializeAiJobPublicSummary(updated) : null,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update AI job progress' }, 500);
    }
  });

  // POST /internal/ai-jobs/:jobId/commit
  router.post('/internal/ai-jobs/:jobId/commit', async (context) => {
    try {
      const rawBody = await context.req.text();
      const authError = verifyAuth(context, rawBody);
      if (authError) return authError;

      const jobId = (context.req.param('jobId') ?? '').trim();
      if (!jobId) {
        return context.json({ error: 'Job ID is required' }, 400);
      }

      let body: Partial<InternalJobCommitRequest> & Record<string, unknown>;
      try {
        body = (rawBody.trim() ? JSON.parse(rawBody) : {}) as Partial<InternalJobCommitRequest> &
          Record<string, unknown>;
      } catch {
        return context.json({ error: 'Invalid JSON body' }, 400);
      }

      const commitKey = typeof body.commitKey === 'string' ? body.commitKey.trim() : '';
      if (!commitKey) {
        return context.json({ error: 'commitKey is required' }, 400);
      }

      return await withAiJobLock(jobId, async () => {
        const job = await service.getJobById(jobId);
        if (!job) {
          return context.json({ error: 'Job not found' }, 404);
        }

        // 1. Exact commitKey idempotent replay check: never double-create Drafts or double-apply shapes.
        if (job.lastCommitKey === commitKey) {
          const cachedMode =
            (typeof job.resultRef?.committedMode === 'string'
              ? (job.resultRef.committedMode as AiJobCommittedMode)
              : null) ?? (job.draftId ? 'draft' : 'direct');
          const activeDraftCount =
            typeof job.resultRef?.activeDraftCount === 'number'
              ? job.resultRef.activeDraftCount
              : undefined;
          const cachedResponse: InternalJobCommitResponse = {
            ok: true,
            deduplicated: true,
            committedMode: cachedMode,
            status: job.status,
            draftId: job.draftId,
            ...(activeDraftCount !== undefined ? { activeDraftCount } : {}),
            resultRef: job.resultRef,
          };
          return context.json(cachedResponse);
        }

        // 2. Handle terminal Waitpoint timeout/completion callback (e.g. 7d waitpoint_expired).
        if (
          body.reviewOutcome === 'waitpoint_expired' ||
          body.reviewOutcome === 'merged' ||
          body.reviewOutcome === 'discarded'
        ) {
          if (isTerminalAiJobStatus(job.status)) {
            if (job.status === 'completed' && job.resultRef?.reviewOutcome === body.reviewOutcome) {
              return context.json({
                ok: true,
                deduplicated: true,
                committedMode: 'draft' as AiJobCommittedMode,
                status: job.status,
                draftId: job.draftId,
                resultRef: job.resultRef,
              } satisfies InternalJobCommitResponse);
            }
            return context.json(
              { ok: false, canceled: job.status === 'canceled', terminal: true, status: job.status },
              409,
            );
          }
          const closed = await service.completeWaitpointTerminal(job.jobId, body.reviewOutcome);
          return context.json({
            ok: true,
            deduplicated: false,
            committedMode: 'draft' as AiJobCommittedMode,
            status: closed?.status ?? 'completed',
            draftId: closed?.draftId ?? job.draftId,
            resultRef: closed?.resultRef ?? job.resultRef,
          } satisfies InternalJobCommitResponse);
        }

        // 3. Guard against stale commits arriving after job reached ANY terminal status.
        if (isTerminalAiJobStatus(job.status)) {
          return context.json(
            { ok: false, canceled: true, terminal: true, status: job.status },
            409,
          );
        }

        // 4. Round monotonicity & per-round cached idempotency check.
        const round =
          typeof body.round === 'number' && Number.isFinite(body.round)
            ? Math.floor(body.round)
            : job.revisionCount;
        const committedRound =
          typeof job.stepArtifacts?.committedRound === 'number' &&
          Number.isFinite(job.stepArtifacts.committedRound)
            ? Math.floor(job.stepArtifacts.committedRound)
            : -1;
        const existingCommitsByRound = asObject(job.stepArtifacts?.commitsByRound) ?? {};

        if (round < committedRound) {
          return context.json(
            { error: 'stale_commit_round', committedRound, round },
            409,
          );
        }

        const cachedForRound = asObject(existingCommitsByRound[String(round)]);
        if (cachedForRound) {
          const cachedMode =
            typeof cachedForRound.committedMode === 'string'
              ? (cachedForRound.committedMode as AiJobCommittedMode)
              : job.draftId
                ? 'draft'
                : 'direct';
          const cachedStatus = isAiJobStatus(cachedForRound.status)
            ? cachedForRound.status
            : job.status;
          const cachedDraftId =
            typeof cachedForRound.draftId === 'string'
              ? cachedForRound.draftId
              : cachedForRound.draftId === null
                ? null
                : job.draftId;
          const cachedActiveDraftCount =
            typeof cachedForRound.activeDraftCount === 'number'
              ? cachedForRound.activeDraftCount
              : undefined;
          const cachedResultRef = asObject(cachedForRound.resultRef) ?? job.resultRef;
          return context.json({
            ok: true,
            deduplicated: true,
            committedMode: cachedMode,
            status: cachedStatus,
            draftId: cachedDraftId,
            ...(cachedActiveDraftCount !== undefined
              ? { activeDraftCount: cachedActiveDraftCount }
              : {}),
            resultRef: cachedResultRef,
          } satisfies InternalJobCommitResponse);
        }

        const extraStepArtifacts =
          body.stepArtifacts && typeof body.stepArtifacts === 'object' && !Array.isArray(body.stepArtifacts)
            ? (body.stepArtifacts as Record<string, unknown>)
            : null;
        if (extraStepArtifacts) {
          await service.updateJobProgress(job.jobId, {
            stepArtifactsPatch: extraStepArtifacts,
          });
        }

        const buildRoundArtifactsPatch = (entry: {
          committedMode: AiJobCommittedMode;
          status: AiJobRecord['status'];
          draftId: string | null;
          activeDraftCount?: number;
          resultRef: Record<string, unknown> | null;
        }): Record<string, unknown> => ({
          committedRound: Math.max(committedRound, round),
          commitsByRound: {
            ...existingCommitsByRound,
            [String(round)]: {
              commitKey,
              committedMode: entry.committedMode,
              status: entry.status,
              draftId: entry.draftId,
              ...(entry.activeDraftCount !== undefined
                ? { activeDraftCount: entry.activeDraftCount }
                : {}),
              resultRef: entry.resultRef,
            },
          },
        });

        const kind: AiJobTaskType = isAiJobTaskType(body.kind) ? body.kind : job.taskType;
        const payload = asObject(body.payload) ?? {};
        const now = getNow();

        // ── 1. Board-targeting tasks (re-evaluate live collaboration policy at commit time) ──
        const isBoardTargetTask =
          Boolean(job.boardId) &&
          (kind === 'board-ai-generate' ||
            kind === 'board-ai-cluster' ||
            kind === 'board-ai-synthesize-article' ||
            kind === 'article-selection-to-diagram');

        if (isBoardTargetTask && job.boardId) {
          const boardOwnerId = job.boardOwnerId ?? job.ownerId;
          const boardId = job.boardId;

          const loadedBoard = await loadAuthoritativeBoard(boardOwnerId, boardId);
          if (!loadedBoard) {
            await service.refundJobOnce(job.jobId, {
              errorCode: 'board_not_found',
              errorMessage: 'Target board no longer exists',
              noRefund: true,
            });
            return context.json(
              { ok: false, error: 'board_not_found', terminal: true },
              404,
            );
          }

          const baseSnapshot: Record<string, unknown> = loadedBoard.snapshot;
          const baseRevision = loadedBoard.revision;
          const boardName =
            loadedBoard.name ||
            (typeof baseSnapshot.name === 'string' ? baseSnapshot.name : 'Untitled board');
          const workspaceId = loadedBoard.workspaceId || job.workspaceId;
          const projectId = loadedBoard.projectId || job.projectId;
          const baseShapes = extractShapesFromSnapshot(baseSnapshot);

          const { nextShapes, articleDiffs } = buildBoardCommitContent(kind, baseShapes, payload);
          const title = body.title?.trim() || defaultTitleForTask(kind, payload);
          const summary = body.summary?.trim() || defaultSummaryForTask(kind, payload);

          // Re-evaluate live RoomManager human peer count right at commit time (`Tech Spec §2.2`).
          // Stored `preferDraft: true` (e.g. from non-direct-write API token) can NEVER be downgraded by body.
          const activeHumanPeers = roomManager.getActiveHumanPeerCount(boardOwnerId, boardId);
          const storedPreferDraft =
            typeof job.stepArtifacts?.preferDraft === 'boolean'
              ? job.stepArtifacts.preferDraft
              : false;
          const effectivePreferDraft = Boolean(storedPreferDraft || body.preferDraft);
          const draftActorType =
            job.stepArtifacts?.actorType === 'mcp_agent' ? 'mcp_agent' : 'ai_builtin';
          const draftActorName =
            typeof job.stepArtifacts?.actorName === 'string' && job.stepArtifacts.actorName.trim()
              ? job.stepArtifacts.actorName.trim()
              : 'Cattenbox AI';

          const existingDraftId =
            (typeof body.draftId === 'string' && body.draftId.trim() ? body.draftId.trim() : null) ??
            job.draftId ??
            null;
          const policy = evaluateBuiltInAiDraftPolicy({
            activeHumanPeers,
            preferDraft: effectivePreferDraft,
          });
          const shouldUseDraft = Boolean(existingDraftId) || policy.routeToDraft;

          if (shouldUseDraft) {
            const draftSnapshot: Record<string, unknown> = {
              ...baseSnapshot,
              boardId,
              workspaceId,
              projectId,
              name: boardName,
              savedAt: now.toISOString(),
              shapes: nextShapes,
            };

            let savedDraftSummary: Awaited<ReturnType<typeof draftService.createDraft>> extends infer R
              ? R extends { ok: true; summary: infer S }
                ? S
                : never
              : never;
            let savedDraftId: string;
            let activeDraftCount: number;

            if (existingDraftId) {
              const updated = await draftService.updateDraft(boardOwnerId, boardId, existingDraftId, {
                draftSnapshot,
                ...(articleDiffs !== null ? { articleDiffs } : {}),
                title,
                summary,
                status: 'ready_for_review',
                layoutReport: body.layoutReport ?? null,
                reviewNote: null,
              });
              if (!updated.ok) {
                // Never fall back to createDraft if the draft was already merged/discarded!
                return context.json(
                  { ok: false, terminal: true, error: updated.error },
                  409,
                );
              }
              savedDraftId = updated.record.draftId;
              savedDraftSummary = updated.summary;
              activeDraftCount = updated.activeDraftCount;
            } else {
              const created = await draftService.createDraft({
                boardOwnerId,
                boardId,
                baseRevision,
                baseSnapshot,
                draftSnapshot,
                articleDiffs,
                title,
                summary,
                status: 'ready_for_review',
                actorType: draftActorType,
                actorUserId: job.userId,
                actorName: draftActorName,
                layoutReport: body.layoutReport ?? null,
                sourceJobId: job.jobId,
                // Mid-run collaborator join must safely isolate into Draft without discarding paid AI output.
                maxActiveDrafts: null,
              });
              if (!created.ok) {
                return context.json({ error: created.error, code: created.error }, 402);
              }
              savedDraftId = created.record.draftId;
              savedDraftSummary = created.summary;
              activeDraftCount = created.activeDraftCount;
            }

            roomManager.broadcastDraftEvent(boardOwnerId, boardId, {
              action: 'ready_for_review',
              draft: savedDraftSummary,
              activeDraftCount,
            });

            const waitpointTokenId =
              typeof body.waitpointTokenId === 'string' && body.waitpointTokenId.trim()
                ? body.waitpointTokenId.trim()
                : null;
            const nextStatus = waitpointTokenId ? 'waiting_review' : 'completed';

            const resultRef: Record<string, unknown> = {
              committedMode: 'draft',
              draftId: savedDraftId,
              activeDraftCount,
              round,
              boardId,
              boardOwnerId,
              draftReason: existingDraftId ? 'revision' : policy.reason,
              ...(body.layoutReport ? { layoutReport: body.layoutReport } : {}),
              ...(summary ? { summary } : {}),
            };

            const recorded = await service.recordJobCommit(job.jobId, {
              commitKey,
              status: nextStatus,
              draftId: savedDraftId,
              waitpointTokenId,
              resultRef,
              stepArtifactsPatch: buildRoundArtifactsPatch({
                committedMode: 'draft',
                status: nextStatus,
                draftId: savedDraftId,
                activeDraftCount,
                resultRef,
              }),
              stepLabel: waitpointTokenId ? 'waiting_review' : 'completed',
              ...(nextStatus === 'completed' ? { completedAt: now } : {}),
            });

            const responseBody: InternalJobCommitResponse = {
              ok: true,
              deduplicated: recorded.deduplicated,
              committedMode: 'draft',
              status: recorded.job?.status ?? nextStatus,
              draftId: savedDraftId,
              activeDraftCount,
              resultRef: recorded.job?.resultRef ?? resultRef,
            };
            return context.json(responseBody);
          }

          // Direct commit (solo user, !preferDraft, Round 0) — non-destructive delta write with 1 conflict retry.
          const explicitDelta =
            parseDirectCommitDelta(body.directDelta) ?? parseDirectCommitDelta(payload.directDelta);
          const initialShapeIds = new Set<string>(
            Array.isArray(job.stepArtifacts?.initialShapeIds)
              ? (job.stepArtifacts.initialShapeIds as unknown[]).filter(
                  (id): id is string => typeof id === 'string' && id.length > 0,
                )
              : [],
          );

          const buildDirectWriteAttempt = (board: LoadedInternalBoardSnapshot) => {
            const liveShapes = extractShapesFromSnapshot(board.snapshot);
            const built = explicitDelta
              ? { nextShapes: liveShapes, articleDiffs: normalizeArticleDraftDiffs(payload.articleDiffs) }
              : buildBoardCommitContent(kind, liveShapes, payload);
            const deltaResult = applyDirectBoardDelta({
              kind,
              liveShapes,
              proposedShapes: built.nextShapes,
              explicitDelta,
              initialShapeIds,
            });
            const resolvedName =
              board.name ||
              (typeof board.snapshot.name === 'string' ? board.snapshot.name : 'Untitled board');
            const resolvedWorkspaceId = board.workspaceId || job.workspaceId;
            const resolvedProjectId = board.projectId || job.projectId;
            const snapshot: Record<string, unknown> = {
              ...board.snapshot,
              version: 1,
              boardId,
              workspaceId: resolvedWorkspaceId,
              projectId: resolvedProjectId,
              name: resolvedName,
              savedAt: now.toISOString(),
              shapes: deltaResult.nextShapes,
            };
            return {
              snapshot,
              boardName: resolvedName,
              workspaceId: resolvedWorkspaceId,
              projectId: resolvedProjectId,
              articleDiffs: built.articleDiffs,
              addedShapeIds: deltaResult.addedShapeIds,
              previousShapesById: deltaResult.previousShapesById,
              baseRevision: board.revision,
            };
          };

          let attempt = buildDirectWriteAttempt(loadedBoard);
          let saveRes = await saveBoard({
            userId: boardOwnerId,
            workspaceId: attempt.workspaceId,
            projectId: attempt.projectId,
            boardId,
            name: attempt.boardName,
            snapshot: attempt.snapshot,
            baseRevision: attempt.baseRevision,
          });

          if (!saveRes.ok) {
            // Concurrent revision bump: reload authoritative board ONCE and re-apply delta cleanly.
            const reloadedBoard = await loadAuthoritativeBoard(boardOwnerId, boardId);
            if (!reloadedBoard) {
              await service.refundJobOnce(job.jobId, {
                errorCode: 'board_not_found',
                errorMessage: 'Target board was deleted during commit',
                noRefund: true,
              });
              return context.json(
                { ok: false, error: 'board_not_found', terminal: true },
                404,
              );
            }
            attempt = buildDirectWriteAttempt(reloadedBoard);
            saveRes = await saveBoard({
              userId: boardOwnerId,
              workspaceId: attempt.workspaceId,
              projectId: attempt.projectId,
              boardId,
              name: attempt.boardName,
              snapshot: attempt.snapshot,
              baseRevision: attempt.baseRevision,
            });
          }

          if (!saveRes.ok) {
            return context.json(
              {
                error: 'board_conflict',
                revision: saveRes.revision,
                updatedAt: saveRes.updatedAt.toISOString(),
              },
              409,
            );
          }

          const persistedArticles: Array<{
            articleId: string;
            title: string;
            excerpt: string;
          }> = [];

          for (const entry of attempt.articleDiffs ?? []) {
            const articleId = normalizeArticleId(entry.articleId);
            const content =
              entry.draftContentJson && typeof entry.draftContentJson === 'object'
                ? entry.draftContentJson
                : textToArticleContent(entry.draftMarkdown);
            const html = articleContentToHtml(entry.draftMarkdown);
            const excerpt = makeExcerpt(entry.draftMarkdown);
            await upsertArticle({
              userId: boardOwnerId,
              workspaceId: attempt.workspaceId,
              projectId: attempt.projectId,
              boardId,
              articleId,
              title: entry.title,
              excerpt,
              content,
              html,
              now,
            });
            persistedArticles.push({ articleId, title: entry.title, excerpt });

            try {
              await roomManager.applyExternalArticleUpdate(boardOwnerId, articleId, {
                title: entry.title,
                excerpt,
                content,
                html,
                boardId,
                actorUserId: job.userId,
              });
            } catch (syncErr) {
              logger.warn({ err: syncErr, boardId, articleId }, 'Failed to sync direct AI article into room');
            }
          }

          try {
            await roomManager.applyServerSnapshotToRoom(boardOwnerId, boardId, attempt.snapshot, {
              workspaceId: attempt.workspaceId,
              projectId: attempt.projectId,
              name: attempt.boardName,
              actorUserId: job.userId,
              revision: saveRes.revision,
              skipProjection: true,
            });
          } catch (syncErr) {
            logger.warn({ err: syncErr, boardId, jobId }, 'Failed to sync direct AI board snapshot into active room');
          }

          try {
            await versionService.recordCheckpointIfNeeded({
              userId: boardOwnerId,
              boardId,
              revision: saveRes.revision,
              snapshot: attempt.snapshot,
              checkpointLabel: `AI: ${title}`.slice(0, 120),
              actorType: 'ai_builtin',
              actorUserId: job.userId,
              actorName: 'Cattenbox AI',
              changeSummary: {
                added: attempt.addedShapeIds.length,
                ...(Object.keys(attempt.previousShapesById).length > 0
                  ? { updated: Object.keys(attempt.previousShapesById).length }
                  : {}),
                ...(persistedArticles.length > 0 ? { articlesChanged: persistedArticles.length } : {}),
              },
              force: true,
              now,
            });
          } catch (versionErr) {
            logger.warn({ err: versionErr, boardId, jobId }, 'Failed to record direct AI version checkpoint');
          }

          const resultRef: Record<string, unknown> = {
            committedMode: 'direct',
            boardId,
            boardOwnerId,
            revision: saveRes.revision,
            addedShapeIds: attempt.addedShapeIds,
            previousShapesById: attempt.previousShapesById,
            ...(body.layoutReport ? { layoutReport: body.layoutReport } : {}),
            ...(payload.board ? { board: payload.board } : {}),
            ...(Array.isArray(payload.clusters)
              ? {
                  clusters: payload.clusters,
                  summary: payload.summary,
                  actionItems: payload.actionItems,
                }
              : {}),
            ...(persistedArticles.length > 0
              ? {
                  articleIds: persistedArticles.map((a) => a.articleId),
                  article: persistedArticles[0],
                }
              : {}),
          };

          const recorded = await service.recordJobCommit(job.jobId, {
            commitKey,
            status: 'completed',
            draftId: null,
            waitpointTokenId: null,
            resultRef,
            stepArtifactsPatch: buildRoundArtifactsPatch({
              committedMode: 'direct',
              status: 'completed',
              draftId: null,
              resultRef,
            }),
            stepLabel: 'completed',
            completedAt: now,
          });

          const responseBody: InternalJobCommitResponse = {
            ok: true,
            deduplicated: recorded.deduplicated,
            committedMode: 'direct',
            status: recorded.job?.status ?? 'completed',
            draftId: null,
            resultRef: recorded.job?.resultRef ?? resultRef,
          };
          return context.json(responseBody);
        }

        // ── 2. New Board (`board-ai-generate` or `article-selection-to-diagram` without `boardId`) ──
        if (kind === 'board-ai-generate' || kind === 'article-selection-to-diagram') {
          const boardObj = asObject(payload.board) ?? payload;
          const newBoardId = normalizeBoardId(
            typeof payload.boardId === 'string' && payload.boardId.trim()
              ? payload.boardId.trim()
              : typeof boardObj.boardId === 'string' && boardObj.boardId.trim()
                ? boardObj.boardId.trim()
                : `board-${randomUUID()}`,
          );
          const boardName =
            (typeof boardObj.name === 'string' && boardObj.name.trim()) ||
            (typeof body.title === 'string' && body.title.trim()) ||
            'Generated Board';
          const rawLanguage =
            (typeof body.language === 'string' && body.language.trim()) ||
            (typeof payload.language === 'string' && payload.language.trim()) ||
            (typeof boardObj.language === 'string' && boardObj.language.trim()) ||
            (typeof job.stepArtifacts?.language === 'string' && job.stepArtifacts.language.trim()) ||
            'en';
          const language = rawLanguage === 'zh' ? 'zh' : 'en';

          let shapes: Record<string, unknown>[] = [];
          if (Array.isArray(payload.shapes)) {
            shapes = payload.shapes.filter(
              (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)),
            );
          } else if (Array.isArray(boardObj.shapes)) {
            shapes = boardObj.shapes.filter(
              (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)),
            );
          } else {
            const diagramCandidate = asObject(boardObj.diagram) ?? asObject(payload.diagram) ?? boardObj;
            const normalized = normalizeGeneratedDiagramContent(
              diagramCandidate.name ? diagramCandidate : { ...diagramCandidate, name: boardName },
            );
            if (normalized) {
              shapes = buildDiagramShapesForBoard(normalized);
            }
          }

          const snapshot: Record<string, unknown> = {
            version: 1,
            boardId: newBoardId,
            workspaceId: job.workspaceId,
            projectId: job.projectId,
            name: boardName,
            savedAt: now.toISOString(),
            language,
            shapes,
            viewport: { position: { x: 0, y: 0 }, scale: 1 },
          };

          const saveRes = await saveBoard({
            userId: job.ownerId,
            workspaceId: job.workspaceId,
            projectId: job.projectId,
            boardId: newBoardId,
            name: boardName,
            snapshot,
            baseRevision: undefined,
          });

          if (!saveRes.ok) {
            return context.json({ error: 'board_conflict', revision: saveRes.revision }, 409);
          }

          const resultRef: Record<string, unknown> = {
            committedMode: 'new_board',
            boardId: newBoardId,
            boardOwnerId: job.ownerId,
            revision: saveRes.revision,
            snapshot,
            board: {
              ...boardObj,
              boardId: newBoardId,
              name: boardName,
            },
            ...(body.layoutReport ? { layoutReport: body.layoutReport } : {}),
          };

          const recorded = await service.recordJobCommit(job.jobId, {
            commitKey,
            status: 'completed',
            draftId: null,
            waitpointTokenId: null,
            resultRef,
            stepArtifactsPatch: buildRoundArtifactsPatch({
              committedMode: 'new_board',
              status: 'completed',
              draftId: null,
              resultRef,
            }),
            stepLabel: 'completed',
            completedAt: now,
          });

          const responseBody: InternalJobCommitResponse = {
            ok: true,
            deduplicated: recorded.deduplicated,
            committedMode: 'new_board',
            status: recorded.job?.status ?? 'completed',
            draftId: null,
            resultRef: recorded.job?.resultRef ?? resultRef,
          };
          return context.json(responseBody);
        }

        // ── 3. Document (`article-generate-document` or detached `board-ai-synthesize-article`) ──
        if (kind === 'article-generate-document' || kind === 'board-ai-synthesize-article') {
          const articleObj = asObject(payload.article) ?? payload;
          const articleId = normalizeArticleId(
            typeof articleObj.articleId === 'string' && articleObj.articleId.trim()
              ? articleObj.articleId.trim()
              : `generated-${randomUUID()}`,
          );
          const markdown =
            (typeof articleObj.markdown === 'string' && articleObj.markdown.trim()) ||
            (typeof articleObj.content === 'string' && articleObj.content.trim()) ||
            job.inputSummary ||
            'Generated article';
          const title =
            (typeof articleObj.title === 'string' && articleObj.title.trim().slice(0, 120)) ||
            body.title?.trim().slice(0, 120) ||
            'Generated article';
          const excerpt =
            (typeof articleObj.excerpt === 'string' && articleObj.excerpt.trim().slice(0, 180)) ||
            makeExcerpt(markdown);
          const content =
            articleObj.content && typeof articleObj.content === 'object'
              ? articleObj.content
              : textToArticleContent(markdown);
          const html =
            typeof articleObj.html === 'string' && articleObj.html.trim()
              ? articleObj.html
              : articleContentToHtml(markdown);

          const targetOwnerId = job.boardId && job.boardOwnerId ? job.boardOwnerId : job.ownerId;
          await upsertArticle({
            userId: targetOwnerId,
            workspaceId: job.workspaceId,
            projectId: job.projectId,
            boardId: job.boardId ?? null,
            articleId,
            title,
            excerpt,
            content,
            html,
            now,
          });

          const articleSummary = {
            articleId,
            title,
            excerpt,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          };

          const resultRef: Record<string, unknown> = {
            committedMode: 'article',
            article: articleSummary,
          };

          const recorded = await service.recordJobCommit(job.jobId, {
            commitKey,
            status: 'completed',
            draftId: null,
            waitpointTokenId: null,
            resultRef,
            stepArtifactsPatch: buildRoundArtifactsPatch({
              committedMode: 'article',
              status: 'completed',
              draftId: null,
              resultRef,
            }),
            stepLabel: 'completed',
            completedAt: now,
          });

          const responseBody: InternalJobCommitResponse = {
            ok: true,
            deduplicated: recorded.deduplicated,
            committedMode: 'article',
            status: recorded.job?.status ?? 'completed',
            draftId: null,
            resultRef: recorded.job?.resultRef ?? resultRef,
          };
          return context.json(responseBody);
        }

        // ── 4. Image Asset (`asset-generate-image`) ──
        if (kind === 'asset-generate-image') {
          const assetObj = asObject(payload.asset) ?? payload;
          const promptText =
            (typeof assetObj.prompt === 'string' && assetObj.prompt.trim()) ||
            job.inputSummary ||
            'Generated image';
          const assetId = normalizeAssetId(
            typeof assetObj.assetId === 'string' && assetObj.assetId.trim()
              ? assetObj.assetId.trim()
              : `generated-${randomUUID()}`,
          );
          const name =
            (typeof assetObj.name === 'string' && assetObj.name.trim().slice(0, 60)) ||
            promptText.slice(0, 60) ||
            'Generated image';

          const rawDataUrl = typeof assetObj.dataUrl === 'string' ? assetObj.dataUrl.trim() : '';
          let storageKey =
            typeof assetObj.storageKey === 'string' && assetObj.storageKey.trim()
              ? assetObj.storageKey.trim()
              : null;
          let mimeType =
            typeof assetObj.mimeType === 'string' && assetObj.mimeType.trim()
              ? assetObj.mimeType.trim()
              : 'image/png';
          let dataUrlToStore = rawDataUrl;
          let resolvedUrl =
            typeof assetObj.url === 'string' && assetObj.url.trim() ? assetObj.url.trim() : '';

          const candidateRemoteUrl =
            !storageKey && /^https?:\/\//i.test(rawDataUrl)
              ? rawDataUrl
              : !storageKey && !rawDataUrl && /^https?:\/\//i.test(resolvedUrl)
                ? resolvedUrl
                : null;

          if (storageKey) {
            dataUrlToStore = '';
            if (!resolvedUrl) {
              resolvedUrl = storage.publicUrl(storageKey);
            }
          } else if (candidateRemoteUrl) {
            const fetched = await fetchSafeRemoteImageBytes(candidateRemoteUrl, {
              fetchImpl: fetchImage,
              dnsLookup,
              maxBytes: MAX_REMOTE_IMAGE_BYTES,
            });
            if (!fetched.ok) {
              return context.json({ error: fetched.error }, fetched.status);
            }
            mimeType = fetched.assetType.mimeType;
            if (storage.isStorageEnabled()) {
              storageKey = storage.storageKeyForAsset(
                job.ownerId,
                assetId,
                fetched.assetType.extension,
              );
              await storage.uploadAsset(storageKey, fetched.buffer, mimeType);
              dataUrlToStore = '';
              resolvedUrl = storage.publicUrl(storageKey);
            } else {
              dataUrlToStore = `data:${mimeType};base64,${fetched.buffer.toString('base64')}`;
              resolvedUrl = dataUrlToStore;
            }
          } else if (rawDataUrl) {
            const assetType = resolveAssetType(rawDataUrl, { kind: 'image' });
            if (!assetType) {
              return context.json({ error: 'Invalid generated image dataUrl' }, 400);
            }
            mimeType = assetType.mimeType;
            const base64Data = rawDataUrl.replace(/^data:[^;]+;base64,/, '');
            const buffer = Buffer.from(base64Data, 'base64');
            if (buffer.byteLength > MAX_REMOTE_IMAGE_BYTES) {
              return context.json({ error: 'Generated image exceeds 10MB limit' }, 413);
            }
            if (storage.isStorageEnabled()) {
              storageKey = storage.storageKeyForAsset(job.ownerId, assetId, assetType.extension);
              await storage.uploadAsset(storageKey, buffer, mimeType);
              dataUrlToStore = '';
              resolvedUrl = storage.publicUrl(storageKey);
            } else {
              resolvedUrl = rawDataUrl;
            }
          } else {
            return context.json({ error: 'Image commit requires dataUrl, https url, or storageKey' }, 400);
          }

          await insertAsset({
            userId: job.ownerId,
            assetId,
            kind: 'image',
            name,
            mimeType,
            dataUrl: dataUrlToStore,
            storageKey,
            prompt: promptText,
            now,
          });

          const assetSummary = {
            assetId,
            kind: 'image' as const,
            name,
            mimeType,
            dataUrl: storageKey ? '' : dataUrlToStore,
            url: resolvedUrl,
            prompt: promptText,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          };

          const resultRef: Record<string, unknown> = {
            committedMode: 'asset',
            asset: assetSummary,
          };

          const recorded = await service.recordJobCommit(job.jobId, {
            commitKey,
            status: 'completed',
            draftId: null,
            waitpointTokenId: null,
            resultRef,
            stepArtifactsPatch: buildRoundArtifactsPatch({
              committedMode: 'asset',
              status: 'completed',
              draftId: null,
              resultRef,
            }),
            stepLabel: 'completed',
            completedAt: now,
          });

          const responseBody: InternalJobCommitResponse = {
            ok: true,
            deduplicated: recorded.deduplicated,
            committedMode: 'asset',
            status: recorded.job?.status ?? 'completed',
            draftId: null,
            resultRef: recorded.job?.resultRef ?? resultRef,
          };
          return context.json(responseBody);
        }

        return context.json({ error: `Unsupported commit kind: ${kind}` }, 400);
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to commit internal AI job' }, 500);
    }
  });

  // POST /internal/ai-jobs/:jobId/fail
  router.post('/internal/ai-jobs/:jobId/fail', async (context) => {
    try {
      const rawBody = await context.req.text();
      const authError = verifyAuth(context, rawBody);
      if (authError) return authError;

      const jobId = (context.req.param('jobId') ?? '').trim();
      if (!jobId) {
        return context.json({ error: 'Job ID is required' }, 400);
      }

      let body: Partial<InternalJobFailRequest>;
      try {
        body = (rawBody.trim() ? JSON.parse(rawBody) : {}) as Partial<InternalJobFailRequest>;
      } catch {
        return context.json({ error: 'Invalid JSON body' }, 400);
      }

      const errorCode =
        typeof body.errorCode === 'string' && body.errorCode.trim()
          ? body.errorCode.trim()
          : 'worker_failed';
      const errorMessage =
        typeof body.errorMessage === 'string' ? body.errorMessage : undefined;
      const targetStatus = body.targetStatus === 'canceled' ? 'canceled' : 'refunded';

      return await withAiJobLock(jobId, async () => {
        const result = await service.refundJobOnce(jobId, {
          errorCode,
          errorMessage,
          targetStatus,
        });

        if (!result.job) {
          return context.json({ error: 'Job not found' }, 404);
        }

        // If a Round 1/2 revision failed while a paid Round 0 draft exists, restore the draft
        // to `ready_for_review` so the user can still review or merge Round 0's intact snapshot!
        if (result.job.draftId && result.job.boardId) {
          const draftBoardOwnerId = result.job.boardOwnerId ?? result.job.ownerId;
          const existingDraft = await draftService
            .getDraft(draftBoardOwnerId, result.job.boardId, result.job.draftId)
            .catch(() => null);
          if (
            existingDraft &&
            (existingDraft.status === 'changes_requested' || existingDraft.status === 'editing')
          ) {
            const restored = await draftService
              .updateDraft(draftBoardOwnerId, result.job.boardId, result.job.draftId, {
                status: 'ready_for_review',
              })
              .catch(() => null);
            if (restored?.ok) {
              roomManager.broadcastDraftEvent(draftBoardOwnerId, result.job.boardId, {
                action: 'ready_for_review',
                draft: restored.summary,
                activeDraftCount: restored.activeDraftCount,
              });
            }
          }
        }

        return context.json({
          ok: true,
          refunded: result.refunded,
          status: result.job.status,
          job: serializeAiJobPublicSummary(result.job),
        });
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to record internal AI job failure' }, 500);
    }
  });

  return router;
}

export const internalAiJobsRoutes = createInternalAiJobsRoutes();
