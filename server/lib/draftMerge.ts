import type {
  ArticleDraftDiffEntry,
  DraftChangeSummary,
  DraftThreeWayDiffResult,
  ShapeDiffItem,
} from '../../shared/collaboration';

const IGNORED_INTERNAL_KEYS = new Set(['_z']);

export type ConflictResolution = 'keep_main' | 'accept_draft';

export type ComputeDraftThreeWayDiffInput = {
  baseShapes: readonly unknown[];
  draftShapes: readonly unknown[];
  mainShapes: readonly unknown[];
  currentMainRevision?: number;
};

export type BuildDraftMergePlanInput = ComputeDraftThreeWayDiffInput & {
  acceptedShapeIds?: readonly string[];
  excludedShapeIds?: readonly string[];
  conflictResolutions?: Record<string, ConflictResolution>;
};

export type DraftMergePlanSuccess = {
  ok: true;
  diff: DraftThreeWayDiffResult;
  nextShapes: Record<string, unknown>[];
  upsertShapes: Record<string, unknown>[];
  deleteShapeIds: string[];
  appliedSummary: {
    added: number;
    modified: number;
    deleted: number;
  };
};

export type DraftMergePlanConflict = {
  ok: false;
  error: 'unresolved_draft_conflicts';
  diff: DraftThreeWayDiffResult;
  unresolvedConflicts: ShapeDiffItem[];
};

export type BuildDraftMergePlanResult = DraftMergePlanSuccess | DraftMergePlanConflict;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function cloneShapeValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => cloneShapeValue(item)) as unknown as T;
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (val !== undefined) {
        out[key] = cloneShapeValue(val);
      }
    }
    return out as T;
  }
  return value;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }
  if (a === null || b === null || a === undefined || b === undefined) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
    const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

export function extractShapesFromSnapshot(snapshot: unknown): Record<string, unknown>[] {
  if (Array.isArray(snapshot)) {
    return extractShapeArray(snapshot);
  }
  if (isPlainRecord(snapshot) && Array.isArray(snapshot.shapes)) {
    return extractShapeArray(snapshot.shapes);
  }
  return [];
}

function extractShapeArray(rawShapes: readonly unknown[]): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const item of rawShapes) {
    if (!isPlainRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(cloneShapeValue(item));
  }
  return result;
}

function toShapeMap(rawShapes: readonly unknown[]): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const shape of extractShapeArray(rawShapes)) {
    const id = shape.id as string;
    map.set(id, shape);
  }
  return map;
}

function meaningfulKeys(shape: Record<string, unknown>): string[] {
  return Object.keys(shape)
    .filter((key) => !IGNORED_INTERNAL_KEYS.has(key) && shape[key] !== undefined)
    .sort();
}

function diffShapeFields(
  fromShape: Record<string, unknown>,
  toShape: Record<string, unknown>,
): string[] {
  const keys = new Set<string>();
  for (const key of Object.keys(fromShape)) {
    if (!IGNORED_INTERNAL_KEYS.has(key)) keys.add(key);
  }
  for (const key of Object.keys(toShape)) {
    if (!IGNORED_INTERNAL_KEYS.has(key)) keys.add(key);
  }

  const changed: string[] = [];
  for (const key of Array.from(keys).sort()) {
    if (!deepEqual(fromShape[key], toShape[key])) {
      changed.push(key);
    }
  }
  return changed;
}

function applyFieldsOntoShape(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const merged = cloneShapeValue(target);
  for (const field of fields) {
    if (IGNORED_INTERNAL_KEYS.has(field)) continue;
    const nextValue = source[field];
    if (nextValue === undefined) {
      delete merged[field];
    } else {
      merged[field] = cloneShapeValue(nextValue);
    }
  }
  return merged;
}

/**
 * Computes deterministic 3-way shape diff between `(base, draft, main)`.
 *
 * - Non-conflicting concurrent edits on the same shape (e.g. human moves `x, y`
 *   while AI updates `text, fill`) resolve automatically to `kind: 'modified'`
 *   with `conflictingFields: []`.
 * - Overlapping edits on the same field with divergent values, or delete-vs-modify
 *   combinations, produce `kind: 'conflict'` with explicit `conflictingFields`.
 */
