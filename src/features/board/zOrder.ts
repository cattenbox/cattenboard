import type { BoardShape } from '@/types';

export type ZOrderMove = 'front' | 'back' | 'forward' | 'backward';

/**
 * Reorders the shapes in `ids` within the board's stacking order (later in
 * the array = drawn on top). The selected shapes keep their order relative to
 * each other. Returns the same array when nothing would move.
 */
export function reorderShapes(shapes: BoardShape[], ids: ReadonlySet<string>, move: ZOrderMove): BoardShape[] {
  if (ids.size === 0) return shapes;
  let next: BoardShape[];

  if (move === 'front' || move === 'back') {
    const picked = shapes.filter((shape) => ids.has(shape.id));
    const rest = shapes.filter((shape) => !ids.has(shape.id));
    next = move === 'front' ? [...rest, ...picked] : [...picked, ...rest];
  } else {
    next = shapes.slice();
    if (move === 'forward') {
      // From the top down, so a selected shape never jumps over another selected one.
      for (let index = next.length - 2; index >= 0; index -= 1) {
        if (ids.has(next[index].id) && !ids.has(next[index + 1].id)) {
          [next[index], next[index + 1]] = [next[index + 1], next[index]];
        }
      }
    } else {
      for (let index = 1; index < next.length; index += 1) {
        if (ids.has(next[index].id) && !ids.has(next[index - 1].id)) {
          [next[index], next[index - 1]] = [next[index - 1], next[index]];
        }
      }
    }
  }

  return next.every((shape, index) => shape === shapes[index]) ? shapes : next;
}
