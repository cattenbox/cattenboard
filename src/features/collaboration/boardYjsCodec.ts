import { parseReference } from '../../../shared/resources';
import { readStudioMetadata, STUDIO_KEYS } from '../../../shared/studioMetadata';
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import * as Y from 'yjs';
import type {
  BoardShape,
  BoardSnapshot,
  ConnectorAnchor,
  ConnectorArrowHead,
  ConnectorRouting,
  ConnectorSide,
  Language,
  LineStyle,
  Point,
  TextHorizontalAlign,
  TextVerticalAlign,
} from '@/types';
import type { EphemeralShapeTransform } from '@/types/collaboration';

export const SHAPES_MAP_KEY = 'shapes';
export const META_MAP_KEY = 'meta';
export const SORT_KEY_FIELD = '_z';

export const LOCAL_ORIGIN = 'local-user' as const;
export const REMOTE_ORIGIN = 'remote-ws' as const;
export const HYDRATE_ORIGIN = 'hydrate-snapshot' as const;
export const SYSTEM_MIGRATION_ORIGIN = 'system-migration' as const;
export const SYSTEM_ASYNC_ORIGIN = 'system-async' as const;
export const DRAFT_MERGE_ORIGIN = 'draft-merge' as const;

export type BoardTransactionOrigin =
  | typeof LOCAL_ORIGIN
  | typeof REMOTE_ORIGIN
  | typeof HYDRATE_ORIGIN
  | typeof SYSTEM_MIGRATION_ORIGIN
  | typeof SYSTEM_ASYNC_ORIGIN
  | typeof DRAFT_MERGE_ORIGIN
  | (string & {});

export type BoardMeta = {
  version: 1;
  boardId: string;
  workspaceId?: string;
  projectId?: string;
  name: string;
  language: Language;
  background?: string;
  gridEnabled?: boolean;
  gridSize?: number;
};

export type ShapeCodecOptions = {
  /**
   * When true, omits inline `data:` URLs from `pdfPage.dataUrl` when writing to Y.Doc
   * (preserving `src` URLs for cloud-hosted assets). Defaults to false for lossless
   * local & snapshot round-trips.
   */
  stripPdfDataUrl?: boolean;
};

export type IndexedBoardShape = {
  shape: BoardShape;
  sortKey: string;
};

/** Code-point lexicographical comparison matching fractional-indexing's base-62 order. */
export function compareSortKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function compareIndexedShapes(a: IndexedBoardShape, b: IndexedBoardShape): number {
  const frameRankA = a.shape.type === 'frame' ? 0 : 1;
  const frameRankB = b.shape.type === 'frame' ? 0 : 1;
  if (frameRankA !== frameRankB) return frameRankA - frameRankB;
  const keyOrder = compareSortKeys(a.sortKey, b.sortKey);
  if (keyOrder !== 0) return keyOrder;
  return compareSortKeys(a.shape.id, b.shape.id);
}

