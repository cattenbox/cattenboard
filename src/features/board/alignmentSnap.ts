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

// A box contributes three ordered coordinates on each axis. Prefer the
// earlier coordinate on a tie, even when the two offsets have opposite signs.
function nearestOffset(position: number, target: Bounds, axis: 'x' | 'y') {
  const start = (axis === 'x' ? target.left : target.top) - position;
  const center = (axis === 'x' ? target.centerX : target.centerY) - position;
  const end = (axis === 'x' ? target.right : target.bottom) - position;
  const nearer = Math.abs(start) <= Math.abs(center) ? start : center;
  return Math.abs(nearer) <= Math.abs(end) ? nearer : end;
}

function closestDelta(moving: number[], others: readonly Bounds[], threshold: number, axis: 'x' | 'y') {
  let best: number | undefined;
  // Keep the first equal match in moving-edge order, then board order.
  for (const from of moving) {
    for (const other of others) {
      const delta = nearestOffset(from, other, axis);
      if (Math.abs(delta) <= threshold && (best === undefined || Math.abs(delta) < Math.abs(best))) {
        if (delta === 0) return delta;
        best = delta;
      }
    }
  }
  return best;
}

function appendGuides(
  guides: AlignmentGuide[],
  snapped: Bounds,
  others: readonly Bounds[],
  orientation: AlignmentGuide['orientation'],
) {
  const vertical = orientation === 'vertical';
  const positions = vertical
    ? [snapped.left, snapped.centerX, snapped.right]
    : [snapped.top, snapped.centerY, snapped.bottom];

  for (const position of new Set(positions)) {
    let start = vertical ? snapped.top : snapped.left;
    let end = vertical ? snapped.bottom : snapped.right;
    let found = false;
    for (const other of others) {
      const offset = nearestOffset(position, other, vertical ? 'x' : 'y');
      if (Math.abs(offset) < EPSILON) {
        found = true;
        start = Math.min(start, vertical ? other.top : other.left);
        end = Math.max(end, vertical ? other.bottom : other.right);
      }
    }
    if (found) guides.push({ orientation, position, start, end });
  }
}

/** Snap edges and centers, then span every aligned shape, including offscreen ones. */
export function computeAlignmentSnap(moving: Bounds, others: readonly Bounds[], threshold: number): AlignmentSnap {
  const dx = closestDelta([moving.left, moving.centerX, moving.right], others, threshold, 'x');
  const dy = closestDelta([moving.top, moving.centerY, moving.bottom], others, threshold, 'y');
  if (dx === undefined && dy === undefined) return { dx: 0, dy: 0, guides: [] };

  const snapped = translateBounds(moving, dx ?? 0, dy ?? 0);
  const guides: AlignmentGuide[] = [];
  if (dx !== undefined) appendGuides(guides, snapped, others, 'vertical');
  if (dy !== undefined) appendGuides(guides, snapped, others, 'horizontal');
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
