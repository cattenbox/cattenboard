import type { BoardShape } from '@/types';

export type Rect = { x: number; y: number; width: number; height: number };

/** A rectangle with non-negative size from any two opposite corners. */
export function rectFromPoints(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

/** Ids of the shapes whose bounds touch the marquee, in board order. */
export function idsInMarquee(marquee: Rect, shapeRects: Array<{ id: string; rect: Rect }>): string[] {
  return shapeRects.filter(({ rect }) => rectsIntersect(marquee, rect)).map(({ id }) => id);
}

/** The base selection followed by the newly hit ids it does not already contain. */
export function mergeSelection(baseIds: string[], hitIds: string[]): string[] {
  if (baseIds.length === 0) return hitIds;
  const base = new Set(baseIds);
  return [...baseIds, ...hitIds.filter((id) => !base.has(id))];
}

/** Adds the id to the selection, or removes it when already selected. */
export function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((current) => current !== id) : [...ids, id];
}

export function translateShape(shape: BoardShape, dx: number, dy: number): BoardShape {
  if (dx === 0 && dy === 0) return shape;
  if (shape.type === 'pen' || shape.type === 'connector') {
    return { ...shape, points: shape.points.map((value, index) => value + (index % 2 === 0 ? dx : dy)) };
  }
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

/** Moves the given shapes by the same offset; everything else is returned as is. */
export function translateShapes(shapes: BoardShape[], ids: ReadonlySet<string>, dx: number, dy: number): BoardShape[] {
  if (dx === 0 && dy === 0) return shapes;
  return shapes.map((shape) => (ids.has(shape.id) ? translateShape(shape, dx, dy) : shape));
}
