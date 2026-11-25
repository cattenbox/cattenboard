import type { BoardShape } from '@/types';
import { getShapeBounds, hasBounds } from './canvasGeometry';
import { translateShape } from './selectionGeometry';

export type FrameShape = Extract<BoardShape, { type: 'frame' }>;

export type AiClusterGroupInput = {
  title: string;
  color?: string;
  itemIds: string[];
};

const FRAME_PADDING_X = 36;
const FRAME_PADDING_TOP = 56;
const FRAME_PADDING_BOTTOM = 36;
const CLUSTER_COLORS = ['#eff6ff', '#f5f3ff', '#ecfdf5', '#fffbeb', '#fff1f2', '#ecfeff'];
const CLUSTER_STROKES = ['#93c5fd', '#c4b5fd', '#6ee7b7', '#fcd34d', '#fda4af', '#67e8f9'];

export function isFrameShape(shape: BoardShape): shape is FrameShape {
  return shape.type === 'frame';
}

/**
 * Keeps all `frame` shapes behind non-frame shapes so container backgrounds
 * never obscure nodes placed inside them, while preserving relative order
 * among frames and among non-frames. Returns the original array if unchanged.
 */
export function enforceFrameStackingOrder(shapes: BoardShape[]): BoardShape[] {
  let seenNonFrame = false;
  let needsReorder = false;
  for (const shape of shapes) {
    if (shape.type === 'frame') {
      if (seenNonFrame) {
        needsReorder = true;
        break;
      }
    } else {
      seenNonFrame = true;
    }
  }
  if (!needsReorder) return shapes;

  const frames = shapes.filter((shape) => shape.type === 'frame');
  const others = shapes.filter((shape) => shape.type !== 'frame');
  return [...frames, ...others];
}

function normalizedFrameRect(frame: FrameShape) {
  const left = Math.min(frame.x, frame.x + frame.width);
  const right = Math.max(frame.x, frame.x + frame.width);
  const top = Math.min(frame.y, frame.y + frame.height);
  const bottom = Math.max(frame.y, frame.y + frame.height);
  return { left, right, top, bottom };
}

function getShapeCenterForFrame(shape: BoardShape): { x: number; y: number } | null {
  if (shape.type === 'frame') return null;
  if (hasBounds(shape)) {
    const bounds = getShapeBounds(shape);
    return { x: bounds.centerX, y: bounds.centerY };
  }
  if (shape.type === 'text') {
    return { x: shape.x + 120, y: shape.y + 32 };
  }
  if (shape.type === 'pen' && shape.points.length >= 2) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < shape.points.length; i += 2) {
      minX = Math.min(minX, shape.points[i]);
      maxX = Math.max(maxX, shape.points[i]);
      minY = Math.min(minY, shape.points[i + 1]);
      maxY = Math.max(maxY, shape.points[i + 1]);
    }
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  }
  return null;
}

/**
 * Updates `frameId` on moved non-frame shapes based on which frame contains
 * their center point (preferring the topmost containing frame).
 */
export function rebindShapesToContainingFrames(shapes: BoardShape[], movedIds: ReadonlySet<string>): BoardShape[] {
  if (movedIds.size === 0) return shapes;
  const frames = shapes.filter(isFrameShape);
  let changed = false;

  const next = shapes.map((shape) => {
    if (shape.type === 'frame' || shape.type === 'connector' || !movedIds.has(shape.id)) {
      return shape;
    }
    const center = getShapeCenterForFrame(shape);
    if (!center) return shape;

    let matchedFrameId: string | undefined;
    for (let index = frames.length - 1; index >= 0; index -= 1) {
      const frame = frames[index];
      const rect = normalizedFrameRect(frame);
      if (center.x >= rect.left && center.x <= rect.right && center.y >= rect.top && center.y <= rect.bottom) {
        matchedFrameId = frame.id;
        break;
      }
    }

    if (shape.frameId === matchedFrameId) return shape;
    changed = true;
    if (!matchedFrameId) {
      const { frameId: _removed, ...rest } = shape;
      return rest as BoardShape;
    }
    return { ...shape, frameId: matchedFrameId };
  });

  return changed ? next : shapes;
}

