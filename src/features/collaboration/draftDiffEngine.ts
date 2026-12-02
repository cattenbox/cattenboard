import type { BoardShape } from '@/types';
import type { CollaboratorPresence } from '@/types/collaboration';
import type {
  BoardDraftSummary,
  DraftConflictResolution,
  DraftEventControlEvent,
  DraftLayoutReport,
  DraftThreeWayDiffResult,
  ShapeDiffItem,
} from '@/types/drafts';
import { getShapeWorldBounds, type WorldRect } from '@/components/collaboration/collaborationHelpers';

export const AI_DRAFT_PREF_STORAGE_KEY = 'cattenbox:alwaysPreviewAiDraft';

const IGNORED_DIFF_FIELDS = new Set(['_z']);

export function readAlwaysPreviewAiDraftPref(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(AI_DRAFT_PREF_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeAlwaysPreviewAiDraftPref(value: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(AI_DRAFT_PREF_STORAGE_KEY, value ? 'true' : 'false');
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function countActiveHumanCollaborators(
  presences: readonly Pick<CollaboratorPresence, 'userId' | 'actorType'>[],
): number {
  const uniqueHumans = new Set<string>();
  for (const peer of presences) {
    if (peer.actorType === 'mcp_agent') continue;
    if (peer.userId) uniqueHumans.add(peer.userId);
  }
  return Math.max(1, uniqueHumans.size);
}

export function shouldPreferAiDraft(params: {
  alwaysPreviewAiDraft: boolean;
  activeHumanCollaboratorCount: number;
}): boolean {
  return Boolean(params.alwaysPreviewAiDraft || params.activeHumanCollaboratorCount >= 2);
}

function isShapeRecord(value: unknown): value is Record<string, unknown> & { id: string } {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).id === 'string' &&
    ((value as Record<string, unknown>).id as string).length > 0
  );
}

export function deepEqualShapeValues(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === undefined && b === undefined) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualShapeValues(a[i], b[i])) return false;
    }
    return true;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA).filter((k) => recA[k] !== undefined);
  const keysB = Object.keys(recB).filter((k) => recB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
    if (!deepEqualShapeValues(recA[key], recB[key])) return false;
  }
  return true;
}

function getChangedFieldNames(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  const keys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (key === 'id' || IGNORED_DIFF_FIELDS.has(key)) continue;
    if (!deepEqualShapeValues(before[key], after[key])) {
      changed.push(key);
    }
  }
  changed.sort();
  return changed;
}

function toShapeMap(shapes: readonly unknown[] | null | undefined): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(shapes)) return map;
  for (const item of shapes) {
    if (isShapeRecord(item)) {
      map.set(item.id, item);
    }
  }
  return map;
}

/**
 * Pure 3-way shape diff engine matching server `draftMerge.ts` semantics:
 * - Compares `baseShapes`, `draftShapes`, and live `mainShapes` by `shape.id`.
 * - Disjoint field edits on the same shape (e.g. main moved `x/y`, draft changed `text/fill`)
 *   auto-merge cleanly as `modified` (non-conflict).
 * - Overlapping edits to the same field with different values, or delete-vs-modify,
 *   are surfaced as `conflict` with `conflictingFields`.
 */
