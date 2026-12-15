import type {
  BoardShape,
  ConnectorAnchor,
  ConnectorRouting,
  ConnectorSide,
  LineStyle,
  Point,
  TextHorizontalAlign,
  TextVerticalAlign,
} from '../../src/types';

export type BoardPreviewTheme = 'light' | 'dark';

export type BoardPreviewBBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BoardPreviewRenderOptions = {
  frameId?: string;
  bbox?: BoardPreviewBBox;
  maxWidth?: number;
  maxHeight?: number;
  padding?: number;
  theme?: BoardPreviewTheme;
};

export type BoardPreviewCropMode = 'full' | 'frame' | 'bbox' | 'empty';

export type BoardSvgRenderResult = {
  svg: string;
  width: number;
  height: number;
  shapeCount: number;
  croppedBy: BoardPreviewCropMode;
  viewBox: BoardPreviewBBox;
};

export class PreviewTargetNotFoundError extends Error {
  readonly code = 'preview_target_not_found' as const;
  readonly frameId: string;

  constructor(frameId: string) {
    super(`Frame "${frameId}" was not found on this board`);
    this.name = 'PreviewTargetNotFoundError';
    this.frameId = frameId;
  }
}

export const DEFAULT_PREVIEW_FONT_FAMILY = 'Noto Sans SC';

const HARD_MAX_WIDTH = 1280;
const HARD_MAX_HEIGHT = 800;
const MIN_OUTPUT_WIDTH = 320;
const MIN_OUTPUT_HEIGHT = 200;
const DEFAULT_PADDING = 48;
const EMPTY_BOARD_WIDTH = 800;
const EMPTY_BOARD_HEIGHT = 500;
const FRAME_HEADER_HEIGHT = 44;
const STANDALONE_TEXT_MAX_WRAP_WIDTH = 420;

type BoundedShape = Extract<BoardShape, { x: number; y: number; width: number; height: number }>;
type PositionedShape = Extract<BoardShape, { x: number; y: number }>;
type ConnectorShape = Extract<BoardShape, { type: 'connector' }>;

type Bounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
};

type ThemePalette = {
  canvasBg: string;
  dotColor: string;
  emptyCardBg: string;
  emptyCardBorder: string;
  emptyTitleColor: string;
  emptySubColor: string;
  defaultText: string;
  mutedText: string;
  cardBg: string;
  cardBorder: string;
  cardSubtleBg: string;
  frameHeaderBg: string;
  frameHeaderBorder: string;
  frameTitleColor: string;
  labelPillBg: string;
  labelPillBorder: string;
};

const LIGHT_THEME: ThemePalette = {
  canvasBg: '#F8FAFC',
  dotColor: '#E2E8F0',
  emptyCardBg: '#FFFFFF',
  emptyCardBorder: '#CBD5E1',
  emptyTitleColor: '#334155',
  emptySubColor: '#64748B',
  defaultText: '#1E293B',
  mutedText: '#64748B',
  cardBg: '#FFFFFF',
  cardBorder: '#CBD5E1',
  cardSubtleBg: '#F1F5F9',
  frameHeaderBg: 'rgba(15, 23, 42, 0.04)',
  frameHeaderBorder: 'rgba(15, 23, 42, 0.08)',
  frameTitleColor: '#334155',
  labelPillBg: '#F8FAFC',
  labelPillBorder: '#CBD5E1',
};

const DARK_THEME: ThemePalette = {
  canvasBg: '#0F172A',
  dotColor: '#1E293B',
  emptyCardBg: '#1E293B',
  emptyCardBorder: '#334155',
  emptyTitleColor: '#E2E8F0',
  emptySubColor: '#94A3B8',
  defaultText: '#F1F5F9',
  mutedText: '#94A3B8',
  cardBg: '#1E293B',
  cardBorder: '#334155',
  cardSubtleBg: '#0F172A',
  frameHeaderBg: 'rgba(248, 250, 252, 0.07)',
  frameHeaderBorder: 'rgba(248, 250, 252, 0.12)',
  frameTitleColor: '#E2E8F0',
  labelPillBg: '#1E293B',
  labelPillBorder: '#475569',
};

// Strip ASCII control characters except \n and \t (for multiline text).
const CONTROL_CHARS_KEEP_WS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
// Strip all control characters (for single-line labels / XML attributes).
const CONTROL_CHARS_ALL = /[\u0000-\u001F\u007F]/g;

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const FUNC_COLOR_RE = /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s/+-]+\)$/i;
const NAMED_COLOR_RE = /^[a-zA-Z]{3,20}$/;

