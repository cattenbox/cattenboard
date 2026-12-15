import { parseReference } from '../../shared/resources';
import { readStudioMetadata, STUDIO_KEYS } from '../../shared/studioMetadata';
import { randomUUID } from 'node:crypto';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import * as Y from 'yjs';
import { recordBoardVersionForDatabase } from '../boardVersions';
import { db } from '../db/client';
import { withSystemRlsContext } from '../db/rls';
import { articles, boards, boardYjsDocs, boardYjsUpdates } from '../db/schema';
import { textToArticleContent, type ArticleContentNode } from '../lib/articleContent';
import { makeExcerpt } from '../lib/validation';
import { logger } from '../logger';

// ── Shared Board Y.Doc Codec (100% byte-compatible with src/features/collaboration/boardYjsCodec.ts) ──

export const SHAPES_MAP_KEY = 'shapes';
export const META_MAP_KEY = 'meta';
export const SORT_KEY_FIELD = '_z';

export const ARTICLE_XML_FRAGMENT_KEY = 'default';
export const ARTICLE_TITLE_KEY = 'title';
export const ARTICLE_META_KEY = 'meta';

export const SERVER_MIGRATION_ORIGIN = 'server-lazy-migration' as const;
export const SERVER_SNAPSHOT_SYNC_ORIGIN = 'server-snapshot-sync' as const;

export type ServerBoardSnapshot = {
  version: 1;
  boardId: string;
  workspaceId?: string;
  projectId?: string;
  name: string;
  savedAt: string;
  language: 'en' | 'zh';
  shapes: ServerBoardShape[];
  viewport: {
    scale: number;
    position: {
      x: number;
      y: number;
    };
  };
};

export type ServerBoardShape = Record<string, unknown> & {
  id: string;
  type: BoardShapeType;
};

type BoardShapeType =
  | 'pen'
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'sticky'
  | 'text'
  | 'connector'
  | 'image'
  | 'resource'
  | 'article'
  | 'frame'
  | 'bookmark'
  | 'video'
  | 'boardRef'
  | 'pdfPage';

const COMMON_META_KEYS = [...STUDIO_KEYS, 'locked', 'groupId', 'frameId', 'rotation'] as const;

const SHAPE_KEYS_BY_TYPE: Record<BoardShapeType, readonly string[]> = {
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

function isShapeType(value: unknown): value is BoardShapeType {
  return typeof value === 'string' && value in SHAPE_KEYS_BY_TYPE;
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'number' && Number.isFinite(item));
}

function isConnectorAnchor(value: unknown): value is { x: number; y: number } {
  return (
    isRecord(value) &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y)
  );
}

function cloneShapeFieldValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice();
  if (isConnectorAnchor(value)) return { x: value.x, y: value.y };
  return value;
}