/** Returns true if `key` is accepted by `fractional-indexing` without throwing. */
export function isValidSortKey(key: string): boolean {
  if (!key || key.length === 0) return false;
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates `count` strictly increasing fractional-indexing keys between `prevKey`
 * and `nextKey`. Safely handles malformed or colliding bounds without throwing.
 */
export function generateSortKeysBetween(
  prevKey: string | null,
  nextKey: string | null,
  count: number,
): string[] {
  if (count <= 0) return [];
  const lower = prevKey && prevKey.length > 0 ? prevKey : null;
  const upper = nextKey && nextKey.length > 0 ? nextKey : null;

  const tryGenerate = (a: string | null, b: string | null): string[] | null => {
    try {
      return count === 1 ? [generateKeyBetween(a, b)] : generateNKeysBetween(a, b, count);
    } catch {
      return null;
    }
  };

  if (lower !== null && upper !== null && compareSortKeys(lower, upper) >= 0) {
    // Fallback when concurrent peers produced identical keys: generate after `lower`.
    return tryGenerate(lower, null) ?? generateNKeysBetween(null, null, count);
  }

  const direct = tryGenerate(lower, upper);
  if (direct) return direct;

  // Deterministic fallback when one or both bounds are malformed external `_z` keys.
  if (lower !== null) {
    const afterLower = tryGenerate(lower, null);
    if (afterLower) return afterLower;
  }
  if (upper !== null) {
    const beforeUpper = tryGenerate(null, upper);
    if (beforeUpper) return beforeUpper;
  }
  return generateNKeysBetween(null, null, count);
}

// ── Per-shape-type field registries ──

const COMMON_META_KEYS = [...STUDIO_KEYS, 'locked', 'groupId', 'frameId', 'rotation'] as const;

const SHAPE_KEYS_BY_TYPE: Record<BoardShape['type'], readonly string[]> = {
  pen: ['id', 'type', ...COMMON_META_KEYS, 'points', 'stroke', 'strokeWidth', 'opacity'],
  rectangle: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'fill',
    'stroke',
    'strokeWidth',
    'opacity',
    'strokeStyle',
    'sharpCorners',
    'text',
    'textColor',
    'fontFamily',
    'fontSize',
    'textAlign',
    'verticalAlign',
  ],
  ellipse: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'fill',
    'stroke',
    'strokeWidth',
    'opacity',
    'strokeStyle',
    'sharpCorners',
    'text',
    'textColor',
    'fontFamily',
    'fontSize',
    'textAlign',
    'verticalAlign',
  ],
  diamond: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'fill',
    'stroke',
    'strokeWidth',
    'opacity',
    'strokeStyle',
    'sharpCorners',
    'text',
    'textColor',
    'fontFamily',
    'fontSize',
    'textAlign',
    'verticalAlign',
  ],
  sticky: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'fill',
    'opacity',
    'text',
    'textColor',
    'fontFamily',
    'fontSize',
    'textAlign',
    'verticalAlign',
  ],
  text: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'text',
    'fill',
    'opacity',
    'textColor',
    'fontSize',
    'fontFamily',
    'textAlign',
    'verticalAlign',
  ],
  connector: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'points',
    'stroke',
    'strokeWidth',
    'opacity',
    'routing',
    'lineStyle',
    'arrowHead',
    'startBindingId',
    'endBindingId',
    'startBindingPoint',
    'endBindingPoint',
    'startAnchor',
    'endAnchor',
    'label',
    'textColor',
    'fontFamily',
    'fontSize',
  ],
  image: ['id', 'type', ...COMMON_META_KEYS, 'x', 'y', 'width', 'height', 'src', 'fileId', 'name', 'opacity'],
  resource: ['id', 'type', ...COMMON_META_KEYS, 'x', 'y', 'width', 'height', 'resourceId', 'resourceKind', 'title'],
  article: ['id', 'type', ...COMMON_META_KEYS, 'x', 'y', 'width', 'height', 'articleId', 'title', 'excerpt'],
  frame: ['id', 'type', ...COMMON_META_KEYS, 'x', 'y', 'width', 'height', 'title', 'fill', 'stroke', 'opacity', 'order'],
  bookmark: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'url',
    'title',
    'description',
    'siteName',
    'faviconUrl',
    'imageUrl',
    'loading',
  ],
  video: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'src',
    'fileId',
    'assetId',
    'posterUrl',
    'name',
    'opacity',
  ],
  boardRef: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'targetBoardId',
    'title',
    'excerpt',
    'shapeCount',
  ],
  pdfPage: [
    'id',
    'type',
    ...COMMON_META_KEYS,
    'x',
    'y',
    'width',
    'height',
    'fileName',
    'pageNumber',
    'totalPages',
    'excerptText',
    'dataUrl',
    'src',
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'number' && Number.isFinite(item));
}

function isConnectorAnchor(value: unknown): value is ConnectorAnchor {
  return (
    isRecord(value) &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y)
  );
}

export function cloneShapeFieldValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.slice();
  }
  if (isConnectorAnchor(value)) {
    return { x: value.x, y: value.y };
  }
  return value;
}

export function areShapeFieldValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  if (isConnectorAnchor(a) && isConnectorAnchor(b)) {
    return Object.is(a.x, b.x) && Object.is(a.y, b.y);
  }
  return false;
}

export function cloneShape(shape: BoardShape): BoardShape {
  const raw = shape as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined) {
      copy[key] = cloneShapeFieldValue(value);
    }
  }
  return copy as BoardShape;
}

/**
 * Creates a fresh `Y.Map` encoding all fields of `shape` plus its internal `_z` sort key.
 * Only writes entries (never reads an unattached `Y.Map`) so Yjs emits zero warnings.
 */
