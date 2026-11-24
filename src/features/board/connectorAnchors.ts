import type { BoardShape, ConnectorAnchor, ConnectorSide, Point } from '@/types';
import { boardToShapeLocal, getCardinalAnchorPoint, getCardinalPointForSide, getLocalBounds, hasBounds, shapeLocalToBoard } from './canvasGeometry';
import type { BoundedShape } from './types';

export const CONNECTOR_MIDPOINT_SNAP_SCREEN_PX = 14;
export const CONNECTOR_EDGE_BAND_SCREEN_PX = 16;

export type ConnectorSnap = {
  shapeId: string;
  point: Point;
  bindingPoint?: ConnectorSide;
  anchor?: ConnectorAnchor;
};

type LocalBox = ReturnType<typeof getLocalBounds>;

function projectLocal(shape: BoundedShape, localBox: LocalBox, local: Point) {
  const center = { x: localBox.centerX, y: localBox.centerY };
  const halfWidth = Math.max(0.001, (localBox.right - localBox.left) / 2);
  const halfHeight = Math.max(0.001, (localBox.bottom - localBox.top) / 2);
  const dx = local.x - center.x;
  const dy = local.y - center.y;

  if (shape.type === 'ellipse') {
    const nx = dx / halfWidth;
    const ny = dy / halfHeight;
    const length = Math.hypot(nx, ny);
    if (length < 0.001) return { x: center.x + halfWidth, y: center.y, inside: true };
    return { x: center.x + (nx / length) * halfWidth, y: center.y + (ny / length) * halfHeight, inside: length <= 1 };
  }
  if (shape.type === 'diamond') {
    const nx = dx / halfWidth;
    const ny = dy / halfHeight;
    const metric = Math.abs(nx) + Math.abs(ny);
    if (metric < 0.001) return { x: center.x + halfWidth, y: center.y, inside: true };
    return { x: center.x + (nx / metric) * halfWidth, y: center.y + (ny / metric) * halfHeight, inside: metric <= 1 };
  }

  const insideX = local.x >= localBox.left && local.x <= localBox.right;
  const insideY = local.y >= localBox.top && local.y <= localBox.bottom;
  // Rectangles, stickies, images and article cards share their outline box.
  if (!insideX || !insideY) {
    return { x: Math.min(localBox.right, Math.max(localBox.left, local.x)), y: Math.min(localBox.bottom, Math.max(localBox.top, local.y)), inside: false };
  }
  const metric = Math.max(Math.abs(dx) / halfWidth, Math.abs(dy) / halfHeight);
  if (metric < 0.001) return { x: localBox.right, y: center.y, inside: true };
  return { x: center.x + dx / metric, y: center.y + dy / metric, inside: true };
}

export function projectPointToShapeOutline(shape: BoundedShape, point: Point): { point: Point; anchor: ConnectorAnchor; inside: boolean } {
  const localBox = getLocalBounds(shape);
  const local = boardToShapeLocal(shape, point);
  const projected = projectLocal(shape, localBox, local);
  const width = Math.max(0.001, localBox.right - localBox.left);
  const height = Math.max(0.001, localBox.bottom - localBox.top);
  const anchor = {
    x: Math.round(((projected.x - localBox.left) / width) * 10000) / 10000,
    y: Math.round(((projected.y - localBox.top) / height) * 10000) / 10000,
  };
  return { point: shapeLocalToBoard(shape, projected), anchor, inside: projected.inside };
}

export function getSideForAnchor(anchor: ConnectorAnchor): ConnectorSide {
  return Math.abs(anchor.y - 0.5) >= Math.abs(anchor.x - 0.5) ? (anchor.y >= 0.5 ? 'bottom' : 'top') : anchor.x >= 0.5 ? 'right' : 'left';
}

export function getConnectorSnap(
  shape: BoardShape,
  point: Point,
  scale: number,
  toward: Point,
  midpointRadius = CONNECTOR_MIDPOINT_SNAP_SCREEN_PX,
  edgeBand = CONNECTOR_EDGE_BAND_SCREEN_PX,
): ConnectorSnap | undefined {
  if (!hasBounds(shape)) return undefined;
  let closest: { side: ConnectorSide; point: Point; distance: number } | undefined;
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const candidate = getCardinalPointForSide(shape, side);
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (!closest || distance < closest.distance) closest = { side, point: candidate, distance };
  }
  if (closest && closest.distance * scale <= midpointRadius) {
    return { shapeId: shape.id, point: closest.point, bindingPoint: closest.side };
  }
  const projected = projectPointToShapeOutline(shape, point);
  const nearOutline = !projected.inside || Math.hypot(projected.point.x - point.x, projected.point.y - point.y) * scale <= edgeBand;
  if (!nearOutline) return { shapeId: shape.id, point: getCardinalAnchorPoint(shape, toward) };
  return { shapeId: shape.id, point: projected.point, bindingPoint: getSideForAnchor(projected.anchor), anchor: projected.anchor };
}