const CJK_CHAR_RE =
  /[\u1100-\u11ff\u2e80-\u303f\u3040-\u30ff\u3130-\u318f\u31c0-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;

function asFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function finiteNumber(value: unknown, fallback: number): number {
  return asFiniteNumber(value, fallback);
}

function asSafeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fmt(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function stripControlChars(input: string, preserveNewlines = false): string {
  return asSafeString(input).replace(preserveNewlines ? CONTROL_CHARS_KEEP_WS : CONTROL_CHARS_ALL, '');
}

export function escapeXml(input: string, preserveNewlines = false): string {
  const cleaned = stripControlChars(asSafeString(input), preserveNewlines);
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = stripControlChars(value).trim();
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (lower === 'transparent' || lower === 'none') return 'none';
  if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  if (FUNC_COLOR_RE.test(trimmed)) return trimmed;
  if (NAMED_COLOR_RE.test(trimmed) && lower !== 'currentcolor' && lower !== 'inherit') {
    return trimmed;
  }
  return fallback;
}

function truncateText(input: unknown, maxChars: number): string {
  const cleaned = stripControlChars(asSafeString(input)).replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1))}…`;
}

/**
 * Extracts a safe display label (hostname or filename) from an untrusted URL/path string.
 * Never returns schemes like file://, http://, data:, etc. and never places URLs in href.
 */
function sanitizeResourceLabel(raw: string | undefined, fallback: string, preferHostname = false): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const cleaned = stripControlChars(raw).trim();
  if (!cleaned) return fallback;

  if (/^(?:data|javascript|vbscript):/i.test(cleaned)) {
    return fallback;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (preferHostname) {
        return truncateText(parsed.hostname.replace(/^www\./i, '') || fallback, 48);
      }
      const segments = parsed.pathname.split('/').filter(Boolean);
      const lastSegment = segments[segments.length - 1];
      if (lastSegment) {
        return truncateText(decodeURIComponentSafe(lastSegment), 48);
      }
      return truncateText(parsed.hostname.replace(/^www\./i, '') || fallback, 48);
    }
    if (parsed.protocol === 'file:') {
      const segments = parsed.pathname.split('/').filter(Boolean);
      const base = segments[segments.length - 1];
      return truncateText(base || fallback, 48);
    }
  } catch {
    // Relative path or plain filename
  }

  const withoutQuery = cleaned.split(/[?#]/)[0] ?? '';
  const segments = withoutQuery.split(/[\\/]/).filter(Boolean);
  const candidate = segments[segments.length - 1] || cleaned;
  return truncateText(candidate, 48);
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hasBounds(shape: BoardShape): shape is BoundedShape {
  return (
    'x' in shape &&
    'y' in shape &&
    'width' in shape &&
    'height' in shape &&
    typeof shape.width === 'number' &&
    typeof shape.height === 'number'
  );
}

function shapeLocalToBoard(shape: PositionedShape, local: Point): Point {
  const x = finiteNumber(shape.x, 0);
  const y = finiteNumber(shape.y, 0);
  const degrees = finiteNumber(shape.rotation, 0);
  if (degrees === 0) return { x: x + local.x, y: y + local.y };
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: x + local.x * cos - local.y * sin,
    y: y + local.x * sin + local.y * cos,
  };
}

function boardToShapeLocal(shape: PositionedShape, point: Point): Point {
  const dx = point.x - finiteNumber(shape.x, 0);
  const dy = point.y - finiteNumber(shape.y, 0);
  const degrees = finiteNumber(shape.rotation, 0);
  if (degrees === 0) return { x: dx, y: dy };
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: dx * cos + dy * sin,
    y: -dx * sin + dy * cos,
  };
}

function getEffectiveDimensions(shape: BoundedShape): { width: number; height: number } {
  const rawW = finiteNumber(shape.width, 0);
  const rawH = finiteNumber(shape.height, 0);
  if (shape.type === 'bookmark') {
    return {
      width: (rawW < 0 ? -1 : 1) * Math.max(240, Math.abs(rawW)),
      height: (rawH < 0 ? -1 : 1) * Math.max(116, Math.abs(rawH)),
    };
  }
  if (shape.type === 'video') {
    return {
      width: (rawW < 0 ? -1 : 1) * Math.max(240, Math.abs(rawW)),
      height: (rawH < 0 ? -1 : 1) * Math.max(150, Math.abs(rawH)),
    };
  }
  if (shape.type === 'boardRef') {
    return {
      width: (rawW < 0 ? -1 : 1) * Math.max(240, Math.abs(rawW)),
      height: (rawH < 0 ? -1 : 1) * Math.max(118, Math.abs(rawH)),
    };
  }
  if (shape.type === 'pdfPage') {
    return {
      width: (rawW < 0 ? -1 : 1) * Math.max(250, Math.abs(rawW)),
      height: (rawH < 0 ? -1 : 1) * Math.max(180, Math.abs(rawH)),
    };
  }
  if (shape.type === 'article') {
    return {
      width: (rawW < 0 ? -1 : 1) * Math.max(240, Math.abs(rawW)),
      height: (rawH < 0 ? -1 : 1) * Math.max(150, Math.abs(rawH)),
    };
  }
  return { width: rawW, height: rawH };
}

function getLocalBounds(shape: BoundedShape) {
  const { width, height } = getEffectiveDimensions(shape);
  return {
    left: Math.min(0, width),
    right: Math.max(0, width),
    top: Math.min(0, height),
    bottom: Math.max(0, height),
    centerX: width / 2,
    centerY: height / 2,
  };
}

function getShapeBounds(shape: BoundedShape): Bounds {
  const local = getLocalBounds(shape);
  const corners = [
    shapeLocalToBoard(shape, { x: local.left, y: local.top }),
    shapeLocalToBoard(shape, { x: local.right, y: local.top }),
    shapeLocalToBoard(shape, { x: local.right, y: local.bottom }),
    shapeLocalToBoard(shape, { x: local.left, y: local.bottom }),
  ];
  const left = Math.min(...corners.map((c) => c.x));
  const right = Math.max(...corners.map((c) => c.x));
  const top = Math.min(...corners.map((c) => c.y));
  const bottom = Math.max(...corners.map((c) => c.y));
  return {
    left,
    right,
    top,
    bottom,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  };
}

function getShapeCenter(shape: BoundedShape): Point {
  const local = getLocalBounds(shape);
  return shapeLocalToBoard(shape, { x: local.centerX, y: local.centerY });
}

// --- Pure Connector Routing (mirrors src/features/board/canvasGeometry.ts & elbowRouting.ts) ---

type ElbowHeading = 'up' | 'down' | 'left' | 'right';
type ElbowBox = { left: number; right: number; top: number; bottom: number };
type ElbowEnd = { point: Point; heading: ElbowHeading; box?: ElbowBox };

const HEADING_VECTORS: Record<ElbowHeading, Point> = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

function oppositeHeading(heading: ElbowHeading): ElbowHeading {
  return ({ right: 'left', left: 'right', up: 'down', down: 'up' } as const)[heading];
}

function headingFromVector(vector: Point): ElbowHeading {
  return Math.abs(vector.x) >= Math.abs(vector.y)
    ? vector.x >= 0
      ? 'right'
      : 'left'
    : vector.y >= 0
      ? 'down'
      : 'up';
}

function offsetPoint(point: Point, heading: ElbowHeading, distance: number): Point {
  const v = HEADING_VECTORS[heading];
  return { x: point.x + v.x * distance, y: point.y + v.y * distance };
}

function directionOf(from: Point, to: Point): ElbowHeading | 'none' {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return 'none';
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'down' : 'up';
}

function simplifyElbowPath(points: Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    if (
      result.length > 0 &&
      Math.hypot(result[result.length - 1].x - point.x, result[result.length - 1].y - point.y) < 0.001
    ) {
      continue;
    }
    while (result.length >= 2) {
      const previous = result[result.length - 1];
      const beforePrevious = result[result.length - 2];
      const incoming = directionOf(beforePrevious, previous);
      const outgoing = directionOf(previous, point);
      if (incoming !== 'none' && outgoing === incoming) result.pop();
      else break;
    }
    result.push(point);
  }
  return result;
}

function polylineLength(path: Point[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  }
  return total;
}

function segmentCrossesBox(from: Point, to: Point, box: ElbowBox): boolean {
  if (Math.abs(from.x - to.x) < 0.001) {
    if (from.x <= box.left + 0.001 || from.x >= box.right - 0.001) return false;
    const low = Math.min(from.y, to.y);
    const high = Math.max(from.y, to.y);
    return high > box.top + 0.001 && low < box.bottom - 0.001;
  }
  if (Math.abs(from.y - to.y) < 0.001) {
    if (from.y <= box.top + 0.001 || from.y >= box.bottom - 0.001) return false;
    const low = Math.min(from.x, to.x);
    const high = Math.max(from.x, to.x);
    return high > box.left + 0.001 && low < box.right - 0.001;
  }
  return true;
}

function routeElbow(start: ElbowEnd, end: ElbowEnd): Point[] {
  const stub = 24;
  const margin = 16;
  const s = start.point;
  const e = end.point;
  const arrive = oppositeHeading(end.heading);

  const startBox = start.box
    ? {
        left: start.box.left - margin,
        right: start.box.right + margin,
        top: start.box.top - margin,
        bottom: start.box.bottom + margin,
      }
    : undefined;
  const endBox = end.box
    ? {
        left: end.box.left - margin,
        right: end.box.right + margin,
        top: end.box.top - margin,
        bottom: end.box.bottom + margin,
      }
    : undefined;

  const stubEnd = (endpoint: ElbowEnd, box?: ElbowBox) => {
    const p = offsetPoint(endpoint.point, endpoint.heading, stub);
    if (!box) return p;
    if (endpoint.heading === 'right') p.x = Math.max(p.x, box.right);
    if (endpoint.heading === 'left') p.x = Math.min(p.x, box.left);
    if (endpoint.heading === 'down') p.y = Math.max(p.y, box.bottom);
    if (endpoint.heading === 'up') p.y = Math.min(p.y, box.top);
    return p;
  };

  const s1 = stubEnd(start, startBox);
  const e1 = stubEnd(end, endBox);

  const xs = new Set<number>([(s1.x + e1.x) / 2, s1.x, e1.x]);
  const ys = new Set<number>([(s1.y + e1.y) / 2, s1.y, e1.y]);
  for (const box of [startBox, endBox]) {
    if (!box) continue;
    xs.add(box.left);
    xs.add(box.right);
    ys.add(box.top);
    ys.add(box.bottom);
  }
  if (startBox && endBox) {
    if (startBox.right < endBox.left) xs.add((startBox.right + endBox.left) / 2);
    if (endBox.right < startBox.left) xs.add((endBox.right + startBox.left) / 2);
    if (startBox.bottom < endBox.top) ys.add((startBox.bottom + endBox.top) / 2);
    if (endBox.bottom < startBox.top) ys.add((endBox.bottom + startBox.top) / 2);
  }

  xs.add(Math.min(s.x, e.x, s1.x, e1.x, startBox?.left ?? s.x, endBox?.left ?? e.x) - stub);
  xs.add(Math.max(s.x, e.x, s1.x, e1.x, startBox?.right ?? s.x, endBox?.right ?? e.x) + stub);
  ys.add(Math.min(s.y, e.y, s1.y, e1.y, startBox?.top ?? s.y, endBox?.top ?? e.y) - stub);
  ys.add(Math.max(s.y, e.y, s1.y, e1.y, startBox?.bottom ?? s.y, endBox?.bottom ?? e.y) + stub);

  const middles: Point[][] = [];
  for (const x of xs) middles.push([{ x, y: s1.y }, { x, y: e1.y }]);
  for (const y of ys) middles.push([{ x: s1.x, y }, { x: e1.x, y }]);
  middles.push([{ x: e1.x, y: s1.y }], [{ x: s1.x, y: e1.y }]);
  for (const x of xs) {
    for (const y of ys) {
      middles.push([{ x, y: s1.y }, { x, y }, { x: e1.x, y }]);
      middles.push([{ x: s1.x, y }, { x, y }, { x, y: e1.y }]);
    }
  }

  type Candidate = { path: Point[]; bends: number; length: number; valid: boolean };
  const candidates: Candidate[] = middles.map((middle) => {
    const path = simplifyElbowPath([s, s1, ...middle, e1, e]);
    let valid = path.length >= 2 && path.length <= 6;
    for (let i = 1; i < path.length; i += 1) {
      const from = path[i - 1];
      const to = path[i];
      const dir = directionOf(from, to);
      if (dir === 'none') {
        valid = false;
        break;
      }
      if (i === 1 && dir !== start.heading) {
        valid = false;
        break;
      }
      if (i === path.length - 1 && dir !== arrive) {
        valid = false;
        break;
      }
      if (i > 1 && directionOf(path[i - 2], from) === oppositeHeading(dir)) {
        valid = false;
        break;
      }
      if (i !== 1 && startBox && segmentCrossesBox(from, to, startBox)) {
        valid = false;
        break;
      }
      if (i !== path.length - 1 && endBox && segmentCrossesBox(from, to, endBox)) {
        valid = false;
        break;
      }
    }
    return { path, bends: Math.max(0, path.length - 2), length: polylineLength(path), valid };
  });

  const pool = candidates.filter((c) => c.valid);
  if (pool.length === 0 && (start.box || end.box)) {
    return routeElbow({ point: s, heading: start.heading }, { point: e, heading: end.heading });
  }
  if (pool.length === 0) {
    return [s, { x: (s.x + e.x) / 2, y: s.y }, { x: (s.x + e.x) / 2, y: e.y }, e];
  }
  const best = pool.reduce((cur, cand) =>
    cand.bends < cur.bends || (cand.bends === cur.bends && cand.length < cur.length - 0.001)
      ? cand
      : cur,
  );
  return best.path;
}

function getCardinalSide(shape: BoundedShape, point: Point): ConnectorSide {
  const local = getLocalBounds(shape);
  const localPoint = boardToShapeLocal(shape, point);
  const dx = localPoint.x - local.centerX;
  const dy = localPoint.y - local.centerY;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

function getCardinalPointForSide(shape: BoundedShape, side: ConnectorSide): Point {
  const local = getLocalBounds(shape);
  switch (side) {
    case 'top':
      return shapeLocalToBoard(shape, { x: local.centerX, y: local.top });
    case 'bottom':
      return shapeLocalToBoard(shape, { x: local.centerX, y: local.bottom });
    case 'left':
      return shapeLocalToBoard(shape, { x: local.left, y: local.centerY });
    case 'right':
      return shapeLocalToBoard(shape, { x: local.right, y: local.centerY });
  }
}

function getConnectorAnchorPoint(shape: BoundedShape, anchor: ConnectorAnchor): Point {
  const local = getLocalBounds(shape);
  return shapeLocalToBoard(shape, {
    x: local.left + anchor.x * (local.right - local.left),
    y: local.top + anchor.y * (local.bottom - local.top),
  });
}

function getSideForConnectorAnchor(anchor: ConnectorAnchor): ConnectorSide {
  return Math.abs(anchor.y - 0.5) >= Math.abs(anchor.x - 0.5)
    ? anchor.y >= 0.5
      ? 'bottom'
      : 'top'
    : anchor.x >= 0.5
      ? 'right'
      : 'left';
}

function getHeadingForShapeSide(shape: BoundedShape, side: ConnectorSide): ElbowHeading {
  const local =
    side === 'right'
      ? { x: 1, y: 0 }
      : side === 'left'
        ? { x: -1, y: 0 }
        : side === 'bottom'
          ? { x: 0, y: 1 }
          : { x: 0, y: -1 };
  const angle = (finiteNumber(shape.rotation, 0) * Math.PI) / 180;
  return headingFromVector({
    x: local.x * Math.cos(angle) - local.y * Math.sin(angle),
    y: local.x * Math.sin(angle) + local.y * Math.cos(angle),
  });
}

function getDefaultCurveControlPoint(start: Point, end: Point): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const offset = Math.max(30, dist * 0.25);
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  return {
    x: midX + (-dy / dist) * offset,
    y: midY + (dx / dist) * offset,
  };
}

function quadraticToCubicBezier(start: Point, q: Point, end: Point): number[] {
  return [
    start.x,
    start.y,
    start.x + (2 / 3) * (q.x - start.x),
    start.y + (2 / 3) * (q.y - start.y),
    end.x + (2 / 3) * (q.x - end.x),
    end.y + (2 / 3) * (q.y - end.y),
    end.x,
    end.y,
  ];
}

function isValidConnectorAnchor(anchor: unknown): anchor is ConnectorAnchor {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) return false;
  const candidate = anchor as { x?: unknown; y?: unknown };
  return (
    typeof candidate.x === 'number' &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === 'number' &&
    Number.isFinite(candidate.y)
  );
}

function isValidConnectorSide(side: unknown): side is ConnectorSide {
  return side === 'top' || side === 'bottom' || side === 'left' || side === 'right';
}

function resolveConnectorPoints(
  connector: ConnectorShape,
  shapeMap: ReadonlyMap<string, BoardShape>,
): number[] {
  const pts = Array.isArray(connector.points)
    ? connector.points.filter((n) => typeof n === 'number' && Number.isFinite(n))
    : [];
  const rawStart: Point = { x: pts[0] ?? 0, y: pts[1] ?? 0 };
  const rawEnd: Point = {
    x: pts.length >= 4 ? pts[pts.length - 2] : rawStart.x,
    y: pts.length >= 4 ? pts[pts.length - 1] : rawStart.y,
  };

  const findBound = (id?: unknown): BoundedShape | undefined => {
    if (typeof id !== 'string' || !id) return undefined;
    const found = shapeMap.get(id);
    return found && hasBounds(found) ? found : undefined;
  };

  const startTarget = findBound(connector.startBindingId);
  const endTarget = findBound(connector.endBindingId);
  const startAnchor = isValidConnectorAnchor(connector.startAnchor)
    ? connector.startAnchor
    : undefined;
  const endAnchor = isValidConnectorAnchor(connector.endAnchor) ? connector.endAnchor : undefined;
  const startBindingPoint = isValidConnectorSide(connector.startBindingPoint)
    ? connector.startBindingPoint
    : undefined;
  const endBindingPoint = isValidConnectorSide(connector.endBindingPoint)
    ? connector.endBindingPoint
    : undefined;

  let start = rawStart;
  if (startTarget) {
    if (startAnchor) {
      start = getConnectorAnchorPoint(startTarget, startAnchor);
    } else if (startBindingPoint) {
      start = getCardinalPointForSide(startTarget, startBindingPoint);
    } else {
      const toward = endTarget ? getShapeCenter(endTarget) : rawEnd;
      start = getCardinalPointForSide(startTarget, getCardinalSide(startTarget, toward));
    }
  }

  let end = rawEnd;
  if (endTarget) {
    if (endAnchor) {
      end = getConnectorAnchorPoint(endTarget, endAnchor);
    } else if (endBindingPoint) {
      end = getCardinalPointForSide(endTarget, endBindingPoint);
    } else {
      const toward = startTarget ? getShapeCenter(startTarget) : rawStart;
      end = getCardinalPointForSide(endTarget, getCardinalSide(endTarget, toward));
    }
  }

  if (connector.routing === 'elbow') {
    // If unbound and caller already supplied multi-vertex orthogonal points (>= 6 numbers), honour them.
    if (!startTarget && !endTarget && pts.length >= 6) {
      return pts;
    }
    const startSide = startAnchor
      ? getSideForConnectorAnchor(startAnchor)
      : startBindingPoint ??
        (startTarget
          ? getCardinalSide(startTarget, endTarget ? getShapeCenter(endTarget) : rawEnd)
          : undefined);
    const endSide = endAnchor
      ? getSideForConnectorAnchor(endAnchor)
      : endBindingPoint ??
        (endTarget
          ? getCardinalSide(endTarget, startTarget ? getShapeCenter(startTarget) : rawStart)
          : undefined);

    const routed = routeElbow(
      {
        point: start,
        heading:
          startTarget && startSide
            ? getHeadingForShapeSide(startTarget, startSide)
            : headingFromVector({ x: end.x - start.x, y: end.y - start.y }),
        box: startTarget ? getShapeBounds(startTarget) : undefined,
      },
      {
        point: end,
        heading:
          endTarget && endSide
            ? getHeadingForShapeSide(endTarget, endSide)
            : headingFromVector({ x: start.x - end.x, y: start.y - end.y }),
        box: endTarget ? getShapeBounds(endTarget) : undefined,
      },
    );
    return routed.flatMap((p) => [p.x, p.y]);
  }

  if (connector.routing === 'curve') {
    if (pts.length === 8 && !startTarget && !endTarget) {
      return pts;
    }
    if (pts.length >= 6) {
      const q = { x: pts[2], y: pts[3] };
      return quadraticToCubicBezier(start, q, end);
    }
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) {
      return [start.x, start.y, end.x, end.y];
    }
    return quadraticToCubicBezier(start, getDefaultCurveControlPoint(start, end), end);
  }

  if (!startTarget && !endTarget && pts.length >= 4) {
    return pts;
  }
  return [start.x, start.y, end.x, end.y];
}

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

function sampleConnectorPath(points: number[], routing?: ConnectorRouting): Point[] {
  if (routing !== 'curve' || points.length < 8) {
    const list: Point[] = [];
    for (let i = 0; i + 1 < points.length; i += 2) {
      list.push({ x: points[i], y: points[i + 1] });
    }
    return list;
  }
  const sampled: Point[] = [];
  const steps = 24;
  let i = 0;
  while (i + 7 < points.length) {
    const p0 = { x: points[i], y: points[i + 1] };
    const p1 = { x: points[i + 2], y: points[i + 3] };
    const p2 = { x: points[i + 4], y: points[i + 5] };
    const p3 = { x: points[i + 6], y: points[i + 7] };
    for (let s = 0; s <= steps; s += 1) {
      if (s === 0 && sampled.length > 0) continue;
      sampled.push(cubicPoint(p0, p1, p2, p3, s / steps));
    }
    i += 6;
  }
  if (i + 1 < points.length) {
    sampled.push({ x: points[points.length - 2], y: points[points.length - 1] });
  }
  return sampled;
}

function getPathMidpoint(points: number[], routing?: ConnectorRouting): Point {
  const sampled = sampleConnectorPath(points, routing);
  if (sampled.length === 0) return { x: 0, y: 0 };
  if (sampled.length === 1) return sampled[0];
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < sampled.length; i += 1) {
    const len = Math.hypot(sampled[i].x - sampled[i - 1].x, sampled[i].y - sampled[i - 1].y);
    lengths.push(len);
    total += len;
  }
  if (total < 0.001) return sampled[0];
  let remaining = total / 2;
  for (let i = 0; i < lengths.length; i += 1) {
    const len = lengths[i];
    if (remaining > len && i < lengths.length - 1) {
      remaining -= len;
      continue;
    }
    const from = sampled[i];
    const to = sampled[i + 1];
    const ratio = len < 0.001 ? 0 : Math.min(1, remaining / len);
    return {
      x: from.x + (to.x - from.x) * ratio,
      y: from.y + (to.y - from.y) * ratio,
    };
  }
  return sampled[sampled.length - 1];
}

// --- Text Wrapping & Markdown Cleanup ---

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
}

function charWidthEstimate(ch: string, fontSize: number): number {
  if (CJK_CHAR_RE.test(ch)) return fontSize * 1.0;
  if (/\s/.test(ch)) return fontSize * 0.32;
  if (/[A-Z0-9@#%&WM]/.test(ch)) return fontSize * 0.64;
  return fontSize * 0.54;
}

function estimateStringWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    width += charWidthEstimate(ch, fontSize);
  }
  return width;
}

function wrapTextLines(
  rawText: unknown,
  maxWidth: number,
  fontSize: number,
  maxLines?: number,
): string[] {
  const normalized = stripControlChars(asSafeString(rawText).replace(/\r\n?/g, '\n'), true);
  if (!normalized.trim()) return [];
  const safeWidth = Math.max(fontSize * 1.5, maxWidth);
  const paragraphs = normalized.split('\n');
  const lines: string[] = [];

  for (const rawParagraph of paragraphs) {
    const paragraph = stripInlineMarkdown(rawParagraph.replace(/^#{1,3}\s+/, '').trimEnd());
    if (!paragraph.trim()) {
      lines.push('');
      continue;
    }

    let currentLine = '';
    let currentWidth = 0;

    // Tokenize into words, spaces, and individual CJK characters so English wraps on words and CJK wraps on chars.
    const tokens = paragraph.match(
      /[\u1100-\u11ff\u2e80-\u303f\u3040-\u30ff\u3130-\u318f\u31c0-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\s+|[^\s\u1100-\u11ff\u2e80-\u303f\u3040-\u30ff\u3130-\u318f\u31c0-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]+/g,
    ) ?? [paragraph];

    for (const token of tokens) {
      const tokenWidth = estimateStringWidth(token, fontSize);
      if (currentLine.length === 0 && /^\s+$/.test(token)) {
        continue;
      }

      if (currentWidth + tokenWidth <= safeWidth) {
        currentLine += token;
        currentWidth += tokenWidth;
        continue;
      }

      if (currentLine.trim().length > 0) {
        lines.push(currentLine.trimEnd());
        currentLine = '';
        currentWidth = 0;
        if (/^\s+$/.test(token)) continue;
      }

      if (tokenWidth <= safeWidth) {
        currentLine = token;
        currentWidth = tokenWidth;
      } else {
        // Hard-break long tokens (e.g. URLs or long identifiers) by character
        for (const ch of token) {
          const cw = charWidthEstimate(ch, fontSize);
          if (currentWidth + cw > safeWidth && currentLine.length > 0) {
            lines.push(currentLine);
            currentLine = ch;
            currentWidth = cw;
          } else {
            currentLine += ch;
            currentWidth += cw;
          }
        }
      }
    }

    if (currentLine.length > 0) {
      lines.push(currentLine.trimEnd());
    }
  }

  if (maxLines !== undefined && maxLines > 0 && lines.length > maxLines) {
    const sliced = lines.slice(0, maxLines);
    const last = sliced[maxLines - 1] ?? '';
    sliced[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1).trimEnd()}…` : '…';
    return sliced;
  }

  return lines;
}