export function shapeToYMap(
  shape: BoardShape,
  sortKey: string,
  options: ShapeCodecOptions = {},
): Y.Map<unknown> {
  const record = shape as Record<string, unknown>;
  const allowedKeys = SHAPE_KEYS_BY_TYPE[shape.type];
  const entries: Array<[string, unknown]> = [];

  for (const key of allowedKeys) {
    if (options.stripPdfDataUrl && shape.type === 'pdfPage' && key === 'dataUrl') {
      continue;
    }
    const value = record[key];
    if (value !== undefined) {
      entries.push([key, cloneShapeFieldValue(value)]);
    }
  }
  entries.push([SORT_KEY_FIELD, sortKey]);
  return new Y.Map<unknown>(entries);
}

/**
 * Synchronizes an existing `Y.Map` to match `shape` (and optional `sortKey`) with
 * attribute-level granularity: untouched attributes are NEVER rewritten, enabling
 * conflict-free concurrent edits on different properties of the same shape.
 * Returns `true` if at least one key in `yMap` changed.
 */
export function writeShapeToYMap(
  yMap: Y.Map<unknown>,
  shape: BoardShape,
  sortKey?: string,
  options: ShapeCodecOptions = {},
): boolean {
  const record = shape as Record<string, unknown>;
  const allowedKeys = new Set<string>(SHAPE_KEYS_BY_TYPE[shape.type]);
  let changed = false;

  for (const key of allowedKeys) {
    let nextValue = record[key];
    if (options.stripPdfDataUrl && shape.type === 'pdfPage' && key === 'dataUrl') {
      nextValue = undefined;
    }

    if (nextValue === undefined) {
      if (yMap.has(key)) {
        yMap.delete(key);
        changed = true;
      }
      continue;
    }

    const existing = yMap.get(key);
    if (!areShapeFieldValuesEqual(existing, nextValue)) {
      yMap.set(key, cloneShapeFieldValue(nextValue));
      changed = true;
    }
  }

  // Delete any stale keys that do not belong to this shape (excluding internal `_z`).
  for (const existingKey of Array.from(yMap.keys())) {
    if (existingKey === SORT_KEY_FIELD) continue;
    if (!allowedKeys.has(existingKey)) {
      yMap.delete(existingKey);
      changed = true;
    }
  }

  if (sortKey !== undefined) {
    const currentSortKey = yMap.get(SORT_KEY_FIELD);
    if (currentSortKey !== sortKey) {
      yMap.set(SORT_KEY_FIELD, sortKey);
      changed = true;
    }
  }

  return changed;
}

/**
 * Applies a partial attribute patch to a shape's `Y.Map` without touching unrelated keys.
 * Setting a field to `undefined` removes that optional key from the `Y.Map`.
 */
export function patchShapeYMap(
  yMap: Y.Map<unknown>,
  patch: Partial<BoardShape>,
  options: ShapeCodecOptions = {},
): boolean {
  const shapeType = (patch.type ?? yMap.get('type')) as BoardShape['type'] | undefined;
  if (!shapeType || !(shapeType in SHAPE_KEYS_BY_TYPE)) return false;

  const allowedKeys = new Set<string>(SHAPE_KEYS_BY_TYPE[shapeType]);
  let changed = false;

  for (const [key, rawValue] of Object.entries(patch as Record<string, unknown>)) {
    if (key === 'id' || key === SORT_KEY_FIELD) continue;
    if (!allowedKeys.has(key)) continue;

    const nextValue =
      options.stripPdfDataUrl && shapeType === 'pdfPage' && key === 'dataUrl'
        ? undefined
        : rawValue;

    if (nextValue === undefined) {
      if (yMap.has(key)) {
        yMap.delete(key);
        changed = true;
      }
    } else if (!areShapeFieldValuesEqual(yMap.get(key), nextValue)) {
      yMap.set(key, cloneShapeFieldValue(nextValue));
      changed = true;
    }
  }

  return changed;
}

function readString(yMap: Y.Map<unknown>, key: string, fallback = ''): string {
  const value = yMap.get(key);
  return typeof value === 'string' ? value : fallback;
}

function readOptionalString(yMap: Y.Map<unknown>, key: string): string | undefined {
  const value = yMap.get(key);
  return typeof value === 'string' ? value : undefined;
}

