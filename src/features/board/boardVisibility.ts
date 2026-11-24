import { getConnectorLabelExtent } from './connectorLabel';
import type { BoardShape, Point } from '@/types';
import { getShapeBounds, hasBounds, shapeLocalToBoard } from './canvasGeometry';
import type { PositionedShape } from './canvasGeometry';
import { estimateMarkdownTextHeight } from './textSizing';
import { rectsIntersect } from './selectionGeometry';
import type { Rect } from './selectionGeometry';

const TEXT_WIDTH = 420;
const TEXT_MIN_HEIGHT = 160;

function dimensionsRect(shape: PositionedShape, width: number, height: number): Rect {
  const corners = [
    shapeLocalToBoard(shape, { x: 0, y: 0 }),
    shapeLocalToBoard(shape, { x: width, y: 0 }),
    shapeLocalToBoard(shape, { x: width, y: height }),
    shapeLocalToBoard(shape, { x: 0, y: height }),
  ];
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return {
    x: left,
    y: top,
    width: Math.max(...xs) - left,
    height: Math.max(...ys) - top,
  };
}

function pointsRect(points: number[]): Rect {
  if (points.length < 2) return { x: 0, y: 0, width: 0, height: 0 };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let index = 0; index + 1 < points.length; index += 2) {
    left = Math.min(left, points[index]);
    right = Math.max(right, points[index]);
    top = Math.min(top, points[index + 1]);
    bottom = Math.max(bottom, points[index + 1]);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Geometric board bounds used by culling and minimap rendering, without a mounted Konva node. */
export function getBoardShapeRect(shape: BoardShape, connectorPoints?: number[]): Rect {
  if (hasBounds(shape)) {
    const bounds = getShapeBounds(shape);
    return {
      x: bounds.left,
      y: bounds.top,
      width: bounds.right - bounds.left,
      height: bounds.bottom - bounds.top,
    };
  }
  if (shape.type === 'pen' || shape.type === 'connector') {
    return pointsRect(connectorPoints ?? shape.points);
  }

  const height = Math.max(
    TEXT_MIN_HEIGHT,
    estimateMarkdownTextHeight(shape.text, TEXT_WIDTH, shape.fontSize, shape.textColor ?? shape.fill),
  );
  return dimensionsRect(shape, TEXT_WIDTH, height);
}

export type BoardShapeRectCache = WeakMap<BoardShape, { connectorPoints?: number[]; rect: Rect }>;

/** Derive bounds once per immutable shape; bound connectors also key on their routed points. */
export function getBoardShapeRects(
  shapes: BoardShape[],
  connectorPointsById: ReadonlyMap<string, number[]>,
  cache: BoardShapeRectCache = new WeakMap(),
): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  for (const shape of shapes) {
    const connectorPoints = shape.type === 'connector' ? connectorPointsById.get(shape.id) : undefined;
    const cached = cache.get(shape);
    if (cached && cached.connectorPoints === connectorPoints) {
      rects.set(shape.id, cached.rect);
      continue;
    }
    const rect = getBoardShapeRect(shape, connectorPoints);
    cache.set(shape, { connectorPoints, rect });
    rects.set(shape.id, rect);
  }
  return rects;
}

/** Convert the visible stage and a screen-pixel overscan margin to world coordinates. */
export function screenToWorldRect(
  viewport: { scale: number; position: Point },
  stageSize: { width: number; height: number },
  overscanScreenPx = 0,
): Rect {
  const overscan = overscanScreenPx / viewport.scale;
  return {
    x: -viewport.position.x / viewport.scale - overscan,
    y: -viewport.position.y / viewport.scale - overscan,
    width: stageSize.width / viewport.scale + overscan * 2,
    height: stageSize.height / viewport.scale + overscan * 2,
  };
}

/** Preserve board order and object identity while omitting only shapes outside the viewport. */
export function filterVisibleShapes(
  shapes: BoardShape[],
  viewport: Rect,
  alwaysIncludeIds: ReadonlySet<string>,
  rectsById?: ReadonlyMap<string, Rect>,
): BoardShape[] {
  return shapes.filter((shape) => {
    if (alwaysIncludeIds.has(shape.id)) return true;
    const rect = rectsById?.get(shape.id) ?? getBoardShapeRect(shape);
    if (rectsIntersect(viewport, rect)) return true;
    // The geometric rect follows the path, but its label can extend past it.
    if (shape.type !== 'connector') return false;
    const extent = getConnectorLabelExtent(shape);
    return extent ? rectsIntersect(viewport, { x: rect.x - extent.x, y: rect.y - extent.y, width: rect.width + extent.x * 2, height: rect.height + extent.y * 2 }) : false;
  });
}
