import {
  createEmptyLayoutCounts,
  EXTREME_ASPECT_RATIO_LIMIT,
  FRAME_BOUNDS_TOLERANCE_PX,
  FRAME_HEADER_HEIGHT_PX,
  FRAME_INNER_PADDING_PX,
  NODE_OVERLAP_RATIO_THRESHOLD,
  NODE_SEPARATION_GAP_PX,
  TEXT_CJK_WIDTH_FACTOR,
  TEXT_LATIN_WIDTH_FACTOR,
  TEXT_LINE_HEIGHT_FACTOR,
  TEXT_OVERFLOW_TOLERANCE_RATIO,
  type BoardLayoutCheckOptions,
  type BoardLayoutCheckReport,
  type LayoutCheckIssue,
  type LayoutRect,
} from '../../shared/boardLayout';
import type { BoardShape } from '../../src/types';

export type LayoutCheckShapeInput = BoardShape | Record<string, unknown>;

export class LayoutTargetNotFoundError extends Error {
  readonly code = 'layout_target_not_found' as const;
  readonly frameId: string;

  constructor(frameId: string) {
    super(
      frameId
        ? `Frame "${frameId}" was not found on this board`
        : 'Frame target ID must be a non-empty string',
    );
    this.name = 'LayoutTargetNotFoundError';
    this.frameId = frameId;
  }
}

type Aabb = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  area: number;
};

type NormalizedShape = {
  id: string;
  type: string;
  frameId: string | null;
  raw: Record<string, unknown>;
  aabb: Aabb | null;
};

const BOUNDED_NODE_TYPES = new Set([
  'rectangle',
  'ellipse',
  'diamond',
  'sticky',
  'frame',
  'image',
  'article',
  'bookmark',
  'video',
  'boardRef',
  'pdfPage',
]);

const TEXT_BOUNDED_TYPES = new Set(['rectangle', 'ellipse', 'diamond', 'sticky']);

const ELLIPSE_INSCRIBED_FACTOR = 0.76;
const STANDALONE_TEXT_MAX_WRAP_WIDTH_PX = 420;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  return isFiniteNumber(value) ? value : fallback;
}

function asSafeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function readOptionalTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Matches CJK / fullwidth code points rendered at ~1.0em width.
 * Covers U+2E80..U+9FFF, U+AC00..U+D7AF, U+FF00..U+FFEF, plus Hangul Jamo & CJK Compatibility.
 */
export function isFullwidthOrCjkCodePoint(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xff00 && code <= 0xffef) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x1100 && code <= 0x11ff)
  );
}

function stripInlineMarkdownForMetrics(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
}