export function computeThreeWayShapeDiff(
  baseShapes: readonly unknown[],
  draftShapes: readonly unknown[],
  mainShapes: readonly unknown[],
  currentMainRevision = 0,
): DraftThreeWayDiffResult {
  const baseMap = toShapeMap(baseShapes);
  const draftMap = toShapeMap(draftShapes);
  const mainMap = toShapeMap(mainShapes);

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of [...draftMap.keys(), ...baseMap.keys()]) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  const items: ShapeDiffItem[] = [];
  let added = 0;
  let modified = 0;
  let deleted = 0;
  let conflicts = 0;

  for (const shapeId of orderedIds) {
    const baseShape = baseMap.get(shapeId) ?? null;
    const draftShape = draftMap.get(shapeId) ?? null;
    const mainShape = mainMap.get(shapeId) ?? null;

    // Case 1: Added in draft (absent in base)
    if (!baseShape && draftShape) {
      if (!mainShape) {
        const changedFields = Object.keys(draftShape)
          .filter((k) => k !== 'id' && !IGNORED_DIFF_FIELDS.has(k) && draftShape[k] !== undefined)
          .sort();
        items.push({
          shapeId,
          kind: 'added',
          baseShape: null,
          draftShape,
          mainShape: null,
          changedFields,
          conflictingFields: [],
        });
        added += 1;
      } else {
        const diffAgainstMain = getChangedFieldNames(mainShape, draftShape);
        if (diffAgainstMain.length > 0) {
          items.push({
            shapeId,
            kind: 'conflict',
            baseShape: null,
            draftShape,
            mainShape,
            changedFields: diffAgainstMain,
            conflictingFields: diffAgainstMain,
          });
          conflicts += 1;
        }
      }
      continue;
    }

    // Case 2: Deleted in draft (present in base, absent in draft)
    if (baseShape && !draftShape) {
      if (!mainShape) {
        // Already deleted on main board; no-op
        continue;
      }
      const mainChanged = getChangedFieldNames(baseShape, mainShape);
      if (mainChanged.length > 0) {
        items.push({
          shapeId,
          kind: 'conflict',
          baseShape,
          draftShape: null,
          mainShape,
          changedFields: ['deleted'],
          conflictingFields: ['deleted', ...mainChanged],
        });
        conflicts += 1;
      } else {
        items.push({
          shapeId,
          kind: 'deleted',
          baseShape,
          draftShape: null,
          mainShape,
          changedFields: ['deleted'],
          conflictingFields: [],
        });
        deleted += 1;
      }
      continue;
    }

    // Case 3: Present in both base and draft
    if (baseShape && draftShape) {
      const draftChanged = getChangedFieldNames(baseShape, draftShape);
      if (draftChanged.length === 0) {
        continue;
      }

      if (!mainShape) {
        // Main deleted the shape while draft modified it
        items.push({
          shapeId,
          kind: 'conflict',
          baseShape,
          draftShape,
          mainShape: null,
          changedFields: draftChanged,
          conflictingFields: ['deleted', ...draftChanged],
        });
        conflicts += 1;
        continue;
      }

      const mainChanged = new Set(getChangedFieldNames(baseShape, mainShape));
      const conflictingFields = draftChanged.filter(
        (field) => mainChanged.has(field) && !deepEqualShapeValues(mainShape[field], draftShape[field]),
      );

      if (conflictingFields.length > 0) {
        items.push({
          shapeId,
          kind: 'conflict',
          baseShape,
          draftShape,
          mainShape,
          changedFields: draftChanged,
          conflictingFields,
        });
        conflicts += 1;
      } else {
        items.push({
          shapeId,
          kind: 'modified',
          baseShape,
          draftShape,
          mainShape,
          changedFields: draftChanged,
          conflictingFields: [],
        });
        modified += 1;
      }
    }
  }

  return {
    currentMainRevision,
    items,
    summary: { added, modified, deleted, conflicts },
  };
}

/**
 * Computes a 2-way visual diff comparing a target historical snapshot against the
 * current live canvas shapes (used for VersionHistoryDrawer visual diff preview).
 */
export function computeTwoWayShapeDiff(
  targetSnapshotShapes: readonly unknown[],
  currentLiveShapes: readonly unknown[],
  currentRevision = 0,
): DraftThreeWayDiffResult {
  return computeThreeWayShapeDiff(
    currentLiveShapes,
    targetSnapshotShapes,
    currentLiveShapes,
    currentRevision,
  );
}

/**
 * Pure local 3-way merge fallback for offline / unauthenticated / non-WS boards.
 */
export function applyDraftMergeLocally(
  mainShapes: readonly BoardShape[],
  items: readonly ShapeDiffItem[],
  options: {
    acceptedShapeIds: ReadonlySet<string>;
    conflictResolutions?: Readonly<Record<string, DraftConflictResolution>>;
  },
): BoardShape[] {
  const resultMap = new Map<string, BoardShape>();
  const order: string[] = [];
  for (const shape of mainShapes) {
    resultMap.set(shape.id, { ...shape });
    order.push(shape.id);
  }

  for (const item of items) {
    if (!options.acceptedShapeIds.has(item.shapeId)) continue;

    if (item.kind === 'added' && item.draftShape) {
      const cloned = structuredClone(item.draftShape) as BoardShape;
      if (!resultMap.has(item.shapeId)) order.push(item.shapeId);
      resultMap.set(item.shapeId, cloned);
      continue;
    }

    if (item.kind === 'deleted') {
      resultMap.delete(item.shapeId);
      continue;
    }

    if (item.kind === 'modified' && item.draftShape) {
      const current = resultMap.get(item.shapeId) ?? (item.mainShape as BoardShape | null);
      if (!current) continue;
      const merged: Record<string, unknown> = { ...(current as Record<string, unknown>) };
      for (const field of item.changedFields) {
        if (item.draftShape[field] === undefined) {
          delete merged[field];
        } else {
          merged[field] = structuredClone(item.draftShape[field]);
        }
      }
      resultMap.set(item.shapeId, merged as BoardShape);
      continue;
    }

    if (item.kind === 'conflict') {
      const resolution = options.conflictResolutions?.[item.shapeId];
      if (!resolution || resolution === 'keep_main') continue;
      if (item.draftShape) {
        if (!resultMap.has(item.shapeId)) order.push(item.shapeId);
        resultMap.set(item.shapeId, structuredClone(item.draftShape) as BoardShape);
      } else {
        resultMap.delete(item.shapeId);
      }
    }
  }

  return order
    .map((id) => resultMap.get(id))
    .filter((shape): shape is BoardShape => shape !== undefined);
}