function renderTextBlock(params: {
  text: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  fontSize: number;
  color: string;
  align?: TextHorizontalAlign;
  verticalAlign?: TextVerticalAlign;
  fontWeight?: 'normal' | 'bold' | '600';
  lineHeightRatio?: number;
  maxLines?: number;
}): string {
  const {
    text,
    x,
    y,
    width,
    height,
    fontSize,
    color,
    align = 'left',
    verticalAlign = 'top',
    fontWeight = 'normal',
    lineHeightRatio = 1.25,
    maxLines,
  } = params;

  const lineHeight = fontSize * lineHeightRatio;
  const computedMaxLines =
    maxLines ?? (height !== undefined && height > 0 ? Math.max(1, Math.floor(height / lineHeight)) : undefined);
  const lines = wrapTextLines(text, width, fontSize, computedMaxLines);
  if (lines.length === 0) return '';

  const totalHeight = lines.length * lineHeight;
  let startY = y;
  if (height !== undefined && height > 0) {
    if (verticalAlign === 'middle') {
      startY = y + Math.max(0, (height - totalHeight) / 2);
    } else if (verticalAlign === 'bottom') {
      startY = y + Math.max(0, height - totalHeight);
    }
  }

  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const anchorX = align === 'center' ? x + width / 2 : align === 'right' ? x + width : x;
  const safeColor = sanitizeColor(color, '#1E293B');
  const weightAttr = fontWeight !== 'normal' ? ` font-weight="${fontWeight}"` : '';

  const tspans = lines
    .map((line, index) => {
      const baselineY = startY + index * lineHeight + fontSize * 0.84;
      return `<tspan x="${fmt(anchorX)}" y="${fmt(baselineY)}">${escapeXml(line || ' ')}</tspan>`;
    })
    .join('');

  return `<text font-family="${DEFAULT_PREVIEW_FONT_FAMILY}" font-size="${fmt(fontSize)}"${weightAttr} fill="${safeColor}" text-anchor="${anchor}">${tspans}</text>`;
}