function areShapeFieldValuesEqual(a: unknown, b: unknown): boolean {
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

function compareSortKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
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

function readOptionalAnchor(yMap: Y.Map<unknown>, key: string): { x: number; y: number } | undefined {
  const value = yMap.get(key);
  return isConnectorAnchor(value) ? { x: value.x, y: value.y } : undefined;
}

function shapeToYMap(
  shape: ServerBoardShape,
  sortKey: string,
  options: { stripPdfDataUrl?: boolean } = {},
): Y.Map<unknown> {
  const allowedKeys = SHAPE_KEYS_BY_TYPE[shape.type];
  const entries: Array<[string, unknown]> = [];
  for (const key of allowedKeys) {
    if (options.stripPdfDataUrl && shape.type === 'pdfPage' && key === 'dataUrl') {
      continue;
    }
    const value = shape[key];
    if (value !== undefined) {
      entries.push([key, cloneShapeFieldValue(value)]);
    }
  }
  entries.push([SORT_KEY_FIELD, sortKey]);
  return new Y.Map<unknown>(entries);
}

function writeShapeToYMap(
  yMap: Y.Map<unknown>,
  shape: ServerBoardShape,
  sortKey?: string,
  options: { stripPdfDataUrl?: boolean } = {},
): boolean {
  const allowedKeys = new Set<string>(SHAPE_KEYS_BY_TYPE[shape.type]);
  let changed = false;

  for (const key of allowedKeys) {
    let nextValue = shape[key];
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

  for (const existingKey of Array.from(yMap.keys())) {
    if (existingKey === SORT_KEY_FIELD) continue;
    if (!allowedKeys.has(existingKey)) {
      yMap.delete(existingKey);
      changed = true;
    }
  }

  if (sortKey !== undefined && yMap.get(SORT_KEY_FIELD) !== sortKey) {
    yMap.set(SORT_KEY_FIELD, sortKey);
    changed = true;
  }

  return changed;
}

function readCommonMeta(yMap: Y.Map<unknown>): Record<string, unknown> {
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

function yMapToIndexedShape(
  yMap: Y.Map<unknown>,
  fallbackId?: string,
): { shape: ServerBoardShape; sortKey: string } | null {
  const id = readString(yMap, 'id', fallbackId ?? '');
  const type = yMap.get('type');
  if (!id || !isShapeType(type)) return null;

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
      const strokeStyle = readOptionalString(yMap, 'strokeStyle');
      const sharpCorners = readOptionalBoolean(yMap, 'sharpCorners');
      const text = readOptionalString(yMap, 'text');
      const textColor = readOptionalString(yMap, 'textColor');
      const fontFamily = readOptionalString(yMap, 'fontFamily');
      const fontSize = readOptionalNumber(yMap, 'fontSize');
      const textAlign = readOptionalString(yMap, 'textAlign');
      const verticalAlign = readOptionalString(yMap, 'verticalAlign');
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
      const textAlign = readOptionalString(yMap, 'textAlign');
      const verticalAlign = readOptionalString(yMap, 'verticalAlign');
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
      const textAlign = readOptionalString(yMap, 'textAlign');
      const verticalAlign = readOptionalString(yMap, 'verticalAlign');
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
      const routing = readOptionalString(yMap, 'routing');
      const lineStyle = readOptionalString(yMap, 'lineStyle');
      const arrowHead = readOptionalString(yMap, 'arrowHead');
      const startBindingId = readOptionalString(yMap, 'startBindingId');
      const endBindingId = readOptionalString(yMap, 'endBindingId');
      const startBindingPoint = readOptionalString(yMap, 'startBindingPoint');
      const endBindingPoint = readOptionalString(yMap, 'endBindingPoint');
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

function normalizeLegacyShapes(rawShapes: unknown): ServerBoardShape[] {
  if (!Array.isArray(rawShapes)) return [];
  const valid: ServerBoardShape[] = [];
  const seen = new Set<string>();
  for (const item of rawShapes) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id : '';
    if (!id || seen.has(id) || !isShapeType(item.type)) continue;
    seen.add(id);
    valid.push(item as ServerBoardShape);
  }
  return valid;
}

function extractSnapshotViewport(snapshot: unknown): { scale: number; position: { x: number; y: number } } {
  if (isRecord(snapshot) && isRecord(snapshot.viewport)) {
    const scale =
      typeof snapshot.viewport.scale === 'number' && Number.isFinite(snapshot.viewport.scale)
        ? snapshot.viewport.scale
        : 1;
    const pos = isRecord(snapshot.viewport.position) ? snapshot.viewport.position : {};
    const x = typeof pos.x === 'number' && Number.isFinite(pos.x) ? pos.x : 0;
    const y = typeof pos.y === 'number' && Number.isFinite(pos.y) ? pos.y : 0;
    return { scale, position: { x, y } };
  }
  return { scale: 1, position: { x: 0, y: 0 } };
}

/**
 * Hydrates a board `Y.Doc` from a legacy `BoardSnapshot` JSONB payload using
 * the exact `shapes` (`Y.Map<shapeId, Y.Map>`) + fractional `_z` + `meta` layout
 * consumed by `src/features/collaboration/boardYjsCodec.ts`.
 */
export function hydrateBoardYDocFromSnapshot(
  doc: Y.Doc,
  snapshot: unknown,
  defaults: {
    boardId: string;
    workspaceId?: string;
    projectId?: string;
    name?: string;
    origin?: unknown;
    stripPdfDataUrl?: boolean;
  },
): void {
  const raw = isRecord(snapshot) ? snapshot : {};
  const shapes = normalizeLegacyShapes(raw.shapes);
  const language: 'en' | 'zh' = raw.language === 'zh' ? 'zh' : 'en';
  const boardId = typeof raw.boardId === 'string' && raw.boardId ? raw.boardId : defaults.boardId;
  const workspaceId = typeof raw.workspaceId === 'string' ? raw.workspaceId : defaults.workspaceId;
  const projectId = typeof raw.projectId === 'string' ? raw.projectId : defaults.projectId;
  const name = typeof raw.name === 'string' ? raw.name : (defaults.name ?? '');

  doc.transact(() => {
    const yShapes = doc.getMap<Y.Map<unknown>>(SHAPES_MAP_KEY);
    const yMeta = doc.getMap<unknown>(META_MAP_KEY);

    for (const key of Array.from(yShapes.keys())) {
      yShapes.delete(key);
    }
    for (const key of Array.from(yMeta.keys())) {
      yMeta.delete(key);
    }

    const frames = shapes.filter((s) => s.type === 'frame');
    const others = shapes.filter((s) => s.type !== 'frame');
    const frameKeys = frames.length > 0 ? generateNKeysBetween(null, null, frames.length) : [];
    const otherKeys = others.length > 0 ? generateNKeysBetween(null, null, others.length) : [];

    frames.forEach((shape, idx) => {
      yShapes.set(shape.id, shapeToYMap(shape, frameKeys[idx], { stripPdfDataUrl: defaults.stripPdfDataUrl }));
    });
    others.forEach((shape, idx) => {
      yShapes.set(shape.id, shapeToYMap(shape, otherKeys[idx], { stripPdfDataUrl: defaults.stripPdfDataUrl }));
    });

    yMeta.set('version', 1);
    yMeta.set('boardId', boardId);
    if (workspaceId !== undefined) yMeta.set('workspaceId', workspaceId);
    if (projectId !== undefined) yMeta.set('projectId', projectId);
    yMeta.set('name', name);
    yMeta.set('language', language);
  }, defaults.origin ?? SERVER_MIGRATION_ORIGIN);
}

/**
 * Applies a full server-side `BoardSnapshot` (e.g. from REST PUT, MCP, or Version Restore)
 * onto a live in-memory `Y.Doc` in a single atomic transaction, returning the generated
 * Yjs binary update so connected WebSocket peers immediately converge.
 */
export function applyBoardSnapshotToYDoc(
  doc: Y.Doc,
  snapshot: unknown,
  defaults: {
    boardId: string;
    workspaceId?: string;
    projectId?: string;
    name?: string;
    origin?: unknown;
  },
): Uint8Array | null {
  const raw = isRecord(snapshot) ? snapshot : {};
  const shapes = normalizeLegacyShapes(raw.shapes);
  const language: 'en' | 'zh' = raw.language === 'zh' ? 'zh' : 'en';
  const boardId = typeof raw.boardId === 'string' && raw.boardId ? raw.boardId : defaults.boardId;
  const workspaceId = typeof raw.workspaceId === 'string' ? raw.workspaceId : defaults.workspaceId;
  const projectId = typeof raw.projectId === 'string' ? raw.projectId : defaults.projectId;
  const name = typeof raw.name === 'string' ? raw.name : (defaults.name ?? '');

  const updates: Uint8Array[] = [];
  const capture = (update: Uint8Array) => {
    updates.push(update);
  };
  doc.on('update', capture);

  try {
    doc.transact(() => {
      const yShapes = doc.getMap<Y.Map<unknown>>(SHAPES_MAP_KEY);
      const yMeta = doc.getMap<unknown>(META_MAP_KEY);

      const nextIds = new Set(shapes.map((s) => s.id));
      for (const existingId of Array.from(yShapes.keys())) {
        if (!nextIds.has(existingId)) {
          yShapes.delete(existingId);
        }
      }

      const frames = shapes.filter((s) => s.type === 'frame');
      const others = shapes.filter((s) => s.type !== 'frame');
      const frameKeys = frames.length > 0 ? generateNKeysBetween(null, null, frames.length) : [];
      const otherKeys = others.length > 0 ? generateNKeysBetween(null, null, others.length) : [];

      const upsertBucket = (bucket: ServerBoardShape[], keys: string[]) => {
        bucket.forEach((shape, idx) => {
          const sortKey = keys[idx] ?? generateKeyBetween(null, null);
          const existing = yShapes.get(shape.id);
          if (existing instanceof Y.Map) {
            writeShapeToYMap(existing, shape, sortKey);
          } else {
            yShapes.set(shape.id, shapeToYMap(shape, sortKey));
          }
        });
      };

      upsertBucket(frames, frameKeys);
      upsertBucket(others, otherKeys);

      const metaPatch: Record<string, unknown> = {
        version: 1,
        boardId,
        workspaceId,
        projectId,
        name,
        language,
      };
      for (const [key, value] of Object.entries(metaPatch)) {
        if (value === undefined) {
          if (yMeta.has(key)) yMeta.delete(key);
        } else if (!Object.is(yMeta.get(key), value)) {
          yMeta.set(key, value);
        }
      }
    }, defaults.origin ?? SERVER_SNAPSHOT_SYNC_ORIGIN);
  } finally {
    doc.off('update', capture);
  }

  if (updates.length === 0) return null;
  return updates.length === 1 ? updates[0] : Y.mergeUpdates(updates);
}

/**
 * Projects a board `Y.Doc` back to a legacy-compatible `BoardSnapshot` JSONB payload.
 */
export function exportBoardSnapshotFromYDoc(
  doc: Y.Doc,
  overrides: {
    boardId?: string;
    workspaceId?: string;
    projectId?: string;
    name?: string;
    savedAt?: string;
    viewport?: { scale: number; position: { x: number; y: number } };
  } = {},
): ServerBoardSnapshot {
  const yShapes = doc.getMap<Y.Map<unknown>>(SHAPES_MAP_KEY);
  const yMeta = doc.getMap<unknown>(META_MAP_KEY);

  const items: Array<{ shape: ServerBoardShape; sortKey: string }> = [];
  yShapes.forEach((value, key) => {
    if (value instanceof Y.Map) {
      const decoded = yMapToIndexedShape(value, key);
      if (decoded) items.push(decoded);
    }
  });

  items.sort((a, b) => {
    const rankA = a.shape.type === 'frame' ? 0 : 1;
    const rankB = b.shape.type === 'frame' ? 0 : 1;
    if (rankA !== rankB) return rankA - rankB;
    const keyOrder = compareSortKeys(a.sortKey, b.sortKey);
    if (keyOrder !== 0) return keyOrder;
    return compareSortKeys(a.shape.id, b.shape.id);
  });

  const metaBoardId = readString(yMeta, 'boardId', 'default');
  const metaWorkspaceId = readOptionalString(yMeta, 'workspaceId');
  const metaProjectId = readOptionalString(yMeta, 'projectId');
  const metaName = readString(yMeta, 'name', '');
  const metaLang = yMeta.get('language') === 'zh' ? 'zh' : 'en';

  const workspaceId = overrides.workspaceId ?? metaWorkspaceId;
  const projectId = overrides.projectId ?? metaProjectId;

  return {
    version: 1,
    boardId: overrides.boardId ?? metaBoardId,
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    name: overrides.name ?? metaName,
    savedAt: overrides.savedAt ?? new Date().toISOString(),
    language: metaLang,
    shapes: items.map((entry) => entry.shape),
    viewport: overrides.viewport
      ? { scale: overrides.viewport.scale, position: { ...overrides.viewport.position } }
      : { scale: 1, position: { x: 0, y: 0 } },
  };
}

// ── Server-side TipTap v3 Article Y.Doc Codec (aligned with @tiptap/y-tiptap 'default' XmlFragment) ──

function stripBasicHtmlToMarkdown(html: string): string {
  return html
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1\n')
    .replace(/<\/(p|div|blockquote|pre|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'");
}

function normalizeLegacyArticleJson(rawContent: unknown): ArticleContentNode {
  if (isRecord(rawContent) && rawContent.type === 'doc') {
    const children = Array.isArray(rawContent.content) ? (rawContent.content as ArticleContentNode[]) : [];
    return {
      type: 'doc',
      content: children.length > 0 ? children : [{ type: 'paragraph' }],
    };
  }

  if (typeof rawContent === 'string') {
    const trimmed = rawContent.trim();
    if (!trimmed) {
      return { type: 'doc', content: [{ type: 'paragraph' }] };
    }
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (isRecord(parsed) && parsed.type === 'doc') {
          return normalizeLegacyArticleJson(parsed);
        }
      } catch {
        // Not JSON; fall through to HTML/Markdown conversion.
      }
    }
    if (/<[a-z][\s\S]*>/i.test(trimmed)) {
      return textToArticleContent(stripBasicHtmlToMarkdown(trimmed));
    }
    return textToArticleContent(trimmed);
  }

  return { type: 'doc', content: [{ type: 'paragraph' }] };
}

function marksToYTextAttributes(
  marks: ArticleContentNode['marks'],
): Record<string, Record<string, unknown>> | undefined {
  if (!Array.isArray(marks) || marks.length === 0) return undefined;
  const attrs: Record<string, Record<string, unknown>> = {};
  for (const mark of marks) {
    if (!mark || typeof mark.type !== 'string' || !mark.type || mark.type === 'ychange') continue;
    attrs[mark.type] = isRecord(mark.attrs) ? { ...mark.attrs } : {};
  }
  return Object.keys(attrs).length > 0 ? attrs : undefined;
}

function jsonChildrenToYXmlNodes(children: readonly ArticleContentNode[]): Array<Y.XmlElement | Y.XmlText> {
  const result: Array<Y.XmlElement | Y.XmlText> = [];
  let i = 0;

  while (i < children.length) {
    const node = children[i];
    if (!node || typeof node.type !== 'string') {
      i += 1;
      continue;
    }

    if (node.type === 'text') {
      const yText = new Y.XmlText();
      const delta: Array<{ insert: string; attributes?: Record<string, Record<string, unknown>> }> = [];
      while (i < children.length && children[i]?.type === 'text') {
        const textNode = children[i];
        const text = typeof textNode.text === 'string' ? textNode.text : '';
        if (text.length > 0) {
          const attributes = marksToYTextAttributes(textNode.marks);
          delta.push(attributes ? { insert: text, attributes } : { insert: text });
        }
        i += 1;
      }
      if (delta.length > 0) {
        yText.applyDelta(delta);
        result.push(yText);
      }
      continue;
    }

    const element = new Y.XmlElement(node.type);
    if (isRecord(node.attrs)) {
      for (const [key, val] of Object.entries(node.attrs)) {
        if (val !== null && val !== undefined && key !== 'ychange') {
          element.setAttribute(key, val as string);
        }
      }
    }
    if (Array.isArray(node.content) && node.content.length > 0) {
      const nested = jsonChildrenToYXmlNodes(node.content);
      if (nested.length > 0) {
        element.insert(0, nested);
      }
    }
    result.push(element);
    i += 1;
  }

  return result;
}

/**
 * Server-side one-shot lazy hydration of a legacy article into a TipTap v3 compatible
 * `Y.Doc` (`Y.XmlFragment('default')` + `Y.Text('title')`). Idempotent: if the fragment
 * already has nodes, never double-inserts content (AC-02).
 */
export function hydrateArticleYDocFromRecord(
  doc: Y.Doc,
  article: {
    articleId: string;
    title?: string;
    content?: unknown;
    html?: string;
    boardId?: string | null;
  },
  origin: unknown = SERVER_MIGRATION_ORIGIN,
): boolean {
  const fragment = doc.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY);
  const titleText = doc.getText(ARTICLE_TITLE_KEY);
  const meta = doc.getMap<unknown>(ARTICLE_META_KEY);

  if (fragment.length > 0 || meta.get('hydrated') === true) {
    return false;
  }

  const normalized = normalizeLegacyArticleJson(
    article.content !== undefined && article.content !== null ? article.content : article.html,
  );
  const yNodes = jsonChildrenToYXmlNodes(normalized.content ?? []);

  doc.transact(() => {
    if (fragment.length === 0 && yNodes.length > 0) {
      fragment.insert(0, yNodes);
    }
    if (titleText.length === 0 && typeof article.title === 'string' && article.title.length > 0) {
      titleText.insert(0, article.title);
    }
    meta.set('articleId', article.articleId);
    if (article.boardId) meta.set('boardId', article.boardId);
    meta.set('hydrated', true);
  }, origin);

  return true;
}

/**
 * Applies an external article update (e.g. REST PUT /articles/:id or MCP upsert_article)
 * onto a live article `Y.Doc` in a single transaction, returning the resulting Yjs binary update.
 */
export function applyArticleContentToYDoc(
  doc: Y.Doc,
  article: {
    articleId: string;
    title?: string;
    content?: unknown;
    html?: string;
    boardId?: string | null;
  },
  origin: unknown = SERVER_SNAPSHOT_SYNC_ORIGIN,
): Uint8Array | null {
  const normalized = normalizeLegacyArticleJson(
    article.content !== undefined && article.content !== null ? article.content : article.html,
  );
  const yNodes = jsonChildrenToYXmlNodes(normalized.content ?? []);

  const updates: Uint8Array[] = [];
  const capture = (u: Uint8Array) => updates.push(u);
  doc.on('update', capture);

  try {
    doc.transact(() => {
      const fragment = doc.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY);
      if (fragment.length > 0) {
        fragment.delete(0, fragment.length);
      }
      if (yNodes.length > 0) {
        fragment.insert(0, yNodes);
      }

      if (typeof article.title === 'string') {
        const titleText = doc.getText(ARTICLE_TITLE_KEY);
        if (titleText.toString() !== article.title) {
          if (titleText.length > 0) {
            titleText.delete(0, titleText.length);
          }
          if (article.title.length > 0) {
            titleText.insert(0, article.title);
          }
        }
      }

      const meta = doc.getMap<unknown>(ARTICLE_META_KEY);
      meta.set('articleId', article.articleId);
      if (article.boardId !== undefined) {
        if (article.boardId) meta.set('boardId', article.boardId);
        else meta.delete('boardId');
      }
      meta.set('hydrated', true);
    }, origin);
  } finally {
    doc.off('update', capture);
  }

  if (updates.length === 0) return null;
  return updates.length === 1 ? updates[0] : Y.mergeUpdates(updates);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function extractPlainTextFromProseMirrorNode(node: unknown): string {
  if (!isRecord(node)) return '';
  if (node.type === 'text' && typeof node.text === 'string') {
    return node.text;
  }
  if (node.type === 'hardBreak') return ' ';
  const children = Array.isArray(node.content) ? node.content : [];
  const parts = children.map(extractPlainTextFromProseMirrorNode).filter(Boolean);
  return parts.join(node.type === 'doc' ? ' ' : '');
}

function renderProseMirrorNodeToHtml(node: unknown): string {
  if (!isRecord(node)) return '';
  const type = typeof node.type === 'string' ? node.type : '';
  const attrs = isRecord(node.attrs) ? node.attrs : {};
  const children = Array.isArray(node.content) ? node.content : [];
  const innerHtml = children.map(renderProseMirrorNodeToHtml).join('');

  if (type === 'text') {
    let out = escapeHtml(typeof node.text === 'string' ? node.text : '');
    const marks = Array.isArray(node.marks) ? node.marks : [];
    for (const mark of marks) {
      if (!isRecord(mark) || typeof mark.type !== 'string') continue;
      const mAttrs = isRecord(mark.attrs) ? mark.attrs : {};
      if (mark.type === 'bold') out = `<strong>${out}</strong>`;
      else if (mark.type === 'italic') out = `<em>${out}</em>`;
      else if (mark.type === 'strike') out = `<s>${out}</s>`;
      else if (mark.type === 'underline') out = `<u>${out}</u>`;
      else if (mark.type === 'code') out = `<code>${out}</code>`;
      else if (mark.type === 'highlight') out = `<mark>${out}</mark>`;
      else if (mark.type === 'link' && typeof mAttrs.href === 'string') {
        out = `<a href="${escapeHtml(mAttrs.href)}">${out}</a>`;
      }
    }
    return out;
  }

  switch (type) {
    case 'doc':
      return innerHtml;
    case 'paragraph':
      return `<p>${innerHtml}</p>`;
    case 'heading': {
      const level = typeof attrs.level === 'number' && attrs.level >= 1 && attrs.level <= 6 ? attrs.level : 2;
      return `<h${level}>${innerHtml}</h${level}>`;
    }
    case 'bulletList':
      return `<ul>${innerHtml}</ul>`;
    case 'orderedList':
      return `<ol>${innerHtml}</ol>`;
    case 'listItem':
      return `<li>${innerHtml}</li>`;
    case 'blockquote':
      return `<blockquote>${innerHtml}</blockquote>`;
    case 'codeBlock':
      return `<pre><code>${innerHtml}</code></pre>`;
    case 'horizontalRule':
      return '<hr />';
    case 'hardBreak':
      return '<br />';
    case 'table':
      return `<table><tbody>${innerHtml}</tbody></table>`;
    case 'tableRow':
      return `<tr>${innerHtml}</tr>`;
    case 'tableHeader':
      return `<th>${innerHtml}</th>`;
    case 'tableCell':
      return `<td>${innerHtml}</td>`;
    case 'image': {
      const src = typeof attrs.src === 'string' ? escapeHtml(attrs.src) : '';
      const alt = typeof attrs.alt === 'string' ? escapeHtml(attrs.alt) : '';
      return src ? `<img src="${src}" alt="${alt}" />` : '';
    }
    case 'callout':
      return `<aside data-callout="">${innerHtml}</aside>`;
    case 'taskList':
      return `<ul data-task-list="">${innerHtml}</ul>`;
    case 'taskItem':
      return `<li data-task-item="" data-checked="${String(Boolean(attrs.checked))}">${innerHtml}</li>`;
    case 'toggleBlock': {
      const summary = typeof attrs.summary === 'string' && attrs.summary.trim() ? escapeHtml(attrs.summary) : 'Details';
      return `<details class="article-toggle"><summary>${summary}</summary><div>${innerHtml}</div></details>`;
    }
    case 'columns':
      return `<div data-columns="">${innerHtml}</div>`;
    case 'column':
      return `<div data-column="">${innerHtml}</div>`;
    case 'resourceEmbed': {
      const ref = parseReference(attrs);
      return ref ? `<section data-resource-embed=""><strong>${escapeHtml(ref.title)}</strong></section>` : '';
    }
    case 'boardEmbed': {
      const name = typeof attrs.name === 'string' && attrs.name ? escapeHtml(attrs.name) : 'Untitled board';
      return `<section data-board-embed=""><strong>${name}</strong></section>`;
    }
    default:
      return innerHtml;
  }
}

export type ExportedArticleProjection = {
  title: string;
  excerpt: string;
  content: { type: 'doc'; content: unknown[] };
  html: string;
};

/**
 * Projects a TipTap v3 article `Y.Doc` back to legacy `articles` columns
 * (`title`, `excerpt`, ProseMirror JSON `content`, and rendered `html`).
 */
export function exportArticleFromYDoc(
  doc: Y.Doc,
  fallback: { title?: string } = {},
): ExportedArticleProjection {
  const fragment = doc.getXmlFragment(ARTICLE_XML_FRAGMENT_KEY);
  const rawJson =
    fragment.length > 0
      ? yXmlFragmentToProsemirrorJSON(fragment)
      : { type: 'doc', content: [{ type: 'paragraph' }] };

  const normalizedContent = {
    type: 'doc' as const,
    content: Array.isArray(rawJson.content) && rawJson.content.length > 0 ? rawJson.content : [{ type: 'paragraph' }],
  };

  const titleFromDoc = doc.getText(ARTICLE_TITLE_KEY).toString().trim();
  const title = titleFromDoc || fallback.title || 'Untitled article';
  const plainText = extractPlainTextFromProseMirrorNode(normalizedContent);
  const excerpt = makeExcerpt(plainText);
  const html = renderProseMirrorNodeToHtml(normalizedContent);

  return {
    title,
    excerpt,
    content: normalizedContent,
    html,
  };
}

// ── Persistence Repository Types & Implementations ──

export type YjsDocType = 'board' | 'article';

export type StoredYjsDocRow = {
  boardOwnerId: string;
  docType: YjsDocType;
  docId: string;
  stateData: Uint8Array;
  stateVector: Uint8Array;
  compactedSeq: number;
  schemaVersion: number;
  updatedAt: Date;
};

export type StoredYjsUpdateRow = {
  updateId: string;
  boardOwnerId: string;
  docType: YjsDocType;
  docId: string;
  seq: number;
  updateData: Uint8Array;
  actorUserId: string;
  createdAt: Date;
};

export type LegacyBoardRow = {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  name: string;
  revision: number;
  snapshot: unknown;
  updatedAt: Date;
};

export type LegacyArticleRow = {
  userId: string;
  workspaceId: string;
  projectId: string;
  articleId: string;
  title: string;
  excerpt: string;
  content: unknown;
  html: string;
  revision: number;
  boardId: string | null;
  updatedAt: Date;
};

export interface YjsPersistenceRepository {
  loadDocState(boardOwnerId: string, docType: YjsDocType, docId: string): Promise<StoredYjsDocRow | null>;
  listUpdatesAfterSeq(
    boardOwnerId: string,
    docType: YjsDocType,
    docId: string,
    afterSeq: number,
  ): Promise<StoredYjsUpdateRow[]>;
  insertInitialDocState(row: Omit<StoredYjsDocRow, 'updatedAt'> & { updatedAt?: Date }): Promise<boolean>;
  appendUpdate(row: Omit<StoredYjsUpdateRow, 'createdAt'> & { createdAt?: Date }): Promise<void>;
  compactDocState(params: {
    boardOwnerId: string;
    docType: YjsDocType;
    docId: string;
    stateData: Uint8Array;
    stateVector: Uint8Array;
    compactedSeq: number;
    updatedAt: Date;
  }): Promise<number>;

  loadLegacyBoard(boardOwnerId: string, boardId: string): Promise<LegacyBoardRow | null>;
  projectBoardSnapshot(params: {
    boardOwnerId: string;
    boardId: string;
    name: string;
    snapshot: unknown;
    updatedAt: Date;
  }): Promise<{ revision: number } | null>;
  recordBoardCheckpoint?(params: {
    boardOwnerId: string;
    boardId: string;
    revision: number;
    snapshot: unknown;
    now: Date;
  }): Promise<void>;

  loadLegacyArticle(boardOwnerId: string, articleId: string): Promise<LegacyArticleRow | null>;
  projectArticleContent(params: {
    boardOwnerId: string;
    articleId: string;
    title: string;
    excerpt: string;
    content: unknown;
    html: string;
    boardId?: string | null;
    workspaceId?: string;
    projectId?: string;
    updatedAt: Date;
  }): Promise<{ revision: number } | null>;
}

function toUint8Array(buf: Buffer | Uint8Array): Uint8Array {
  return buf instanceof Uint8Array ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf);
}

function createUpdateId(): string {
  return `upd_${randomUUID().replace(/-/g, '')}`;
}

export function createDrizzleYjsPersistenceRepository(
  database: typeof db = db,
): YjsPersistenceRepository {
  const runSystem = <T>(fn: (tx: typeof db) => Promise<T>): Promise<T> =>
    withSystemRlsContext((tx) => fn(tx as unknown as typeof db), database as never);

  return {
    async loadDocState(boardOwnerId, docType, docId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boardYjsDocs)
          .where(
            and(
              eq(boardYjsDocs.boardOwnerId, boardOwnerId),
              eq(boardYjsDocs.docType, docType),
              eq(boardYjsDocs.docId, docId),
            ),
          )
          .limit(1);
        if (!row) return null;
        return {
          boardOwnerId: row.boardOwnerId,
          docType: row.docType as YjsDocType,
          docId: row.docId,
          stateData: toUint8Array(row.stateData),
          stateVector: toUint8Array(row.stateVector),
          compactedSeq: row.compactedSeq,
          schemaVersion: row.schemaVersion,
          updatedAt: row.updatedAt,
        };
      });
    },

    async listUpdatesAfterSeq(boardOwnerId, docType, docId, afterSeq) {
      return runSystem(async (tx) => {
        const rows = await tx
          .select()
          .from(boardYjsUpdates)
          .where(
            and(
              eq(boardYjsUpdates.boardOwnerId, boardOwnerId),
              eq(boardYjsUpdates.docType, docType),
              eq(boardYjsUpdates.docId, docId),
              gt(boardYjsUpdates.seq, afterSeq),
            ),
          )
          .orderBy(asc(boardYjsUpdates.seq));

        return rows.map((row) => ({
          updateId: row.updateId,
          boardOwnerId: row.boardOwnerId,
          docType: row.docType as YjsDocType,
          docId: row.docId,
          seq: row.seq,
          updateData: toUint8Array(row.updateData),
          actorUserId: row.actorUserId,
          createdAt: row.createdAt,
        }));
      });
    },

    async insertInitialDocState(row) {
      return runSystem(async (tx) => {
        const [inserted] = await tx
          .insert(boardYjsDocs)
          .values({
            boardOwnerId: row.boardOwnerId,
            docType: row.docType,
            docId: row.docId,
            stateData: Buffer.from(row.stateData),
            stateVector: Buffer.from(row.stateVector),
            compactedSeq: row.compactedSeq,
            schemaVersion: row.schemaVersion,
            updatedAt: row.updatedAt ?? new Date(),
          })
          .onConflictDoNothing()
          .returning({ docId: boardYjsDocs.docId });
        return Boolean(inserted);
      });
    },

    async appendUpdate(row) {
      await runSystem(async (tx) => {
        await tx.insert(boardYjsUpdates).values({
          updateId: row.updateId,
          boardOwnerId: row.boardOwnerId,
          docType: row.docType,
          docId: row.docId,
          seq: row.seq,
          updateData: Buffer.from(row.updateData),
          actorUserId: row.actorUserId,
          createdAt: row.createdAt ?? new Date(),
        });
      });
    },

    async compactDocState(params) {
      return runSystem(async (tx) => {
        await tx
          .insert(boardYjsDocs)
          .values({
            boardOwnerId: params.boardOwnerId,
            docType: params.docType,
            docId: params.docId,
            stateData: Buffer.from(params.stateData),
            stateVector: Buffer.from(params.stateVector),
            compactedSeq: params.compactedSeq,
            schemaVersion: 1,
            updatedAt: params.updatedAt,
          })
          .onConflictDoUpdate({
            target: [boardYjsDocs.boardOwnerId, boardYjsDocs.docType, boardYjsDocs.docId],
            set: {
              stateData: Buffer.from(params.stateData),
              stateVector: Buffer.from(params.stateVector),
              compactedSeq: params.compactedSeq,
              updatedAt: params.updatedAt,
            },
          });

        const deleted = await tx
          .delete(boardYjsUpdates)
          .where(
            and(
              eq(boardYjsUpdates.boardOwnerId, params.boardOwnerId),
              eq(boardYjsUpdates.docType, params.docType),
              eq(boardYjsUpdates.docId, params.docId),
              lte(boardYjsUpdates.seq, params.compactedSeq),
            ),
          )
          .returning({ updateId: boardYjsUpdates.updateId });

        return deleted.length;
      });
    },

    async loadLegacyBoard(boardOwnerId, boardId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select({
            userId: boards.userId,
            workspaceId: boards.workspaceId,
            projectId: boards.projectId,
            boardId: boards.boardId,
            name: boards.name,
            revision: boards.revision,
            snapshot: boards.snapshot,
            updatedAt: boards.updatedAt,
          })
          .from(boards)
          .where(and(eq(boards.userId, boardOwnerId), eq(boards.boardId, boardId)))
          .limit(1);
        return row ?? null;
      });
    },

    async projectBoardSnapshot(params) {
      return runSystem(async (tx) => {
        const [updated] = await tx
          .update(boards)
          .set({
            name: params.name,
            snapshot: params.snapshot,
            revision: sql`${boards.revision} + 1`,
            updatedAt: params.updatedAt,
          })
          .where(and(eq(boards.userId, params.boardOwnerId), eq(boards.boardId, params.boardId)))
          .returning({ revision: boards.revision });
        return updated ?? null;
      });
    },

    async recordBoardCheckpoint(params) {
      await runSystem(async (tx) => {
        await recordBoardVersionForDatabase(tx, {
          userId: params.boardOwnerId,
          boardId: params.boardId,
          revision: params.revision,
          snapshot: params.snapshot,
          now: params.now,
        });
      });
    },

    async loadLegacyArticle(boardOwnerId, articleId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select({
            userId: articles.userId,
            workspaceId: articles.workspaceId,
            projectId: articles.projectId,
            articleId: articles.articleId,
            title: articles.title,
            excerpt: articles.excerpt,
            content: articles.content,
            html: articles.html,
            revision: articles.revision,
            boardId: articles.boardId,
            updatedAt: articles.updatedAt,
          })
          .from(articles)
          .where(and(eq(articles.userId, boardOwnerId), eq(articles.articleId, articleId)))
          .limit(1);
        return row ?? null;
      });
    },

    async projectArticleContent(params) {
      return runSystem(async (tx) => {
        const workspaceId = params.workspaceId ?? 'default';
        const projectId = params.projectId ?? 'default';
        const [upserted] = await tx
          .insert(articles)
          .values({
            userId: params.boardOwnerId,
            workspaceId,
            projectId,
            articleId: params.articleId,
            title: params.title,
            excerpt: params.excerpt,
            content: params.content,
            html: params.html,
            boardId: params.boardId ?? null,
            revision: 1,
            updatedAt: params.updatedAt,
          })
          .onConflictDoUpdate({
            target: [articles.userId, articles.articleId],
            set: {
              title: params.title,
              excerpt: params.excerpt,
              content: params.content,
              html: params.html,
              revision: sql`${articles.revision} + 1`,
              updatedAt: params.updatedAt,
            },
          })
          .returning({ revision: articles.revision });
        return upserted ?? null;
      });
    },
  };
}

