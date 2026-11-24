import type Konva from 'konva';
import { getArticleReferenceLayout } from '@/articleLayout';
import { headingFromVector, routeElbow } from './elbowRouting';
import type { BoardShape, ConnectorAnchor, ConnectorRouting, Point } from '@/types';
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

/** A point in the shape's own frame (origin at its x/y, before rotation) on the board. */
export function shapeLocalToBoard(shape: PositionedShape, local: Point): Point {
  const degrees = shape.rotation ?? 0;
  if (degrees === 0) return { x: shape.x + local.x, y: shape.y + local.y };
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: shape.x + local.x * cos - local.y * sin, y: shape.y + local.x * sin + local.y * cos };
}

/** The inverse of `shapeLocalToBoard`. */
export function boardToShapeLocal(shape: PositionedShape, point: Point): Point {
  const dx = point.x - shape.x;
  const dy = point.y - shape.y;
  const degrees = shape.rotation ?? 0;
  if (degrees === 0) return { x: dx, y: dy };
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

/** The shape's box in its own frame, with left <= right and top <= bottom. */
export function getLocalBounds(shape: BoundedShape) {
  const { width, height } = getRenderedBounds(shape);
  return {
    left: Math.min(0, width),
    right: Math.max(0, width),
    top: Math.min(0, height),
    bottom: Math.max(0, height),
    centerX: width / 2,
    centerY: height / 2,
  };
}

/** The axis-aligned box on the board that contains the shape, rotation included. */
export function getShapeBounds(shape: BoundedShape) {
  const local = getLocalBounds(shape);
  const corners = [
    shapeLocalToBoard(shape, { x: local.left, y: local.top }),
    shapeLocalToBoard(shape, { x: local.right, y: local.top }),
    shapeLocalToBoard(shape, { x: local.right, y: local.bottom }),
    shapeLocalToBoard(shape, { x: local.left, y: local.bottom }),
  ];
  const left = Math.min(...corners.map((corner) => corner.x));
  const right = Math.max(...corners.map((corner) => corner.x));
  const top = Math.min(...corners.map((corner) => corner.y));
  const bottom = Math.max(...corners.map((corner) => corner.y));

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
  const local = getLocalBounds(shape);
  return shapeLocalToBoard(shape, { x: local.centerX, y: local.centerY });
}

// Sides are named in the shape's own frame: a rotated shape's "top" is the
// edge that was on top before it was rotated, so attached connectors turn
// with the shape.
export function getCardinalSide(shape: BoundedShape, point: Point): 'top' | 'bottom' | 'left' | 'right' {
  const local = getLocalBounds(shape);
  const localPoint = boardToShapeLocal(shape, point);
  const dx = localPoint.x - local.centerX;
  const dy = localPoint.y - local.centerY;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'right' : 'left';
  }

  return dy >= 0 ? 'bottom' : 'top';
}