function cleanMarkdownLinePrefix(rawLine: string): string {
  const trimmedEnd = rawLine.trimEnd();
  if (!trimmedEnd.trim()) return '';
  const heading = trimmedEnd.match(/^#{1,3}\s+(.+)$/);
  if (heading) return stripInlineMarkdownForMetrics(heading[1]);
  const task = trimmedEnd.match(/^[-*+]\s+\[[ xX]\]\s+(.+)$/);
  if (task) return `☐ ${stripInlineMarkdownForMetrics(task[1])}`;
  const unordered = trimmedEnd.match(/^[-*+]\s+(.+)$/);
  if (unordered) return `• ${stripInlineMarkdownForMetrics(unordered[1])}`;
  const ordered = trimmedEnd.match(/^(\d+\.)\s+(.+)$/);
  if (ordered) return `${ordered[1]} ${stripInlineMarkdownForMetrics(ordered[2])}`;
  const quote = trimmedEnd.match(/^>\s*(.+)$/);
  if (quote) return stripInlineMarkdownForMetrics(quote[1]);
  return stripInlineMarkdownForMetrics(trimmedEnd);
}

function getDefaultFontSize(shapeType: string): number {
  switch (shapeType) {
    case 'text':
      return 20;
    case 'sticky':
      return 16;
    default:
      return 16;
  }
}

function readFontSize(raw: Record<string, unknown>, shapeType: string): number {
  if (isFiniteNumber(raw.fontSize) && raw.fontSize > 0) {
    return raw.fontSize;
  }
  return getDefaultFontSize(shapeType);
}

function computeRotatedBoxAabb(
  x: number,
  y: number,
  width: number,
  height: number,
  rotationDeg = 0,
): Aabb {
  const localLeft = Math.min(0, width);
  const localRight = Math.max(0, width);
  const localTop = Math.min(0, height);
  const localBottom = Math.max(0, height);

  if (!rotationDeg || !Number.isFinite(rotationDeg)) {
    const left = x + localLeft;
    const right = x + localRight;
    const top = y + localTop;
    const bottom = y + localBottom;
    const w = Math.max(0, right - left);
    const h = Math.max(0, bottom - top);
    return { left, top, right, bottom, width: w, height: h, area: w * h };
  }

  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const localCorners = [
    { lx: localLeft, ly: localTop },
    { lx: localRight, ly: localTop },
    { lx: localRight, ly: localBottom },
    { lx: localLeft, ly: localBottom },
  ];

  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const c of localCorners) {
    const bx = x + c.lx * cos - c.ly * sin;
    const by = y + c.lx * sin + c.ly * cos;
    if (bx < left) left = bx;
    if (bx > right) right = bx;
    if (by < top) top = by;
    if (by > bottom) bottom = by;
  }

  const w = Math.max(0, right - left);
  const h = Math.max(0, bottom - top);
  return { left, top, right, bottom, width: w, height: h, area: w * h };
}

function computePointsAabb(points: unknown): Aabb | null {
  if (!Array.isArray(points) || points.length < 2) return null;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  let validCount = 0;

  for (let i = 0; i + 1 < points.length; i += 2) {
    const px = points[i];
    const py = points[i + 1];
    if (!isFiniteNumber(px) || !isFiniteNumber(py)) continue;
    validCount += 1;
    if (px < left) left = px;
    if (px > right) right = px;
    if (py < top) top = py;
    if (py > bottom) bottom = py;
  }

  if (validCount === 0) return null;
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return { left, top, right, bottom, width, height, area: width * height };
}

function estimateTextShapeAabb(raw: Record<string, unknown>): Aabb | null {
  if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) return null;
  const fontSize = readFontSize(raw, 'text');
  const rotation = asFiniteNumber(raw.rotation, 0);

  const explicitWidth = isFiniteNumber(raw.width) && Math.abs(raw.width) > 0 ? raw.width : null;
  const explicitHeight = isFiniteNumber(raw.height) && Math.abs(raw.height) > 0 ? raw.height : null;

  if (explicitWidth !== null && explicitHeight !== null) {
    return computeRotatedBoxAabb(raw.x, raw.y, explicitWidth, explicitHeight, rotation);
  }

  const text = asSafeString(raw.text);
  const wrapLimit =
    explicitWidth !== null ? Math.abs(explicitWidth) : STANDALONE_TEXT_MAX_WRAP_WIDTH_PX;
  const metrics = estimateWrappedTextMetrics(text, fontSize, wrapLimit);
  const naturalWidth = Math.max(fontSize, Math.ceil(Math.min(wrapLimit, metrics.maxLineWidth)));

  const estimatedWidth = explicitWidth ?? naturalWidth;
  const estimatedHeight =
    explicitHeight ??
    Math.max(
      Math.ceil(fontSize * TEXT_LINE_HEIGHT_FACTOR),
      Math.ceil(metrics.estimatedHeight),
    );

  return computeRotatedBoxAabb(raw.x, raw.y, estimatedWidth, estimatedHeight, rotation);
}

export function computeShapeAabb(raw: Record<string, unknown>): Aabb | null {
  const type = typeof raw.type === 'string' ? raw.type : '';
  if (type === 'text') {
    return estimateTextShapeAabb(raw);
  }
  if (type === 'pen' || type === 'connector') {
    return computePointsAabb(raw.points);
  }
  if (
    isFiniteNumber(raw.x) &&
    isFiniteNumber(raw.y) &&
    isFiniteNumber(raw.width) &&
    isFiniteNumber(raw.height)
  ) {
    const rotation = isFiniteNumber(raw.rotation) ? raw.rotation : 0;
    return computeRotatedBoxAabb(raw.x, raw.y, raw.width, raw.height, rotation);
  }
  return null;
}

