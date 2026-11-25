import type { BoardShape, Point } from '@/types';
import { getShapeBounds, hasBounds, translateConnectorPoints } from './canvasGeometry';

export type GeneratedMindmapNode = {
  id: string;
  title: string;
  description?: string;
  children?: GeneratedMindmapNode[];
};

const ROOT_WIDTH = 260;
const ROOT_HEIGHT = 96;
const BRANCH_WIDTH = 232;
const LEAF_WIDTH = 212;
const H_GAP = 112;
const V_GAP = 28;
const COLLISION_MARGIN = 48;

const BRANCH_PALETTES = [
  {
    branchFill: '#eff6ff',
    branchStroke: '#2563eb',
    branchText: '#172554',
    leafFill: '#f8fafc',
    leafStroke: '#60a5fa',
    leafText: '#1e3a8a',
  },
  {
    branchFill: '#f5f3ff',
    branchStroke: '#7c3aed',
    branchText: '#2e1065',
    leafFill: '#faf5ff',
    leafStroke: '#a78bfa',
    leafText: '#4c1d95',
  },
  {
    branchFill: '#ecfdf5',
    branchStroke: '#059669',
    branchText: '#064e3b',
    leafFill: '#f0fdf4',
    leafStroke: '#34d399',
    leafText: '#065f46',
  },
  {
    branchFill: '#fff7ed',
    branchStroke: '#ea580c',
    branchText: '#431407',
    leafFill: '#fffbeb',
    leafStroke: '#fb923c',
    leafText: '#7c2d12',
  },
  {
    branchFill: '#ecfeff',
    branchStroke: '#0891b2',
    branchText: '#164e63',
    leafFill: '#f0fdfa',
    leafStroke: '#22d3ee',
    leafText: '#155e75',
  },
  {
    branchFill: '#fff1f2',
    branchStroke: '#e11d48',
    branchText: '#4c0519',
    leafFill: '#fdf2f8',
    leafStroke: '#fb7185',
    leafText: '#881337',
  },
] as const;

type MeasuredMindmapNode = {
  node: GeneratedMindmapNode;
  shapeId: string;
  width: number;
  height: number;
  span: number;
  children: MeasuredMindmapNode[];
};

function getMindmapNodeDimensions(node: GeneratedMindmapNode, depth: number): { width: number; height: number } {
  if (depth === 0) {
    return { width: ROOT_WIDTH, height: node.description?.trim() ? 112 : ROOT_HEIGHT };
  }
  if (depth === 1) {
    return { width: BRANCH_WIDTH, height: node.description?.trim() ? 104 : 80 };
  }
  return { width: LEAF_WIDTH, height: node.description?.trim() ? 92 : 68 };
}

function measureSubtree(
  node: GeneratedMindmapNode,
  depth: number,
  usedIds: Set<string>,
  counter: { value: number },
): MeasuredMindmapNode {
  counter.value += 1;
  const rawId = (node.id || `node-${counter.value}`).trim().replace(/[^a-zA-Z0-9_-]/g, '-');
  let uniqueKey = rawId || `node-${counter.value}`;
  while (usedIds.has(uniqueKey)) {
    counter.value += 1;
    uniqueKey = `${rawId}-${counter.value}`;
  }
  usedIds.add(uniqueKey);

  const { width, height } = getMindmapNodeDimensions(node, depth);
  const children = (node.children ?? [])
    .filter((child) => Boolean(child?.title?.trim()))
    .map((child) => measureSubtree(child, depth + 1, usedIds, counter));

  const childrenTotalSpan =
    children.length > 0
      ? children.reduce((acc, child) => acc + child.span, 0) + (children.length - 1) * V_GAP
      : 0;

  return {
    node,
    shapeId: `mindmap-node-${uniqueKey}`,
    width,
    height,
    span: Math.max(height, childrenTotalSpan),
    children,
  };
}

/**
 * Lays out a clean, non-overlapping balanced horizontal mindmap centered around `(0, 0)`,
 * computing subtree vertical spans bottom-up and connecting parent → child with curved arrows.
 */
