import type Konva from 'konva';
import { getArticleReferenceLayout } from '@/articleLayout';
import type { BoardShape, Point } from '@/types';
import type { BoundedShape } from './types';

export const GRID_SIZE = 40;
export const MIN_SCALE = 0.2;
export const MAX_SCALE = 3;

export function createId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export function getPointer(stage: Konva.Stage): Point {
  const pointer = stage.getPointerPosition();
  const scale = stage.scaleX();
  const position = stage.position();

  if (!pointer) {
    return { x: 0, y: 0 };
  }

  return {
    x: (pointer.x - position.x) / scale,
    y: (pointer.y - position.y) / scale,
  };
}

export function hasBounds(shape: BoardShape): shape is BoundedShape {
  return 'x' in shape && 'y' in shape && 'width' in shape && 'height' in shape;
}

export type PositionedShape = Extract<BoardShape, { x: number; y: number }>;

export function hasPosition(shape: BoardShape): shape is PositionedShape {
  return 'x' in shape && 'y' in shape;
}

export function getRenderedBounds(shape: BoundedShape) {
  if (shape.type !== 'article') {
    return { width: shape.width, height: shape.height };
  }

  const layout = getArticleReferenceLayout({ title: shape.title, width: shape.width, height: shape.height });

  return {
    width: shape.width < 0 ? -layout.width : layout.width,
    height: shape.height < 0 ? -layout.height : layout.height,
  };
}

export function getShapeBounds(shape: BoundedShape) {
  const bounds = getRenderedBounds(shape);
  const left = Math.min(shape.x, shape.x + bounds.width);
  const right = Math.max(shape.x, shape.x + bounds.width);
  const top = Math.min(shape.y, shape.y + bounds.height);
  const bottom = Math.max(shape.y, shape.y + bounds.height);

  return {
    left,
    right,
    top,
    bottom,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  };
}

export function getShapeCenter(shape: BoundedShape): Point {
  const bounds = getShapeBounds(shape);

  return {
    x: bounds.centerX,
    y: bounds.centerY,
  };
}

export function getCardinalSide(shape: BoundedShape, point: Point): 'top' | 'bottom' | 'left' | 'right' {
  const bounds = getShapeBounds(shape);
  const dx = point.x - bounds.centerX;
  const dy = point.y - bounds.centerY;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'right' : 'left';
  }

  return dy >= 0 ? 'bottom' : 'top';
}

export function getCardinalPointForSide(shape: BoundedShape, side: 'top' | 'bottom' | 'left' | 'right'): Point {
  const bounds = getShapeBounds(shape);
  switch (side) {
    case 'top':
      return { x: bounds.centerX, y: bounds.top };
    case 'bottom':
      return { x: bounds.centerX, y: bounds.bottom };
    case 'left':
      return { x: bounds.left, y: bounds.centerY };
    case 'right':
      return { x: bounds.right, y: bounds.centerY };
  }
}

export function getCardinalAnchorPoint(shape: BoundedShape, toward: Point): Point {
  return getCardinalPointForSide(shape, getCardinalSide(shape, toward));
}

export function compactConnectorPoints(points: Point[]) {
  return points
    .filter((point, index) => {
      const previous = points[index - 1];
      return !previous || Math.abs(previous.x - point.x) > 0.5 || Math.abs(previous.y - point.y) > 0.5;
    })
    .flatMap((point) => [point.x, point.y]);
}

export function pointListFromNumbers(points: number[]): Point[] {
  const pointList: Point[] = [];
  for (let index = 0; index < points.length - 1; index += 2) {
    pointList.push({ x: points[index], y: points[index + 1] });
  }
  return pointList;
}

export function pointListToNumbers(points: Point[]) {
  return points.flatMap((point) => [point.x, point.y]);
}

export function getSegmentOrientation(start: Point, end: Point): 'horizontal' | 'vertical' {
  return Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? 'horizontal' : 'vertical';
}

export function moveConnectorSegment(points: Point[], segmentIndex: number, delta: Point) {
  if (segmentIndex <= 0 || segmentIndex >= points.length - 2) {
    return points;
  }

  const nextPoints = points.map((point) => ({ ...point }));
  const segmentStart = nextPoints[segmentIndex];
  const segmentEnd = nextPoints[segmentIndex + 1];
  const orientation = getSegmentOrientation(segmentStart, segmentEnd);

  if (orientation === 'horizontal') {
    segmentStart.y += delta.y;
    segmentEnd.y += delta.y;
  } else {
    segmentStart.x += delta.x;
    segmentEnd.x += delta.x;
  }

  return nextPoints;
}