function aabbIntersects(a: Aabb, b: Aabb): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function getTextInnerBounds(
  shapeType: string,
  outerWidth: number,
  outerHeight: number,
): { innerWidth: number; innerHeight: number } {
  const w = Math.abs(outerWidth);
  const h = Math.abs(outerHeight);

  if (shapeType === 'diamond') {
    return {
      innerWidth: w * 0.5,
      innerHeight: h * 0.5,
    };
  }
  if (shapeType === 'ellipse') {
    return {
      innerWidth: Math.min(w - 44, w * ELLIPSE_INSCRIBED_FACTOR),
      innerHeight: Math.min(h - 32, h * ELLIPSE_INSCRIBED_FACTOR),
    };
  }
  if (shapeType === 'sticky') {
    return {
      innerWidth: w - 36,
      innerHeight: h - 36,
    };
  }
  // rectangle default: 16px horizontal and vertical padding per side
  return {
    innerWidth: w - 32,
    innerHeight: h - 32,
  };
}

function outerDimensionsFromInnerText(
  shapeType: string,
  innerWidth: number,
  innerHeight: number,
): { outerWidth: number; outerHeight: number } {
  if (shapeType === 'diamond') {
    return {
      outerWidth: Math.ceil(innerWidth * 2),
      outerHeight: Math.ceil(innerHeight * 2),
    };
  }
  if (shapeType === 'ellipse') {
    return {
      outerWidth: Math.ceil(Math.max(innerWidth + 44, innerWidth / ELLIPSE_INSCRIBED_FACTOR)),
      outerHeight: Math.ceil(Math.max(innerHeight + 32, innerHeight / ELLIPSE_INSCRIBED_FACTOR)),
    };
  }
  if (shapeType === 'sticky') {
    return {
      outerWidth: Math.ceil(innerWidth + 36),
      outerHeight: Math.ceil(innerHeight + 36),
    };
  }
  return {
    outerWidth: Math.ceil(innerWidth + 32),
    outerHeight: Math.ceil(innerHeight + 32),
  };
}

type WrappedTextMetrics = {
  totalLines: number;
  estimatedHeight: number;
  maxLineWidth: number;
  maxUnbreakableTokenWidth: number;
};

type TextToken = {
  kind: 'space' | 'cjk' | 'word';
  text: string;
  width: number;
};

