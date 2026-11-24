import type { Point } from '@/types';

/** Outward direction an elbow connector leaves a shape by. */
export type ElbowHeading = 'up' | 'down' | 'left' | 'right';
export type ElbowBox = { left: number; right: number; top: number; bottom: number };

export type ElbowEnd = {
  point: Point;
  heading: ElbowHeading;
  /** Shape the end sits on; its interior is avoided when possible. */
  box?: ElbowBox;
};

export type ElbowOptions = {
  /** Board units each end extends outward before turning. */
  stubLength?: number;
  /** Board units of clear space a route leaves around each shape. */
  margin?: number;
};

export const DEFAULT_ELBOW_STUB = 24;
export const DEFAULT_ELBOW_MARGIN = 16;

type Candidate = { path: Point[]; bends: number; length: number; valid: boolean };

const VECTORS: Record<ElbowHeading, Point> = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

export function oppositeHeading(heading: ElbowHeading): ElbowHeading {
  return ({ right: 'left', left: 'right', up: 'down', down: 'up' } as const)[heading];
}

export function headingVector(heading: ElbowHeading): Point {
  return VECTORS[heading];
}

export function inferElbowHeading(from: Point, toward: Point): ElbowHeading {
  return Math.abs(toward.x - from.x) >= Math.abs(toward.y - from.y)
    ? toward.x >= from.x ? 'right' : 'left'
    : toward.y >= from.y ? 'down' : 'up';
}

export function headingFromVector(vector: Point): ElbowHeading {
  return Math.abs(vector.x) >= Math.abs(vector.y)
    ? vector.x >= 0 ? 'right' : 'left'
    : vector.y >= 0 ? 'down' : 'up';
}

function offset(point: Point, heading: ElbowHeading, distance: number): Point {
  const vector = VECTORS[heading];
  return { x: point.x + vector.x * distance, y: point.y + vector.y * distance };
}

function directionOf(from: Point, to: Point): ElbowHeading | 'none' {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return 'none';
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'down' : 'up';
}

/** Drops duplicate and forward-collinear points; reversals and 90° turns are kept. */
export function simplifyElbowPath(points: Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    if (result.length > 0 && Math.hypot(result[result.length - 1].x - point.x, result[result.length - 1].y - point.y) < 0.001) continue;
    while (result.length >= 2) {
      const previous = result[result.length - 1];
      const beforePrevious = result[result.length - 2];
      const incoming = directionOf(beforePrevious, previous);
      const outgoing = directionOf(previous, point);
      if (incoming !== 'none' && outgoing === incoming) result.pop();
      else break;
    }
    result.push(point);
  }
  return result;
}

function pathLength(path: Point[]): number {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    total += Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y);
  }
  return total;
}

function segmentCrossesBox(from: Point, to: Point, box: ElbowBox): boolean {
  if (Math.abs(from.x - to.x) < 0.001) {
    if (from.x <= box.left + 0.001 || from.x >= box.right - 0.001) return false;
    const low = Math.min(from.y, to.y);
    const high = Math.max(from.y, to.y);
    return high > box.top + 0.001 && low < box.bottom - 0.001;
  }
  if (Math.abs(from.y - to.y) < 0.001) {
    if (from.y <= box.top + 0.001 || from.y >= box.bottom - 0.001) return false;
    const low = Math.min(from.x, to.x);
    const high = Math.max(from.x, to.x);
    return high > box.left + 0.001 && low < box.right - 0.001;
  }
  return true;
}

