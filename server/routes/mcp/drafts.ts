import { isDraftStatus, type DraftStatus } from '../../../shared/collaboration';
import { normalizeArticleDraftDiffs } from '../../boardDrafts';
import type { BoardLayoutCheckReport } from '../../../shared/boardLayout';
import { checkBoardLayout } from '../../lib/boardLayoutCheck';
import { cloneShapeValue, extractShapesFromSnapshot } from '../../lib/draftMerge';
import { normalizeBoardId } from '../../lib/validation';
import { logger } from '../../logger';
import { validateAndNormalizeDraftShapes, applyDraftShapeOps } from './draftShapes';
import { buildMcpDraftReviewUrl } from './reviewLinks';
import {
  buildMcpDraftRlsCtx,
  resolveMcpDraftActor,
  checkMcpBoardAction,
  loadMcpAuthoritativeBoard,
} from './access';
import { type McpToolContext, type McpToolArgs, type McpTool, toolSuccess, toolError } from './tool';

export const draftTools = [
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
    execute: createDraft,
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
    execute: updateDraft,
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
    execute: listDrafts,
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
    execute: submitDraft,
  },
] as const satisfies readonly McpTool[];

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

async function createDraft({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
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

async function updateDraft({ scope, rbac }: McpToolContext, args: McpToolArgs) {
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

async function listDrafts({ scope, rbac }: McpToolContext, args: McpToolArgs) {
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

async function submitDraft({ scope, rbac }: McpToolContext, args: McpToolArgs) {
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
