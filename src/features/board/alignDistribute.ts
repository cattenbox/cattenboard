import type { BoardShape } from '@/types';
import { unionBounds } from './alignmentSnap';
import type { Bounds } from './alignmentSnap';
import { translateShape } from './selectionGeometry';

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export type DistributeAxis = 'horizontal' | 'vertical';

/**
 * Something that is arranged as one piece: a single shape, or a group whose
 * members keep their positions relative to each other. Bounds are supplied by
 * the caller (measured from what is actually drawn) so every shape type is
 * handled the same way.
 */
export type ArrangeUnit = { ids: string[]; bounds: Bounds };

function moveUnits(shapes: BoardShape[], offsets: Array<{ unit: ArrangeUnit; dx: number; dy: number }>): BoardShape[] {
  const offsetById = new Map<string, { dx: number; dy: number }>();
  for (const { unit, dx, dy } of offsets) {
    if (dx === 0 && dy === 0) continue;
    for (const id of unit.ids) offsetById.set(id, { dx, dy });
  }
  if (offsetById.size === 0) return shapes;
  return shapes.map((shape) => {
    const offset = offsetById.get(shape.id);
    return offset ? translateShape(shape, offset.dx, offset.dy) : shape;
  });
}

/** Lines the units up along one edge or centre of their combined bounds. */
export function alignShapes(shapes: BoardShape[], units: ArrangeUnit[], mode: AlignMode): BoardShape[] {
  const frame = unionBounds(units.map((unit) => unit.bounds));
  if (!frame || units.length < 2) return shapes;
  const horizontal = mode === 'left' || mode === 'centerX' || mode === 'right';

  return moveUnits(
    shapes,
    units.map((unit) => ({
      unit,
      dx: horizontal ? frame[mode] - unit.bounds[mode] : 0,
      dy: horizontal ? 0 : frame[mode] - unit.bounds[mode],
    })),
  );
}

/**
 * Spaces the units evenly along one axis: the outermost two stay put and the
 * gaps between neighbours become equal. Needs at least three units.
 */
export function distributeShapes(shapes: BoardShape[], units: ArrangeUnit[], axis: DistributeAxis): BoardShape[] {
  if (units.length < 3) return shapes;
  const [start, end, center] = axis === 'horizontal' ? (['left', 'right', 'centerX'] as const) : (['top', 'bottom', 'centerY'] as const);

  const ordered = units.slice().sort((a, b) => a.bounds[center] - b.bounds[center]);
  const first = ordered[0].bounds;
  const last = ordered[ordered.length - 1].bounds;
  const occupied = ordered.reduce((sum, unit) => sum + (unit.bounds[end] - unit.bounds[start]), 0);
  const gap = (last[end] - first[start] - occupied) / (ordered.length - 1);

  let cursor = first[start];
  const offsets = ordered.map((unit) => {
    const offset = cursor - unit.bounds[start];
    cursor += unit.bounds[end] - unit.bounds[start] + gap;
    return axis === 'horizontal' ? { unit, dx: offset, dy: 0 } : { unit, dx: 0, dy: offset };
  });
  return moveUnits(shapes, offsets);
}