function readNumber(yMap: Y.Map<unknown>, key: string, fallback = 0): number {
  const value = yMap.get(key);
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readOptionalNumber(yMap: Y.Map<unknown>, key: string): number | undefined {
  const value = yMap.get(key);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readOptionalBoolean(yMap: Y.Map<unknown>, key: string): boolean | undefined {
  const value = yMap.get(key);
  return typeof value === 'boolean' ? value : undefined;
}

function readPoints(yMap: Y.Map<unknown>, key: string): number[] {
  const value = yMap.get(key);
  return isNumberArray(value) ? value.slice() : [];
}

function readOptionalAnchor(yMap: Y.Map<unknown>, key: string): ConnectorAnchor | undefined {
  const value = yMap.get(key);
  return isConnectorAnchor(value) ? { x: value.x, y: value.y } : undefined;
}

function readCommonMeta(yMap: Y.Map<unknown>) {
  const locked = readOptionalBoolean(yMap, 'locked');
  const groupId = readOptionalString(yMap, 'groupId');
  const frameId = readOptionalString(yMap, 'frameId');
  const rotation = readOptionalNumber(yMap, 'rotation');
  return {
    ...readStudioMetadata(yMap),
    ...(locked !== undefined ? { locked } : {}),
    ...(groupId !== undefined ? { groupId } : {}),
    ...(frameId !== undefined ? { frameId } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
  };
}

/**
 * Decodes a single `Y.Map` back into a strongly-typed `BoardShape` plus its internal
 * fractional `_z` sort key. Returns `null` if the map lacks a valid `id` or `type`.
 */
export function yMapToIndexedShape(yMap: Y.Map<unknown>, fallbackId?: string): IndexedBoardShape | null {
  const id = readString(yMap, 'id', fallbackId ?? '');
  const type = yMap.get('type') as BoardShape['type'] | undefined;
  if (!id || !type || !(type in SHAPE_KEYS_BY_TYPE)) {
    return null;
  }

  const sortKey = readString(yMap, SORT_KEY_FIELD, 'a0');
  const meta = readCommonMeta(yMap);

  switch (type) {
    case 'pen': {
      const opacity = readOptionalNumber(yMap, 'opacity');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'pen',
          points: readPoints(yMap, 'points'),
          stroke: readString(yMap, 'stroke', '#0f172a'),
          strokeWidth: readNumber(yMap, 'strokeWidth', 3),
          ...(opacity !== undefined ? { opacity } : {}),
        },
      };
    }

    case 'rectangle':
    case 'ellipse':
    case 'diamond': {
      const strokeStyle = readOptionalString(yMap, 'strokeStyle') as LineStyle | undefined;
      const sharpCorners = readOptionalBoolean(yMap, 'sharpCorners');
      const text = readOptionalString(yMap, 'text');
      const textColor = readOptionalString(yMap, 'textColor');
      const fontFamily = readOptionalString(yMap, 'fontFamily');
      const fontSize = readOptionalNumber(yMap, 'fontSize');
      const textAlign = readOptionalString(yMap, 'textAlign') as TextHorizontalAlign | undefined;
      const verticalAlign = readOptionalString(yMap, 'verticalAlign') as TextVerticalAlign | undefined;
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type,
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 0),
          height: readNumber(yMap, 'height', 0),
          fill: readString(yMap, 'fill', 'transparent'),
          stroke: readString(yMap, 'stroke', '#0f172a'),
          strokeWidth: readNumber(yMap, 'strokeWidth', 2),
          opacity: readNumber(yMap, 'opacity', 1),
          ...(strokeStyle !== undefined ? { strokeStyle } : {}),
          ...(sharpCorners !== undefined ? { sharpCorners } : {}),
          ...(text !== undefined ? { text } : {}),
          ...(textColor !== undefined ? { textColor } : {}),
          ...(fontFamily !== undefined ? { fontFamily } : {}),
          ...(fontSize !== undefined ? { fontSize } : {}),
          ...(textAlign !== undefined ? { textAlign } : {}),
          ...(verticalAlign !== undefined ? { verticalAlign } : {}),
        },
      };
    }

    case 'sticky': {
      const opacity = readOptionalNumber(yMap, 'opacity');
      const textColor = readOptionalString(yMap, 'textColor');
      const fontFamily = readOptionalString(yMap, 'fontFamily');
      const fontSize = readOptionalNumber(yMap, 'fontSize');
      const textAlign = readOptionalString(yMap, 'textAlign') as TextHorizontalAlign | undefined;
      const verticalAlign = readOptionalString(yMap, 'verticalAlign') as TextVerticalAlign | undefined;
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'sticky',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 200),
          height: readNumber(yMap, 'height', 160),
          fill: readString(yMap, 'fill', '#fef08a'),
          ...(opacity !== undefined ? { opacity } : {}),
          text: readString(yMap, 'text', ''),
          ...(textColor !== undefined ? { textColor } : {}),
          ...(fontFamily !== undefined ? { fontFamily } : {}),
          ...(fontSize !== undefined ? { fontSize } : {}),
          ...(textAlign !== undefined ? { textAlign } : {}),
          ...(verticalAlign !== undefined ? { verticalAlign } : {}),
        },
      };
    }

    case 'text': {
      const opacity = readOptionalNumber(yMap, 'opacity');
      const textColor = readOptionalString(yMap, 'textColor');
      const fontFamily = readOptionalString(yMap, 'fontFamily');
      const textAlign = readOptionalString(yMap, 'textAlign') as TextHorizontalAlign | undefined;
      const verticalAlign = readOptionalString(yMap, 'verticalAlign') as TextVerticalAlign | undefined;
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'text',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          text: readString(yMap, 'text', ''),
          fill: readString(yMap, 'fill', '#0f172a'),
          ...(opacity !== undefined ? { opacity } : {}),
          ...(textColor !== undefined ? { textColor } : {}),
          fontSize: readNumber(yMap, 'fontSize', 18),
          ...(fontFamily !== undefined ? { fontFamily } : {}),
          ...(textAlign !== undefined ? { textAlign } : {}),
          ...(verticalAlign !== undefined ? { verticalAlign } : {}),
        },
      };
    }

    case 'connector': {
      const opacity = readOptionalNumber(yMap, 'opacity');
      const routing = readOptionalString(yMap, 'routing') as ConnectorRouting | undefined;
      const lineStyle = readOptionalString(yMap, 'lineStyle') as LineStyle | undefined;
      const arrowHead = readOptionalString(yMap, 'arrowHead') as ConnectorArrowHead | undefined;
      const startBindingId = readOptionalString(yMap, 'startBindingId');
      const endBindingId = readOptionalString(yMap, 'endBindingId');
      const startBindingPoint = readOptionalString(yMap, 'startBindingPoint') as ConnectorSide | undefined;
      const endBindingPoint = readOptionalString(yMap, 'endBindingPoint') as ConnectorSide | undefined;
      const startAnchor = readOptionalAnchor(yMap, 'startAnchor');
      const endAnchor = readOptionalAnchor(yMap, 'endAnchor');
      const label = readOptionalString(yMap, 'label');
      const textColor = readOptionalString(yMap, 'textColor');
      const fontFamily = readOptionalString(yMap, 'fontFamily');
      const fontSize = readOptionalNumber(yMap, 'fontSize');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'connector',
          points: readPoints(yMap, 'points'),
          stroke: readString(yMap, 'stroke', '#0f172a'),
          strokeWidth: readNumber(yMap, 'strokeWidth', 2),
          ...(opacity !== undefined ? { opacity } : {}),
          ...(routing !== undefined ? { routing } : {}),
          ...(lineStyle !== undefined ? { lineStyle } : {}),
          ...(arrowHead !== undefined ? { arrowHead } : {}),
          ...(startBindingId !== undefined ? { startBindingId } : {}),
          ...(endBindingId !== undefined ? { endBindingId } : {}),
          ...(startBindingPoint !== undefined ? { startBindingPoint } : {}),
          ...(endBindingPoint !== undefined ? { endBindingPoint } : {}),
          ...(startAnchor !== undefined ? { startAnchor } : {}),
          ...(endAnchor !== undefined ? { endAnchor } : {}),
          ...(label !== undefined ? { label } : {}),
          ...(textColor !== undefined ? { textColor } : {}),
          ...(fontFamily !== undefined ? { fontFamily } : {}),
          ...(fontSize !== undefined ? { fontSize } : {}),
        },
      };
    }

    case 'image': {
      const fileId = readOptionalString(yMap, 'fileId');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'image',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 0),
          height: readNumber(yMap, 'height', 0),
          src: readString(yMap, 'src', ''),
          ...(fileId !== undefined ? { fileId } : {}),
          name: readString(yMap, 'name', ''),
          opacity: readNumber(yMap, 'opacity', 1),
        },
      };
    }

    case 'resource': {
      const ref = parseReference({
        resourceId: yMap.get('resourceId'), resourceKind: yMap.get('resourceKind'), title: yMap.get('title'),
      });
      if (!ref) return null;
      return {
        sortKey,
        shape: {
          ...meta, ...ref, id, type: 'resource',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 320),
          height: readNumber(yMap, 'height', 144),
        },
      };
    }
    case 'article': {
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'article',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 280),
          height: readNumber(yMap, 'height', 160),
          articleId: readString(yMap, 'articleId', ''),
          title: readString(yMap, 'title', ''),
          excerpt: readString(yMap, 'excerpt', ''),
        },
      };
    }

    case 'frame': {
      const opacity = readOptionalNumber(yMap, 'opacity');
      const order = readOptionalNumber(yMap, 'order');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'frame',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 320),
          height: readNumber(yMap, 'height', 220),
          title: readString(yMap, 'title', ''),
          fill: readString(yMap, 'fill', '#f8fafc'),
          stroke: readString(yMap, 'stroke', '#cbd5e1'),
          ...(opacity !== undefined ? { opacity } : {}),
          ...(order !== undefined ? { order } : {}),
        },
      };
    }

    case 'bookmark': {
      const siteName = readOptionalString(yMap, 'siteName');
      const faviconUrl = readOptionalString(yMap, 'faviconUrl');
      const imageUrl = readOptionalString(yMap, 'imageUrl');
      const loading = readOptionalBoolean(yMap, 'loading');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'bookmark',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 320),
          height: readNumber(yMap, 'height', 136),
          url: readString(yMap, 'url', ''),
          title: readString(yMap, 'title', ''),
          description: readString(yMap, 'description', ''),
          ...(siteName !== undefined ? { siteName } : {}),
          ...(faviconUrl !== undefined ? { faviconUrl } : {}),
          ...(imageUrl !== undefined ? { imageUrl } : {}),
          ...(loading !== undefined ? { loading } : {}),
        },
      };
    }

    case 'video': {
      const fileId = readOptionalString(yMap, 'fileId');
      const assetId = readOptionalString(yMap, 'assetId');
      const posterUrl = readOptionalString(yMap, 'posterUrl');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'video',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 320),
          height: readNumber(yMap, 'height', 200),
          src: readString(yMap, 'src', ''),
          ...(fileId !== undefined ? { fileId } : {}),
          ...(assetId !== undefined ? { assetId } : {}),
          ...(posterUrl !== undefined ? { posterUrl } : {}),
          name: readString(yMap, 'name', ''),
          opacity: readNumber(yMap, 'opacity', 1),
        },
      };
    }

    case 'boardRef': {
      const excerpt = readOptionalString(yMap, 'excerpt');
      const shapeCount = readOptionalNumber(yMap, 'shapeCount');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'boardRef',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 280),
          height: readNumber(yMap, 'height', 160),
          targetBoardId: readString(yMap, 'targetBoardId', ''),
          title: readString(yMap, 'title', ''),
          ...(excerpt !== undefined ? { excerpt } : {}),
          ...(shapeCount !== undefined ? { shapeCount } : {}),
        },
      };
    }

    case 'pdfPage': {
      const dataUrl = readOptionalString(yMap, 'dataUrl');
      const src = readOptionalString(yMap, 'src');
      return {
        sortKey,
        shape: {
          ...meta,
          id,
          type: 'pdfPage',
          x: readNumber(yMap, 'x', 0),
          y: readNumber(yMap, 'y', 0),
          width: readNumber(yMap, 'width', 280),
          height: readNumber(yMap, 'height', 360),
          fileName: readString(yMap, 'fileName', ''),
          pageNumber: readNumber(yMap, 'pageNumber', 1),
          totalPages: readNumber(yMap, 'totalPages', 1),
          excerptText: readString(yMap, 'excerptText', ''),
          ...(dataUrl !== undefined ? { dataUrl } : {}),
          ...(src !== undefined ? { src } : {}),
        },
      };
    }
  }
}