// ── In-Memory Persistence Repository (for fast deterministic integration tests) ──

export type InMemoryYjsPersistenceSeed = {
  docs?: StoredYjsDocRow[];
  updates?: StoredYjsUpdateRow[];
  boards?: LegacyBoardRow[];
  articles?: LegacyArticleRow[];
};

export function createInMemoryYjsPersistenceRepository(seed: InMemoryYjsPersistenceSeed = {}) {
  const docKeyOf = (ownerId: string, docType: YjsDocType, docId: string) =>
    `${ownerId}:${docType}:${docId}`;

  const docsMap = new Map<string, StoredYjsDocRow>(
    (seed.docs ?? []).map((d) => [docKeyOf(d.boardOwnerId, d.docType, d.docId), { ...d }]),
  );
  const updatesList: StoredYjsUpdateRow[] = (seed.updates ?? []).map((u) => ({ ...u }));
  const boardsMap = new Map<string, LegacyBoardRow>(
    (seed.boards ?? []).map((b) => [`${b.userId}:${b.boardId}`, { ...b }]),
  );
  const articlesMap = new Map<string, LegacyArticleRow>(
    (seed.articles ?? []).map((a) => [`${a.userId}:${a.articleId}`, { ...a }]),
  );

  let compactionCount = 0;
  let initialInsertCount = 0;

  const repo: YjsPersistenceRepository & {
    upsertBoard(board: LegacyBoardRow): void;
    getBoard(ownerId: string, boardId: string): LegacyBoardRow | null;
    upsertArticle(article: LegacyArticleRow): void;
    getArticle(ownerId: string, articleId: string): LegacyArticleRow | null;
    getDocRow(ownerId: string, docType: YjsDocType, docId: string): StoredYjsDocRow | null;
    getUpdatesForDoc(ownerId: string, docType: YjsDocType, docId: string): StoredYjsUpdateRow[];
    getCompactionCount(): number;
    getInitialInsertCount(): number;
  } = {
    upsertBoard(board) {
      boardsMap.set(`${board.userId}:${board.boardId}`, { ...board });
    },
    getBoard(ownerId, boardId) {
      const found = boardsMap.get(`${ownerId}:${boardId}`);
      return found ? { ...found } : null;
    },
    upsertArticle(article) {
      articlesMap.set(`${article.userId}:${article.articleId}`, { ...article });
    },
    getArticle(ownerId, articleId) {
      const found = articlesMap.get(`${ownerId}:${articleId}`);
      return found ? { ...found } : null;
    },
    getDocRow(ownerId, docType, docId) {
      const found = docsMap.get(docKeyOf(ownerId, docType, docId));
      return found ? { ...found } : null;
    },
    getUpdatesForDoc(ownerId, docType, docId) {
      return updatesList
        .filter((u) => u.boardOwnerId === ownerId && u.docType === docType && u.docId === docId)
        .sort((a, b) => a.seq - b.seq)
        .map((u) => ({ ...u }));
    },
    getCompactionCount() {
      return compactionCount;
    },
    getInitialInsertCount() {
      return initialInsertCount;
    },

    async loadDocState(boardOwnerId, docType, docId) {
      const found = docsMap.get(docKeyOf(boardOwnerId, docType, docId));
      return found ? { ...found, stateData: new Uint8Array(found.stateData), stateVector: new Uint8Array(found.stateVector) } : null;
    },

    async listUpdatesAfterSeq(boardOwnerId, docType, docId, afterSeq) {
      return updatesList
        .filter(
          (u) =>
            u.boardOwnerId === boardOwnerId &&
            u.docType === docType &&
            u.docId === docId &&
            u.seq > afterSeq,
        )
        .sort((a, b) => a.seq - b.seq)
        .map((u) => ({ ...u, updateData: new Uint8Array(u.updateData) }));
    },

    async insertInitialDocState(row) {
      const key = docKeyOf(row.boardOwnerId, row.docType, row.docId);
      if (docsMap.has(key)) return false;
      initialInsertCount += 1;
      docsMap.set(key, {
        ...row,
        stateData: new Uint8Array(row.stateData),
        stateVector: new Uint8Array(row.stateVector),
        updatedAt: row.updatedAt ?? new Date(),
      });
      return true;
    },

    async appendUpdate(row) {
      updatesList.push({
        ...row,
        updateData: new Uint8Array(row.updateData),
        createdAt: row.createdAt ?? new Date(),
      });
    },

    async compactDocState(params) {
      compactionCount += 1;
      const key = docKeyOf(params.boardOwnerId, params.docType, params.docId);
      docsMap.set(key, {
        boardOwnerId: params.boardOwnerId,
        docType: params.docType,
        docId: params.docId,
        stateData: new Uint8Array(params.stateData),
        stateVector: new Uint8Array(params.stateVector),
        compactedSeq: params.compactedSeq,
        schemaVersion: 1,
        updatedAt: params.updatedAt,
      });

      let deleted = 0;
      for (let i = updatesList.length - 1; i >= 0; i -= 1) {
        const u = updatesList[i];
        if (
          u.boardOwnerId === params.boardOwnerId &&
          u.docType === params.docType &&
          u.docId === params.docId &&
          u.seq <= params.compactedSeq
        ) {
          updatesList.splice(i, 1);
          deleted += 1;
        }
      }
      return deleted;
    },

    async loadLegacyBoard(boardOwnerId, boardId) {
      const found = boardsMap.get(`${boardOwnerId}:${boardId}`);
      return found ? { ...found } : null;
    },

    async projectBoardSnapshot(params) {
      const key = `${params.boardOwnerId}:${params.boardId}`;
      const existing = boardsMap.get(key);
      if (!existing) return null;
      const nextRev = existing.revision + 1;
      boardsMap.set(key, {
        ...existing,
        name: params.name,
        snapshot: params.snapshot,
        revision: nextRev,
        updatedAt: params.updatedAt,
      });
      return { revision: nextRev };
    },

    async loadLegacyArticle(boardOwnerId, articleId) {
      const found = articlesMap.get(`${boardOwnerId}:${articleId}`);
      return found ? { ...found } : null;
    },

    async projectArticleContent(params) {
      const key = `${params.boardOwnerId}:${params.articleId}`;
      const existing = articlesMap.get(key);
      if (!existing) {
        articlesMap.set(key, {
          userId: params.boardOwnerId,
          workspaceId: params.workspaceId ?? 'default',
          projectId: params.projectId ?? 'default',
          articleId: params.articleId,
          title: params.title,
          excerpt: params.excerpt,
          content: params.content,
          html: params.html,
          revision: 1,
          boardId: params.boardId ?? null,
          updatedAt: params.updatedAt,
        });
        return { revision: 1 };
      }
      const nextRev = existing.revision + 1;
      articlesMap.set(key, {
        ...existing,
        title: params.title,
        excerpt: params.excerpt,
        content: params.content,
        html: params.html,
        revision: nextRev,
        updatedAt: params.updatedAt,
      });
      return { revision: nextRev };
    },
  };

  return repo;
}