export function computeDraftThreeWayDiff(
  input: ComputeDraftThreeWayDiffInput,
): DraftThreeWayDiffResult {
  const baseMap = toShapeMap(input.baseShapes);
  const draftMap = toShapeMap(input.draftShapes);
  const mainMap = toShapeMap(input.mainShapes);

  const orderedIds: string[] = [];
  const seenIds = new Set<string>();
  for (const id of baseMap.keys()) {
    if (!seenIds.has(id)) {
      seenIds.add(id);
      orderedIds.push(id);
    }
  }
  for (const id of draftMap.keys()) {
    if (!seenIds.has(id)) {
      seenIds.add(id);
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

    // 1. Draft added a new shape
    if (!baseShape && draftShape) {
      if (!mainShape) {
        items.push({
          shapeId,
          kind: 'added',
          baseShape: null,
          draftShape: cloneShapeValue(draftShape),
          mainShape: null,
          changedFields: meaningfulKeys(draftShape),
          conflictingFields: [],
        });
        added += 1;
        continue;
      }

      const differing = diffShapeFields(mainShape, draftShape);
      if (differing.length === 0) {
        continue;
      }

      items.push({
        shapeId,
        kind: 'conflict',
        baseShape: null,
        draftShape: cloneShapeValue(draftShape),
        mainShape: cloneShapeValue(mainShape),
        changedFields: differing,
        conflictingFields: differing,
      });
      conflicts += 1;
      continue;
    }

    // 2. Draft deleted a shape present in base
    if (baseShape && !draftShape) {
      if (!mainShape) {
        // Already deleted on main -> no-op.
        continue;
      }

      const mainChanged = diffShapeFields(baseShape, mainShape);
      if (mainChanged.length === 0) {
        items.push({
          shapeId,
          kind: 'deleted',
          baseShape: cloneShapeValue(baseShape),
          draftShape: null,
          mainShape: cloneShapeValue(mainShape),
          changedFields: [],
          conflictingFields: [],
        });
        deleted += 1;
        continue;
      }

      // Main modified a shape that draft deleted -> conflict.
      items.push({
        shapeId,
        kind: 'conflict',
        baseShape: cloneShapeValue(baseShape),
        draftShape: null,
        mainShape: cloneShapeValue(mainShape),
        changedFields: mainChanged,
        conflictingFields: mainChanged,
      });
      conflicts += 1;
      continue;
    }

    // 3. Shape present in both base and draft
    if (baseShape && draftShape) {
      const draftChangedFields = diffShapeFields(baseShape, draftShape);
      if (draftChangedFields.length === 0) {
        // Draft did not touch this shape; preserve main as-is.
        continue;
      }

      if (!mainShape) {
        // Main deleted a shape that draft modified -> conflict.
        items.push({
          shapeId,
          kind: 'conflict',
          baseShape: cloneShapeValue(baseShape),
          draftShape: cloneShapeValue(draftShape),
          mainShape: null,
          changedFields: draftChangedFields,
          conflictingFields: draftChangedFields,
        });
        conflicts += 1;
        continue;
      }

      const mainChangedFields = diffShapeFields(baseShape, mainShape);
      if (mainChangedFields.length === 0) {
        items.push({
          shapeId,
          kind: 'modified',
          baseShape: cloneShapeValue(baseShape),
          draftShape: cloneShapeValue(draftShape),
          mainShape: cloneShapeValue(mainShape),
          changedFields: draftChangedFields,
          conflictingFields: [],
        });
        modified += 1;
        continue;
      }

      const mainChangedSet = new Set(mainChangedFields);
      const conflictingFields: string[] = [];
      for (const field of draftChangedFields) {
        if (mainChangedSet.has(field) && !deepEqual(draftShape[field], mainShape[field])) {
          conflictingFields.push(field);
        }
      }

      if (conflictingFields.length > 0) {
        items.push({
          shapeId,
          kind: 'conflict',
          baseShape: cloneShapeValue(baseShape),
          draftShape: cloneShapeValue(draftShape),
          mainShape: cloneShapeValue(mainShape),
          changedFields: draftChangedFields,
          conflictingFields,
        });
        conflicts += 1;
        continue;
      }

      // Disjoint (or convergent identical) field modifications -> clean attribute-level merge.
      const mergedPreview = applyFieldsOntoShape(mainShape, draftShape, draftChangedFields);
      if (diffShapeFields(mainShape, mergedPreview).length === 0) {
        // Both sides already converged to the exact same value.
        continue;
      }

      items.push({
        shapeId,
        kind: 'modified',
        baseShape: cloneShapeValue(baseShape),
        draftShape: cloneShapeValue(draftShape),
        mainShape: cloneShapeValue(mainShape),
        changedFields: draftChangedFields,
        conflictingFields: [],
      });
      modified += 1;
    }
  }

  return {
    currentMainRevision: input.currentMainRevision ?? 1,
    items,
    summary: {
      added,
      modified,
      deleted,
      conflicts,
    },
  };
}

/**
 * Builds an atomic merge plan from `(base, draft, main)` honoring optional
 * partial selection (`acceptedShapeIds`, `excludedShapeIds`) and explicit
 * `conflictResolutions`.
 */
export function buildDraftMergePlan(
  input: BuildDraftMergePlanInput,
): BuildDraftMergePlanResult {
  const diff = computeDraftThreeWayDiff(input);

  const acceptedSet =
    input.acceptedShapeIds !== undefined ? new Set(input.acceptedShapeIds) : null;
  const excludedSet =
    input.excludedShapeIds !== undefined ? new Set(input.excludedShapeIds) : null;

  const selectedItems = diff.items.filter((item) => {
    if (acceptedSet !== null && !acceptedSet.has(item.shapeId)) return false;
    if (excludedSet !== null && excludedSet.has(item.shapeId)) return false;
    return true;
  });

  const resolutions = input.conflictResolutions ?? {};
  const unresolvedConflicts: ShapeDiffItem[] = [];

  for (const item of selectedItems) {
    if (item.kind === 'conflict') {
      const choice = resolutions[item.shapeId];
      if (choice !== 'keep_main' && choice !== 'accept_draft') {
        unresolvedConflicts.push(item);
      }
    }
  }

  if (unresolvedConflicts.length > 0) {
    return {
      ok: false,
      error: 'unresolved_draft_conflicts',
      diff,
      unresolvedConflicts,
    };
  }

  const resultMap = toShapeMap(input.mainShapes);
  const upsertShapes: Record<string, unknown>[] = [];
  const deleteShapeIds: string[] = [];
  let added = 0;
  let modified = 0;
  let deleted = 0;

  for (const item of selectedItems) {
    if (item.kind === 'added' && item.draftShape) {
      const cloned = cloneShapeValue(item.draftShape);
      resultMap.set(item.shapeId, cloned);
      upsertShapes.push(cloned);
      added += 1;
      continue;
    }

    if (item.kind === 'deleted') {
      if (resultMap.delete(item.shapeId)) {
        deleteShapeIds.push(item.shapeId);
        deleted += 1;
      }
      continue;
    }

    if (item.kind === 'modified' && item.draftShape && item.mainShape) {
      const currentMain = resultMap.get(item.shapeId) ?? item.mainShape;
      const merged = applyFieldsOntoShape(currentMain, item.draftShape, item.changedFields);
      resultMap.set(item.shapeId, merged);
      upsertShapes.push(merged);
      modified += 1;
      continue;
    }

    if (item.kind === 'conflict') {
      const resolution = resolutions[item.shapeId];
      if (resolution === 'keep_main') {
        continue;
      }
      // resolution === 'accept_draft'
      if (!item.draftShape) {
        if (resultMap.delete(item.shapeId)) {
          deleteShapeIds.push(item.shapeId);
          deleted += 1;
        }
      } else if (!item.mainShape) {
        const cloned = cloneShapeValue(item.draftShape);
        resultMap.set(item.shapeId, cloned);
        upsertShapes.push(cloned);
        added += 1;
      } else if (item.baseShape) {
        const currentMain = resultMap.get(item.shapeId) ?? item.mainShape;
        const merged = applyFieldsOntoShape(currentMain, item.draftShape, item.changedFields);
        resultMap.set(item.shapeId, merged);
        upsertShapes.push(merged);
        modified += 1;
      } else {
        const cloned = cloneShapeValue(item.draftShape);
        resultMap.set(item.shapeId, cloned);
        upsertShapes.push(cloned);
        modified += 1;
      }
    }
  }

  return {
    ok: true,
    diff,
    nextShapes: Array.from(resultMap.values()),
    upsertShapes,
    deleteShapeIds,
    appliedSummary: {
      added,
      modified,
      deleted,
    },
  };
}

/**
 * Computes a concise 2-way `(base -> draft)` change summary for Draft list cards
 * and `board_versions.change_summary`.
 */
export function computeDraftChangeSummary(
  baseSnapshot: unknown,
  draftSnapshot: unknown,
  articleDiffs?: readonly ArticleDraftDiffEntry[] | null,
): DraftChangeSummary {
  const baseShapes = extractShapesFromSnapshot(baseSnapshot);
  const draftShapes = extractShapesFromSnapshot(draftSnapshot);
  const diff = computeDraftThreeWayDiff({
    baseShapes,
    draftShapes,
    mainShapes: baseShapes,
  });

  const articlesChanged = Array.isArray(articleDiffs)
    ? articleDiffs.filter(
        (entry) =>
          entry.draftMarkdown !== entry.baseMarkdown ||
          (entry.baseTitle !== undefined && entry.title !== entry.baseTitle),
      ).length
    : 0;

  return {
    added: diff.summary.added,
    modified: diff.summary.modified,
    deleted: diff.summary.deleted,
    ...(articlesChanged > 0 ? { articlesChanged } : {}),
  };
}

/**
 * Computes `{ added, modified, deleted }` between two board snapshots (used for
 * `board_versions.changeSummary`).
 */
export function computeSnapshotChangeSummary(
  previousSnapshot: unknown,
  nextSnapshot: unknown,
): { added: number; modified: number; deleted: number } {
  const prevShapes = extractShapesFromSnapshot(previousSnapshot);
  const nextShapes = extractShapesFromSnapshot(nextSnapshot);
  const diff = computeDraftThreeWayDiff({
    baseShapes: prevShapes,
    draftShapes: nextShapes,
    mainShapes: prevShapes,
  });
  return {
    added: diff.summary.added,
    modified: diff.summary.modified,
    deleted: diff.summary.deleted,
  };
}
