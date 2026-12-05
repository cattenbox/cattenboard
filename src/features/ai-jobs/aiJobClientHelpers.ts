import type { AiJobPublicSummary } from '../../../shared/aiJobs';
import type { DraftEventAction } from '@/types/drafts';
import type { BoardShape, BoardSnapshot, Language } from '@/types';

export const DEFAULT_SNAPSHOT_VIEWPORT: BoardSnapshot['viewport'] = {
  position: { x: 0, y: 0 },
  scale: 1,
};

export const AI_JOB_RETRY_STORAGE_KEY = 'whiteboard:ai-job-retry-descriptors:v1';
const MAX_STORED_RETRY_DESCRIPTORS = 30;

export function normalizeSnapshotViewport(viewport: unknown): BoardSnapshot['viewport'] {
  if (viewport && typeof viewport === 'object') {
    const candidate = viewport as {
      scale?: unknown;
      position?: { x?: unknown; y?: unknown } | null;
    };
    const scale =
      typeof candidate.scale === 'number' && Number.isFinite(candidate.scale) && candidate.scale > 0
        ? candidate.scale
        : DEFAULT_SNAPSHOT_VIEWPORT.scale;
    const pos = candidate.position;
    if (
      pos &&
      typeof pos === 'object' &&
      typeof pos.x === 'number' &&
      Number.isFinite(pos.x) &&
      typeof pos.y === 'number' &&
      Number.isFinite(pos.y)
    ) {
      return {
        scale,
        position: { x: pos.x, y: pos.y },
      };
    }
    return {
      scale,
      position: { ...DEFAULT_SNAPSHOT_VIEWPORT.position },
    };
  }
  return {
    scale: DEFAULT_SNAPSHOT_VIEWPORT.scale,
    position: { ...DEFAULT_SNAPSHOT_VIEWPORT.position },
  };
}

export function ensureSnapshotViewport(snapshot: BoardSnapshot): BoardSnapshot {
  return {
    ...snapshot,
    viewport: normalizeSnapshotViewport(snapshot.viewport),
  };
}

export function normalizeBoardSnapshot(
  value: unknown,
  defaults?: {
    boardId?: string;
    workspaceId?: string;
    projectId?: string;
    name?: string;
    language?: Language;
  },
): BoardSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Partial<BoardSnapshot> & Record<string, unknown>;
  if (raw.version !== 1 || !Array.isArray(raw.shapes)) return null;

  const boardId =
    (typeof raw.boardId === 'string' && raw.boardId.trim()) || defaults?.boardId || '';
  const workspaceId =
    (typeof raw.workspaceId === 'string' && raw.workspaceId.trim()) ||
    defaults?.workspaceId ||
    'default';
  const projectId =
    (typeof raw.projectId === 'string' && raw.projectId.trim()) ||
    defaults?.projectId ||
    'default';
  const name =
    (typeof raw.name === 'string' && raw.name.trim()) || defaults?.name || 'Untitled board';
  const savedAt =
    typeof raw.savedAt === 'string' && raw.savedAt.trim()
      ? raw.savedAt
      : new Date().toISOString();
  const language: Language =
    raw.language === 'zh' || raw.language === 'en'
      ? raw.language
      : defaults?.language ?? 'en';

  return {
    version: 1,
    boardId,
    workspaceId,
    projectId,
    name,
    savedAt,
    language,
    shapes: raw.shapes as BoardShape[],
    viewport: normalizeSnapshotViewport(raw.viewport),
  };
}

export function resolveNewBoardRevision(
  resultRef: Record<string, unknown> | null | undefined,
): number | undefined {
  if (!resultRef || typeof resultRef !== 'object') return undefined;
  if (typeof resultRef.revision === 'number' && Number.isFinite(resultRef.revision)) {
    return resultRef.revision;
  }
  const boardObj = resultRef.board;
  if (boardObj && typeof boardObj === 'object' && !Array.isArray(boardObj)) {
    const boardRev = (boardObj as Record<string, unknown>).revision;
    if (typeof boardRev === 'number' && Number.isFinite(boardRev)) {
      return boardRev;
    }
  }
  const boardId =
    (typeof resultRef.boardId === 'string' && resultRef.boardId.trim()) ||
    (boardObj &&
    typeof boardObj === 'object' &&
    !Array.isArray(boardObj) &&
    typeof (boardObj as Record<string, unknown>).boardId === 'string'
      ? ((boardObj as Record<string, unknown>).boardId as string).trim()
      : '');
  if (
    boardId &&
    (resultRef.persisted === true || resultRef.committedMode === 'new_board')
  ) {
    return 1;
  }
  return undefined;
}