// ── Yjs Persistence Service (Lazy Migration + Batched Updates + Debounced Projection + Compaction) ──

export type YjsPersistenceServiceOptions = {
  repo?: YjsPersistenceRepository;
  /** Debounce window for batching incremental Yjs updates into `board_yjs_updates` (default: 1500ms). */
  updateFlushDebounceMs?: number;
  /** Max wait before flushing buffered updates under continuous editing (default: 10000ms). */
  updateFlushMaxWaitMs?: number;
  /** Debounce window for projecting `Y.Doc` back to legacy `boards.snapshot` / `articles.content` (default: 3000ms). */
  projectionDebounceMs?: number;
  /** Auto-compact `board_yjs_updates` into `board_yjs_docs` once uncompacted update count reaches this threshold (default: 100). */
  compactionUpdateThreshold?: number;
  /** Base backoff delay in ms when retrying transient DB failures (default: 1000ms). */
  retryBaseDelayMs?: number;
  /** Maximum automatic retry attempts after a transient DB error (default: 5). */
  maxRetries?: number;
  /** Optional callback invoked when a board projection finishes (for broadcasting updated revision). */
  onBoardProjected?: (info: {
    boardOwnerId: string;
    boardId: string;
    revision: number;
    updatedAt: Date;
  }) => void;
  /** Optional callback invoked when an article projection finishes (for updating canvas article cards & pushing control frames). */
  onArticleProjected?: (info: {
    boardOwnerId: string;
    articleId: string;
    title: string;
    excerpt: string;
  }) => void;
  now?: () => Date;
};