export function buildMindmapShapes(root: GeneratedMindmapNode, boardTitle?: string): BoardShape[] {
  if (!root?.title?.trim()) return [];

  const usedIds = new Set<string>();
  const counter = { value: 0 };
  const measuredRoot = measureSubtree(root, 0, usedIds, counter);

  const nodeShapes: BoardShape[] = [];
  const edgeShapes: BoardShape[] = [];
  let edgeIndex = 0;

  const rootX = -measuredRoot.width / 2;
  const rootY = -measuredRoot.height / 2;
  const rootText = `**${root.title.trim()}**${root.description?.trim() ? `\n${root.description.trim()}` : ''}`;

  nodeShapes.push({
    id: measuredRoot.shapeId,
    type: 'rectangle',
    x: rootX,
    y: rootY,
    width: measuredRoot.width,
    height: measuredRoot.height,
    fill: '#1e293b',
    stroke: '#0f172a',
    strokeWidth: 2.5,
    opacity: 1,
    text: rootText,
    textColor: '#f8fafc',
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 20,
    textAlign: 'center',
    verticalAlign: 'middle',
  });

  // Balance top-level branches across right (+1) and left (-1) wings by subtree vertical span.
  const rightBranches: Array<{ subtree: MeasuredMindmapNode; paletteIdx: number }> = [];
  const leftBranches: Array<{ subtree: MeasuredMindmapNode; paletteIdx: number }> = [];
  let rightSpan = 0;
  let leftSpan = 0;

  measuredRoot.children.forEach((child, idx) => {
    if (idx === 0 || rightSpan <= leftSpan) {
      rightBranches.push({ subtree: child, paletteIdx: idx });
      rightSpan += child.span + (rightBranches.length > 1 ? V_GAP : 0);
    } else {
      leftBranches.push({ subtree: child, paletteIdx: idx });
      leftSpan += child.span + (leftBranches.length > 1 ? V_GAP : 0);
    }
  });

  const placeSubtree = (
    item: MeasuredMindmapNode,
    depth: number,
    direction: 1 | -1,
    anchorEdgeX: number,
    topY: number,
    paletteIdx: number,
    parentShapeId: string,
    parentAttachPoint: Point,
  ) => {
    const palette = BRANCH_PALETTES[paletteIdx % BRANCH_PALETTES.length];
    const centerY = topY + item.span / 2;
    const x = direction === 1 ? anchorEdgeX + H_GAP : anchorEdgeX - H_GAP - item.width;
    const y = centerY - item.height / 2;

    const isBranch = depth === 1;
    const text = isBranch
      ? `**${item.node.title.trim()}**${item.node.description?.trim() ? `\n${item.node.description.trim()}` : ''}`
      : `${item.node.title.trim()}${item.node.description?.trim() ? `\n${item.node.description.trim()}` : ''}`;

    nodeShapes.push({
      id: item.shapeId,
      type: 'rectangle',
      x,
      y,
      width: item.width,
      height: item.height,
      fill: isBranch ? palette.branchFill : palette.leafFill,
      stroke: isBranch ? palette.branchStroke : palette.leafStroke,
      strokeWidth: isBranch ? 2 : 1.5,
      opacity: 1,
      text,
      textColor: isBranch ? palette.branchText : palette.leafText,
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: isBranch ? 17 : 15,
      textAlign: 'left',
      verticalAlign: 'middle',
    });

    const childAttachX = direction === 1 ? x : x + item.width;
    const childAttachPoint = { x: childAttachX, y: centerY };
    edgeIndex += 1;
    edgeShapes.push({
      id: `mindmap-edge-${edgeIndex}`,
      type: 'connector',
      points: [parentAttachPoint.x, parentAttachPoint.y, childAttachPoint.x, childAttachPoint.y],
      stroke: palette.branchStroke,
      strokeWidth: isBranch ? 2.5 : 2,
      routing: 'curve',
      lineStyle: 'solid',
      arrowHead: 'end',
      startBindingId: parentShapeId,
      endBindingId: item.shapeId,
      startBindingPoint: direction === 1 ? 'right' : 'left',
      endBindingPoint: direction === 1 ? 'left' : 'right',
    });

    if (item.children.length > 0) {
      const childrenTotalSpan =
        item.children.reduce((acc, child) => acc + child.span, 0) +
        (item.children.length - 1) * V_GAP;
      let cursorY = centerY - childrenTotalSpan / 2;
      const nextAnchorEdgeX = direction === 1 ? x + item.width : x;
      const nextParentAttach = { x: nextAnchorEdgeX, y: centerY };

      for (const child of item.children) {
        placeSubtree(
          child,
          depth + 1,
          direction,
          nextAnchorEdgeX,
          cursorY,
          paletteIdx,
          item.shapeId,
          nextParentAttach,
        );
        cursorY += child.span + V_GAP;
      }
    }
  };

  if (rightBranches.length > 0) {
    const totalRight =
      rightBranches.reduce((acc, entry) => acc + entry.subtree.span, 0) +
      (rightBranches.length - 1) * V_GAP;
    let cursorY = -totalRight / 2;
    const rootRightPoint = { x: rootX + measuredRoot.width, y: 0 };
    for (const entry of rightBranches) {
      placeSubtree(
        entry.subtree,
        1,
        1,
        rootX + measuredRoot.width,
        cursorY,
        entry.paletteIdx,
        measuredRoot.shapeId,
        rootRightPoint,
      );
      cursorY += entry.subtree.span + V_GAP;
    }
  }

  if (leftBranches.length > 0) {
    const totalLeft =
      leftBranches.reduce((acc, entry) => acc + entry.subtree.span, 0) +
      (leftBranches.length - 1) * V_GAP;
    let cursorY = -totalLeft / 2;
    const rootLeftPoint = { x: rootX, y: 0 };
    for (const entry of leftBranches) {
      placeSubtree(
        entry.subtree,
        1,
        -1,
        rootX,
        cursorY,
        entry.paletteIdx,
        measuredRoot.shapeId,
        rootLeftPoint,
      );
      cursorY += entry.subtree.span + V_GAP;
    }
  }

  const shapes: BoardShape[] = [];
  if (boardTitle?.trim()) {
    const minTop = Math.min(
      ...nodeShapes.filter(hasBounds).map((shape) => shape.y),
    );
    const minLeft = Math.min(
      ...nodeShapes.filter(hasBounds).map((shape) => shape.x),
    );
    shapes.push({
      id: `mindmap-title-${Date.now()}`,
      type: 'text',
      x: minLeft,
      y: minTop - 92,
      text: boardTitle.trim(),
      fill: '#0f172a',
      textColor: '#0f172a',
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 36,
    });
  }

  shapes.push(...nodeShapes, ...edgeShapes);
  return shapes;
}