// ── Markdown Line/Block Rich Diff ──

export type MarkdownDiffLineKind = 'unchanged' | 'added' | 'removed';

export type MarkdownDiffLine = {
  kind: MarkdownDiffLineKind;
  text: string;
  baseLineNumber: number | null;
  draftLineNumber: number | null;
};

export type MarkdownDiffResult = {
  lines: MarkdownDiffLine[];
  stats: {
    added: number;
    removed: number;
    unchanged: number;
  };
};

function splitMarkdownLines(markdown: string): string[] {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (normalized.length === 0) return [];
  return normalized.split('\n');
}

/**
 * Computes a clean GitHub-style line-by-line Rich Diff between two Markdown strings
 * using an exact LCS dynamic programming table (with linear fallback for huge docs).
 */
export function computeMarkdownDiffBlocks(
  baseMarkdown: string,
  draftMarkdown: string,
): MarkdownDiffResult {
  const a = splitMarkdownLines(baseMarkdown ?? '');
  const b = splitMarkdownLines(draftMarkdown ?? '');

  if (a.length === 0 && b.length === 0) {
    return { lines: [], stats: { added: 0, removed: 0, unchanged: 0 } };
  }

  // Trim common prefix & suffix so DP matrix stays tiny even for large articles
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const lines: MarkdownDiffLine[] = [];

  for (let i = 0; i < prefix; i += 1) {
    lines.push({
      kind: 'unchanged',
      text: a[i],
      baseLineNumber: i + 1,
      draftLineNumber: i + 1,
    });
  }

  const m = midA.length;
  const n = midB.length;

  if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      lines.push({
        kind: 'added',
        text: midB[j],
        baseLineNumber: null,
        draftLineNumber: prefix + j + 1,
      });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      lines.push({
        kind: 'removed',
        text: midA[i],
        baseLineNumber: prefix + i + 1,
        draftLineNumber: null,
      });
    }
  } else if (m * n > 250_000) {
    // Safeguard for gigantic documents: emit removed block then added block
    for (let i = 0; i < m; i += 1) {
      lines.push({
        kind: 'removed',
        text: midA[i],
        baseLineNumber: prefix + i + 1,
        draftLineNumber: null,
      });
    }
    for (let j = 0; j < n; j += 1) {
      lines.push({
        kind: 'added',
        text: midB[j],
        baseLineNumber: null,
        draftLineNumber: prefix + j + 1,
      });
    }
  } else {
    const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        lines.push({
          kind: 'unchanged',
          text: midA[i],
          baseLineNumber: prefix + i + 1,
          draftLineNumber: prefix + j + 1,
        });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push({
          kind: 'removed',
          text: midA[i],
          baseLineNumber: prefix + i + 1,
          draftLineNumber: null,
        });
        i += 1;
      } else {
        lines.push({
          kind: 'added',
          text: midB[j],
          baseLineNumber: null,
          draftLineNumber: prefix + j + 1,
        });
        j += 1;
      }
    }
    while (i < m) {
      lines.push({
        kind: 'removed',
        text: midA[i],
        baseLineNumber: prefix + i + 1,
        draftLineNumber: null,
      });
      i += 1;
    }
    while (j < n) {
      lines.push({
        kind: 'added',
        text: midB[j],
        baseLineNumber: null,
        draftLineNumber: prefix + j + 1,
      });
      j += 1;
    }
  }

  for (let k = 0; k < suffix; k += 1) {
    const baseIdx = a.length - suffix + k;
    const draftIdx = b.length - suffix + k;
    lines.push({
      kind: 'unchanged',
      text: a[baseIdx],
      baseLineNumber: baseIdx + 1,
      draftLineNumber: draftIdx + 1,
    });
  }

  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const line of lines) {
    if (line.kind === 'added') added += 1;
    else if (line.kind === 'removed') removed += 1;
    else unchanged += 1;
  }

  return { lines, stats: { added, removed, unchanged } };
}