/**
 * Expands `ids` to include unlocked child shapes belonging to any selected frame,
 * so dragging or deleting a frame moves/removes its contents coherently.
 */
export function expandIdsWithFrameChildren(shapes: BoardShape[], ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  const frameIds = new Set<string>();
  const seen = new Set(ids);

  for (const shape of shapes) {
    if (shape.type === 'frame' && seen.has(shape.id)) {
      frameIds.add(shape.id);
    }
  }
  if (frameIds.size === 0) return [...ids];

  const expanded = [...ids];
  for (const shape of shapes) {
    if (!seen.has(shape.id) && !shape.locked && shape.frameId && frameIds.has(shape.frameId)) {
      seen.add(shape.id);
      expanded.push(shape.id);
    }
  }
  return expanded;
}

/**
 * Wraps the selected non-frame shapes inside a newly created Frame and binds
 * their `frameId` to it.
 */
export function frameSelection(
  shapes: BoardShape[],
  selectedIds: readonly string[],
  createId: (prefix: string) => string,
  defaultTitle = 'Frame',
): { shapes: BoardShape[]; frameId: string } | null {
  const selectedSet = new Set(selectedIds);
  const targets = shapes.filter((shape) => selectedSet.has(shape.id) && shape.type !== 'frame' && !shape.locked);
  if (targets.length === 0) return null;

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const shape of targets) {
    if (hasBounds(shape)) {
      const b = getShapeBounds(shape);
      left = Math.min(left, b.left);
      top = Math.min(top, b.top);
      right = Math.max(right, b.right);
      bottom = Math.max(bottom, b.bottom);
    } else if (shape.type === 'text') {
      left = Math.min(left, shape.x);
      top = Math.min(top, shape.y);
      right = Math.max(right, shape.x + 320);
      bottom = Math.max(bottom, shape.y + 80);
    } else if (shape.type === 'pen' || shape.type === 'connector') {
      for (let i = 0; i + 1 < shape.points.length; i += 2) {
        left = Math.min(left, shape.points[i]);
        right = Math.max(right, shape.points[i]);
        top = Math.min(top, shape.points[i + 1]);
        bottom = Math.max(bottom, shape.points[i + 1]);
      }
    }
  }

  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;

  const existingFrameCount = shapes.filter(isFrameShape).length;
  const frameId = createId('frame');
  const frame: FrameShape = {
    id: frameId,
    type: 'frame',
    x: Math.round(left - FRAME_PADDING_X),
    y: Math.round(top - FRAME_PADDING_TOP),
    width: Math.max(320, Math.round(right - left + FRAME_PADDING_X * 2)),
    height: Math.max(220, Math.round(bottom - top + FRAME_PADDING_TOP + FRAME_PADDING_BOTTOM)),
    title: `${defaultTitle} ${existingFrameCount + 1}`,
    fill: '#f8fafc',
    stroke: '#cbd5e1',
    opacity: 0.92,
    order: existingFrameCount + 1,
  };

  const targetIdSet = new Set(targets.map((s) => s.id));
  const updated = shapes.map((shape) =>
    targetIdSet.has(shape.id) && shape.type !== 'connector' ? { ...shape, frameId } : shape,
  );

  return {
    frameId,
    shapes: enforceFrameStackingOrder([frame, ...updated]),
  };
}

/**
 * Presentation slide order: explicit `order` first, then visual reading order (top-to-bottom, left-to-right).
 */
export function getOrderedFrames(shapes: BoardShape[]): FrameShape[] {
  return shapes
    .filter(isFrameShape)
    .slice()
    .sort((a, b) => {
      const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
      const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      if (Math.abs(a.y - b.y) > 40) return a.y - b.y;
      return a.x - b.x;
    });
}

/**
 * Arranges clustered shapes into side-by-side themed Frames and appends an
 * optional AI synthesis sticky card beside the clusters.
 */