export type ResolvedNewBoardOpenPayload = {
  boardId: string | null;
  revision: number | undefined;
  snapshot: BoardSnapshot | null;
  isPersistedOnServer: boolean;
};

export function resolveNewBoardOpenPayload(
  resultRef: Record<string, unknown> | null | undefined,
  defaults?: {
    workspaceId?: string;
    projectId?: string;
    name?: string;
    language?: Language;
  },
): ResolvedNewBoardOpenPayload {
  if (!resultRef || typeof resultRef !== 'object') {
    return {
      boardId: null,
      revision: undefined,
      snapshot: null,
      isPersistedOnServer: false,
    };
  }
  const boardObj =
    resultRef.board && typeof resultRef.board === 'object' && !Array.isArray(resultRef.board)
      ? (resultRef.board as Record<string, unknown>)
      : null;

  const rawBoardId =
    (typeof resultRef.boardId === 'string' && resultRef.boardId.trim()) ||
    (typeof boardObj?.boardId === 'string' && boardObj.boardId.trim()) ||
    (resultRef.snapshot &&
    typeof resultRef.snapshot === 'object' &&
    !Array.isArray(resultRef.snapshot) &&
    typeof (resultRef.snapshot as Record<string, unknown>).boardId === 'string'
      ? ((resultRef.snapshot as Record<string, unknown>).boardId as string).trim()
      : '');
  const boardId = rawBoardId || null;

  const revision = resolveNewBoardRevision(resultRef);
  const nameFromBoard =
    typeof boardObj?.name === 'string' && boardObj.name.trim()
      ? boardObj.name.trim()
      : defaults?.name;
  const snapshot = normalizeBoardSnapshot(resultRef.snapshot, {
    boardId: boardId ?? undefined,
    workspaceId: defaults?.workspaceId,
    projectId: defaults?.projectId,
    name: nameFromBoard,
    language: defaults?.language,
  });

  const isPersistedOnServer = Boolean(
    boardId && (resultRef.persisted === true || typeof revision === 'number'),
  );

  return {
    boardId,
    revision,
    snapshot,
    isPersistedOnServer,
  };
}

// ── Route / Active Board Canvas Isolation Guards ──

export type ActiveBoardCanvasGuardParams = {
  boardRouteActive: boolean;
  currentBoardId: string | null | undefined;
  currentBoardOwnerId?: string | null;
  targetBoardId: string | null | undefined;
  targetBoardOwnerId?: string | null;
};

function normalizeOptionalId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Returns true ONLY when the user is actively viewing the canvas route for `targetBoardId`
 * (and, when both owner IDs are known, the same `boardOwnerId`).
 * Prevents background WebSocket room opens and cross-board mutations when on `/app`, `/assets`,
 * standalone `/articles`, or another board.
 */
export function isActivelyViewingBoardCanvas(params: ActiveBoardCanvasGuardParams): boolean {
  if (!params.boardRouteActive) return false;
  const currentId = normalizeOptionalId(params.currentBoardId);
  const targetId = normalizeOptionalId(params.targetBoardId);
  if (!currentId || !targetId || currentId !== targetId) return false;

  const currentOwner = normalizeOptionalId(params.currentBoardOwnerId);
  const targetOwner = normalizeOptionalId(params.targetBoardOwnerId);
  if (currentOwner && targetOwner && currentOwner !== targetOwner) return false;

  return true;
}

/**
 * Whether an async direct AI job settlement should sync/refresh the open board canvas
 * (as opposed to staying passive in the background when the user left the board route).
 */
export function shouldSyncDirectAiResultToOpenBoard(
  params: ActiveBoardCanvasGuardParams,
): boolean {
  return isActivelyViewingBoardCanvas(params);
}

/**
 * Whether clicking "Review Draft" or "View Result" for a board-scoped AI job
 * must navigate via router to `/boards/$boardId` instead of assuming the canvas is already open.
 */
export function shouldNavigateToBoardForAiJob(
  params: ActiveBoardCanvasGuardParams,
): boolean {
  const targetId = normalizeOptionalId(params.targetBoardId);
  if (!targetId) return false;
  return !isActivelyViewingBoardCanvas(params);
}

export function shouldRefreshActiveAiJobsOnDraftEvent(action: DraftEventAction): boolean {
  return (
    action === 'changes_requested' ||
    action === 'ready_for_review' ||
    action === 'merged' ||
    action === 'discarded'
  );
}

// ── Safe Direct AI Write & Cluster Undo ──

export type RestorableShapeGeometry = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  frameId?: string | null;
};