export function getShapesYMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(SHAPES_MAP_KEY);
}

export function getMetaYMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(META_MAP_KEY);
}

/**
 * Reads all shapes from `doc`, deterministically ordered by
 * `(isFrame ? 0 : 1, _z, id)`.
 */
export function readIndexedShapesFromYDoc(doc: Y.Doc): IndexedBoardShape[] {
  const yShapes = getShapesYMap(doc);
  const items: IndexedBoardShape[] = [];
  yShapes.forEach((value, key) => {
    if (value instanceof Y.Map) {
      const decoded = yMapToIndexedShape(value, key);
      if (decoded) items.push(decoded);
    }
  });
  items.sort(compareIndexedShapes);
  return items;
}

export function readShapesFromYDoc(doc: Y.Doc): BoardShape[] {
  return readIndexedShapesFromYDoc(doc).map((entry) => entry.shape);
}

export function readMetaFromYDoc(doc: Y.Doc): BoardMeta {
  const yMeta = getMetaYMap(doc);
  const languageRaw = yMeta.get('language');
  const language: Language = languageRaw === 'zh' ? 'zh' : 'en';
  const workspaceId = readOptionalString(yMeta, 'workspaceId');
  const projectId = readOptionalString(yMeta, 'projectId');
  const background = readOptionalString(yMeta, 'background');
  const gridEnabled = readOptionalBoolean(yMeta, 'gridEnabled');
  const gridSize = readOptionalNumber(yMeta, 'gridSize');

  return {
    version: 1,
    boardId: readString(yMeta, 'boardId', 'default'),
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    name: readString(yMeta, 'name', ''),
    language,
    ...(background !== undefined ? { background } : {}),
    ...(gridEnabled !== undefined ? { gridEnabled } : {}),
    ...(gridSize !== undefined ? { gridSize } : {}),
  };
}