type BoxBounds = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

function getAnyShapeBounds(shape: BoardShape): BoxBounds | null {
  if (hasBounds(shape)) {
    const b = getShapeBounds(shape);
    return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
  }
  if (shape.type === 'text') {
    const lines = shape.text.split(/\r?\n/);
    const maxLineLen = Math.max(1, ...lines.map((line) => line.length));
    const width = Math.max(120, maxLineLen * shape.fontSize * 0.55);
    const height = Math.max(shape.fontSize * 1.35, lines.length * shape.fontSize * 1.35);
    return {
      left: shape.x,
      top: shape.y,
      right: shape.x + width,
      bottom: shape.y + height,
    };
  }
  if (shape.type === 'pen' || shape.type === 'connector') {
    if (shape.points.length < 2) return null;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let i = 0; i + 1 < shape.points.length; i += 2) {
      left = Math.min(left, shape.points[i]);
      right = Math.max(right, shape.points[i]);
      top = Math.min(top, shape.points[i + 1]);
      bottom = Math.max(bottom, shape.points[i + 1]);
    }
    return Number.isFinite(left) ? { left, top, right, bottom } : null;
  }
  return null;
}

export function getShapesGroupBounds(shapes: readonly BoardShape[]): BoxBounds | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const shape of shapes) {
    const box = getAnyShapeBounds(shape);
    if (!box) continue;
    left = Math.min(left, box.left);
    top = Math.min(top, box.top);
    right = Math.max(right, box.right);
    bottom = Math.max(bottom, box.bottom);
  }

  return Number.isFinite(left) ? { left, top, right, bottom } : null;
}