export type DirectAiUndoTarget = {
  boardId?: string | null;
  boardOwnerId?: string | null;
  addedShapeIds?: readonly string[];
  previousShapesById?: Readonly<Record<string, RestorableShapeGeometry>> | null;
};

export type DirectAiUndoContext = {
  boardRouteActive: boolean;
  currentBoardId: string | null | undefined;
  currentBoardOwnerId?: string | null;
};

export type DirectAiUndoResult = {
  applied: boolean;
  shapes: BoardShape[];
  removedCount: number;
  restoredCount: number;
};

export function extractDirectAiUndoTarget(
  job: Pick<AiJobPublicSummary, 'boardId' | 'boardOwnerId' | 'resultRef'>,
): DirectAiUndoTarget {
  const ref = job.resultRef ?? {};
  const boardId =
    normalizeOptionalId(job.boardId) ??
    (typeof ref.boardId === 'string' ? normalizeOptionalId(ref.boardId) : null);
  const boardOwnerId =
    normalizeOptionalId(job.boardOwnerId) ??
    (typeof ref.boardOwnerId === 'string' ? normalizeOptionalId(ref.boardOwnerId) : null);

  const addedShapeIds = Array.isArray(ref.addedShapeIds)
    ? ref.addedShapeIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];

  let previousShapesById: Record<string, RestorableShapeGeometry> | null = null;
  if (
    ref.previousShapesById &&
    typeof ref.previousShapesById === 'object' &&
    !Array.isArray(ref.previousShapesById)
  ) {
    const parsed: Record<string, RestorableShapeGeometry> = {};
    for (const [shapeId, rawEntry] of Object.entries(
      ref.previousShapesById as Record<string, unknown>,
    )) {
      if (!shapeId || !rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
        continue;
      }
      const entry = rawEntry as Record<string, unknown>;
      const restorable: RestorableShapeGeometry = {};
      if (typeof entry.x === 'number' && Number.isFinite(entry.x)) restorable.x = entry.x;
      if (typeof entry.y === 'number' && Number.isFinite(entry.y)) restorable.y = entry.y;
      if (typeof entry.width === 'number' && Number.isFinite(entry.width)) {
        restorable.width = entry.width;
      }
      if (typeof entry.height === 'number' && Number.isFinite(entry.height)) {
        restorable.height = entry.height;
      }
      if ('frameId' in entry) {
        if (typeof entry.frameId === 'string' && entry.frameId.length > 0) {
          restorable.frameId = entry.frameId;
        } else {
          restorable.frameId = null;
        }
      }
      if (Object.keys(restorable).length > 0) {
        parsed[shapeId] = restorable;
      }
    }
    if (Object.keys(parsed).length > 0) {
      previousShapesById = parsed;
    }
  }

  return {
    boardId,
    boardOwnerId,
    addedShapeIds,
    previousShapesById,
  };
}

export function computeClusterUndoTarget(
  beforeShapes: readonly BoardShape[],
  afterShapes: readonly BoardShape[],
  scope: { boardId: string; boardOwnerId?: string | null },
): DirectAiUndoTarget {
  const beforeById = new Map<string, BoardShape>();
  for (const shape of beforeShapes) {
    beforeById.set(shape.id, shape);
  }
  const addedShapeIds: string[] = [];
  const previousShapesById: Record<string, RestorableShapeGeometry> = {};

  for (const nextShape of afterShapes) {
    const prevShape = beforeById.get(nextShape.id);
    if (!prevShape) {
      addedShapeIds.push(nextShape.id);
      continue;
    }
    const prevRec = prevShape as Record<string, unknown>;
    const nextRec = nextShape as Record<string, unknown>;
    const geomChanged =
      prevRec.x !== nextRec.x ||
      prevRec.y !== nextRec.y ||
      prevRec.width !== nextRec.width ||
      prevRec.height !== nextRec.height ||
      prevShape.frameId !== nextShape.frameId;
    if (geomChanged) {
      const restorable: RestorableShapeGeometry = {
        frameId: prevShape.frameId ?? null,
      };
      if (typeof prevRec.x === 'number') restorable.x = prevRec.x;
      if (typeof prevRec.y === 'number') restorable.y = prevRec.y;
      if (typeof prevRec.width === 'number') restorable.width = prevRec.width;
      if (typeof prevRec.height === 'number') restorable.height = prevRec.height;
      previousShapesById[prevShape.id] = restorable;
    }
  }

  return {
    boardId: scope.boardId,
    boardOwnerId: scope.boardOwnerId ?? null,
    addedShapeIds,
    previousShapesById: Object.keys(previousShapesById).length > 0 ? previousShapesById : null,
  };
}