export function writeMetaToYDoc(
  doc: Y.Doc,
  patch: Partial<BoardMeta>,
): boolean {
  const yMeta = getMetaYMap(doc);
  let changed = false;

  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) {
      if (yMeta.has(key)) {
        yMeta.delete(key);
        changed = true;
      }
    } else if (!Object.is(yMeta.get(key), value)) {
      yMeta.set(key, value);
      changed = true;
    }
  }

  return changed;
}

/**
 * Hydrates `doc` from a `BoardSnapshot` in a single transaction (default origin: `HYDRATE_ORIGIN`).
 * Generates evenly spaced fractional `_z` keys preserving the snapshot's frame and non-frame order.
 */
export function hydrateYDocFromSnapshot(
  doc: Y.Doc,
  snapshot: BoardSnapshot,
  options: ShapeCodecOptions & { origin?: BoardTransactionOrigin } = {},
): void {
  const origin = options.origin ?? HYDRATE_ORIGIN;
  doc.transact(() => {
    const yShapes = getShapesYMap(doc);
    const yMeta = getMetaYMap(doc);

    for (const key of Array.from(yShapes.keys())) {
      yShapes.delete(key);
    }
    for (const key of Array.from(yMeta.keys())) {
      yMeta.delete(key);
    }

    const frames = snapshot.shapes.filter((s) => s.type === 'frame');
    const others = snapshot.shapes.filter((s) => s.type !== 'frame');
    const frameKeys = frames.length > 0 ? generateNKeysBetween(null, null, frames.length) : [];
    const otherKeys = others.length > 0 ? generateNKeysBetween(null, null, others.length) : [];

    frames.forEach((shape, idx) => {
      yShapes.set(shape.id, shapeToYMap(shape, frameKeys[idx], options));
    });
    others.forEach((shape, idx) => {
      yShapes.set(shape.id, shapeToYMap(shape, otherKeys[idx], options));
    });

    writeMetaToYDoc(doc, {
      version: 1,
      boardId: snapshot.boardId,
      ...(snapshot.workspaceId !== undefined ? { workspaceId: snapshot.workspaceId } : {}),
      ...(snapshot.projectId !== undefined ? { projectId: snapshot.projectId } : {}),
      name: snapshot.name,
      language: snapshot.language,
    });
  }, origin);
}

