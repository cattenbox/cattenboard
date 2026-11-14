export type Bounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
};

export type AlignmentGuide = {
  orientation: 'vertical' | 'horizontal';
  /** x for a vertical guide, y for a horizontal one. */
  position: number;
  start: number;
  end: number;
};

export type AlignmentSnap = {
  dx: number;
  dy: number;
  guides: AlignmentGuide[];
};

const EPSILON = 0.01;

function closestDelta(moving: number[], targets: number[], threshold: number): number | undefined {
  let best: number | undefined;
  for (const from of moving) {
    for (const to of targets) {
      const delta = to - from;
      if (Math.abs(delta) <= threshold && (best === undefined || Math.abs(delta) < Math.abs(best))) {
        best = delta;
      }
    }
  }
  return best;
}

/**
 * Snaps a dragged shape's edges and center to those of nearby shapes.
 * Returns how far to shift the shape, and the guide lines to draw for every
 * edge or center that ends up aligned.
 */
export function computeAlignmentSnap(moving: Bounds, others: Bounds[], threshold: number): AlignmentSnap {
  if (others.length === 0) return { dx: 0, dy: 0, guides: [] };

  const dx = closestDelta(
    [moving.left, moving.centerX, moving.right],
    others.flatMap((other) => [other.left, other.centerX, other.right]),
    threshold,
  );
  const dy = closestDelta(
    [moving.top, moving.centerY, moving.bottom],
    others.flatMap((other) => [other.top, other.centerY, other.bottom]),
    threshold,
  );

  const snapped: Bounds = {
    left: moving.left + (dx ?? 0),
    right: moving.right + (dx ?? 0),
    centerX: moving.centerX + (dx ?? 0),
    top: moving.top + (dy ?? 0),
    bottom: moving.bottom + (dy ?? 0),
    centerY: moving.centerY + (dy ?? 0),
  };

  const guides: AlignmentGuide[] = [];

  if (dx !== undefined) {
    for (const x of new Set([snapped.left, snapped.centerX, snapped.right])) {
      const aligned = others.filter((other) => [other.left, other.centerX, other.right].some((value) => Math.abs(value - x) < EPSILON));
      if (aligned.length === 0) continue;
      guides.push({
        orientation: 'vertical',
        position: x,
        start: Math.min(snapped.top, ...aligned.map((other) => other.top)),
        end: Math.max(snapped.bottom, ...aligned.map((other) => other.bottom)),
      });
    }
  }

  if (dy !== undefined) {
    for (const y of new Set([snapped.top, snapped.centerY, snapped.bottom])) {
      const aligned = others.filter((other) => [other.top, other.centerY, other.bottom].some((value) => Math.abs(value - y) < EPSILON));
      if (aligned.length === 0) continue;
      guides.push({
        orientation: 'horizontal',
        position: y,
        start: Math.min(snapped.left, ...aligned.map((other) => other.left)),
        end: Math.max(snapped.right, ...aligned.map((other) => other.right)),
      });
    }
  }

  return { dx: dx ?? 0, dy: dy ?? 0, guides };
}

/** The smallest bounds containing all of `items`, or undefined for none. */
export function unionBounds(items: Bounds[]): Bounds | undefined {
  if (items.length === 0) return undefined;
  const left = Math.min(...items.map((item) => item.left));
  const right = Math.max(...items.map((item) => item.right));
  const top = Math.min(...items.map((item) => item.top));
  const bottom = Math.max(...items.map((item) => item.bottom));
  return { left, right, top, bottom, centerX: (left + right) / 2, centerY: (top + bottom) / 2 };
}

export function translateBounds(bounds: Bounds, dx: number, dy: number): Bounds {
  return {
    left: bounds.left + dx,
    right: bounds.right + dx,
    top: bounds.top + dy,
    bottom: bounds.bottom + dy,
    centerX: bounds.centerX + dx,
    centerY: bounds.centerY + dy,
  };
}