export function routeElbow(start: ElbowEnd, end: ElbowEnd, options: ElbowOptions = {}): Point[] {
  const stub = options.stubLength ?? DEFAULT_ELBOW_STUB;
  const margin = options.margin ?? DEFAULT_ELBOW_MARGIN;
  const s = start.point;
  const e = end.point;

  const arrive = oppositeHeading(end.heading);
  const startBox = start.box ? { left: start.box.left - margin, right: start.box.right + margin, top: start.box.top - margin, bottom: start.box.bottom + margin } : undefined;
  const endBox = end.box ? { left: end.box.left - margin, right: end.box.right + margin, top: end.box.top - margin, bottom: end.box.bottom + margin } : undefined;

  // Rotated outline anchors may sit inside their own AABB. Exit the expanded
  // box before turning, rather than assuming a fixed-length stub is outside.
  const stubEnd = (endpoint: ElbowEnd, box?: ElbowBox) => {
    const p = offset(endpoint.point, endpoint.heading, stub);
    if (!box) return p;
    if (endpoint.heading === 'right') p.x = Math.max(p.x, box.right);
    if (endpoint.heading === 'left') p.x = Math.min(p.x, box.left);
    if (endpoint.heading === 'down') p.y = Math.max(p.y, box.bottom);
    if (endpoint.heading === 'up') p.y = Math.min(p.y, box.top);
    return p;
  };
  const s1 = stubEnd(start, startBox);
  const e1 = stubEnd(end, endBox);

  const xs = new Set<number>([(s1.x + e1.x) / 2, s1.x, e1.x]);
  const ys = new Set<number>([(s1.y + e1.y) / 2, s1.y, e1.y]);
  for (const box of [startBox, endBox]) {
    if (!box) continue;
    xs.add(box.left);
    xs.add(box.right);
    ys.add(box.top);
    ys.add(box.bottom);
  }
  if (startBox && endBox) {
    if (startBox.right < endBox.left) xs.add((startBox.right + endBox.left) / 2);
    if (endBox.right < startBox.left) xs.add((endBox.right + startBox.left) / 2);
    if (startBox.bottom < endBox.top) ys.add((startBox.bottom + endBox.top) / 2);
    if (endBox.bottom < startBox.top) ys.add((endBox.bottom + startBox.top) / 2);
  }

  // Exterior lanes are also necessary for free back-to-back/aligned ends.
  xs.add(Math.min(s.x, e.x, s1.x, e1.x, startBox?.left ?? s.x, endBox?.left ?? e.x) - stub);
  xs.add(Math.max(s.x, e.x, s1.x, e1.x, startBox?.right ?? s.x, endBox?.right ?? e.x) + stub);
  ys.add(Math.min(s.y, e.y, s1.y, e1.y, startBox?.top ?? s.y, endBox?.top ?? e.y) - stub);
  ys.add(Math.max(s.y, e.y, s1.y, e1.y, startBox?.bottom ?? s.y, endBox?.bottom ?? e.y) + stub);

  // Prefer symmetric gap-centre routes on equal score; L routes are the final fallback.
  const middles: Point[][] = [];
  for (const x of xs) middles.push([{ x, y: s1.y }, { x, y: e1.y }]);
  for (const y of ys) middles.push([{ x: s1.x, y }, { x: e1.x, y }]);
  middles.push([{ x: e1.x, y: s1.y }], [{ x: s1.x, y: e1.y }]);

  for (const x of xs) for (const y of ys) {
    middles.push([{ x, y: s1.y }, { x, y }, { x: e1.x, y }]);
    middles.push([{ x: s1.x, y }, { x, y }, { x, y: e1.y }]);
  }

  const candidates: Candidate[] = middles.map((middle) => {
    const path = simplifyElbowPath([s, s1, ...middle, e1, e]);
    let valid = path.length >= 2 && path.length <= 6;
    for (let index = 1; index < path.length; index += 1) {
      const from = path[index - 1];
      const to = path[index];
      const direction = directionOf(from, to);
      if (direction === 'none') { valid = false; break; }
      if (index === 1 && direction !== start.heading) { valid = false; break; }
      if (index === path.length - 1 && direction !== arrive) { valid = false; break; }
      if (index > 1 && directionOf(path[index - 2], from) === oppositeHeading(direction)) { valid = false; break; }
      // The outward stub necessarily crosses its own expanded box.
      if (index !== 1 && startBox && segmentCrossesBox(from, to, startBox)) { valid = false; break; }
      if (index !== path.length - 1 && endBox && segmentCrossesBox(from, to, endBox)) { valid = false; break; }
    }
    return { path, bends: Math.max(0, path.length - 2), length: pathLength(path), valid };
  });

  const pool = candidates.filter((candidate) => candidate.valid);
  // Overlapping boxes (or an endpoint inside the other box) can make collision
  // avoidance impossible. Explicit best effort: preserve headings and turns,
  // relaxing only box avoidance, never return an invalid/reversing candidate.
  if (pool.length === 0 && (start.box || end.box)) {
    return routeElbow({ point: s, heading: start.heading }, { point: e, heading: end.heading }, options);
  }
  if (pool.length === 0) throw new Error('Unable to route orthogonal connector');
  const best = pool.reduce((current, candidate) =>
    candidate.bends < current.bends || (candidate.bends === current.bends && candidate.length < current.length - 0.001) ? candidate : current,
  );
  return best.path;
}