/**
 * Translates a generated diagram's shapes so their collective bounding-box center lands at `targetCenter`.
 */
export function offsetGeneratedShapesToPoint(
  shapes: BoardShape[],
  targetCenter: Point,
): BoardShape[] {
  if (!shapes.length) return [];
  const bounds = getShapesGroupBounds(shapes);
  if (!bounds) return [...shapes];

  const currentCenterX = (bounds.left + bounds.right) / 2;
  const currentCenterY = (bounds.top + bounds.bottom) / 2;
  const dx = targetCenter.x - currentCenterX;
  const dy = targetCenter.y - currentCenterY;

  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
    return shapes.map((shape) => ({ ...shape }));
  }

  return shapes.map((shape) => {
    if ('x' in shape && 'y' in shape) {
      return { ...shape, x: shape.x + dx, y: shape.y + dy } as BoardShape;
    }
    if ('points' in shape) {
      return { ...shape, points: translateConnectorPoints(shape.points, dx, dy) } as BoardShape;
    }
    return shape;
  });
}

/**
 * Finds a collision-free center point near `desiredCenter` for a box of `boxSize`,
 * avoiding all `existingShapes` with a clean padding margin.
 */
export function findFreeCanvasSpot(
  existingShapes: BoardShape[],
  desiredCenter: Point,
  boxSize: { width: number; height: number },
): Point {
  const obstacles = existingShapes
    .map(getAnyShapeBounds)
    .filter((box): box is BoxBounds => box !== null);

  if (!obstacles.length) {
    return { x: desiredCenter.x, y: desiredCenter.y };
  }

  const halfW = Math.max(1, boxSize.width) / 2;
  const halfH = Math.max(1, boxSize.height) / 2;

  const collides = (candidate: Point): boolean => {
    const left = candidate.x - halfW - COLLISION_MARGIN;
    const right = candidate.x + halfW + COLLISION_MARGIN;
    const top = candidate.y - halfH - COLLISION_MARGIN;
    const bottom = candidate.y + halfH + COLLISION_MARGIN;

    return obstacles.some(
      (obs) => left < obs.right && right > obs.left && top < obs.bottom && bottom > obs.top,
    );
  };

  if (!collides(desiredCenter)) {
    return { x: desiredCenter.x, y: desiredCenter.y };
  }

  const stepX = Math.max(220, Math.round((boxSize.width + COLLISION_MARGIN * 2) * 0.6));
  const stepY = Math.max(180, Math.round((boxSize.height + COLLISION_MARGIN * 2) * 0.6));

  for (let ring = 1; ring <= 16; ring += 1) {
    const candidates: Point[] = [];
    for (let gx = -ring; gx <= ring; gx += 1) {
      for (let gy = -ring; gy <= ring; gy += 1) {
        if (Math.max(Math.abs(gx), Math.abs(gy)) !== ring) continue;
        candidates.push({
          x: desiredCenter.x + gx * stepX,
          y: desiredCenter.y + gy * stepY,
        });
      }
    }

    candidates.sort(
      (a, b) =>
        Math.hypot(a.x - desiredCenter.x, a.y - desiredCenter.y) -
        Math.hypot(b.x - desiredCenter.x, b.y - desiredCenter.y),
    );

    for (const candidate of candidates) {
      if (!collides(candidate)) return candidate;
    }
  }

  const maxRight = Math.max(...obstacles.map((obs) => obs.right));
  return {
    x: maxRight + COLLISION_MARGIN * 2 + halfW,
    y: desiredCenter.y,
  };
}