/**
 * Exports a `BoardSnapshot` from `doc`. Local per-user viewport & savedAt can be
 * injected via `overrides`.
 */
export function exportSnapshotFromYDoc(
  doc: Y.Doc,
  overrides: {
    boardId?: string;
    workspaceId?: string;
    projectId?: string;
    name?: string;
    language?: Language;
    savedAt?: string;
    viewport?: { scale: number; position: Point };
  } = {},
): BoardSnapshot {
  const meta = readMetaFromYDoc(doc);
  const shapes = readShapesFromYDoc(doc);
  const workspaceId = overrides.workspaceId ?? meta.workspaceId;
  const projectId = overrides.projectId ?? meta.projectId;

  return {
    version: 1,
    boardId: overrides.boardId ?? meta.boardId,
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    name: overrides.name ?? meta.name,
    savedAt: overrides.savedAt ?? new Date().toISOString(),
    language: overrides.language ?? meta.language,
    shapes,
    viewport: overrides.viewport
      ? { scale: overrides.viewport.scale, position: { ...overrides.viewport.position } }
      : { scale: 1, position: { x: 0, y: 0 } },
  };
}

/**
 * Computes the minimal set of `_z` sort key assignments for a single stacking bucket
 * (either all frames or all non-frames) so that:
 *  - Unmoved/unchanged order produces 0 sort key mutations.
 *  - Moving 1 shape to front/back/forward/backward mutates only that 1 shape's `_z`.
 *  - Concurrent identical `_z` collisions are healed cleanly without throwing.
 */
