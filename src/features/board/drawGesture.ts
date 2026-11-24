import type { Point } from '@/types';

export type DrawModifiers = {
  /** Shift: keep width and height equal. */
  square?: boolean;
  /** Alt: the press point is the centre rather than a corner. */
  fromCenter?: boolean;
};

export type DrawnBox = { x: number; y: number; width: number; height: number };

/**
 * The box drawn by dragging from `start` to `point`. Width and height keep
 * the sign of the drag direction, as the board stores them.
 */
export function boxFromDrag(start: Point, point: Point, modifiers: DrawModifiers = {}): DrawnBox {
  let dx = point.x - start.x;
  let dy = point.y - start.y;

  if (modifiers.square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx < 0 ? -1 : 1) * side;
    dy = (dy < 0 ? -1 : 1) * side;
  }

  if (modifiers.fromCenter) {
    return { x: start.x - dx, y: start.y - dy, width: dx * 2, height: dy * 2 };
  }
  return { x: start.x, y: start.y, width: dx, height: dy };
}

/** Moves `point` onto the nearest multiple of `stepDegrees` around `start`, keeping its distance. */
export function snapPointToAngle(start: Point, point: Point, stepDegrees = 15): Point {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return point;
  const step = (stepDegrees * Math.PI) / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
}

/** True when a press-and-release moved less than `threshold` screen pixels: a click, not a drag. */
export function isClickSizedDrag(start: Point, point: Point, scale: number, threshold = 4): boolean {
  return Math.max(Math.abs(point.x - start.x), Math.abs(point.y - start.y)) * scale < threshold;
}

export const CONNECTOR_DOUBLE_CLICK_MS = 400;
export const CONNECTOR_DOUBLE_CLICK_DISTANCE = 6;

export type ClickSample = { time: number; screen: Point; shapeId: string };

/** Own double-click tracking for connectors: selection chrome can appear between the two clicks. */
export function isSecondConnectorClick(previous: ClickSample | null, next: ClickSample): boolean {
  return Boolean(previous && previous.shapeId === next.shapeId && next.time - previous.time < CONNECTOR_DOUBLE_CLICK_MS && Math.hypot(next.screen.x - previous.screen.x, next.screen.y - previous.screen.y) < CONNECTOR_DOUBLE_CLICK_DISTANCE);
}