export function applyAiClustersToShapes(
  shapes: BoardShape[],
  clusters: readonly AiClusterGroupInput[],
  summary: string | undefined,
  actionItems: readonly string[] | undefined,
  createId: (prefix: string) => string,
): { shapes: BoardShape[]; createdFrameIds: string[] } {
  const validClusters = clusters.filter((c) => c.itemIds.length > 0);
  if (validClusters.length === 0) return { shapes, createdFrameIds: [] };

  const allClusteredIds = new Set(validClusters.flatMap((c) => c.itemIds));
  const clusteredShapes = shapes.filter((s) => allClusteredIds.has(s.id) && s.type !== 'frame' && s.type !== 'connector');
  if (clusteredShapes.length === 0) return { shapes, createdFrameIds: [] };

  // Anchor layout around the centroid of the selected items.
  let sumX = 0;
  let sumY = 0;
  for (const s of clusteredShapes) {
    if ('x' in s) {
      sumX += s.x;
      sumY += s.y;
    }
  }
  const anchorX = Math.round(sumX / clusteredShapes.length);
  const anchorY = Math.round(sumY / clusteredShapes.length);

  const shapeMap = new Map(shapes.map((s) => [s.id, s]));
  const updatedById = new Map<string, BoardShape>();
  const newFrames: FrameShape[] = [];
  const createdFrameIds: string[] = [];

  const CARD_GAP = 24;
  const FRAME_GAP = 56;
  let cursorX = anchorX - Math.round((validClusters.length * 460) / 2);
  const baseOrder = shapes.filter(isFrameShape).length;

  validClusters.forEach((cluster, clusterIndex) => {
    const members = cluster.itemIds
      .map((id) => shapeMap.get(id))
      .filter((s): s is BoardShape => Boolean(s && s.type !== 'frame' && s.type !== 'connector'));
    if (members.length === 0) return;

    const cols = members.length <= 2 ? members.length : 2;
    const cellW = 240;
    const cellH = 160;
    const frameId = createId('frame');
    createdFrameIds.push(frameId);

    members.forEach((member, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const targetX = cursorX + FRAME_PADDING_X + col * (cellW + CARD_GAP);
      const targetY = anchorY + FRAME_PADDING_TOP + row * (cellH + CARD_GAP);
      if ('x' in member && 'y' in member) {
        const moved = translateShape(member, targetX - member.x, targetY - member.y);
        updatedById.set(member.id, { ...moved, frameId });
      }
    });

    const rows = Math.ceil(members.length / cols);
    const frameWidth = FRAME_PADDING_X * 2 + cols * cellW + (cols - 1) * CARD_GAP;
    const frameHeight = FRAME_PADDING_TOP + FRAME_PADDING_BOTTOM + rows * cellH + (rows - 1) * CARD_GAP;

    newFrames.push({
      id: frameId,
      type: 'frame',
      x: cursorX,
      y: anchorY,
      width: frameWidth,
      height: frameHeight,
      title: cluster.title || `Theme ${clusterIndex + 1}`,
      fill: CLUSTER_COLORS[clusterIndex % CLUSTER_COLORS.length],
      stroke: CLUSTER_STROKES[clusterIndex % CLUSTER_STROKES.length],
      opacity: 0.9,
      order: baseOrder + clusterIndex + 1,
    });

    cursorX += frameWidth + FRAME_GAP;
  });

  const extraShapes: BoardShape[] = [];
  const summaryLines: string[] = [];
  if (summary?.trim()) summaryLines.push(`**Summary**\n${summary.trim()}`);
  if (actionItems?.length) {
    summaryLines.push(`**Next Steps**\n${actionItems.map((item) => `- ${item}`).join('\n')}`);
  }
  if (summaryLines.length > 0) {
    extraShapes.push({
      id: createId('sticky'),
      type: 'sticky',
      x: cursorX,
      y: anchorY,
      width: 300,
      height: 260,
      fill: '#fef9c3',
      text: summaryLines.join('\n\n'),
      textColor: '#1e293b',
      fontSize: 16,
      textAlign: 'left',
      verticalAlign: 'top',
    });
  }

  const merged = shapes.map((s) => updatedById.get(s.id) ?? s);
  return {
    createdFrameIds,
    shapes: enforceFrameStackingOrder([...newFrames, ...merged, ...extraShapes]),
  };
}