/**
 * Safely undoes a direct AI write in a single board shape update:
 * - Guards against running when not actively viewing `target.boardId` (and matching `boardOwnerId`).
 * - Removes `addedShapeIds` AND restores `{ x, y, width, height, frameId }` for `previousShapesById`.
 * - Clears any dangling `frameId` pointing to a removed cluster frame.
 * - NEVER falls back to global `undoHistory()` when targets are missing or mismatched.
 */
export function applyDirectAiUndo(
  currentShapes: readonly BoardShape[],
  target: DirectAiUndoTarget,
  context: DirectAiUndoContext,
): DirectAiUndoResult {
  if (
    !isActivelyViewingBoardCanvas({
      boardRouteActive: context.boardRouteActive,
      currentBoardId: context.currentBoardId,
      currentBoardOwnerId: context.currentBoardOwnerId,
      targetBoardId: target.boardId,
      targetBoardOwnerId: target.boardOwnerId,
    })
  ) {
    return { applied: false, shapes: [...currentShapes], removedCount: 0, restoredCount: 0 };
  }

  const removeSet = new Set(
    (target.addedShapeIds ?? []).filter(
      (id): id is string => typeof id === 'string' && id.length > 0,
    ),
  );
  const previousMap = target.previousShapesById ?? null;
  const hasPreviousEntries = Boolean(previousMap && Object.keys(previousMap).length > 0);

  if (removeSet.size === 0 && !hasPreviousEntries) {
    return { applied: false, shapes: [...currentShapes], removedCount: 0, restoredCount: 0 };
  }

  let removedCount = 0;
  let restoredCount = 0;
  const nextShapes: BoardShape[] = [];

  for (const shape of currentShapes) {
    if (removeSet.has(shape.id)) {
      removedCount += 1;
      continue;
    }

    const prevPatch = previousMap?.[shape.id];
    const hasDanglingFrame = Boolean(shape.frameId && removeSet.has(shape.frameId));
    if (!prevPatch && !hasDanglingFrame) {
      nextShapes.push(shape);
      continue;
    }

    const cloned = { ...shape } as Record<string, unknown>;
    let changed = false;

    if (prevPatch) {
      if (
        typeof prevPatch.x === 'number' &&
        Number.isFinite(prevPatch.x) &&
        'x' in cloned &&
        cloned.x !== prevPatch.x
      ) {
        cloned.x = prevPatch.x;
        changed = true;
      }
      if (
        typeof prevPatch.y === 'number' &&
        Number.isFinite(prevPatch.y) &&
        'y' in cloned &&
        cloned.y !== prevPatch.y
      ) {
        cloned.y = prevPatch.y;
        changed = true;
      }
      if (
        typeof prevPatch.width === 'number' &&
        Number.isFinite(prevPatch.width) &&
        'width' in cloned &&
        cloned.width !== prevPatch.width
      ) {
        cloned.width = prevPatch.width;
        changed = true;
      }
      if (
        typeof prevPatch.height === 'number' &&
        Number.isFinite(prevPatch.height) &&
        'height' in cloned &&
        cloned.height !== prevPatch.height
      ) {
        cloned.height = prevPatch.height;
        changed = true;
      }

      if ('frameId' in prevPatch) {
        if (typeof prevPatch.frameId === 'string' && prevPatch.frameId.length > 0) {
          if (cloned.frameId !== prevPatch.frameId) {
            cloned.frameId = prevPatch.frameId;
            changed = true;
          }
        } else if ('frameId' in cloned && cloned.frameId !== undefined) {
          delete cloned.frameId;
          changed = true;
        }
      } else if (hasDanglingFrame) {
        delete cloned.frameId;
        changed = true;
      }
    } else if (hasDanglingFrame) {
      delete cloned.frameId;
      changed = true;
    }

    if (changed) {
      restoredCount += 1;
      nextShapes.push(cloned as BoardShape);
    } else {
      nextShapes.push(shape);
    }
  }

  if (removedCount === 0 && restoredCount === 0) {
    return { applied: false, shapes: [...currentShapes], removedCount: 0, restoredCount: 0 };
  }

  return {
    applied: true,
    shapes: nextShapes,
    removedCount,
    restoredCount,
  };
}

// ── Async Image Generation Originating Target Isolation ──

export type PendingImageInsertTarget =
  | {
      surface: 'canvas';
      boardId: string;
      boardOwnerId?: string | null;
    }
  | {
      surface: 'article';
      articleId: string;
    };