// ── Display & Geometry Helpers ──

export function extractShapeLabel(shape: Record<string, unknown> | null | undefined): string {
  if (!shape) return 'Shape';
  const candidates = [shape.text, shape.title, shape.label, shape.fileName, shape.name, shape.url];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      const singleLine = candidate.trim().replace(/\s+/g, ' ');
      return singleLine.length > 42 ? `${singleLine.slice(0, 41)}…` : singleLine;
    }
  }
  const typeLabel = typeof shape.type === 'string' ? shape.type : 'shape';
  const idStr = typeof shape.id === 'string' ? shape.id : '';
  return idStr ? `${typeLabel} (${idStr.slice(0, 8)})` : typeLabel;
}

export function getShapeRecordWorldBounds(
  shape: Record<string, unknown> | null | undefined,
): WorldRect | null {
  if (!shape || typeof shape !== 'object') return null;

  if (typeof shape.type === 'string') {
    const bounds = getShapeWorldBounds(shape as unknown as BoardShape);
    if (bounds) return bounds;
  }

  if (typeof shape.x === 'number' && typeof shape.y === 'number') {
    const width = typeof shape.width === 'number' ? Math.abs(shape.width) : 140;
    const height = typeof shape.height === 'number' ? Math.abs(shape.height) : 64;
    const x = typeof shape.width === 'number' && shape.width < 0 ? shape.x + shape.width : shape.x;
    const y = typeof shape.height === 'number' && shape.height < 0 ? shape.y + shape.height : shape.y;
    return { x, y, width: Math.max(12, width), height: Math.max(12, height) };
  }

  return null;
}

export function formatDiffFieldValue(value: unknown): string {
  if (value === undefined) return '—';
  if (value === null) return 'null';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '""';
    return trimmed.length > 64 ? `${trimmed.slice(0, 63)}…` : trimmed;
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) {
    return `[${value.length} items]`;
  }
  try {
    const serialized = JSON.stringify(value);
    return serialized.length > 64 ? `${serialized.slice(0, 63)}…` : serialized;
  } catch {
    return String(value);
  }
}

export function parseLayoutReportBadge(
  report: unknown,
): { passed: boolean; issueCount: number } | null {
  if (!report || typeof report !== 'object') return null;
  const rec = report as DraftLayoutReport;
  const issues = Array.isArray(rec.issues) ? rec.issues : undefined;
  const issueCount =
    typeof rec.issueCount === 'number'
      ? rec.issueCount
      : issues !== undefined
        ? issues.length
        : undefined;
  if (issueCount === undefined && rec.ok === undefined && rec.passed === undefined) {
    return null;
  }
  const count = issueCount ?? 0;
  const passed =
    typeof rec.ok === 'boolean'
      ? rec.ok
      : typeof rec.passed === 'boolean'
        ? rec.passed
        : count === 0;
  return { passed, issueCount: count };
}

/**
 * CRITICAL YJS CLOCK RULE:
 * When real-time WS collaboration is connected, NEVER call `collabStore.resetShapes(..., HYDRATE_ORIGIN)`
 * after `mergeBoardDraft` returns — let the server's authoritative WS `0x00` transaction update
 * `collabStore` so local Yjs clocks remain 100% aligned!
 * Only apply local state directly when offline / unauthenticated / non-WS.
 */
export function shouldApplyDraftMergeLocally(params: {
  remoteSyncActive: boolean;
  wsStatus?: string | null;
}): boolean {
  return !(params.remoteSyncActive && params.wsStatus === 'connected');
}

const ACTIVE_DRAFT_STATUSES = new Set(['editing', 'ready_for_review', 'changes_requested']);

/**
 * Applies a live `0x03 draft_event` update to the client's active drafts list.
 */
export function applyDraftEventToList(
  current: readonly BoardDraftSummary[],
  event: Pick<DraftEventControlEvent, 'action' | 'draft'>,
): BoardDraftSummary[] {
  const { action, draft } = event;
  const isActive =
    action !== 'merged' &&
    action !== 'discarded' &&
    ACTIVE_DRAFT_STATUSES.has(draft.status);

  const filtered = current.filter((item) => item.draftId !== draft.draftId);
  if (!isActive) {
    return filtered;
  }
  return [draft, ...filtered].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}