// --- Stroke Dash & Transform Helpers ---

function dashAttrForStyle(
  style: LineStyle | undefined,
  strokeWidth: number,
  includeRoundCap = true,
): string {
  if (style === 'dashed') return ' stroke-dasharray="12 8"';
  if (style === 'dotted') {
    const gap = Math.max(6, strokeWidth * 2.2);
    const cap = includeRoundCap ? ' stroke-linecap="round"' : '';
    return ` stroke-dasharray="0.1 ${fmt(gap)}"${cap}`;
  }
  return '';
}

function groupTransform(x: number, y: number, rotation?: number): string {
  const deg = finiteNumber(rotation, 0);
  if (deg === 0) {
    return `translate(${fmt(x)}, ${fmt(y)})`;
  }
  return `translate(${fmt(x)}, ${fmt(y)}) rotate(${fmt(deg)})`;
}

// --- Ordering ---

function orderShapesForRender(shapes: readonly BoardShape[]): BoardShape[] {
  type Indexed = { shape: BoardShape; index: number; z: string | null };
  const indexed: Indexed[] = [];
  for (let index = 0; index < shapes.length; index += 1) {
    const shape = shapes[index];
    if (!shape || typeof shape !== 'object' || Array.isArray(shape)) continue;
    const rawZ = (shape as { _z?: unknown })._z;
    indexed.push({
      shape,
      index,
      z: typeof rawZ === 'string' && rawZ.length > 0 ? rawZ : null,
    });
  }

  const compareWithinBucket = (a: Indexed, b: Indexed): number => {
    if (a.z !== null && b.z !== null && a.z !== b.z) {
      return a.z < b.z ? -1 : 1;
    }
    return a.index - b.index;
  };

  const frames = indexed.filter((item) => item.shape.type === 'frame').sort(compareWithinBucket);
  const others = indexed.filter((item) => item.shape.type !== 'frame').sort(compareWithinBucket);
  return [...frames.map((i) => i.shape), ...others.map((i) => i.shape)];
}

// --- Shape Renderers ---

function isLightHexColor(color: string): boolean | null {
  const match = color.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!match) return null;
  const hex = match[1];
  const r = hex.length === 3 ? parseInt(hex[0] + hex[0], 16) : parseInt(hex.slice(0, 2), 16);
  const g = hex.length === 3 ? parseInt(hex[1] + hex[1], 16) : parseInt(hex.slice(2, 4), 16);
  const b = hex.length === 3 ? parseInt(hex[2] + hex[2], 16) : parseInt(hex.slice(4, 6), 16);
  // Relative luminance heuristic (ITU-R BT.709)
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.55;
}