type TrackedDocState = {
  key: string;
  boardOwnerId: string;
  docType: YjsDocType;
  docId: string;
  doc: Y.Doc;
  lastSeq: number;
  compactedSeq: number;
  uncompactedCount: number;
  pendingUpdates: Uint8Array[];
  // Coalesce acknowledgements per connection, independently for each tracked document.
  pendingReceipts: Map<string, () => void>;
  lastActorUserId: string;
  dirtyProjection: boolean;
  projectionGeneration: number;
  updateFlushTimer: ReturnType<typeof setTimeout> | null;
  updateRetryTimer: ReturnType<typeof setTimeout> | null;
  updateRetryCount: number;
  firstPendingAt: number | null;
  projectionTimer: ReturnType<typeof setTimeout> | null;
  projectionRetryTimer: ReturnType<typeof setTimeout> | null;
  projectionRetryCount: number;
  legacyMeta: {
    workspaceId?: string;
    projectId?: string;
    boardId?: string | null;
    name?: string;
    viewport?: { scale: number; position: { x: number; y: number } };
    articleTitle?: string;
  };
};

export type LoadedYjsDocResult = {
  doc: Y.Doc;
  migrated: boolean;
  lastSeq: number;
  compactedSeq: number;
  revision?: number;
  workspaceId?: string;
  projectId?: string;
};

export class YjsPersistenceService {
  readonly repo: YjsPersistenceRepository;

  private readonly updateFlushDebounceMs: number;
  private readonly updateFlushMaxWaitMs: number;
  private readonly projectionDebounceMs: number;
  private readonly compactionUpdateThreshold: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetries: number;
  private readonly onBoardProjected?: YjsPersistenceServiceOptions['onBoardProjected'];
  private readonly onArticleProjected?: YjsPersistenceServiceOptions['onArticleProjected'];
  private readonly getNow: () => Date;

  private readonly docLocks = new Map<string, Promise<unknown>>();
  private readonly trackedDocs = new Map<string, TrackedDocState>();

  constructor(options: YjsPersistenceServiceOptions = {}) {
    this.repo = options.repo ?? createDrizzleYjsPersistenceRepository();
    this.updateFlushDebounceMs = Math.max(0, options.updateFlushDebounceMs ?? 1_500);
    this.updateFlushMaxWaitMs = Math.max(this.updateFlushDebounceMs, options.updateFlushMaxWaitMs ?? 10_000);
    this.projectionDebounceMs = Math.max(0, options.projectionDebounceMs ?? 3_000);
    this.compactionUpdateThreshold = Math.max(1, options.compactionUpdateThreshold ?? 100);
    this.retryBaseDelayMs = Math.max(1, options.retryBaseDelayMs ?? 1_000);
    this.maxRetries = Math.max(0, options.maxRetries ?? 5);
    this.onBoardProjected = options.onBoardProjected;
    this.onArticleProjected = options.onArticleProjected;
    this.getNow = options.now ?? (() => new Date());
  }

  private docKey(boardOwnerId: string, docType: YjsDocType, docId: string): string {
    return `${boardOwnerId}:${docType}:${docId}`;
  }

  /**
   * Per-document async mutex serializing lazy migration, flush, and compaction so
   * concurrent tabs opening the same legacy board/article can never duplicate hydration.
   */
  withDocLock<T>(boardOwnerId: string, docType: YjsDocType, docId: string, fn: () => Promise<T>): Promise<T> {
    const key = this.docKey(boardOwnerId, docType, docId);
    const prev = this.docLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.docLocks.set(key, tail);
    const cleanup = () => {
      if (this.docLocks.get(key) === tail) {
        this.docLocks.delete(key);
      }
    };
    tail.then(cleanup, cleanup);
    return next;
  }

