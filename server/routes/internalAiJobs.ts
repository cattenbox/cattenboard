import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/bun';
import { and, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  isAiJobStatus,
  isAiJobTaskType,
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
  type AiJobRecord,
  type AiJobService,
} from '../aiJobs';
import { resolveAssetType } from '../assetTypes';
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
import { articles, assets, boards } from '../db/schema';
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
import { getGenerationInstruction, resolveGenerationAgent } from '../lib/generationAgents';
import { buildDiagramShapesForBoard } from '../lib/mermaidBoard';
import { aiJobService as defaultAiJobService } from '../lib/services';
import {
  ensureDefaultProject,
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
  getSecret?: () => string | undefined;
  now?: () => Date;
};

const defaultInternalBoardSaver = createBoardSaver(db, {
  onSaved: async () => {},
});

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
  await ensureDefaultProject(input.userId, input.workspaceId);
  await withSystemRlsContext(async (tx) => {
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

function computeAddedShapeIds(
  baseShapes: Record<string, unknown>[],
  nextShapes: Record<string, unknown>[],
): string[] {
  const baseIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  const added: string[] = [];
  for (const shape of nextShapes) {
    if (typeof shape.id === 'string' && shape.id && !baseIds.has(shape.id)) {
      added.push(shape.id);
    }
  }
  return added;
}

export function createInternalAiJobsRoutes(deps: InternalAiJobsRoutesDeps = {}) {
  const service = deps.aiJobService ?? defaultAiJobService;
  const draftService = deps.draftService ?? defaultBoardDraftService;
  const versionService = deps.versionService ?? defaultBoardVersionService;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const saveBoard = deps.saveBoard ?? defaultInternalBoardSaver;
  const loadBoardFallback = deps.loadBoard ?? defaultLoadBoardFromDb;
  const upsertArticle = deps.upsertArticle ?? defaultUpsertInternalArticle;
  const insertAsset = deps.insertAsset ?? defaultInsertInternalAsset;
  const resolveAgent = deps.resolveAgent ?? resolveGenerationAgent;
  const storage: InternalAssetStorageDeps = deps.storage ?? {
    isStorageEnabled,
    storageKeyForAsset,
    publicUrl,
    uploadAsset,
  };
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

      const responsePayload: InternalJobContextResponse & {
        job: ReturnType<typeof serializeAiJobPublicSummary>;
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
        job: serializeAiJobPublicSummary(job),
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

      let body: Partial<InternalJobCommitRequest>;
      try {
        body = (rawBody.trim() ? JSON.parse(rawBody) : {}) as Partial<InternalJobCommitRequest>;
      } catch {
        return context.json({ error: 'Invalid JSON body' }, 400);
      }

      const commitKey = typeof body.commitKey === 'string' ? body.commitKey.trim() : '';
      if (!commitKey) {
        return context.json({ error: 'commitKey is required' }, 400);
      }

      const job = await service.getJobById(jobId);
      if (!job) {
        return context.json({ error: 'Job not found' }, 404);
      }

      // Idempotent replay check: never double-create Drafts or double-apply shapes.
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

      // Guard against stale commits arriving after user cancel or permanent refund.
      if (job.status === 'canceled' || job.status === 'refunded') {
        return context.json({ ok: false, canceled: true, status: job.status }, 409);
      }

      if (body.stepArtifacts && typeof body.stepArtifacts === 'object' && !Array.isArray(body.stepArtifacts)) {
        await service.updateJobProgress(job.jobId, {
          stepArtifactsPatch: body.stepArtifacts,
        });
      }

      // Handle terminal Waitpoint timeout/completion callback (e.g. 7d waitpoint_expired).
      if (
        body.reviewOutcome === 'waitpoint_expired' ||
        body.reviewOutcome === 'merged' ||
        body.reviewOutcome === 'discarded'
      ) {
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

      const kind: AiJobTaskType = isAiJobTaskType(body.kind) ? body.kind : job.taskType;
      const payload = asObject(body.payload) ?? {};
      const now = getNow();
      const round = typeof body.round === 'number' && Number.isFinite(body.round) ? body.round : job.revisionCount;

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
        const baseSnapshot: Record<string, unknown> = loadedBoard?.snapshot ?? {
          version: 1,
          boardId,
          workspaceId: job.workspaceId,
          projectId: job.projectId,
          name: 'Untitled board',
          shapes: [],
        };
        const baseRevision = loadedBoard?.revision ?? 1;
        const boardName = loadedBoard?.name || (typeof baseSnapshot.name === 'string' ? baseSnapshot.name : 'Untitled board');
        const workspaceId = loadedBoard?.workspaceId || job.workspaceId;
        const projectId = loadedBoard?.projectId || job.projectId;
        const baseShapes = extractShapesFromSnapshot(baseSnapshot);

        const { nextShapes, articleDiffs } = buildBoardCommitContent(kind, baseShapes, payload);
        const title = body.title?.trim() || defaultTitleForTask(kind, payload);
        const summary = body.summary?.trim() || defaultSummaryForTask(kind, payload);

        // Re-evaluate live RoomManager human peer count right at commit time (`Tech Spec §2.2`).
        const activeHumanPeers = roomManager.getActiveHumanPeerCount(boardOwnerId, boardId);
        const effectivePreferDraft = Boolean(
          body.preferDraft ??
            (typeof job.stepArtifacts?.preferDraft === 'boolean'
              ? job.stepArtifacts.preferDraft
              : false),
        );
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
            if (updated.ok) {
              savedDraftId = updated.record.draftId;
              savedDraftSummary = updated.summary;
              activeDraftCount = updated.activeDraftCount;
            } else {
              const recreated = await draftService.createDraft({
                boardOwnerId,
                boardId,
                baseRevision,
                baseSnapshot,
                draftSnapshot,
                articleDiffs,
                title,
                summary,
                status: 'ready_for_review',
                actorType: 'ai_builtin',
                actorUserId: job.userId,
                actorName: 'Cattenbox AI',
                layoutReport: body.layoutReport ?? null,
                sourceJobId: job.jobId,
                maxActiveDrafts: null,
              });
              if (!recreated.ok) {
                return context.json({ error: recreated.error, code: recreated.error }, 402);
              }
              savedDraftId = recreated.record.draftId;
              savedDraftSummary = recreated.summary;
              activeDraftCount = recreated.activeDraftCount;
            }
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
              actorType: 'ai_builtin',
              actorUserId: job.userId,
              actorName: 'Cattenbox AI',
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

        // Direct commit (solo user, !preferDraft, Round 0)
        const nextSnapshot: Record<string, unknown> = {
          ...baseSnapshot,
          version: 1,
          boardId,
          workspaceId,
          projectId,
          name: boardName,
          savedAt: now.toISOString(),
          shapes: nextShapes,
        };

        const saveRes = await saveBoard({
          userId: boardOwnerId,
          workspaceId,
          projectId,
          boardId,
          name: boardName,
          snapshot: nextSnapshot,
          baseRevision: undefined,
        });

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

        for (const entry of articleDiffs ?? []) {
          const articleId = normalizeArticleId(entry.articleId);
          const content =
            entry.draftContentJson && typeof entry.draftContentJson === 'object'
              ? entry.draftContentJson
              : textToArticleContent(entry.draftMarkdown);
          const html = articleContentToHtml(entry.draftMarkdown);
          const excerpt = makeExcerpt(entry.draftMarkdown);
          await upsertArticle({
            userId: boardOwnerId,
            workspaceId,
            projectId,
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
          await roomManager.applyServerSnapshotToRoom(boardOwnerId, boardId, nextSnapshot, {
            workspaceId,
            projectId,
            name: boardName,
            actorUserId: job.userId,
            revision: saveRes.revision,
            skipProjection: true,
          });
        } catch (syncErr) {
          logger.warn({ err: syncErr, boardId, jobId }, 'Failed to sync direct AI board snapshot into active room');
        }

        const addedShapeIds = computeAddedShapeIds(baseShapes, nextShapes);
        try {
          await versionService.recordCheckpointIfNeeded({
            userId: boardOwnerId,
            boardId,
            revision: saveRes.revision,
            snapshot: nextSnapshot,
            checkpointLabel: `AI: ${title}`.slice(0, 120),
            actorType: 'ai_builtin',
            actorUserId: job.userId,
            actorName: 'Cattenbox AI',
            changeSummary: {
              added: addedShapeIds.length,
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
          addedShapeIds,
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
          shapes,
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

        await upsertArticle({
          userId: job.ownerId,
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

        if (rawDataUrl && !storageKey) {
          const assetType = resolveAssetType(rawDataUrl, { kind: 'image' });
          if (!assetType) {
            return context.json({ error: 'Invalid generated image dataUrl' }, 400);
          }
          mimeType = assetType.mimeType;
          if (storage.isStorageEnabled()) {
            storageKey = storage.storageKeyForAsset(job.ownerId, assetId, assetType.extension);
            const base64Data = rawDataUrl.replace(/^data:[^;]+;base64,/, '');
            const buffer = Buffer.from(base64Data, 'base64');
            await storage.uploadAsset(storageKey, buffer, mimeType);
            dataUrlToStore = '';
            resolvedUrl = storage.publicUrl(storageKey);
          } else {
            resolvedUrl = rawDataUrl;
          }
        } else if (storageKey) {
          dataUrlToStore = '';
          if (!resolvedUrl) {
            resolvedUrl = storage.publicUrl(storageKey);
          }
        } else {
          return context.json({ error: 'Image commit requires dataUrl or storageKey' }, 400);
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

      const result = await service.refundJobOnce(jobId, {
        errorCode,
        errorMessage,
        targetStatus,
      });

      if (!result.job) {
        return context.json({ error: 'Job not found' }, 404);
      }

      return context.json({
        ok: true,
        refunded: result.refunded,
        status: result.job.status,
        job: serializeAiJobPublicSummary(result.job),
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