function renderFrameShape(shape: Extract<BoardShape, { type: 'frame' }>, palette: ThemePalette): string {
  const rawW = finiteNumber(shape.width, 320);
  const rawH = finiteNumber(shape.height, 220);
  const w = Math.max(40, Math.abs(rawW));
  const h = Math.max(FRAME_HEADER_HEIGHT + 16, Math.abs(rawH));
  const ox = rawW < 0 ? -w : 0;
  const oy = rawH < 0 ? -h : 0;
  const opacity = clamp(finiteNumber(shape.opacity, 0.94), 0, 1);
  const fill = sanitizeColor(shape.fill, palette.cardBg);
  const stroke = sanitizeColor(shape.stroke, palette.cardBorder);
  const title = truncateText(asSafeString(shape.title).trim() || 'Frame', 64);
  const headerH = Math.min(FRAME_HEADER_HEIGHT, h);
  const lightFill = isLightHexColor(fill);
  const headerBg =
    lightFill === true
      ? 'rgba(15, 23, 42, 0.05)'
      : lightFill === false
        ? 'rgba(248, 250, 252, 0.08)'
        : palette.frameHeaderBg;
  const headerBorder =
    lightFill === true
      ? 'rgba(15, 23, 42, 0.10)'
      : lightFill === false
        ? 'rgba(248, 250, 252, 0.14)'
        : palette.frameHeaderBorder;
  const titleColor =
    lightFill === true ? '#334155' : lightFill === false ? '#E2E8F0' : palette.frameTitleColor;

  // Top header path with rounded top corners only (radius 14), offset by local (ox, oy)
  // so rotation pivots around exact (shape.x, shape.y) matching Konva and getShapeBounds.
  const r = Math.min(14, w / 2, headerH);
  const headerPath = `M ${fmt(ox)} ${fmt(oy + r)} Q ${fmt(ox)} ${fmt(oy)} ${fmt(ox + r)} ${fmt(oy)} L ${fmt(ox + w - r)} ${fmt(oy)} Q ${fmt(ox + w)} ${fmt(oy)} ${fmt(ox + w)} ${fmt(oy + r)} L ${fmt(ox + w)} ${fmt(oy + headerH)} L ${fmt(ox)} ${fmt(oy + headerH)} Z`;

  return [
    `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}" opacity="${fmt(opacity)}">`,
    `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="14" ry="14" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="8 5"/>`,
    `<path d="${headerPath}" fill="${headerBg}"/>`,
    `<line x1="${fmt(ox)}" y1="${fmt(oy + headerH)}" x2="${fmt(ox + w)}" y2="${fmt(oy + headerH)}" stroke="${headerBorder}" stroke-width="1"/>`,
    `<rect x="${fmt(ox + 14)}" y="${fmt(oy + 16)}" width="10" height="10" rx="3" fill="${stroke}" opacity="0.85"/>`,
    renderTextBlock({
      text: title,
      x: ox + 32,
      y: oy + 12,
      width: Math.max(40, w - 46),
      height: 22,
      fontSize: 14,
      fontWeight: 'bold',
      color: titleColor,
      align: 'left',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    '</g>',
  ].join('');
}

function renderBoxShape(
  shape: Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' }>,
  palette: ThemePalette,
): string {
  const rawW = finiteNumber(shape.width, 160);
  const rawH = finiteNumber(shape.height, 80);
  const w = Math.abs(rawW);
  const h = Math.abs(rawH);
  const ox = rawW < 0 ? rawW : 0;
  const oy = rawH < 0 ? rawH : 0;
  const fill = sanitizeColor(shape.fill, 'none');
  const stroke = sanitizeColor(shape.stroke, '#0284c7');
  const strokeWidth = Math.max(0, finiteNumber(shape.strokeWidth, 2));
  const opacity = clamp(finiteNumber(shape.opacity, 1), 0, 1);
  const dashAttr = dashAttrForStyle(shape.strokeStyle, strokeWidth);

  let geometry = '';
  let textBox = { x: ox + 16, y: oy + 14, width: Math.max(24, w - 32), height: Math.max(20, h - 28) };

  if (shape.type === 'rectangle') {
    const rx = shape.sharpCorners ? 0 : Math.min(12, w / 4, h / 4);
    geometry = `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}"${dashAttr}/>`;
  } else if (shape.type === 'ellipse') {
    geometry = `<ellipse cx="${fmt(ox + w / 2)}" cy="${fmt(oy + h / 2)}" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}"${dashAttr}/>`;
    textBox = {
      x: ox + Math.min(22, w * 0.16),
      y: oy + Math.min(16, h * 0.16),
      width: Math.max(24, w - Math.min(44, w * 0.32)),
      height: Math.max(20, h - Math.min(32, h * 0.32)),
    };
  } else {
    const cx = ox + w / 2;
    const cy = oy + h / 2;
    const pts = `${fmt(cx)},${fmt(oy)} ${fmt(ox + w)},${fmt(cy)} ${fmt(cx)},${fmt(oy + h)} ${fmt(ox)},${fmt(cy)}`;
    geometry = `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}" stroke-linejoin="round"${dashAttr}/>`;
    textBox = {
      x: ox + w / 4,
      y: oy + h / 4,
      width: Math.max(24, w / 2),
      height: Math.max(20, h / 2),
    };
  }

  const safeText = asSafeString(shape.text);
  const textSvg = safeText.trim()
    ? renderTextBlock({
        text: safeText,
        x: textBox.x,
        y: textBox.y,
        width: textBox.width,
        height: textBox.height,
        fontSize: clamp(finiteNumber(shape.fontSize, 18), 8, 96),
        color: sanitizeColor(shape.textColor, palette.defaultText),
        align: shape.textAlign ?? 'center',
        verticalAlign: shape.verticalAlign ?? 'middle',
      })
    : '';

  return `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}" opacity="${fmt(opacity)}">${geometry}${textSvg}</g>`;
}

function renderStickyShape(shape: Extract<BoardShape, { type: 'sticky' }>): string {
  const rawW = finiteNumber(shape.width, 200);
  const rawH = finiteNumber(shape.height, 160);
  const w = Math.abs(rawW);
  const h = Math.abs(rawH);
  const ox = rawW < 0 ? rawW : 0;
  const oy = rawH < 0 ? rawH : 0;
  const fill = sanitizeColor(shape.fill, '#FEF08A');
  const opacity = clamp(finiteNumber(shape.opacity, 1), 0, 1);
  const fold = Math.min(18, w * 0.14, h * 0.14);

  const shadowRect = `<rect x="${fmt(ox + 2)}" y="${fmt(oy + 5)}" width="${fmt(w)}" height="${fmt(h)}" rx="8" ry="8" fill="#0F172A" opacity="0.10"/>`;
  const mainRect = `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="8" ry="8" fill="${fill}" stroke="rgba(15, 23, 42, 0.08)" stroke-width="1"/>`;
  const foldAccent = `<polygon points="${fmt(ox + w - fold)},${fmt(oy + h)} ${fmt(ox + w)},${fmt(oy + h - fold)} ${fmt(ox + w - fold)},${fmt(oy + h - fold)}" fill="#0F172A" opacity="0.10"/>`;

  const safeText = asSafeString(shape.text);
  const textSvg = safeText.trim()
    ? renderTextBlock({
        text: safeText,
        x: ox + 16,
        y: oy + 16,
        width: Math.max(24, w - 32),
        height: Math.max(20, h - 32),
        fontSize: clamp(finiteNumber(shape.fontSize, 16), 8, 72),
        color: sanitizeColor(shape.textColor, '#1E293B'),
        align: shape.textAlign ?? 'left',
        verticalAlign: shape.verticalAlign ?? 'top',
      })
    : '';

  return `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}" opacity="${fmt(opacity)}">${shadowRect}${mainRect}${foldAccent}${textSvg}</g>`;
}

function getStandaloneTextWrapWidth(shape: Extract<BoardShape, { type: 'text' }>): number {
  const rawWidth = (shape as { width?: unknown }).width;
  if (typeof rawWidth === 'number' && Number.isFinite(rawWidth) && Math.abs(rawWidth) > 0) {
    return Math.abs(rawWidth);
  }
  return STANDALONE_TEXT_MAX_WRAP_WIDTH;
}

function renderTextShape(shape: Extract<BoardShape, { type: 'text' }>, palette: ThemePalette): string {
  const opacity = clamp(finiteNumber(shape.opacity, 1), 0, 1);
  const fontSize = clamp(finiteNumber(shape.fontSize, 20), 8, 128);
  const color = sanitizeColor(shape.textColor ?? shape.fill, palette.defaultText);
  const wrapWidth = getStandaloneTextWrapWidth(shape);
  const textSvg = renderTextBlock({
    text: asSafeString(shape.text),
    x: 0,
    y: 0,
    width: wrapWidth,
    fontSize,
    color,
    align: shape.textAlign ?? 'left',
    verticalAlign: shape.verticalAlign ?? 'top',
  });
  if (!textSvg) return '';
  return `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}" opacity="${fmt(opacity)}">${textSvg}</g>`;
}

function renderPenShape(shape: Extract<BoardShape, { type: 'pen' }>): string {
  const pts = Array.isArray(shape.points)
    ? shape.points.filter((n) => typeof n === 'number' && Number.isFinite(n))
    : [];
  if (pts.length < 2) return '';
  const stroke = sanitizeColor(shape.stroke, '#0F172A');
  const strokeWidth = Math.max(1, finiteNumber(shape.strokeWidth, 3));
  const opacity = clamp(finiteNumber(shape.opacity, 1), 0, 1);

  if (pts.length < 4) {
    return `<circle cx="${fmt(pts[0])}" cy="${fmt(pts[1])}" r="${fmt(strokeWidth / 2)}" fill="${stroke}" opacity="${fmt(opacity)}"/>`;
  }

  const pairs: string[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    pairs.push(`${fmt(pts[i])},${fmt(pts[i + 1])}`);
  }
  return `<polyline points="${pairs.join(' ')}" fill="none" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round" opacity="${fmt(opacity)}"/>`;
}

function renderArrowheadPolygon(tip: Point, from: Point, stroke: string, strokeWidth: number): string {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) return '';
  const ux = dx / dist;
  const uy = dy / dist;
  const px = -uy;
  const py = ux;
  const length = Math.max(12, strokeWidth * 4);
  const halfWidth = Math.max(5.5, strokeWidth * 1.9);
  const baseX = tip.x - ux * length;
  const baseY = tip.y - uy * length;
  const leftX = baseX + px * halfWidth;
  const leftY = baseY + py * halfWidth;
  const rightX = baseX - px * halfWidth;
  const rightY = baseY - py * halfWidth;

  return `<polygon points="${fmt(tip.x)},${fmt(tip.y)} ${fmt(leftX)},${fmt(leftY)} ${fmt(rightX)},${fmt(rightY)}" fill="${stroke}"/>`;
}

function renderConnectorShape(
  shape: ConnectorShape,
  resolvedPoints: number[],
  palette: ThemePalette,
): string {
  if (resolvedPoints.length < 4) return '';
  const stroke = sanitizeColor(shape.stroke, '#475569');
  const strokeWidth = Math.max(1, finiteNumber(shape.strokeWidth, 2));
  const opacity = clamp(finiteNumber(shape.opacity, 1), 0, 1);
  const dashAttr = dashAttrForStyle(shape.lineStyle, strokeWidth, false);
  const isCurve = shape.routing === 'curve' && resolvedPoints.length >= 8;

  let lineSvg = '';
  let startTangentFrom: Point;
  let startTip: Point;
  let endTangentFrom: Point;
  let endTip: Point;

  if (isCurve) {
    const p0 = { x: resolvedPoints[0], y: resolvedPoints[1] };
    const p1 = { x: resolvedPoints[2], y: resolvedPoints[3] };
    const p2 = { x: resolvedPoints[4], y: resolvedPoints[5] };
    const p3 = { x: resolvedPoints[6], y: resolvedPoints[7] };
    lineSvg = `<path d="M ${fmt(p0.x)} ${fmt(p0.y)} C ${fmt(p1.x)} ${fmt(p1.y)}, ${fmt(p2.x)} ${fmt(p2.y)}, ${fmt(p3.x)} ${fmt(p3.y)}" fill="none" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`;
    startTip = p0;
    startTangentFrom = Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0.5 ? p1 : p3;
    endTip = p3;
    endTangentFrom = Math.hypot(p3.x - p2.x, p3.y - p2.y) > 0.5 ? p2 : p0;
  } else {
    const coords: string[] = [];
    for (let i = 0; i + 1 < resolvedPoints.length; i += 2) {
      coords.push(`${fmt(resolvedPoints[i])},${fmt(resolvedPoints[i + 1])}`);
    }
    lineSvg = `<polyline points="${coords.join(' ')}" fill="none" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`;
    startTip = { x: resolvedPoints[0], y: resolvedPoints[1] };
    startTangentFrom = { x: resolvedPoints[2], y: resolvedPoints[3] };
    endTip = {
      x: resolvedPoints[resolvedPoints.length - 2],
      y: resolvedPoints[resolvedPoints.length - 1],
    };
    endTangentFrom = {
      x: resolvedPoints[resolvedPoints.length - 4],
      y: resolvedPoints[resolvedPoints.length - 3],
    };
  }

  const arrowHead = shape.arrowHead ?? 'end';
  let arrowsSvg = '';
  if (arrowHead === 'end' || arrowHead === 'both') {
    arrowsSvg += renderArrowheadPolygon(endTip, endTangentFrom, stroke, strokeWidth);
  }
  if (arrowHead === 'both') {
    arrowsSvg += renderArrowheadPolygon(startTip, startTangentFrom, stroke, strokeWidth);
  }

  let labelSvg = '';
  const safeLabel = asSafeString(shape.label).trim();
  if (safeLabel) {
    const center = getPathMidpoint(resolvedPoints, shape.routing);
    const fontSize = clamp(finiteNumber(shape.fontSize, 14), 10, 40);
    const lines = wrapTextLines(safeLabel, 180, fontSize, 3);
    if (lines.length > 0) {
      const maxLineW = Math.max(...lines.map((l) => estimateStringWidth(l, fontSize)));
      const pillW = Math.min(196, Math.max(44, maxLineW + 18));
      const pillH = lines.length * fontSize * 1.25 + 10;
      const pillX = center.x - pillW / 2;
      const pillY = center.y - pillH / 2;
      labelSvg =
        `<rect x="${fmt(pillX)}" y="${fmt(pillY)}" width="${fmt(pillW)}" height="${fmt(pillH)}" rx="6" ry="6" fill="${palette.labelPillBg}" stroke="${palette.labelPillBorder}" stroke-width="1"/>` +
        renderTextBlock({
          text: safeLabel,
          x: pillX + 6,
          y: pillY + 4,
          width: pillW - 12,
          height: pillH - 8,
          fontSize,
          color: sanitizeColor(shape.textColor, palette.defaultText),
          align: 'center',
          verticalAlign: 'middle',
          maxLines: 3,
        });
    }
  }

  return `<g opacity="${fmt(opacity)}">${lineSvg}${arrowsSvg}${labelSvg}</g>`;
}

function renderBadgePill(
  x: number,
  y: number,
  label: string,
  bgColor: string,
  textColor: string,
): string {
  const pillW = Math.max(48, label.length * 7.5 + 16);
  return [
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(pillW)}" height="20" rx="6" ry="6" fill="${bgColor}"/>`,
    `<text x="${fmt(x + pillW / 2)}" y="${fmt(y + 14)}" font-family="${DEFAULT_PREVIEW_FONT_FAMILY}" font-size="10" font-weight="bold" fill="${textColor}" text-anchor="middle">${escapeXml(label)}</text>`,
  ].join('');
}