  /**
   * Loads a board `Y.Doc` from `board_yjs_docs` + `board_yjs_updates`, or performs a
   * one-shot lazy migration from legacy `boards.snapshot` JSONB (AC-07).
   */
  async loadOrMigrateBoardDoc(boardOwnerId: string, boardId: string): Promise<LoadedYjsDocResult> {
    return this.withDocLock(boardOwnerId, 'board', boardId, async () => {
      const key = this.docKey(boardOwnerId, 'board', boardId);
      const existingTracked = this.trackedDocs.get(key);
      if (existingTracked) {
        return {
          doc: existingTracked.doc,
          migrated: false,
          lastSeq: existingTracked.lastSeq,
          compactedSeq: existingTracked.compactedSeq,
          workspaceId: existingTracked.legacyMeta.workspaceId,
          projectId: existingTracked.legacyMeta.projectId,
        };
      }

      const doc = new Y.Doc();
      const legacyBoard = await this.repo.loadLegacyBoard(boardOwnerId, boardId);
      const existingRow = await this.repo.loadDocState(boardOwnerId, 'board', boardId);

      let migrated = false;
      let compactedSeq = 0;
      let lastSeq = 0;
      let uncompactedCount = 0;

      if (existingRow) {
        if (existingRow.stateData.byteLength > 0) {
          Y.applyUpdate(doc, existingRow.stateData, SERVER_MIGRATION_ORIGIN);
        }
        compactedSeq = existingRow.compactedSeq;
        lastSeq = compactedSeq;
        const deltas = await this.repo.listUpdatesAfterSeq(boardOwnerId, 'board', boardId, compactedSeq);
        for (const delta of deltas) {
          if (delta.updateData.byteLength > 0) {
            Y.applyUpdate(doc, delta.updateData, SERVER_MIGRATION_ORIGIN);
          }
          if (delta.seq > lastSeq) lastSeq = delta.seq;
        }
        uncompactedCount = deltas.length;
      } else {
        hydrateBoardYDocFromSnapshot(doc, legacyBoard?.snapshot ?? null, {
          boardId,
          workspaceId: legacyBoard?.workspaceId,
          projectId: legacyBoard?.projectId,
          name: legacyBoard?.name ?? '',
          origin: SERVER_MIGRATION_ORIGIN,
        });

        const stateData = Y.encodeStateAsUpdate(doc);
        const stateVector = Y.encodeStateVector(doc);
        const inserted = await this.repo.insertInitialDocState({
          boardOwnerId,
          docType: 'board',
          docId: boardId,
          stateData,
          stateVector,
          compactedSeq: 0,
          schemaVersion: 1,
          updatedAt: this.getNow(),
        });

        if (inserted) {
          migrated = true;
        } else {
          // Concurrent process migrated first; reload authoritative persisted state.
          const concurrentRow = await this.repo.loadDocState(boardOwnerId, 'board', boardId);
          if (concurrentRow) {
            const freshDoc = new Y.Doc();
            if (concurrentRow.stateData.byteLength > 0) {
              Y.applyUpdate(freshDoc, concurrentRow.stateData, SERVER_MIGRATION_ORIGIN);
            }
            compactedSeq = concurrentRow.compactedSeq;
            lastSeq = compactedSeq;
            const deltas = await this.repo.listUpdatesAfterSeq(boardOwnerId, 'board', boardId, compactedSeq);
            for (const delta of deltas) {
              if (delta.updateData.byteLength > 0) {
                Y.applyUpdate(freshDoc, delta.updateData, SERVER_MIGRATION_ORIGIN);
              }
              if (delta.seq > lastSeq) lastSeq = delta.seq;
            }
            uncompactedCount = deltas.length;
            this.registerTrackedDoc({
              key,
              boardOwnerId,
              docType: 'board',
              docId: boardId,
              doc: freshDoc,
              lastSeq,
              compactedSeq,
              uncompactedCount,
              legacyMeta: {
                workspaceId: legacyBoard?.workspaceId,
                projectId: legacyBoard?.projectId,
                name: legacyBoard?.name,
                viewport: extractSnapshotViewport(legacyBoard?.snapshot),
              },
            });
            return {
              doc: freshDoc,
              migrated: false,
              lastSeq,
              compactedSeq,
              revision: legacyBoard?.revision,
              workspaceId: legacyBoard?.workspaceId,
              projectId: legacyBoard?.projectId,
            };
          }
        }
      }

      this.registerTrackedDoc({
        key,
        boardOwnerId,
        docType: 'board',
        docId: boardId,
        doc,
        lastSeq,
        compactedSeq,
        uncompactedCount,
        legacyMeta: {
          workspaceId: legacyBoard?.workspaceId,
          projectId: legacyBoard?.projectId,
          name: legacyBoard?.name,
          viewport: extractSnapshotViewport(legacyBoard?.snapshot),
        },
      });

      return {
        doc,
        migrated,
        lastSeq,
        compactedSeq,
        revision: legacyBoard?.revision,
        workspaceId: legacyBoard?.workspaceId,
        projectId: legacyBoard?.projectId,
      };
    });
  }

  /**
   * Loads an article `Y.Doc` from `board_yjs_docs` + `board_yjs_updates`, or performs a
   * single-shot server-side lazy migration from `articles.content` (AC-02).
   */
  async loadOrMigrateArticleDoc(
    boardOwnerId: string,
    articleId: string,
    defaults: { boardId?: string | null; workspaceId?: string; projectId?: string; title?: string } = {},
  ): Promise<LoadedYjsDocResult> {
    return this.withDocLock(boardOwnerId, 'article', articleId, async () => {
      const key = this.docKey(boardOwnerId, 'article', articleId);
      const existingTracked = this.trackedDocs.get(key);
      if (existingTracked) {
        if (!existingTracked.legacyMeta.boardId && defaults.boardId) {
          existingTracked.legacyMeta.boardId = defaults.boardId;
        }
        return {
          doc: existingTracked.doc,
          migrated: false,
          lastSeq: existingTracked.lastSeq,
          compactedSeq: existingTracked.compactedSeq,
        };
      }

      const doc = new Y.Doc();
      const legacyArticle = await this.repo.loadLegacyArticle(boardOwnerId, articleId);
      const existingRow = await this.repo.loadDocState(boardOwnerId, 'article', articleId);

      const resolvedBoardId = legacyArticle?.boardId ?? defaults.boardId ?? null;
      const resolvedWorkspaceId = legacyArticle?.workspaceId ?? defaults.workspaceId ?? 'default';
      const resolvedProjectId = legacyArticle?.projectId ?? defaults.projectId ?? 'default';

      let migrated = false;
      let compactedSeq = 0;
      let lastSeq = 0;
      let uncompactedCount = 0;

      if (existingRow) {
        if (existingRow.stateData.byteLength > 0) {
          Y.applyUpdate(doc, existingRow.stateData, SERVER_MIGRATION_ORIGIN);
        }
        compactedSeq = existingRow.compactedSeq;
        lastSeq = compactedSeq;
        const deltas = await this.repo.listUpdatesAfterSeq(boardOwnerId, 'article', articleId, compactedSeq);
        for (const delta of deltas) {
          if (delta.updateData.byteLength > 0) {
            Y.applyUpdate(doc, delta.updateData, SERVER_MIGRATION_ORIGIN);
          }
          if (delta.seq > lastSeq) lastSeq = delta.seq;
        }
        uncompactedCount = deltas.length;
      } else {
        hydrateArticleYDocFromRecord(
          doc,
          {
            articleId,
            title: legacyArticle?.title ?? defaults.title ?? '',
            content: legacyArticle?.content,
            html: legacyArticle?.html,
            boardId: resolvedBoardId,
          },
          SERVER_MIGRATION_ORIGIN,
        );

        const stateData = Y.encodeStateAsUpdate(doc);
        const stateVector = Y.encodeStateVector(doc);
        const inserted = await this.repo.insertInitialDocState({
          boardOwnerId,
          docType: 'article',
          docId: articleId,
          stateData,
          stateVector,
          compactedSeq: 0,
          schemaVersion: 1,
          updatedAt: this.getNow(),
        });

        if (inserted) {
          migrated = true;
        } else {
          const concurrentRow = await this.repo.loadDocState(boardOwnerId, 'article', articleId);
          if (concurrentRow) {
            const freshDoc = new Y.Doc();
            if (concurrentRow.stateData.byteLength > 0) {
              Y.applyUpdate(freshDoc, concurrentRow.stateData, SERVER_MIGRATION_ORIGIN);
            }
            compactedSeq = concurrentRow.compactedSeq;
            lastSeq = compactedSeq;
            const deltas = await this.repo.listUpdatesAfterSeq(boardOwnerId, 'article', articleId, compactedSeq);
            for (const delta of deltas) {
              if (delta.updateData.byteLength > 0) {
                Y.applyUpdate(freshDoc, delta.updateData, SERVER_MIGRATION_ORIGIN);
              }
              if (delta.seq > lastSeq) lastSeq = delta.seq;
            }
            uncompactedCount = deltas.length;
            this.registerTrackedDoc({
              key,
              boardOwnerId,
              docType: 'article',
              docId: articleId,
              doc: freshDoc,
              lastSeq,
              compactedSeq,
              uncompactedCount,
              legacyMeta: {
                articleTitle: legacyArticle?.title ?? defaults.title,
                boardId: resolvedBoardId,
                workspaceId: resolvedWorkspaceId,
                projectId: resolvedProjectId,
              },
            });
            return { doc: freshDoc, migrated: false, lastSeq, compactedSeq };
          }
        }
      }

      this.registerTrackedDoc({
        key,
        boardOwnerId,
        docType: 'article',
        docId: articleId,
        doc,
        lastSeq,
        compactedSeq,
        uncompactedCount,
        legacyMeta: {
          articleTitle: legacyArticle?.title ?? defaults.title,
          boardId: resolvedBoardId,
          workspaceId: resolvedWorkspaceId,
          projectId: resolvedProjectId,
        },
      });

      return { doc, migrated, lastSeq, compactedSeq };
    });
  }