export function getCardinalPointForSide(shape: BoundedShape, side: 'top' | 'bottom' | 'left' | 'right'): Point {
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
export type ShapeCollection = BoardShape[] | ReadonlyMap<string, BoardShape>;

export function getConnectorPointsForShapes(connector: ConnectorShape, shapes: ShapeCollection) {
  const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
  const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
  const findBoundShape = (shapeId?: string) => {
    const shape = shapeId
      ? Array.isArray(shapes)
        ? shapes.find((item) => item.id === shapeId)
        : shapes.get(shapeId)
      : undefined;
    return shape && hasBounds(shape) ? shape : undefined;
  };
  const startTarget = findBoundShape(connector.startBindingId);
  const endTarget = findBoundShape(connector.endBindingId);

  let start = rawStart;
  if (startTarget) {
    if (connector.startAnchor) {
      start = getConnectorAnchorPoint(startTarget, connector.startAnchor);
    } else if (connector.startBindingPoint) {
      start = getCardinalPointForSide(startTarget, connector.startBindingPoint);
    } else {
      const startToward = endTarget ? getShapeCenter(endTarget) : rawEnd;
      start = getCardinalAnchorPoint(startTarget, startToward);
    }
  }

  let end = rawEnd;
  if (endTarget) {
    if (connector.endAnchor) {
      end = getConnectorAnchorPoint(endTarget, connector.endAnchor);
    } else if (connector.endBindingPoint) {
      end = getCardinalPointForSide(endTarget, connector.endBindingPoint);
    } else {
      const endToward = startTarget ? getShapeCenter(startTarget) : rawStart;
      end = getCardinalAnchorPoint(endTarget, endToward);
    }
  }

  if (connector.routing === 'elbow') {
    const startSide = connector.startAnchor ? getSideForConnectorAnchor(connector.startAnchor) : connector.startBindingPoint ?? (startTarget ? getCardinalSide(startTarget, endTarget ? getShapeCenter(endTarget) : rawEnd) : undefined);
    const endSide = connector.endAnchor ? getSideForConnectorAnchor(connector.endAnchor) : connector.endBindingPoint ?? (endTarget ? getCardinalSide(endTarget, startTarget ? getShapeCenter(startTarget) : rawStart) : undefined);
    return pointListToNumbers(routeElbow(
      { point: start, heading: startTarget && startSide ? getHeadingForShapeSide(startTarget, startSide) : headingFromVector({ x: end.x - start.x, y: end.y - start.y }), box: startTarget ? getShapeBounds(startTarget) : undefined },
      { point: end, heading: endTarget && endSide ? getHeadingForShapeSide(endTarget, endSide) : headingFromVector({ x: start.x - end.x, y: start.y - end.y }), box: endTarget ? getShapeBounds(endTarget) : undefined },
    ));
  }

  // For curves with user-customized control point (stored as 3 points = 6 numbers: start, Q, end)
  if (connector.routing === 'curve' && connector.points.length >= 6) {
    const storedPoints = pointListFromNumbers(connector.points);
    const q = storedPoints[1]; // quadratic control point
    return quadraticToCubicBezier(start, q, end);
  }

  return makeConnectorPoints(start, end, connector.routing);
}

/** Converts a normalised anchor on a bound shape back to the board. */
export function getConnectorAnchorPoint(shape: BoundedShape, anchor: ConnectorAnchor): Point {
  const local = getLocalBounds(shape);
  return shapeLocalToBoard(shape, {
    x: local.left + anchor.x * (local.right - local.left),
    y: local.top + anchor.y * (local.bottom - local.top),
  });
}

/** Heading near an anchor's outline side, in the shape's own frame. */
export function getSideForConnectorAnchor(anchor: ConnectorAnchor): 'top' | 'bottom' | 'left' | 'right' {
  return Math.abs(anchor.y - 0.5) >= Math.abs(anchor.x - 0.5) ? (anchor.y >= 0.5 ? 'bottom' : 'top') : anchor.x >= 0.5 ? 'right' : 'left';
}

/** Board-facing cardinal direction for a side of a possibly rotated shape. */
export function getHeadingForShapeSide(shape: BoundedShape, side: 'top' | 'bottom' | 'left' | 'right') {
  const local = side === 'right' ? { x: 1, y: 0 } : side === 'left' ? { x: -1, y: 0 } : side === 'bottom' ? { x: 0, y: 1 } : { x: 0, y: -1 };
  const angle = (shape.rotation ?? 0) * Math.PI / 180;
  return headingFromVector({ x: local.x * Math.cos(angle) - local.y * Math.sin(angle), y: local.x * Math.sin(angle) + local.y * Math.cos(angle) });
}

export function getConnectorEndpointsForShapes(connector: ConnectorShape, shapes: ShapeCollection) {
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

export function makeConnectorPoints(start: Point, end: Point, routing: ConnectorRouting = 'straight') {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  if (routing !== 'curve' || (Math.abs(dx) < 4 && Math.abs(dy) < 4)) {
    return [start.x, start.y, end.x, end.y];
  }

  const q = getDefaultCurveControlPoint(start, end);
  return quadraticToCubicBezier(start, q, end);
}

export function getFitViewport(
  shapes: BoardShape[],
  viewport: { width: number; height: number },
  options: { padding?: number; maxScale?: number; minScale?: number } = {},
): { scale: number; position: Point } | null {
  const { padding = 80, maxScale = 1, minScale = 0.2 } = options;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const shape of shapes) {
    if (hasBounds(shape)) {
      const bounds = getShapeBounds(shape);
      left = Math.min(left, bounds.left);
      top = Math.min(top, bounds.top);
      right = Math.max(right, bounds.right);
      bottom = Math.max(bottom, bounds.bottom);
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

  const contentWidth = Math.max(right - left, 1);
  const contentHeight = Math.max(bottom - top, 1);
  const availableWidth = Math.max(viewport.width - padding * 2, 1);
  const availableHeight = Math.max(viewport.height - padding * 2, 1);
  const scale = Math.min(maxScale, Math.max(minScale, Math.min(availableWidth / contentWidth, availableHeight / contentHeight)));
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;

  return {
    scale,
    position: { x: viewport.width / 2 - centerX * scale, y: viewport.height / 2 - centerY * scale },
  };
}

/** Resolve dynamic bound ends while retaining the stored quadratic control point. */
export function resolveConnectorStoredPoints(connector: ConnectorShape, shapes: ShapeCollection): number[] {
  const { start, end } = getConnectorEndpointsForShapes(connector, shapes);
  const interior = connector.routing === 'curve' && connector.points.length >= 6 ? connector.points.slice(2, 4) : [];
  return [start.x, start.y, ...interior, end.x, end.y];
}