export type ImageInsertSettlementDecision =
  | { action: 'insert_canvas' }
  | { action: 'insert_article'; articleId: string }
  | { action: 'toast_saved_to_library' }
  | { action: 'none' };

export function resolveAsyncImageInsertAction(params: {
  target: PendingImageInsertTarget | undefined;
  boardRouteActive: boolean;
  currentBoardId: string | null | undefined;
  currentBoardOwnerId?: string | null;
  collabReadOnly: boolean;
  mountedArticleIds: ReadonlySet<string>;
}): ImageInsertSettlementDecision {
  const { target } = params;
  if (!target) {
    return { action: 'none' };
  }

  if (target.surface === 'canvas') {
    const sameCanvas = isActivelyViewingBoardCanvas({
      boardRouteActive: params.boardRouteActive,
      currentBoardId: params.currentBoardId,
      currentBoardOwnerId: params.currentBoardOwnerId,
      targetBoardId: target.boardId,
      targetBoardOwnerId: target.boardOwnerId,
    });
    if (sameCanvas && !params.collabReadOnly) {
      return { action: 'insert_canvas' };
    }
    return { action: 'toast_saved_to_library' };
  }

  if (target.surface === 'article') {
    if (target.articleId && params.mountedArticleIds.has(target.articleId)) {
      return { action: 'insert_article', articleId: target.articleId };
    }
    return { action: 'toast_saved_to_library' };
  }

  return { action: 'none' };
}

// ── Serializable AI Job Retry Descriptors (Reload-Safe) ──

export type AiJobRetryDescriptor =
  | {
      taskType: 'board-ai-generate';
      prompt: string;
      agentId?: string;
      insertIntoCurrent: boolean;
      boardId?: string | null;
      boardOwnerId?: string | null;
      shareToken?: string | null;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
      preferDraft?: boolean;
    }
  | {
      taskType: 'board-ai-cluster';
      items: Array<{ id: string; type: string; text: string }>;
      boardId: string;
      boardOwnerId?: string | null;
      shareToken?: string | null;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
      preferDraft?: boolean;
    }
  | {
      taskType: 'board-ai-synthesize-article';
      boardName: string;
      nodes: Array<{ id: string; type: string; title: string }>;
      edges: Array<{ from: string; to: string; label?: string }>;
      boardId: string;
      boardOwnerId?: string | null;
      shareToken?: string | null;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
      preferDraft?: boolean;
    }
  | {
      taskType: 'article-selection-to-diagram';
      text: string;
      boardId?: string | null;
      boardOwnerId?: string | null;
      shareToken?: string | null;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
      preferDraft?: boolean;
    }
  | {
      taskType: 'article-generate-document';
      prompt: string;
      agentId?: string;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
    }
  | {
      taskType: 'asset-generate-image';
      prompt: string;
      size: string;
      insertTarget?: PendingImageInsertTarget;
    };

function getDefaultRetryStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore restricted storage access
  }
  return null;
}

function readRetryDescriptorStore(storage: Storage | null): Record<string, AiJobRetryDescriptor> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(AI_JOB_RETRY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, AiJobRetryDescriptor>;
  } catch {
    return {};
  }
}

function writeRetryDescriptorStore(
  store: Record<string, AiJobRetryDescriptor>,
  storage: Storage | null,
): void {
  if (!storage) return;
  try {
    const entries = Object.entries(store);
    const trimmed =
      entries.length > MAX_STORED_RETRY_DESCRIPTORS
        ? Object.fromEntries(entries.slice(entries.length - MAX_STORED_RETRY_DESCRIPTORS))
        : store;
    storage.setItem(AI_JOB_RETRY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveAiJobRetryDescriptor(
  jobId: string,
  descriptor: AiJobRetryDescriptor,
  storage: Storage | null = getDefaultRetryStorage(),
): void {
  if (!jobId) return;
  const store = readRetryDescriptorStore(storage);
  store[jobId] = descriptor;
  writeRetryDescriptorStore(store, storage);
}

export function loadAiJobRetryDescriptor(
  jobId: string,
  storage: Storage | null = getDefaultRetryStorage(),
): AiJobRetryDescriptor | null {
  if (!jobId) return null;
  const store = readRetryDescriptorStore(storage);
  return store[jobId] ?? null;
}

export function deleteAiJobRetryDescriptor(
  jobId: string,
  storage: Storage | null = getDefaultRetryStorage(),
): void {
  if (!jobId) return;
  const store = readRetryDescriptorStore(storage);
  if (!(jobId in store)) return;
  delete store[jobId];
  writeRetryDescriptorStore(store, storage);
}