  private registerTrackedDoc(init: {
    key: string;
    boardOwnerId: string;
    docType: YjsDocType;
    docId: string;
    doc: Y.Doc;
    lastSeq: number;
    compactedSeq: number;
    uncompactedCount: number;
    legacyMeta: TrackedDocState['legacyMeta'];
  }): TrackedDocState {
    const state: TrackedDocState = {
      ...init,
      pendingUpdates: [],
      pendingReceipts: new Map(),
      lastActorUserId: 'system',
      dirtyProjection: false,
      projectionGeneration: 0,
      updateFlushTimer: null,
      updateRetryTimer: null,
      updateRetryCount: 0,
      firstPendingAt: null,
      projectionTimer: null,
      projectionRetryTimer: null,
      projectionRetryCount: 0,
    };
    this.trackedDocs.set(init.key, state);
    return state;
  }

  private clearAllTimers(state: TrackedDocState): void {
    if (state.updateFlushTimer !== null) {
      clearTimeout(state.updateFlushTimer);
      state.updateFlushTimer = null;
    }
    if (state.updateRetryTimer !== null) {
      clearTimeout(state.updateRetryTimer);
      state.updateRetryTimer = null;
    }
    if (state.projectionTimer !== null) {
      clearTimeout(state.projectionTimer);
      state.projectionTimer = null;
    }
    if (state.projectionRetryTimer !== null) {
      clearTimeout(state.projectionRetryTimer);
      state.projectionRetryTimer = null;
    }
  }

  private scheduleUpdateRetry(state: TrackedDocState): void {
    if (state.updateRetryTimer !== null) return;
    if (state.updateRetryCount >= this.maxRetries) {
      logger.error(
        { key: state.key, retries: state.updateRetryCount },
        'Exhausted Yjs update persistence retries; pending updates retained for next flush',
      );
      return;
    }
    const delay = Math.min(this.retryBaseDelayMs * 2 ** state.updateRetryCount, 30_000);
    state.updateRetryCount += 1;
    state.updateRetryTimer = setTimeout(() => {
      state.updateRetryTimer = null;
      if (this.trackedDocs.get(state.key) !== state) return;
      void this.flushPendingUpdates(state).catch((err) => {
        logger.error({ err, key: state.key }, 'Retry flush of Yjs updates failed');
      });
    }, delay);
    if (typeof state.updateRetryTimer === 'object' && 'unref' in state.updateRetryTimer) {
      (state.updateRetryTimer as NodeJS.Timeout).unref();
    }
  }

  private scheduleProjectionRetry(state: TrackedDocState): void {
    if (state.projectionRetryTimer !== null) return;
    if (state.projectionRetryCount >= this.maxRetries) {
      logger.error(
        { key: state.key, retries: state.projectionRetryCount },
        'Exhausted Yjs projection retries; dirtyProjection retained for next flush',
      );
      return;
    }
    const delay = Math.min(this.retryBaseDelayMs * 2 ** state.projectionRetryCount, 30_000);
    state.projectionRetryCount += 1;
    state.projectionRetryTimer = setTimeout(() => {
      state.projectionRetryTimer = null;
      if (this.trackedDocs.get(state.key) !== state) return;
      void this.flushProjection(state).catch((err) => {
        logger.error({ err, key: state.key }, 'Retry projection of Yjs doc failed');
      });
    }, delay);
    if (typeof state.projectionRetryTimer === 'object' && 'unref' in state.projectionRetryTimer) {
      (state.projectionRetryTimer as NodeJS.Timeout).unref();
    }
  }

  /**
   * Queues a validated binary Yjs update for batched write to `board_yjs_updates` and
   * schedules a 3-second debounced legacy table projection (`boards.snapshot` / `articles.content`).
   * Pass `skipProjection: true` when synchronizing an authoritative server REST/MCP write that
   * has ALREADY persisted the legacy row (prevents redundant double revision bumps).
   */
  recordUpdate(params: {
    boardOwnerId: string;
    docType: YjsDocType;
    docId: string;
    doc: Y.Doc;
    update: Uint8Array;
    actorUserId: string;
    skipProjection?: boolean;
    receipt?: { connectionId: string; confirm: () => void };
    metaPatch?: Partial<TrackedDocState['legacyMeta']>;
  }): void {
    if (params.update.byteLength === 0) return;

    const key = this.docKey(params.boardOwnerId, params.docType, params.docId);
    let state = this.trackedDocs.get(key);
    if (!state) {
      state = this.registerTrackedDoc({
        key,
        boardOwnerId: params.boardOwnerId,
        docType: params.docType,
        docId: params.docId,
        doc: params.doc,
        lastSeq: 0,
        compactedSeq: 0,
        uncompactedCount: 0,
        legacyMeta: {},
      });
    }

    state.doc = params.doc;
    if (params.metaPatch) {
      state.legacyMeta = { ...state.legacyMeta, ...params.metaPatch };
    }
    state.pendingUpdates.push(new Uint8Array(params.update));
    if (params.receipt) {
      state.pendingReceipts.set(params.receipt.connectionId, params.receipt.confirm);
    }
    state.lastActorUserId = params.actorUserId;

    const nowMs = this.getNow().getTime();
    if (state.firstPendingAt === null) {
      state.firstPendingAt = nowMs;
    }

    // Schedule incremental update flush (respecting max wait cap).
    if (state.updateFlushTimer !== null) {
      clearTimeout(state.updateFlushTimer);
      state.updateFlushTimer = null;
    }
    const elapsed = nowMs - state.firstPendingAt;
    const remainingMax = Math.max(0, this.updateFlushMaxWaitMs - elapsed);
    const delay = Math.min(this.updateFlushDebounceMs, remainingMax);

    if (delay === 0) {
      void this.flushPendingUpdates(state).catch((err) => {
        logger.error({ err, key }, 'Failed to flush Yjs updates');
      });
    } else {
      state.updateFlushTimer = setTimeout(() => {
        state!.updateFlushTimer = null;
        void this.flushPendingUpdates(state!).catch((err) => {
          logger.error({ err, key }, 'Failed to flush debounced Yjs updates');
        });
      }, delay);
    }

    if (params.skipProjection) {
      // Authoritative REST/MCP save already wrote the legacy table and bumped revision.
      if (state.projectionTimer !== null) {
        clearTimeout(state.projectionTimer);
        state.projectionTimer = null;
      }
      if (state.projectionRetryTimer !== null) {
        clearTimeout(state.projectionRetryTimer);
        state.projectionRetryTimer = null;
      }
      state.dirtyProjection = false;
      state.projectionGeneration += 1;
      return;
    }

    state.dirtyProjection = true;
    state.projectionGeneration += 1;

    // Schedule 3-second debounced legacy projection write-back.
    if (state.projectionTimer !== null) {
      clearTimeout(state.projectionTimer);
      state.projectionTimer = null;
    }
    if (this.projectionDebounceMs === 0) {
      void this.flushProjection(state).catch((err) => {
        logger.error({ err, key }, 'Failed to project Yjs doc');
      });
    } else {
      state.projectionTimer = setTimeout(() => {
        state!.projectionTimer = null;
        void this.flushProjection(state!).catch((err) => {
          logger.error({ err, key }, 'Failed to project debounced Yjs doc');
        });
      }, this.projectionDebounceMs);
    }
  }

  private async flushPendingUpdatesLocked(state: TrackedDocState): Promise<void> {
    if (state.updateFlushTimer !== null) {
      clearTimeout(state.updateFlushTimer);
      state.updateFlushTimer = null;
    }
    if (state.pendingUpdates.length === 0) return;

    // Snapshot prefix BEFORE awaiting DB so a transient failure NEVER discards updates.
    const batch = state.pendingUpdates.slice();
    const receipts = new Map(state.pendingReceipts);
    const merged = batch.length === 1 ? batch[0] : Y.mergeUpdates(batch);
    const nextSeq = state.lastSeq + 1;

    try {
      await this.repo.appendUpdate({
        updateId: createUpdateId(),
        boardOwnerId: state.boardOwnerId,
        docType: state.docType,
        docId: state.docId,
        seq: nextSeq,
        updateData: merged,
        actorUserId: state.lastActorUserId,
        createdAt: this.getNow(),
      });
    } catch (err) {
      this.scheduleUpdateRetry(state);
      throw err;
    }

    // Remove only the persisted prefix; preserve any updates pushed while awaiting DB.
    state.pendingUpdates.splice(0, batch.length);
    state.lastSeq = nextSeq;
    state.uncompactedCount += 1;
    state.updateRetryCount = 0;
    if (state.pendingUpdates.length === 0) {
      state.firstPendingAt = null;
    } else {
      state.firstPendingAt = this.getNow().getTime();
    }

    // A newer edit can replace the callback during the append. Its receipt belongs
    // to the next batch. Failed appends retain both the updates and their receipts.
    for (const [connectionId, confirm] of receipts) {
      if (state.pendingReceipts.get(connectionId) === confirm) state.pendingReceipts.delete(connectionId);
      try {
        confirm();
      } catch (err) {
        logger.warn({ err, key: state.key }, 'Failed to send Yjs write receipt');
      }
    }

    if (state.uncompactedCount >= this.compactionUpdateThreshold) {
      await this.compactStateLocked(state);
    }
  }

  private async flushPendingUpdates(state: TrackedDocState): Promise<void> {
    if (state.pendingUpdates.length === 0) return;
    await this.withDocLock(state.boardOwnerId, state.docType, state.docId, async () => {
      await this.flushPendingUpdatesLocked(state);
    });
  }

  private async compactStateLocked(state: TrackedDocState): Promise<number> {
    const stateData = Y.encodeStateAsUpdate(state.doc);
    const stateVector = Y.encodeStateVector(state.doc);
    const deleted = await this.repo.compactDocState({
      boardOwnerId: state.boardOwnerId,
      docType: state.docType,
      docId: state.docId,
      stateData,
      stateVector,
      compactedSeq: state.lastSeq,
      updatedAt: this.getNow(),
    });
    state.compactedSeq = state.lastSeq;
    state.uncompactedCount = 0;
    return deleted;
  }

