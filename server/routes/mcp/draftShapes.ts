import { parseReference } from '../../../shared/resources';
import { STUDIO_INDICES, STUDIO_REFERENCES, validStudioIndex } from '../../../shared/studioMetadata';
import { randomUUID } from 'node:crypto';
import { cloneShapeValue } from '../../lib/draftMerge';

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
  'resource',
  'article',
  'frame',
  'bookmark',
  'video',
  'boardRef',
  'pdfPage',
]);

export const HAS_CONTROL_CHAR_PATTERN = /[\r\n\u0000-\u001f\u007f]/;

const DRAFT_SHAPE_STRING_FIELDS = [
  ...STUDIO_REFERENCES,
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
  'resourceId',
  'resourceKind',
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
  for (const nullableKey of [...STUDIO_REFERENCES, 'frameId', 'groupId', 'startBindingId', 'endBindingId'] as const) {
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

  for (const field of STUDIO_INDICES) {
    const value = candidate[field];
    if (value === null) delete candidate[field];
    else if (value !== undefined && !validStudioIndex(field, value)) {
      return { ok: false, error: `Shape at index ${index} has invalid "${field}"` };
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

  if (type === 'resource' && !parseReference(candidate)) {
    return { ok: false, error: `Invalid resource reference at index ${index}` };
  }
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

export function validateAndNormalizeDraftShapes(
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

export function applyDraftShapeOps(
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
