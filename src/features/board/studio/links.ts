import type { BoardShape } from '@/types';
import { isTextBearingShape } from '../shapeKinds';

// A legacy frame has two labels. Its own heading may still rename it, but
// sourceId is historical metadata and must never relay edits to other objects.
export function syncFrameHeadings(before: BoardShape[], next: BoardShape[]): BoardShape[] {
  if (!next.some((s) => s.pageSlot === 0)) return next;
  const previous = new Map(before.map((s) => [s.id, s]));
  const changed = new Map<string, string>();
  for (const shape of next) {
    const old = previous.get(shape.id);
    if (
      shape.pageSlot === 0 &&
      shape.frameId &&
      isTextBearingShape(shape) &&
      old &&
      isTextBearingShape(old) &&
      old.text !== shape.text
    ) {
      changed.set(shape.frameId, shape.text ?? '');
    }
    if (shape.type === 'frame' && old?.type === 'frame' && old.title !== shape.title) {
      changed.set(shape.id, shape.title);
    }
  }
  return next.map((s) => {
    if (s.locked) return s;
    if (s.type === 'frame' && changed.has(s.id)) return { ...s, title: changed.get(s.id)! };
    if (s.pageSlot === 0 && s.frameId && isTextBearingShape(s) && changed.has(s.frameId))
      return { ...s, text: changed.get(s.frameId)! };
    return s;
  });
}