export type ConnectorShape = Extract<BoardShape, { type: 'connector' }>;

export function getConnectorPointsForShapes(connector: ConnectorShape, shapes: BoardShape[]) {
  const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
  const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
  const findBoundShape = (shapeId?: string) => {
    const shape = shapeId ? shapes.find((item) => item.id === shapeId) : undefined;
    return shape && hasBounds(shape) ? shape : undefined;
  };
  const startTarget = findBoundShape(connector.startBindingId);
  const endTarget = findBoundShape(connector.endBindingId);

  // Bound endpoints always anchor dynamically toward the opposite end, so
  // connectors re-route as shapes move. Legacy stored binding sides
  // (start/endBindingPoint) are intentionally ignored — they froze the
  // connector to whichever side the pointer happened to snap on, leaving the
  // line crossing the shape once it moved.
  let start = rawStart;
  if (startTarget) {
    const startToward = endTarget ? getShapeCenter(endTarget) : rawEnd;
    start = getCardinalAnchorPoint(startTarget, startToward);
  }

  let end = rawEnd;
  if (endTarget) {
    const endToward = startTarget ? getShapeCenter(startTarget) : rawStart;
    end = getCardinalAnchorPoint(endTarget, endToward);
  }

  // For curves with user-customized control point (stored as 3 points = 6 numbers: start, Q, end)
  if (connector.routing === 'curve' && connector.points.length >= 6) {
    const storedPoints = pointListFromNumbers(connector.points);
    const q = storedPoints[1]; // quadratic control point
    return quadraticToCubicBezier(start, q, end);
  }

  return makeConnectorPoints(start, end, connector.routing);
}

export function getConnectorEndpointsForShapes(connector: ConnectorShape, shapes: BoardShape[]) {
  const points = getConnectorPointsForShapes(connector, shapes);
  return {
    start: { x: points[0] ?? 0, y: points[1] ?? 0 },
    end: { x: points[points.length - 2] ?? 0, y: points[points.length - 1] ?? 0 },
  };
}

export function moveBoundedShapeInShapes(shapes: BoardShape[], shapeId: string, point: Point) {
  return shapes.map((shape) =>
    shape.id === shapeId && hasBounds(shape)
      ? ({ ...shape, x: point.x, y: point.y } as BoardShape)
      : shape,
  );
}

export function movePositionedShapeInShapes(shapes: BoardShape[], shapeId: string, point: Point) {
  return shapes.map((shape) =>
    shape.id === shapeId && hasPosition(shape)
      ? ({ ...shape, x: point.x, y: point.y } as BoardShape)
      : shape,
  );
}

export function translateConnectorPoints(points: number[], dx: number, dy: number): number[] {
  return points.map((value, index) => (index % 2 === 0 ? value + dx : value + dy));
}

export function getDefaultCurveControlPoint(start: Point, end: Point): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const offset = Math.max(30, dist * 0.25);
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  // Offset perpendicular to the start→end direction
  return {
    x: midX + (-dy / dist) * offset,
    y: midY + (dx / dist) * offset,
  };
}

export function quadraticToCubicBezier(start: Point, q: Point, end: Point): number[] {
  // Convert quadratic bezier (single control point) to cubic bezier (two control points)
  // for Konva rendering. Cubic cp1 = start + 2/3*(Q-start), cp2 = end + 2/3*(Q-end)
  return [
    start.x, start.y,
    start.x + (2 / 3) * (q.x - start.x), start.y + (2 / 3) * (q.y - start.y),
    end.x + (2 / 3) * (q.x - end.x), end.y + (2 / 3) * (q.y - end.y),
    end.x, end.y,
  ];
}

export function makeConnectorPoints(start: Point, end: Point, routing: 'straight' | 'curve' = 'straight') {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  if (routing !== 'curve' || (Math.abs(dx) < 4 && Math.abs(dy) < 4)) {
    return [start.x, start.y, end.x, end.y];
  }

  const q = getDefaultCurveControlPoint(start, end);
  return quadraticToCubicBezier(start, q, end);
}