  private async flushProjectionLocked(state: TrackedDocState): Promise<void> {
    if (state.projectionTimer !== null) {
      clearTimeout(state.projectionTimer);
      state.projectionTimer = null;
    }
    if (!state.dirtyProjection) return;

    const generationAtStart = state.projectionGeneration;
    const now = this.getNow();

    try {
      if (state.docType === 'board') {
        const snapshot = exportBoardSnapshotFromYDoc(state.doc, {
          boardId: state.docId,
          workspaceId: state.legacyMeta.workspaceId,
          projectId: state.legacyMeta.projectId,
          savedAt: now.toISOString(),
          viewport: state.legacyMeta.viewport,
        });
        const boardName = snapshot.name || state.legacyMeta.name || '';
        const projected = await this.repo.projectBoardSnapshot({
          boardOwnerId: state.boardOwnerId,
          boardId: state.docId,
          name: boardName,
          snapshot,
          updatedAt: now,
        });
        if (projected) {
          this.onBoardProjected?.({
            boardOwnerId: state.boardOwnerId,
            boardId: state.docId,
            revision: projected.revision,
            updatedAt: now,
          });
          if (this.repo.recordBoardCheckpoint) {
            try {
              await this.repo.recordBoardCheckpoint({
                boardOwnerId: state.boardOwnerId,
                boardId: state.docId,
                revision: projected.revision,
                snapshot,
                now,
              });
            } catch (err) {
              logger.error({ err, boardId: state.docId }, 'Board projection auto-checkpoint failed');
            }
          }
        }
      } else {
        const exported = exportArticleFromYDoc(state.doc, {
          title: state.legacyMeta.articleTitle,
        });
        const docBoardId = state.doc.getMap<unknown>(ARTICLE_META_KEY).get('boardId');
        const resolvedBoardId =
          state.legacyMeta.boardId ??
          (typeof docBoardId === 'string' && docBoardId ? docBoardId : null);
        await this.repo.projectArticleContent({
          boardOwnerId: state.boardOwnerId,
          articleId: state.docId,
          title: exported.title,
          excerpt: exported.excerpt,
          content: exported.content,
          html: exported.html,
          boardId: resolvedBoardId,
          workspaceId: state.legacyMeta.workspaceId,
          projectId: state.legacyMeta.projectId,
          updatedAt: now,
        });
        state.legacyMeta.articleTitle = exported.title;
        this.onArticleProjected?.({
          boardOwnerId: state.boardOwnerId,
          articleId: state.docId,
          title: exported.title,
          excerpt: exported.excerpt,
        });
      }
    } catch (err) {
      // Keep `dirtyProjection = true` so no edit is silently lost after a transient DB error.
      this.scheduleProjectionRetry(state);
      throw err;
    }

    state.projectionRetryCount = 0;
    if (state.projectionGeneration === generationAtStart) {
      state.dirtyProjection = false;
    } else {
      // Newer edits arrived while projecting; keep dirtyProjection true and re-project.
      state.dirtyProjection = true;
      if (state.projectionTimer === null) {
        state.projectionTimer = setTimeout(() => {
          state.projectionTimer = null;
          void this.flushProjection(state).catch((err) => {
            logger.error({ err, key: state.key }, 'Follow-up projection of Yjs doc failed');
          });
        }, this.projectionDebounceMs);
      }
    }
  }

  private async flushProjection(state: TrackedDocState): Promise<void> {
    if (!state.dirtyProjection) return;
    await this.withDocLock(state.boardOwnerId, state.docType, state.docId, async () => {
      await this.flushProjectionLocked(state);
    });
  }

  /**
   * Immediately flushes buffered updates and pending legacy projections for a document
   * inside a SINGLE per-doc mutex acquisition (preventing race conditions with concurrent
   * room reload / `releaseTracked`).
   */
  async flushDoc(
    boardOwnerId: string,
    docType: YjsDocType,
    docId: string,
    options: { compact?: boolean; releaseTracked?: boolean } = {},
  ): Promise<void> {
    const key = this.docKey(boardOwnerId, docType, docId);
    await this.withDocLock(boardOwnerId, docType, docId, async () => {
      const state = this.trackedDocs.get(key);
      if (!state) return;

      // Drain all buffered updates (including any arriving mid-flush).
      while (state.pendingUpdates.length > 0) {
        await this.flushPendingUpdatesLocked(state);
      }

      if (state.dirtyProjection) {
        await this.flushProjectionLocked(state);
      }

      if (options.compact) {
        if (state.uncompactedCount > 0 || state.lastSeq > state.compactedSeq) {
          await this.compactStateLocked(state);
        }
      }

      if (options.releaseTracked) {
        if (state.pendingUpdates.length === 0 && !state.dirtyProjection) {
          this.clearAllTimers(state);
          this.trackedDocs.delete(key);
        }
      }
    });
  }

  /**
   * Cancels pending timers and drops tracked state for a deleted board/article without
   * projecting back to the legacy table (prevents resurrecting a deleted board).
   */
  async discardDoc(boardOwnerId: string, docType: YjsDocType, docId: string): Promise<void> {
    const key = this.docKey(boardOwnerId, docType, docId);
    await this.withDocLock(boardOwnerId, docType, docId, async () => {
      const state = this.trackedDocs.get(key);
      if (!state) return;
      this.clearAllTimers(state);
      state.pendingUpdates.length = 0;
      state.pendingReceipts.clear();
      state.dirtyProjection = false;
      this.trackedDocs.delete(key);
    });
  }

  /**
   * Synchronizes an external snapshot write (e.g. Version Restore or REST PUT) into
   * persisted Yjs state when no room is currently active in memory.
   */
  async syncExternalBoardSnapshot(
    boardOwnerId: string,
    boardId: string,
    snapshot: unknown,
    defaults: { workspaceId?: string; projectId?: string; name?: string } = {},
  ): Promise<void> {
    await this.withDocLock(boardOwnerId, 'board', boardId, async () => {
      const existingRow = await this.repo.loadDocState(boardOwnerId, 'board', boardId);
      if (!existingRow) {
        // Not yet migrated to Yjs; future lazy migration will read the updated `boards.snapshot`.
        return;
      }
      const doc = new Y.Doc();
      if (existingRow.stateData.byteLength > 0) {
        Y.applyUpdate(doc, existingRow.stateData, SERVER_MIGRATION_ORIGIN);
      }
      const deltas = await this.repo.listUpdatesAfterSeq(
        boardOwnerId,
        'board',
        boardId,
        existingRow.compactedSeq,
      );
      let maxSeq = existingRow.compactedSeq;
      for (const delta of deltas) {
        if (delta.updateData.byteLength > 0) {
          Y.applyUpdate(doc, delta.updateData, SERVER_MIGRATION_ORIGIN);
        }
        if (delta.seq > maxSeq) maxSeq = delta.seq;
      }

      applyBoardSnapshotToYDoc(doc, snapshot, {
        boardId,
        workspaceId: defaults.workspaceId,
        projectId: defaults.projectId,
        name: defaults.name,
        origin: SERVER_SNAPSHOT_SYNC_ORIGIN,
      });

      await this.repo.compactDocState({
        boardOwnerId,
        docType: 'board',
        docId: boardId,
        stateData: Y.encodeStateAsUpdate(doc),
        stateVector: Y.encodeStateVector(doc),
        compactedSeq: maxSeq + 1,
        updatedAt: this.getNow(),
      });
      doc.destroy();
    });
  }

  /**
   * Synchronizes an external article update (REST PUT / MCP upsert) into persisted
   * Yjs state when no room currently holds the article in memory.
   */
  async syncExternalArticleContent(
    boardOwnerId: string,
    articleId: string,
    article: {
      title?: string;
      content?: unknown;
      html?: string;
      boardId?: string | null;
    },
  ): Promise<void> {
    await this.withDocLock(boardOwnerId, 'article', articleId, async () => {
      const existingRow = await this.repo.loadDocState(boardOwnerId, 'article', articleId);
      if (!existingRow) {
        return;
      }
      const doc = new Y.Doc();
      if (existingRow.stateData.byteLength > 0) {
        Y.applyUpdate(doc, existingRow.stateData, SERVER_MIGRATION_ORIGIN);
      }
      const deltas = await this.repo.listUpdatesAfterSeq(
        boardOwnerId,
        'article',
        articleId,
        existingRow.compactedSeq,
      );
      let maxSeq = existingRow.compactedSeq;
      for (const delta of deltas) {
        if (delta.updateData.byteLength > 0) {
          Y.applyUpdate(doc, delta.updateData, SERVER_MIGRATION_ORIGIN);
        }
        if (delta.seq > maxSeq) maxSeq = delta.seq;
      }

      applyArticleContentToYDoc(
        doc,
        {
          articleId,
          title: article.title,
          content: article.content,
          html: article.html,
          boardId: article.boardId,
        },
        SERVER_SNAPSHOT_SYNC_ORIGIN,
      );

      await this.repo.compactDocState({
        boardOwnerId,
        docType: 'article',
        docId: articleId,
        stateData: Y.encodeStateAsUpdate(doc),
        stateVector: Y.encodeStateVector(doc),
        compactedSeq: maxSeq + 1,
        updatedAt: this.getNow(),
      });
      doc.destroy();
    });
  }

  /**
   * Flushes (and optionally compacts) all currently tracked documents. Used during
   * graceful server shutdown (`SIGINT` / `SIGTERM`) and test teardown.
   */
  async flushAll(options: { compact?: boolean; releaseTracked?: boolean } = {}): Promise<void> {
    const entries = Array.from(this.trackedDocs.values());
    await Promise.all(
      entries.map((state) =>
        this.flushDoc(state.boardOwnerId, state.docType, state.docId, options),
      ),
    );
  }
}

export function createYjsPersistenceService(
  options?: YjsPersistenceServiceOptions,
): YjsPersistenceService {
  return new YjsPersistenceService(options);
}