export function computeMinimalSortKeyAssignments(
  currentOrdered: ReadonlyArray<{ id: string; sortKey: string }>,
  nextIds: readonly string[],
): Map<string, string> {
  const updates = new Map<string, string>();
  if (nextIds.length === 0) return updates;

  const existingIndexById = new Map<string, number>();
  const existingKeyById = new Map<string, string>();
  currentOrdered.forEach((item, index) => {
    existingIndexById.set(item.id, index);
    existingKeyById.set(item.id, item.sortKey);
  });

  // Collect surviving shapes in their target order with valid existing indices.
  type Candidate = { targetIdx: number; id: string; oldIdx: number; sortKey: string };
  const candidates: Candidate[] = [];
  nextIds.forEach((id, targetIdx) => {
    const oldIdx = existingIndexById.get(id);
    const sortKey = existingKeyById.get(id);
    if (oldIdx !== undefined && sortKey !== undefined && isValidSortKey(sortKey)) {
      candidates.push({ targetIdx, id, oldIdx, sortKey });
    }
  });

  // Find Longest Increasing Subsequence over `oldIdx` where `_z` keys are also STRICTLY increasing.
  // Strict `_z` monotonicity guarantees any gap between consecutive anchors has `prevKey < nextKey`.
  const n = candidates.length;
  const dp = new Array<number>(n).fill(1);
  const parent = new Array<number>(n).fill(-1);
  let bestLen = 0;
  let bestEnd = -1;

  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (
        candidates[j].oldIdx < candidates[i].oldIdx &&
        compareSortKeys(candidates[j].sortKey, candidates[i].sortKey) < 0 &&
        dp[j] + 1 > dp[i]
      ) {
        dp[i] = dp[j] + 1;
        parent[i] = j;
      }
    }
    if (dp[i] > bestLen) {
      bestLen = dp[i];
      bestEnd = i;
    }
  }

  const anchors: Array<{ targetIdx: number; sortKey: string }> = [];
  for (let cur = bestEnd; cur !== -1; cur = parent[cur]) {
    anchors.push({ targetIdx: candidates[cur].targetIdx, sortKey: candidates[cur].sortKey });
  }
  anchors.reverse();

  // Fill every gap between consecutive anchors with fractional keys.
  let prevTargetIdx = -1;
  let prevKey: string | null = null;

  for (const anchor of anchors) {
    const gapCount = anchor.targetIdx - prevTargetIdx - 1;
    if (gapCount > 0) {
      const keys = generateSortKeysBetween(prevKey, anchor.sortKey, gapCount);
      for (let k = 0; k < gapCount; k += 1) {
        updates.set(nextIds[prevTargetIdx + 1 + k], keys[k]);
      }
    }
    prevTargetIdx = anchor.targetIdx;
    prevKey = anchor.sortKey;
  }

  const trailingCount = nextIds.length - prevTargetIdx - 1;
  if (trailingCount > 0) {
    const keys = generateSortKeysBetween(prevKey, null, trailingCount);
    for (let k = 0; k < trailingCount; k += 1) {
      updates.set(nextIds[prevTargetIdx + 1 + k], keys[k]);
    }
  }

  return updates;
}

/**
 * Applies remote peers' ephemeral drag/resize/rotate transforms onto base `BoardShape[]`
 * without mutating `Y.Doc`. Because `getConnectorPointsForShapes()` recomputes bound
 * connector paths dynamically from rendered shapes, bound connectors automatically follow!
 */
export function applyEphemeralTransformsToShapes(
  baseShapes: readonly BoardShape[],
  transforms: Readonly<Record<string, EphemeralShapeTransform>>,
): BoardShape[] {
  const keys = Object.keys(transforms);
  if (keys.length === 0) return baseShapes as BoardShape[];

  let changed = false;
  const result = baseShapes.map((shape) => {
    const patch = transforms[shape.id];
    if (!patch) return shape;
    if (!('x' in shape && 'y' in shape)) return shape;

    const next: Record<string, unknown> = { ...shape, x: patch.x, y: patch.y };
    if ('width' in shape && patch.width !== undefined) next.width = patch.width;
    if ('height' in shape && patch.height !== undefined) next.height = patch.height;
    if (patch.rotation !== undefined) next.rotation = patch.rotation;
    changed = true;
    return next as BoardShape;
  });

  return changed ? result : (baseShapes as BoardShape[]);
}