function tokenizeParagraphForWrapping(line: string, fontSize: number): TextToken[] {
  const tokens: TextToken[] = [];
  let wordBuf = '';
  let wordWidth = 0;

  const flushWord = () => {
    if (wordBuf.length > 0) {
      tokens.push({ kind: 'word', text: wordBuf, width: wordWidth });
      wordBuf = '';
      wordWidth = 0;
    }
  };

  for (const ch of line) {
    if (/\s/.test(ch)) {
      flushWord();
      tokens.push({ kind: 'space', text: ch, width: fontSize * TEXT_LATIN_WIDTH_FACTOR });
      continue;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (isFullwidthOrCjkCodePoint(code)) {
      flushWord();
      tokens.push({ kind: 'cjk', text: ch, width: fontSize * TEXT_CJK_WIDTH_FACTOR });
      continue;
    }
    wordBuf += ch;
    wordWidth += fontSize * TEXT_LATIN_WIDTH_FACTOR;
  }

  flushWord();
  return tokens;
}

function estimateWrappedTextMetrics(
  text: string,
  fontSize: number,
  availableWidth: number,
): WrappedTextMetrics {
  const effectiveWidth = Math.max(1, availableWidth);
  const paragraphs = text.split('\n');
  let totalLines = 0;
  let maxLineWidth = 0;
  let maxUnbreakableTokenWidth = 0;

  for (const rawLine of paragraphs) {
    const cleaned = cleanMarkdownLinePrefix(rawLine);
    if (!cleaned) {
      totalLines += 1;
      continue;
    }

    const tokens = tokenizeParagraphForWrapping(cleaned, fontSize);
    let currentLineWidth = 0;
    let paragraphLines = 1;

    for (const token of tokens) {
      if (token.kind !== 'space' && token.width > maxUnbreakableTokenWidth) {
        maxUnbreakableTokenWidth = token.width;
      }

      if (token.kind === 'space') {
        // Leading spaces on a wrapped line are dropped; trailing space does not force a wrap.
        if (currentLineWidth > 0) {
          currentLineWidth += token.width;
        }
        continue;
      }

      if (currentLineWidth === 0) {
        if (token.width <= effectiveWidth) {
          currentLineWidth = token.width;
          if (currentLineWidth > maxLineWidth) maxLineWidth = currentLineWidth;
        } else {
          // Single token overflows the available width: force character-level wrap for height.
          const extraLines = Math.max(1, Math.ceil(token.width / effectiveWidth));
          paragraphLines += extraLines - 1;
          const remainder = token.width - (extraLines - 1) * effectiveWidth;
          currentLineWidth = remainder > 0 ? remainder : effectiveWidth;
          if (token.width > maxLineWidth) maxLineWidth = token.width;
        }
        continue;
      }

      if (currentLineWidth + token.width <= effectiveWidth) {
        currentLineWidth += token.width;
        if (currentLineWidth > maxLineWidth) maxLineWidth = currentLineWidth;
      } else {
        // Wrap onto a new line
        paragraphLines += 1;
        if (token.width <= effectiveWidth) {
          currentLineWidth = token.width;
          if (currentLineWidth > maxLineWidth) maxLineWidth = currentLineWidth;
        } else {
          const extraLines = Math.max(1, Math.ceil(token.width / effectiveWidth));
          paragraphLines += extraLines - 1;
          const remainder = token.width - (extraLines - 1) * effectiveWidth;
          currentLineWidth = remainder > 0 ? remainder : effectiveWidth;
          if (token.width > maxLineWidth) maxLineWidth = token.width;
        }
      }
    }

    totalLines += paragraphLines;
  }

  return {
    totalLines,
    estimatedHeight: totalLines * fontSize * TEXT_LINE_HEIGHT_FACTOR,
    maxLineWidth,
    maxUnbreakableTokenWidth,
  };
}

function computeMinimalSeparationVector(a: Aabb, b: Aabb): { dx: number; dy: number } {
  const candidates: Array<{ dx: number; dy: number; dist: number }> = [
    {
      dx: Math.ceil(a.right + NODE_SEPARATION_GAP_PX - b.left),
      dy: 0,
      dist: Math.abs(Math.ceil(a.right + NODE_SEPARATION_GAP_PX - b.left)),
    },
    {
      dx: 0,
      dy: Math.ceil(a.bottom + NODE_SEPARATION_GAP_PX - b.top),
      dist: Math.abs(Math.ceil(a.bottom + NODE_SEPARATION_GAP_PX - b.top)),
    },
    {
      dx: Math.floor(a.left - NODE_SEPARATION_GAP_PX - b.right),
      dy: 0,
      dist: Math.abs(Math.floor(a.left - NODE_SEPARATION_GAP_PX - b.right)),
    },
    {
      dx: 0,
      dy: Math.floor(a.top - NODE_SEPARATION_GAP_PX - b.bottom),
      dist: Math.abs(Math.floor(a.top - NODE_SEPARATION_GAP_PX - b.bottom)),
    },
  ];

  candidates.sort((c1, c2) => c1.dist - c2.dist);
  return { dx: candidates[0].dx, dy: candidates[0].dy };
}

function normalizeShapes(rawShapes: readonly LayoutCheckShapeInput[]): NormalizedShape[] {
  const result: NormalizedShape[] = [];
  for (let i = 0; i < rawShapes.length; i += 1) {
    const item = rawShapes[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const id = readOptionalTrimmedString(raw.id) ?? `shape-${i}`;
    const type = readOptionalTrimmedString(raw.type) ?? 'unknown';
    const frameId = readOptionalTrimmedString(raw.frameId);
    const aabb = computeShapeAabb(raw);
    result.push({ id, type, frameId, raw, aabb });
  }
  return result;
}

function scopeShapesToFrame(
  allShapes: NormalizedShape[],
  frameId: string,
): NormalizedShape[] {
  const targetFrame = allShapes.find((s) => s.type === 'frame' && s.id === frameId) ?? null;
  if (!targetFrame) {
    throw new LayoutTargetNotFoundError(frameId);
  }
  const selectedIds = new Set<string>([targetFrame.id]);

  for (const shape of allShapes) {
    if (shape.id === frameId) {
      selectedIds.add(shape.id);
      continue;
    }
    if (shape.frameId === frameId) {
      selectedIds.add(shape.id);
      continue;
    }
    if (
      targetFrame.aabb &&
      shape.type !== 'frame' &&
      shape.type !== 'connector' &&
      shape.aabb &&
      aabbIntersects(shape.aabb, targetFrame.aabb)
    ) {
      selectedIds.add(shape.id);
    }
  }

  // Include connectors attached to any in-scope shape or intersecting the frame
  for (const shape of allShapes) {
    if (shape.type !== 'connector') continue;
    const startId = readOptionalTrimmedString(shape.raw.startBindingId);
    const endId = readOptionalTrimmedString(shape.raw.endBindingId);
    if (
      (startId && selectedIds.has(startId)) ||
      (endId && selectedIds.has(endId)) ||
      (targetFrame.aabb && shape.aabb && aabbIntersects(shape.aabb, targetFrame.aabb))
    ) {
      selectedIds.add(shape.id);
    }
  }

  return allShapes.filter((s) => selectedIds.has(s.id));
}

/**
 * Deterministic pure-TypeScript layout quality checker (`AC-17`).
 * Inspects a board or draft snapshot for:
 *  1. `node_overlap`
 *  2. `text_overflow`
 *  3. `frame_out_of_bounds`
 *  4. `dangling_connector`
 *  5. `extreme_aspect_ratio`
 */
export function checkBoardLayout(
  shapes: readonly LayoutCheckShapeInput[],
  options: BoardLayoutCheckOptions = {},
): BoardLayoutCheckReport {
  const allShapes = normalizeShapes(shapes);
  const allShapeIds = new Set(allShapes.map((s) => s.id));
  const allFramesById = new Map<string, NormalizedShape>();
  for (const shape of allShapes) {
    if (shape.type === 'frame') {
      allFramesById.set(shape.id, shape);
    }
  }

  let scopeFrameId: string | null = null;
  if (options.frameId !== undefined) {
    const trimmed = typeof options.frameId === 'string' ? options.frameId.trim() : '';
    if (!trimmed || !allFramesById.has(trimmed)) {
      throw new LayoutTargetNotFoundError(trimmed);
    }
    scopeFrameId = trimmed;
  }
  const scopedShapes = scopeFrameId ? scopeShapesToFrame(allShapes, scopeFrameId) : allShapes;

  const issues: LayoutCheckIssue[] = [];
  const countsByCode = createEmptyLayoutCounts();

  const recordIssue = (issue: LayoutCheckIssue) => {
    issues.push(issue);
    countsByCode[issue.code] += 1;
  };

  // ── 1. node_overlap (all non-frame, non-connector, non-pen content nodes in world coordinates) ──
  // Frame containers themselves are excluded because they intentionally enclose children
  // (and child containment is enforced by `frame_out_of_bounds`). Comparing across all
  // content nodes regardless of `frameId` catches unparented nodes colliding visually with
  // frame children at the same world coordinates.
  const contentNodes: NormalizedShape[] = [];
  for (const shape of scopedShapes) {
    if (shape.type === 'frame' || shape.type === 'connector' || shape.type === 'pen') {
      continue;
    }
    if (!shape.aabb || shape.aabb.area <= 0) continue;
    contentNodes.push(shape);
  }

  for (let i = 0; i < contentNodes.length; i += 1) {
    const a = contentNodes[i];
    const boxA = a.aabb!;
    for (let j = i + 1; j < contentNodes.length; j += 1) {
      const b = contentNodes[j];
      const boxB = b.aabb!;

      const interW = Math.min(boxA.right, boxB.right) - Math.max(boxA.left, boxB.left);
      const interH = Math.min(boxA.bottom, boxB.bottom) - Math.max(boxA.top, boxB.top);
      if (interW <= 0 || interH <= 0) continue;

      const overlapArea = interW * interH;
      const minArea = Math.min(boxA.area, boxB.area);
      if (minArea <= 0) continue;

      const overlapRatio = overlapArea / minArea;
      if (overlapRatio > NODE_OVERLAP_RATIO_THRESHOLD) {
        const translate = computeMinimalSeparationVector(boxA, boxB);
        const roundedArea = Math.round(overlapArea);
        const roundedRatio = Number(overlapRatio.toFixed(3));
        const pct = Math.round(overlapRatio * 100);
        const issueFrameId = a.frameId ?? b.frameId;
        recordIssue({
          code: 'node_overlap',
          severity: 'error',
          shapeIds: [a.id, b.id],
          ...(issueFrameId ? { frameId: issueFrameId } : {}),
          overlapArea: roundedArea,
          overlapRatio: roundedRatio,
          message: `Shapes "${a.id}" and "${b.id}" overlap by ${roundedArea}px² (${pct}% of smaller shape).`,
          suggestion: {
            action: `Translate "${b.id}" by (dx: ${translate.dx}, dy: ${translate.dy}) to separate with a ${NODE_SEPARATION_GAP_PX}px gap.`,
            translate,
          },
        });
      }
    }
  }

  // ── 2. text_overflow (bounded shapes with non-empty text) ──
  for (const shape of scopedShapes) {
    if (!TEXT_BOUNDED_TYPES.has(shape.type)) continue;
    const rawText = asSafeString(shape.raw.text);
    if (!rawText.trim()) continue;
    if (!isFiniteNumber(shape.raw.width) || !isFiniteNumber(shape.raw.height)) continue;

    const absW = Math.abs(shape.raw.width);
    const absH = Math.abs(shape.raw.height);
    const fontSize = readFontSize(shape.raw, shape.type);
    const { innerWidth, innerHeight } = getTextInnerBounds(shape.type, absW, absH);

    const metrics = estimateWrappedTextMetrics(rawText, fontSize, Math.max(1, innerWidth));

    const widthOverflows =
      innerWidth <= 0 ||
      metrics.maxUnbreakableTokenWidth > innerWidth * (1 + TEXT_OVERFLOW_TOLERANCE_RATIO);
    const heightOverflows =
      innerHeight <= 0 ||
      metrics.estimatedHeight > innerHeight * (1 + TEXT_OVERFLOW_TOLERANCE_RATIO);

    if (widthOverflows || heightOverflows) {
      const targetInnerWidth = widthOverflows
        ? Math.ceil(Math.max(metrics.maxUnbreakableTokenWidth, fontSize))
        : Math.max(innerWidth, fontSize);
      const metricsAtTargetWidth = widthOverflows
        ? estimateWrappedTextMetrics(rawText, fontSize, targetInnerWidth)
        : metrics;
      const targetInnerHeight = Math.max(
        Math.max(0, innerHeight),
        Math.ceil(metricsAtTargetWidth.estimatedHeight),
      );
      const outer = outerDimensionsFromInnerText(shape.type, targetInnerWidth, targetInnerHeight);
      const minWidth = Math.max(Math.ceil(absW), outer.outerWidth);
      const minHeight = Math.max(Math.ceil(absH), outer.outerHeight);

      recordIssue({
        code: 'text_overflow',
        severity: 'error',
        shapeIds: [shape.id],
        ...(shape.frameId ? { frameId: shape.frameId } : {}),
        estimatedWidth: Math.ceil(metrics.maxLineWidth),
        estimatedHeight: Math.ceil(metrics.estimatedHeight),
        availableWidth: Math.max(0, Math.floor(innerWidth)),
        availableHeight: Math.max(0, Math.floor(innerHeight)),
        message: `Text in ${shape.type} "${shape.id}" overflows its inner bounds (estimated ${Math.ceil(metrics.maxUnbreakableTokenWidth)}×${Math.ceil(metrics.estimatedHeight)}px vs available ${Math.max(0, Math.floor(innerWidth))}×${Math.max(0, Math.floor(innerHeight))}px).`,
        suggestion: {
          action: `Resize "${shape.id}" to at least ${minWidth}×${minHeight}px (or shorten text / reduce fontSize).`,
          minSize: { minWidth, minHeight },
        },
      });
    }
  }

  // ── 3. frame_out_of_bounds (shapes referencing frameId) ──
  for (const shape of scopedShapes) {
    if (!shape.frameId) continue;
    const parentFrame = allFramesById.get(shape.frameId);
    if (!parentFrame || !parentFrame.aabb) {
      recordIssue({
        code: 'frame_out_of_bounds',
        severity: 'error',
        shapeIds: [shape.id],
        frameId: shape.frameId,
        message: `Shape "${shape.id}" references missing parent frame "${shape.frameId}".`,
        suggestion: {
          action: `Clear frameId on "${shape.id}" or create frame "${shape.frameId}" enclosing it.`,
        },
      });
      continue;
    }

    if (!shape.aabb) continue;
    const f = parentFrame.aabb;
    const c = shape.aabb;

    const minLeft = f.left + FRAME_INNER_PADDING_PX - FRAME_BOUNDS_TOLERANCE_PX;
    const minTop = f.top + FRAME_HEADER_HEIGHT_PX - FRAME_BOUNDS_TOLERANCE_PX;
    const maxRight = f.right - FRAME_INNER_PADDING_PX + FRAME_BOUNDS_TOLERANCE_PX;
    const maxBottom = f.bottom - FRAME_INNER_PADDING_PX + FRAME_BOUNDS_TOLERANCE_PX;

    const exceedsLeft = c.left < minLeft;
    const exceedsTop = c.top < minTop;
    const exceedsRight = c.right > maxRight;
    const exceedsBottom = c.bottom > maxBottom;

    if (exceedsLeft || exceedsTop || exceedsRight || exceedsBottom) {
      const nextLeft = Math.min(Math.floor(f.left), Math.floor(c.left - FRAME_INNER_PADDING_PX));
      const nextTop = Math.min(Math.floor(f.top), Math.floor(c.top - FRAME_HEADER_HEIGHT_PX));
      const nextRight = Math.max(Math.ceil(f.right), Math.ceil(c.right + FRAME_INNER_PADDING_PX));
      const nextBottom = Math.max(
        Math.ceil(f.bottom),
        Math.ceil(c.bottom + FRAME_INNER_PADDING_PX),
      );
      const expandedFrame: LayoutRect = {
        x: nextLeft,
        y: nextTop,
        width: nextRight - nextLeft,
        height: nextBottom - nextTop,
      };

      const overflowSides = [
        exceedsLeft ? 'left' : null,
        exceedsTop ? 'top/header' : null,
        exceedsRight ? 'right' : null,
        exceedsBottom ? 'bottom' : null,
      ].filter((s): s is string => s !== null);

      recordIssue({
        code: 'frame_out_of_bounds',
        severity: 'error',
        shapeIds: [shape.id],
        frameId: shape.frameId,
        message: `Shape "${shape.id}" extends outside parent frame "${shape.frameId}" content area (${overflowSides.join(', ')}).`,
        suggestion: {
          action: `Expand frame "${shape.frameId}" to { x: ${expandedFrame.x}, y: ${expandedFrame.y}, width: ${expandedFrame.width}, height: ${expandedFrame.height} } or move "${shape.id}" inside.`,
          expandedFrame,
        },
      });
    }
  }

  // ── 4. dangling_connector ──
  for (const shape of scopedShapes) {
    if (shape.type !== 'connector') continue;
    const startBindingId = readOptionalTrimmedString(shape.raw.startBindingId);
    const endBindingId = readOptionalTrimmedString(shape.raw.endBindingId);
    const missingBindingIds: string[] = [];

    if (startBindingId && !allShapeIds.has(startBindingId)) {
      missingBindingIds.push(startBindingId);
    }
    if (endBindingId && !allShapeIds.has(endBindingId) && endBindingId !== startBindingId) {
      missingBindingIds.push(endBindingId);
    }

    if (missingBindingIds.length > 0) {
      recordIssue({
        code: 'dangling_connector',
        severity: 'error',
        shapeIds: [shape.id],
        ...(shape.frameId ? { frameId: shape.frameId } : {}),
        message: `Connector "${shape.id}" references missing bound shape ID(s): ${missingBindingIds.join(', ')}.`,
        suggestion: {
          action: `Bind connector "${shape.id}" to existing node IDs or clear dangling startBindingId/endBindingId.`,
          missingBindingIds,
        },
      });
    }
  }

  // ── 5. extreme_aspect_ratio ──
  for (const shape of scopedShapes) {
    if (!BOUNDED_NODE_TYPES.has(shape.type)) continue;
    const rawW = shape.raw.width;
    const rawH = shape.raw.height;
    const absW = isFiniteNumber(rawW) ? Math.abs(rawW) : 0;
    const absH = isFiniteNumber(rawH) ? Math.abs(rawH) : 0;
    const minDim = Math.min(absW, absH);
    const maxDim = Math.max(absW, absH);

    if (minDim <= 0) {
      const balancedWidth = Math.max(120, Math.ceil(absW || 200));
      const balancedHeight = Math.max(60, Math.ceil(absH || 100));
      recordIssue({
        code: 'extreme_aspect_ratio',
        severity: 'error',
        shapeIds: [shape.id],
        ...(shape.frameId ? { frameId: shape.frameId } : {}),
        message: `Shape "${shape.id}" (${shape.type}) has degenerate zero/non-positive dimensions (${absW}×${absH}px).`,
        suggestion: {
          action: `Resize "${shape.id}" to positive balanced dimensions such as ${balancedWidth}×${balancedHeight}px.`,
          balancedSize: { width: balancedWidth, height: balancedHeight },
        },
      });
      continue;
    }

    const aspectRatio = maxDim / minDim;
    if (aspectRatio > EXTREME_ASPECT_RATIO_LIMIT) {
      const roundedRatio = Number(aspectRatio.toFixed(2));
      const balancedSize =
        absW >= absH
          ? { width: Math.ceil(absW), height: Math.ceil(absW / 4) }
          : { width: Math.ceil(absH / 4), height: Math.ceil(absH) };

      recordIssue({
        code: 'extreme_aspect_ratio',
        severity: 'warning',
        shapeIds: [shape.id],
        ...(shape.frameId ? { frameId: shape.frameId } : {}),
        aspectRatio: roundedRatio,
        message: `Shape "${shape.id}" (${shape.type}) has an extreme aspect ratio of ${roundedRatio}:1 (${Math.round(absW)}×${Math.round(absH)}px, limit ${EXTREME_ASPECT_RATIO_LIMIT}:1).`,
        suggestion: {
          action: `Resize "${shape.id}" to more balanced dimensions such as ${balancedSize.width}×${balancedSize.height}px.`,
          balancedSize,
        },
      });
    }
  }

  const issueCount = issues.length;
  const activeBreakdown = (Object.entries(countsByCode) as Array<[string, number]>)
    .filter(([, count]) => count > 0)
    .map(([code, count]) => `${code}=${count}`)
    .join(', ');

  const summary =
    issueCount === 0
      ? `Layout check passed: 0 issues across ${scopedShapes.length} shape(s).`
      : `Found ${issueCount} layout issue(s) across ${scopedShapes.length} shape(s): ${activeBreakdown}.`;

  return {
    ok: issueCount === 0,
    checkedAt: new Date().toISOString(),
    shapeCount: scopedShapes.length,
    issueCount,
    countsByCode,
    issues,
    summary,
  };
}