function renderImageCard(shape: Extract<BoardShape, { type: 'image' }>, palette: ThemePalette): string {
  const rawW = finiteNumber(shape.width, 280);
  const rawH = finiteNumber(shape.height, 180);
  const w = Math.max(80, Math.abs(rawW));
  const h = Math.max(64, Math.abs(rawH));
  const ox = rawW < 0 ? -w : 0;
  const oy = rawH < 0 ? -h : 0;
  const opacity = clamp(finiteNumber(shape.opacity, 1), 0, 1);
  // NEVER emit <image href> or external URLs — vector placeholder card only!
  const displayName = truncateText(
    asSafeString(shape.name).trim() || sanitizeResourceLabel(asSafeString(shape.src), 'Image Asset'),
    48,
  );
  const dims = `${Math.round(w)} × ${Math.round(h)}`;

  const iconCx = ox + w / 2;
  const iconCy = oy + Math.max(48, h * 0.44);
  const iconBoxW = Math.min(54, w * 0.28);
  const iconBoxH = Math.min(38, h * 0.28);

  return [
    `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}" opacity="${fmt(opacity)}">`,
    `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="10" ry="10" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="1.5"/>`,
    `<rect x="${fmt(ox + 8)}" y="${fmt(oy + 8)}" width="${fmt(w - 16)}" height="${fmt(Math.max(24, h - 48))}" rx="6" ry="6" fill="${palette.cardSubtleBg}"/>`,
    // Vector mountain + sun glyph
    `<rect x="${fmt(iconCx - iconBoxW / 2)}" y="${fmt(iconCy - iconBoxH / 2)}" width="${fmt(iconBoxW)}" height="${fmt(iconBoxH)}" rx="5" fill="none" stroke="#94A3B8" stroke-width="1.5"/>`,
    `<circle cx="${fmt(iconCx - iconBoxW * 0.18)}" cy="${fmt(iconCy - iconBoxH * 0.14)}" r="${fmt(Math.max(3, iconBoxH * 0.12))}" fill="#94A3B8"/>`,
    `<polygon points="${fmt(iconCx - iconBoxW * 0.36)},${fmt(iconCy + iconBoxH * 0.34)} ${fmt(iconCx - iconBoxW * 0.04)},${fmt(iconCy - iconBoxH * 0.04)} ${fmt(iconCx + iconBoxW * 0.14)},${fmt(iconCy + iconBoxH * 0.16)} ${fmt(iconCx + iconBoxW * 0.26)},${fmt(iconCy + iconBoxH * 0.02)} ${fmt(iconCx + iconBoxW * 0.38)},${fmt(iconCy + iconBoxH * 0.34)}" fill="#94A3B8" opacity="0.8"/>`,
    renderBadgePill(ox + 14, oy + 14, 'IMAGE', '#E0F2FE', '#0369A1'),
    renderTextBlock({
      text: displayName,
      x: ox + 12,
      y: oy + h - 34,
      width: Math.max(40, w - 88),
      height: 22,
      fontSize: 12,
      fontWeight: 'bold',
      color: palette.defaultText,
      align: 'left',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    renderTextBlock({
      text: dims,
      x: ox + w - 78,
      y: oy + h - 34,
      width: 66,
      height: 22,
      fontSize: 10,
      color: palette.mutedText,
      align: 'right',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    '</g>',
  ].join('');
}

function renderVideoCard(shape: Extract<BoardShape, { type: 'video' }>): string {
  const rawW = finiteNumber(shape.width, 280);
  const rawH = finiteNumber(shape.height, 170);
  const w = Math.max(240, Math.abs(rawW));
  const h = Math.max(150, Math.abs(rawH));
  const ox = rawW < 0 ? -w : 0;
  const oy = rawH < 0 ? -h : 0;
  const opacity = clamp(finiteNumber(shape.opacity, 1), 0, 1);
  const displayName = truncateText(
    asSafeString(shape.name).trim() || sanitizeResourceLabel(asSafeString(shape.src), 'Video Clip'),
    48,
  );
  const dims = `${Math.round(w)} × ${Math.round(h)}`;
  const cx = ox + w / 2;
  const cy = oy + h / 2 - 8;

  return [
    `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}" opacity="${fmt(opacity)}">`,
    `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="12" ry="12" fill="#0F172A" stroke="#334155" stroke-width="1.5"/>`,
    renderBadgePill(ox + 14, oy + 14, 'VIDEO', '#334155', '#E2E8F0'),
    `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="22" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.45)" stroke-width="1.5"/>`,
    `<polygon points="${fmt(cx - 6)},${fmt(cy - 10)} ${fmt(cx + 12)},${fmt(cy)} ${fmt(cx - 6)},${fmt(cy + 10)}" fill="#FFFFFF"/>`,
    renderTextBlock({
      text: displayName,
      x: ox + 14,
      y: oy + h - 32,
      width: Math.max(40, w - 96),
      height: 20,
      fontSize: 12,
      fontWeight: 'bold',
      color: '#F8FAFC',
      align: 'left',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    renderTextBlock({
      text: dims,
      x: ox + w - 82,
      y: oy + h - 32,
      width: 68,
      height: 20,
      fontSize: 10,
      color: '#94A3B8',
      align: 'right',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    '</g>',
  ].join('');
}

function renderReferenceCard(
  shape: Extract<BoardShape, { type: 'article' | 'resource' }>,
  palette: ThemePalette,
): string {
  const rawW = finiteNumber(shape.width, 282);
  const rawH = finiteNumber(shape.height, 150);
  const w = Math.max(240, Math.abs(rawW));
  const h = Math.max(150, Math.abs(rawH));
  const ox = rawW < 0 ? -w : 0;
  const oy = rawH < 0 ? -h : 0;

  return [
    `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}">`,
    `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="10" ry="10" fill="${palette.cardBg}" stroke="#C4B5FD" stroke-width="2"/>`,
    renderBadgePill(ox + 14, oy + 14, shape.type === 'article' ? 'ARTICLE' : shape.resourceKind === 'slides' ? 'SLIDES' : 'MIND MAP', '#F5F3FF', '#7C3AED'),
    renderTextBlock({
      text: asSafeString(shape.title).trim() || (shape.type === 'article' ? 'Untitled Article' : 'Untitled'),
      x: ox + 14,
      y: oy + 42,
      width: w - 28,
      height: 44,
      fontSize: 15,
      fontWeight: 'bold',
      color: palette.defaultText,
      align: 'left',
      verticalAlign: 'top',
      maxLines: 2,
    }),
    renderTextBlock({
      text: shape.type === 'article' ? asSafeString(shape.excerpt).trim() || 'Article note' : '',
      x: ox + 14,
      y: oy + 88,
      width: w - 28,
      height: Math.max(24, h - 104),
      fontSize: 12,
      color: palette.mutedText,
      align: 'left',
      verticalAlign: 'top',
      maxLines: 3,
    }),
    '</g>',
  ].join('');
}

function renderBookmarkCard(
  shape: Extract<BoardShape, { type: 'bookmark' }>,
  palette: ThemePalette,
): string {
  const rawW = finiteNumber(shape.width, 280);
  const rawH = finiteNumber(shape.height, 130);
  const w = Math.max(240, Math.abs(rawW));
  const h = Math.max(116, Math.abs(rawH));
  const ox = rawW < 0 ? -w : 0;
  const oy = rawH < 0 ? -h : 0;

  const hostLabel = truncateText(
    asSafeString(shape.siteName).trim() ||
      sanitizeResourceLabel(asSafeString(shape.url), 'Web Link', true),
    40,
  );
  const titleLabel = truncateText(asSafeString(shape.title).trim() || hostLabel, 80);
  const descLabel = asSafeString(shape.description).trim() || hostLabel;

  return [
    `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}">`,
    `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="12" ry="12" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="1.5"/>`,
    renderBadgePill(ox + 14, oy + 14, 'BOOKMARK', '#EFF6FF', '#2563EB'),
    renderTextBlock({
      text: hostLabel,
      x: ox + 102,
      y: oy + 15,
      width: Math.max(40, w - 116),
      height: 18,
      fontSize: 11,
      fontWeight: 'bold',
      color: '#2563EB',
      align: 'right',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    renderTextBlock({
      text: titleLabel,
      x: ox + 14,
      y: oy + 42,
      width: w - 28,
      height: 36,
      fontSize: 14,
      fontWeight: 'bold',
      color: palette.defaultText,
      align: 'left',
      verticalAlign: 'top',
      maxLines: 2,
    }),
    renderTextBlock({
      text: descLabel,
      x: ox + 14,
      y: oy + 80,
      width: w - 28,
      height: Math.max(20, h - 92),
      fontSize: 11,
      color: palette.mutedText,
      align: 'left',
      verticalAlign: 'top',
      maxLines: 2,
    }),
    '</g>',
  ].join('');
}

function renderBoardRefCard(
  shape: Extract<BoardShape, { type: 'boardRef' }>,
  palette: ThemePalette,
): string {
  const rawW = finiteNumber(shape.width, 260);
  const rawH = finiteNumber(shape.height, 130);
  const w = Math.max(240, Math.abs(rawW));
  const h = Math.max(118, Math.abs(rawH));
  const ox = rawW < 0 ? -w : 0;
  const oy = rawH < 0 ? -h : 0;

  return [
    `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}">`,
    `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="12" ry="12" fill="${palette.cardBg}" stroke="#6EE7B7" stroke-width="2"/>`,
    renderBadgePill(ox + 14, oy + 14, 'BOARD', '#ECFDF5', '#059669'),
    renderTextBlock({
      text: asSafeString(shape.title).trim() || 'Linked Board',
      x: ox + 14,
      y: oy + 42,
      width: w - 28,
      height: 38,
      fontSize: 15,
      fontWeight: 'bold',
      color: palette.defaultText,
      align: 'left',
      verticalAlign: 'top',
      maxLines: 2,
    }),
    renderTextBlock({
      text: asSafeString(shape.excerpt).trim() || `${finiteNumber(shape.shapeCount, 0)} shapes`,
      x: ox + 14,
      y: oy + 82,
      width: w - 28,
      height: Math.max(20, h - 94),
      fontSize: 12,
      color: palette.mutedText,
      align: 'left',
      verticalAlign: 'top',
      maxLines: 2,
    }),
    '</g>',
  ].join('');
}

function renderPdfPageCard(shape: Extract<BoardShape, { type: 'pdfPage' }>): string {
  const rawW = finiteNumber(shape.width, 260);
  const rawH = finiteNumber(shape.height, 190);
  const w = Math.max(250, Math.abs(rawW));
  const h = Math.max(180, Math.abs(rawH));
  const ox = rawW < 0 ? -w : 0;
  const oy = rawH < 0 ? -h : 0;

  const fileName = truncateText(
    sanitizeResourceLabel(asSafeString(shape.fileName), 'Document.pdf'),
    36,
  );
  const pageTag = `p.${finiteNumber(shape.pageNumber, 1)}/${finiteNumber(shape.totalPages, 1)}`;
  const headerH = 38;
  const r = 10;
  const headerPath = `M ${fmt(ox)} ${fmt(oy + r)} Q ${fmt(ox)} ${fmt(oy)} ${fmt(ox + r)} ${fmt(oy)} L ${fmt(ox + w - r)} ${fmt(oy)} Q ${fmt(ox + w)} ${fmt(oy)} ${fmt(ox + w)} ${fmt(oy + r)} L ${fmt(ox + w)} ${fmt(oy + headerH)} L ${fmt(ox)} ${fmt(oy + headerH)} Z`;

  return [
    `<g transform="${groupTransform(finiteNumber(shape.x, 0), finiteNumber(shape.y, 0), shape.rotation)}">`,
    `<rect x="${fmt(ox)}" y="${fmt(oy)}" width="${fmt(w)}" height="${fmt(h)}" rx="10" ry="10" fill="#FFFBEB" stroke="#FCD34D" stroke-width="1.5"/>`,
    `<path d="${headerPath}" fill="#FEF3C7"/>`,
    renderBadgePill(ox + 10, oy + 9, 'PDF', '#FDE68A', '#92400E'),
    renderTextBlock({
      text: fileName,
      x: ox + 64,
      y: oy + 10,
      width: Math.max(40, w - 134),
      height: 18,
      fontSize: 11,
      fontWeight: 'bold',
      color: '#92400E',
      align: 'left',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    renderTextBlock({
      text: pageTag,
      x: ox + w - 66,
      y: oy + 10,
      width: 56,
      height: 18,
      fontSize: 11,
      fontWeight: 'bold',
      color: '#B45309',
      align: 'right',
      verticalAlign: 'middle',
      maxLines: 1,
    }),
    renderTextBlock({
      text: asSafeString(shape.excerptText).trim() || 'PDF Page Preview',
      x: ox + 14,
      y: oy + 48,
      width: w - 28,
      height: Math.max(24, h - 62),
      fontSize: 12,
      color: '#334155',
      align: 'left',
      verticalAlign: 'top',
      maxLines: 6,
    }),
    '</g>',
  ].join('');
}

// --- AABB & Viewport Computation ---

function computeUnionBounds(
  shapes: readonly BoardShape[],
  resolvedConnectors: ReadonlyMap<string, number[]>,
): Bounds | null {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;

  const includeRect = (l: number, t: number, r: number, b: number) => {
    left = Math.min(left, l);
    top = Math.min(top, t);
    right = Math.max(right, r);
    bottom = Math.max(bottom, b);
  };

  for (const shape of shapes) {
    if (hasBounds(shape)) {
      const b = getShapeBounds(shape);
      includeRect(b.left, b.top, b.right, b.bottom);
    } else if (shape.type === 'text') {
      const fontSize = clamp(finiteNumber(shape.fontSize, 20), 8, 128);
      const wrapWidth = getStandaloneTextWrapWidth(shape);
      const lines = wrapTextLines(asSafeString(shape.text), wrapWidth, fontSize);
      const estW =
        lines.length > 0
          ? Math.min(wrapWidth, Math.max(40, ...lines.map((l) => estimateStringWidth(l, fontSize))))
          : 80;
      const estH = Math.max(fontSize * 1.4, lines.length * fontSize * 1.25);
      const corners = [
        shapeLocalToBoard(shape, { x: 0, y: 0 }),
        shapeLocalToBoard(shape, { x: estW, y: 0 }),
        shapeLocalToBoard(shape, { x: estW, y: estH }),
        shapeLocalToBoard(shape, { x: 0, y: estH }),
      ];
      includeRect(
        Math.min(...corners.map((c) => c.x)),
        Math.min(...corners.map((c) => c.y)),
        Math.max(...corners.map((c) => c.x)),
        Math.max(...corners.map((c) => c.y)),
      );
    } else if (shape.type === 'pen') {
      const pad = Math.max(2, finiteNumber(shape.strokeWidth, 3) / 2);
      const pts = Array.isArray(shape.points) ? shape.points : [];
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const px = pts[i];
        const py = pts[i + 1];
        if (Number.isFinite(px) && Number.isFinite(py)) {
          includeRect(px - pad, py - pad, px + pad, py + pad);
        }
      }
    } else if (shape.type === 'connector') {
      const pts = resolvedConnectors.get(shape.id) ?? [];
      const pad = Math.max(12, finiteNumber(shape.strokeWidth, 2) * 3);
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const px = pts[i];
        const py = pts[i + 1];
        if (Number.isFinite(px) && Number.isFinite(py)) {
          includeRect(px - pad, py - pad, px + pad, py + pad);
        }
      }
      if (asSafeString(shape.label).trim() && pts.length >= 4) {
        const mid = getPathMidpoint(pts, shape.routing);
        includeRect(mid.x - 100, mid.y - 24, mid.x + 100, mid.y + 24);
      }
    }
  }

  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  return {
    left,
    right: Math.max(right, left + 1),
    top,
    bottom: Math.max(bottom, top + 1),
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  };
}

function fitOutputDimensions(
  rawViewBox: BoardPreviewBBox,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number; viewBox: BoardPreviewBBox } {
  const vbW = Math.max(1, rawViewBox.width);
  const vbH = Math.max(1, rawViewBox.height);

  const fitScale = Math.min(maxWidth / vbW, maxHeight / vbH);
  // Allow modest upscaling (up to 2x) for small boards so text stays crisp, while staying <= maxWidth x maxHeight.
  const scale = Math.min(fitScale, 2);
  const width = clamp(Math.round(vbW * scale), MIN_OUTPUT_WIDTH, maxWidth);
  const height = clamp(Math.round(vbH * scale), MIN_OUTPUT_HEIGHT, maxHeight);

  // Expand viewBox symmetrically to match exact output aspect ratio so canvas background covers 100% with zero distortion.
  const targetRatio = width / height;
  const currentRatio = vbW / vbH;
  let finalX = rawViewBox.x;
  let finalY = rawViewBox.y;
  let finalW = vbW;
  let finalH = vbH;

  if (Math.abs(targetRatio - currentRatio) > 0.001) {
    if (targetRatio > currentRatio) {
      finalW = vbH * targetRatio;
      finalX = rawViewBox.x - (finalW - vbW) / 2;
    } else {
      finalH = vbW / targetRatio;
      finalY = rawViewBox.y - (finalH - vbH) / 2;
    }
  }

  return {
    width,
    height,
    viewBox: { x: finalX, y: finalY, width: finalW, height: finalH },
  };
}

// --- Public Entrypoint ---

export function renderBoardToSvg(
  shapes: readonly BoardShape[],
  options?: BoardPreviewRenderOptions,
): BoardSvgRenderResult {
  const maxWidth = clamp(
    Math.floor(finiteNumber(options?.maxWidth, HARD_MAX_WIDTH)),
    MIN_OUTPUT_WIDTH,
    HARD_MAX_WIDTH,
  );
  const maxHeight = clamp(
    Math.floor(finiteNumber(options?.maxHeight, HARD_MAX_HEIGHT)),
    MIN_OUTPUT_HEIGHT,
    HARD_MAX_HEIGHT,
  );
  const padding = clamp(finiteNumber(options?.padding, DEFAULT_PADDING), 0, 256);
  const theme: BoardPreviewTheme = options?.theme === 'dark' ? 'dark' : 'light';
  const palette = theme === 'dark' ? DARK_THEME : LIGHT_THEME;

  const ordered = orderShapesForRender(shapes);
  const shapeMap = new Map<string, BoardShape>();
  for (const s of ordered) {
    if (typeof s.id === 'string' && s.id) {
      shapeMap.set(s.id, s);
    }
  }

  // Pre-resolve connector geometry once for both AABB calculation and SVG emission.
  const resolvedConnectors = new Map<string, number[]>();
  for (const shape of ordered) {
    if (shape.type === 'connector') {
      resolvedConnectors.set(asSafeString(shape.id), resolveConnectorPoints(shape, shapeMap));
    }
  }

  let croppedBy: BoardPreviewCropMode = 'full';
  let rawViewBox: BoardPreviewBBox;

  const trimmedFrameId = typeof options?.frameId === 'string' ? options.frameId.trim() : '';
  if (trimmedFrameId !== '') {
    const targetFrame = ordered.find(
      (s): s is Extract<BoardShape, { type: 'frame' }> =>
        s.type === 'frame' && s.id === trimmedFrameId,
    );
    if (!targetFrame) {
      throw new PreviewTargetNotFoundError(trimmedFrameId);
    }
    const b = getShapeBounds(targetFrame);
    rawViewBox = {
      x: b.left - padding,
      y: b.top - padding,
      width: b.right - b.left + padding * 2,
      height: b.bottom - b.top + padding * 2,
    };
    croppedBy = 'frame';
  } else if (
    options?.bbox &&
    Number.isFinite(options.bbox.x) &&
    Number.isFinite(options.bbox.y) &&
    Number.isFinite(options.bbox.width) &&
    Number.isFinite(options.bbox.height) &&
    options.bbox.width > 0 &&
    options.bbox.height > 0
  ) {
    const bboxPad = options.padding !== undefined ? padding : 0;
    rawViewBox = {
      x: options.bbox.x - bboxPad,
      y: options.bbox.y - bboxPad,
      width: options.bbox.width + bboxPad * 2,
      height: options.bbox.height + bboxPad * 2,
    };
    croppedBy = 'bbox';
  } else if (ordered.length === 0) {
    const emptyW = Math.min(EMPTY_BOARD_WIDTH, maxWidth);
    const emptyH = Math.min(EMPTY_BOARD_HEIGHT, maxHeight);
    const cardW = Math.min(360, emptyW - 64);
    const cardH = 128;
    const cardX = (emptyW - cardW) / 2;
    const cardY = (emptyH - cardH) / 2;
    const emptySvg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${emptyW}" height="${emptyH}" viewBox="0 0 ${emptyW} ${emptyH}">`,
      `<rect x="0" y="0" width="${emptyW}" height="${emptyH}" fill="${palette.canvasBg}"/>`,
      `<rect x="${fmt(cardX)}" y="${fmt(cardY)}" width="${fmt(cardW)}" height="${fmt(cardH)}" rx="14" ry="14" fill="${palette.emptyCardBg}" stroke="${palette.emptyCardBorder}" stroke-width="1.5" stroke-dasharray="8 5"/>`,
      `<text x="${fmt(emptyW / 2)}" y="${fmt(emptyH / 2 - 6)}" font-family="${DEFAULT_PREVIEW_FONT_FAMILY}" font-size="20" font-weight="bold" fill="${palette.emptyTitleColor}" text-anchor="middle">Empty Board</text>`,
      `<text x="${fmt(emptyW / 2)}" y="${fmt(emptyH / 2 + 22)}" font-family="${DEFAULT_PREVIEW_FONT_FAMILY}" font-size="15" fill="${palette.emptySubColor}" text-anchor="middle">空白画板</text>`,
      '</svg>',
    ].join('');

    return {
      svg: emptySvg,
      width: emptyW,
      height: emptyH,
      shapeCount: 0,
      croppedBy: 'empty',
      viewBox: { x: 0, y: 0, width: emptyW, height: emptyH },
    };
  } else {
    const union = computeUnionBounds(ordered, resolvedConnectors);
    if (!union) {
      rawViewBox = { x: 0, y: 0, width: EMPTY_BOARD_WIDTH, height: EMPTY_BOARD_HEIGHT };
      croppedBy = 'empty';
    } else {
      rawViewBox = {
        x: union.left - padding,
        y: union.top - padding,
        width: union.right - union.left + padding * 2,
        height: union.bottom - union.top + padding * 2,
      };
      croppedBy = 'full';
    }
  }

  const { width, height, viewBox } = fitOutputDimensions(rawViewBox, maxWidth, maxHeight);

  const elements: string[] = [];
  for (const shape of ordered) {
    switch (shape.type) {
      case 'frame':
        elements.push(renderFrameShape(shape, palette));
        break;
      case 'rectangle':
      case 'ellipse':
      case 'diamond':
        elements.push(renderBoxShape(shape, palette));
        break;
      case 'sticky':
        elements.push(renderStickyShape(shape));
        break;
      case 'text':
        elements.push(renderTextShape(shape, palette));
        break;
      case 'pen':
        elements.push(renderPenShape(shape));
        break;
      case 'connector':
        elements.push(
          renderConnectorShape(shape, resolvedConnectors.get(shape.id) ?? [], palette),
        );
        break;
      case 'image':
        elements.push(renderImageCard(shape, palette));
        break;
      case 'video':
        elements.push(renderVideoCard(shape));
        break;
      case 'resource':
      case 'article':
        elements.push(renderReferenceCard(shape, palette));
        break;
      case 'bookmark':
        elements.push(renderBookmarkCard(shape, palette));
        break;
      case 'boardRef':
        elements.push(renderBoardRefCard(shape, palette));
        break;
      case 'pdfPage':
        elements.push(renderPdfPageCard(shape));
        break;
      default:
        break;
    }
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${fmt(viewBox.x)} ${fmt(viewBox.y)} ${fmt(viewBox.width)} ${fmt(viewBox.height)}">`,
    `<rect x="${fmt(viewBox.x)}" y="${fmt(viewBox.y)}" width="${fmt(viewBox.width)}" height="${fmt(viewBox.height)}" fill="${palette.canvasBg}"/>`,
    ...elements,
    '</svg>',
  ].join('');

  return {
    svg,
    width,
    height,
    shapeCount: ordered.length,
    croppedBy,
    viewBox,
  };
}
