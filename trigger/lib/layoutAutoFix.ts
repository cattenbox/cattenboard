import {
  checkBoardLayout,
  type LayoutCheckShapeInput,
} from '../../server/lib/boardLayoutCheck';
import type { BoardLayoutCheckReport, LayoutRect } from '../../shared/boardLayout';
import type { BoardShape } from '../../src/types';

export type LayoutAutoFixOptions = {
  /** Maximum iterative layout repair passes (defaults to 3). */
  maxPasses?: number;
  /** Optional frame scope passed to `checkBoardLayout`. */
  frameId?: string;
};

export type LayoutAutoFixResult<TShape extends LayoutCheckShapeInput = BoardShape> = {
  shapes: TShape[];
  initialReport: BoardLayoutCheckReport;
  finalReport: BoardLayoutCheckReport;
  /** Net number of layout issues resolved between initialReport and finalReport. */
  fixedCount: number;
  /** Total individual deterministic fix operations applied across all passes. */
  appliedFixes: number;
  /** Number of repair passes executed. */
  passes: number;
};

type MutableShapeRecord = Record<string, unknown>;

function cloneShapeRecord(shape: LayoutCheckShapeInput): MutableShapeRecord {
  const raw = shape as MutableShapeRecord;
  const copy: MutableShapeRecord = { ...raw };
  if (Array.isArray(raw.points)) {
    copy.points = [...raw.points];
  }
  if (raw.startAnchor && typeof raw.startAnchor === 'object') {
    copy.startAnchor = { ...(raw.startAnchor as Record<string, unknown>) };
  }
  if (raw.endAnchor && typeof raw.endAnchor === 'object') {
    copy.endAnchor = { ...(raw.endAnchor as Record<string, unknown>) };
  }
  return copy;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readOptionalTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function indexShapesById(shapes: MutableShapeRecord[]): Map<string, MutableShapeRecord> {
  const map = new Map<string, MutableShapeRecord>();
  for (let i = 0; i < shapes.length; i += 1) {
    const shape = shapes[i];
    const id = readOptionalTrimmedString(shape.id) ?? `shape-${i}`;
    map.set(id, shape);
  }
  return map;
}

function applyDanglingConnectorFixes(
  shapes: MutableShapeRecord[],
  report: BoardLayoutCheckReport,
): { shapes: MutableShapeRecord[]; fixes: number } {
  const danglingIssues = report.issues.filter((i) => i.code === 'dangling_connector');
  if (danglingIssues.length === 0) return { shapes, fixes: 0 };

  const byId = indexShapesById(shapes);
  const removeIds = new Set<string>();
  let fixes = 0;

  for (const issue of danglingIssues) {
    const connectorId = issue.shapeIds[0];
    if (!connectorId) continue;
    const connector = byId.get(connectorId);
    if (!connector || connector.type !== 'connector') continue;

    const missing = new Set(issue.suggestion.missingBindingIds ?? []);
    const startId = readOptionalTrimmedString(connector.startBindingId);
    const endId = readOptionalTrimmedString(connector.endBindingId);
    const startMissing = Boolean(startId && missing.has(startId));
    const endMissing = Boolean(endId && missing.has(endId));
    const hasValidPoints =
      Array.isArray(connector.points) &&
      connector.points.length >= 4 &&
      connector.points.every((p) => isFiniteNumber(p));

    // Remove completely broken connectors (both endpoints bound & missing, or missing valid points)
    if ((startMissing && endMissing) || !hasValidPoints) {
      removeIds.add(connectorId);
      fixes += 1;
      continue;
    }

    if (startMissing) {
      delete connector.startBindingId;
      delete connector.startBindingPoint;
      delete connector.startAnchor;
      fixes += 1;
    }
    if (endMissing) {
      delete connector.endBindingId;
      delete connector.endBindingPoint;
      delete connector.endAnchor;
      fixes += 1;
    }
  }

  if (removeIds.size === 0) return { shapes, fixes };

  const remaining = shapes.filter((shape, idx) => {
    const id = readOptionalTrimmedString(shape.id) ?? `shape-${idx}`;
    return !removeIds.has(id);
  });
  return { shapes: remaining, fixes };
}

function applyAspectRatioFixes(
  shapes: MutableShapeRecord[],
  report: BoardLayoutCheckReport,
): number {
  const aspectIssues = report.issues.filter((i) => i.code === 'extreme_aspect_ratio');
  if (aspectIssues.length === 0) return 0;

  const byId = indexShapesById(shapes);
  let fixes = 0;

  for (const issue of aspectIssues) {
    const shapeId = issue.shapeIds[0];
    const balanced = issue.suggestion.balancedSize;
    if (!shapeId || !balanced) continue;
    const shape = byId.get(shapeId);
    if (!shape) continue;

    const currentW = isFiniteNumber(shape.width) ? shape.width : 0;
    const currentH = isFiniteNumber(shape.height) ? shape.height : 0;
    const nextW = Math.max(1, Math.ceil(balanced.width));
    const nextH = Math.max(1, Math.ceil(balanced.height));

    if (Math.abs(currentW) !== nextW || Math.abs(currentH) !== nextH) {
      shape.width = currentW < 0 ? -nextW : nextW;
      shape.height = currentH < 0 ? -nextH : nextH;
      fixes += 1;
    }
  }

  return fixes;
}

function applyTextOverflowFixes(
  shapes: MutableShapeRecord[],
  report: BoardLayoutCheckReport,
): number {
  const overflowIssues = report.issues.filter((i) => i.code === 'text_overflow');
  if (overflowIssues.length === 0) return 0;

  const byId = indexShapesById(shapes);
  let fixes = 0;

  for (const issue of overflowIssues) {
    const shapeId = issue.shapeIds[0];
    const minSize = issue.suggestion.minSize;
    if (!shapeId || !minSize) continue;
    const shape = byId.get(shapeId);
    if (!shape) continue;

    const currentW = isFiniteNumber(shape.width) ? shape.width : 0;
    const currentH = isFiniteNumber(shape.height) ? shape.height : 0;
    const targetW = Math.max(Math.abs(currentW), Math.ceil(minSize.minWidth));
    const targetH = Math.max(Math.abs(currentH), Math.ceil(minSize.minHeight));

    if (targetW > Math.abs(currentW) || targetH > Math.abs(currentH)) {
      shape.width = currentW < 0 ? -targetW : targetW;
      shape.height = currentH < 0 ? -targetH : targetH;
      fixes += 1;
    }
  }

  return fixes;
}

function applyNodeOverlapFixes(
  shapes: MutableShapeRecord[],
  report: BoardLayoutCheckReport,
): number {
  const overlapIssues = report.issues.filter((i) => i.code === 'node_overlap');
  if (overlapIssues.length === 0) return 0;

  const byId = indexShapesById(shapes);
  // Translate each overlapping second shape at most once per sub-pass to avoid oscillation/overshoot.
  const translatedIds = new Set<string>();
  let fixes = 0;

  for (const issue of overlapIssues) {
    const targetId = issue.shapeIds[1];
    const translate = issue.suggestion.translate;
    if (!targetId || !translate) continue;
    if (translatedIds.has(targetId)) continue;
    if (translate.dx === 0 && translate.dy === 0) continue;

    const shape = byId.get(targetId);
    if (!shape || !isFiniteNumber(shape.x) || !isFiniteNumber(shape.y)) continue;

    shape.x = shape.x + translate.dx;
    shape.y = shape.y + translate.dy;
    translatedIds.add(targetId);
    fixes += 1;
  }

  return fixes;
}

function applyFrameOutOfBoundsFixes(
  shapes: MutableShapeRecord[],
  report: BoardLayoutCheckReport,
): number {
  const frameIssues = report.issues.filter((i) => i.code === 'frame_out_of_bounds');
  if (frameIssues.length === 0) return 0;

  const byId = indexShapesById(shapes);
  const expandedByFrameId = new Map<string, LayoutRect>();
  let fixes = 0;

  for (const issue of frameIssues) {
    const expanded = issue.suggestion.expandedFrame;
    const frameId = issue.frameId;

    if (frameId && expanded && byId.get(frameId)?.type === 'frame') {
      const existing = expandedByFrameId.get(frameId);
      if (!existing) {
        expandedByFrameId.set(frameId, { ...expanded });
      } else {
        const left = Math.min(existing.x, expanded.x);
        const top = Math.min(existing.y, expanded.y);
        const right = Math.max(existing.x + existing.width, expanded.x + expanded.width);
        const bottom = Math.max(existing.y + existing.height, expanded.y + expanded.height);
        expandedByFrameId.set(frameId, {
          x: left,
          y: top,
          width: right - left,
          height: bottom - top,
        });
      }
      continue;
    }

    // Orphaned child pointing to a non-existent frame: clear dangling `frameId`
    const childId = issue.shapeIds[0];
    if (childId) {
      const child = byId.get(childId);
      if (child && child.frameId !== undefined) {
        delete child.frameId;
        fixes += 1;
      }
    }
  }

  for (const [frameId, rect] of expandedByFrameId) {
    const frame = byId.get(frameId);
    if (!frame) continue;
    const changed =
      frame.x !== rect.x ||
      frame.y !== rect.y ||
      frame.width !== rect.width ||
      frame.height !== rect.height;
    if (changed) {
      frame.x = rect.x;
      frame.y = rect.y;
      frame.width = rect.width;
      frame.height = rect.height;
      fixes += 1;
    }
  }

  return fixes;
}

/**
 * Pure deterministic layout post-processor reusing `checkBoardLayout`.
 * Resolves `dangling_connector`, `extreme_aspect_ratio`, `text_overflow`, `node_overlap`
 * (iteratively up to `maxPasses`), and `frame_out_of_bounds`, without mutating the input array.
 */
export function autoFixBoardLayout<TShape extends LayoutCheckShapeInput = BoardShape>(
  shapes: readonly TShape[],
  options: LayoutAutoFixOptions = {},
): LayoutAutoFixResult<TShape> {
  const maxPasses = Math.max(1, options.maxPasses ?? 3);
  const checkOptions = options.frameId !== undefined ? { frameId: options.frameId } : {};

  let working: MutableShapeRecord[] = shapes.map(cloneShapeRecord);
  const initialReport = checkBoardLayout(working, checkOptions);

  if (initialReport.issueCount === 0) {
    return {
      shapes: working as unknown as TShape[],
      initialReport,
      finalReport: initialReport,
      fixedCount: 0,
      appliedFixes: 0,
      passes: 0,
    };
  }

  let currentReport = initialReport;
  let appliedFixes = 0;
  let passes = 0;

  for (let pass = 1; pass <= maxPasses && currentReport.issueCount > 0; pass += 1) {
    passes = pass;
    let passFixes = 0;

    // 1. Clean up dangling connectors, degenerate/extreme aspect ratios, and text overflow first
    //    so downstream overlap and frame containment checks operate on final node dimensions.
    const connectorResult = applyDanglingConnectorFixes(working, currentReport);
    working = connectorResult.shapes;
    passFixes += connectorResult.fixes;
    passFixes += applyAspectRatioFixes(working, currentReport);
    passFixes += applyTextOverflowFixes(working, currentReport);

    if (passFixes > 0) {
      currentReport = checkBoardLayout(working, checkOptions);
    }

    // 2. Iteratively separate overlapping nodes (up to 3 inner steps per pass for 3+ clusters).
    for (let overlapStep = 0; overlapStep < 3 && currentReport.countsByCode.node_overlap > 0; overlapStep += 1) {
      const overlapFixes = applyNodeOverlapFixes(working, currentReport);
      if (overlapFixes === 0) break;
      passFixes += overlapFixes;
      currentReport = checkBoardLayout(working, checkOptions);
    }

    // 3. Expand parent frames to enclose resized and shifted children (or clear orphaned frameIds).
    if (currentReport.countsByCode.frame_out_of_bounds > 0) {
      const frameFixes = applyFrameOutOfBoundsFixes(working, currentReport);
      if (frameFixes > 0) {
        passFixes += frameFixes;
        currentReport = checkBoardLayout(working, checkOptions);
      }
    }

    appliedFixes += passFixes;
    if (passFixes === 0) {
      break;
    }
  }

  const finalReport = currentReport;
  const fixedCount = Math.max(0, initialReport.issueCount - finalReport.issueCount);

  return {
    shapes: working as unknown as TShape[],
    initialReport,
    finalReport,
    fixedCount,
    appliedFixes,
    passes,
  };
}
