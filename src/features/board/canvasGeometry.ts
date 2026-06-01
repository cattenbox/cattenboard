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

export function getCardinalAnchorPoint(shape: BoundedShape, toward: Point): Point {
  const bounds = getShapeBounds(shape);
  const dx = toward.x - bounds.centerX;
  const dy = toward.y - bounds.centerY;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return {
      x: dx >= 0 ? bounds.right : bounds.left,
      y: bounds.centerY,
    };
  }

  return {
    x: bounds.centerX,
    y: dy >= 0 ? bounds.bottom : bounds.top,
  };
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
  const startToward = endTarget ? getShapeCenter(endTarget) : rawEnd;
  const endToward = startTarget ? getShapeCenter(startTarget) : rawStart;
  const start = startTarget ? getCardinalAnchorPoint(startTarget, startToward) : rawStart;
  const end = endTarget ? getCardinalAnchorPoint(endTarget, endToward) : rawEnd;
  const storedPoints = pointListFromNumbers(connector.points);
  const manualInteriorPoints = connector.routing === 'elbow' && storedPoints.length > 2 ? storedPoints.slice(1, -1) : [];

  if (manualInteriorPoints.length > 0) {
    return pointListToNumbers([start, ...manualInteriorPoints, end]);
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

export function makeConnectorPoints(start: Point, end: Point, routing: 'straight' | 'elbow' = 'straight') {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  if (routing !== 'elbow' || Math.abs(dx) < 4 || Math.abs(dy) < 4) {
    return [start.x, start.y, end.x, end.y];
  }

  if (Math.abs(dy) > Math.abs(dx) * 1.15) {
    const midY = start.y + dy / 2;
    return compactConnectorPoints([
      start,
      { x: start.x, y: midY },
      { x: end.x, y: midY },
      end,
    ]);
  }

  const midX = start.x + dx / 2;
  return compactConnectorPoints([
    start,
    { x: midX, y: start.y },
    { x: midX, y: end.y },
    end,
  ]);
}
