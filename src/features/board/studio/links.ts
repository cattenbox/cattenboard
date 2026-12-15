import type { BoardShape } from '@/types';
import { isTextBearingShape } from '../shapeKinds';

// Materialise each reference for old renderers, clipboard and snapshots. All edits
// to a chain (note → topic → slide) belong to the originating user's transaction.
export function syncLinkedText(before: BoardShape[], next: BoardShape[]): BoardShape[] {
  if (!next.some((s) => s.sourceId || s.pageSlot === 0)) return next;
  const previous = new Map(before.map((s) => [s.id, s]));
  const byId = new Map(next.map((s) => [s.id, s]));
  const titles = new Map<string, string>();
  const changes = new Map<string, string>();
  function origin(s: BoardShape) {
    // Restrict links to the two supported hops, even in imported data.
    for (let i = 0; i < 2 && s.sourceId; i++) {
      const parent = byId.get(s.sourceId);
      if (!parent || !isTextBearingShape(parent)) break;
      s = parent;
    }
    return s;
  }
  for (const s of next) {
    if (!isTextBearingShape(s)) continue;
    const parent = origin(s);
    if (s.pageSlot === 0 && s.frameId) titles.set(s.frameId, parent.id);
    const old = previous.get(s.id);
    if (old && isTextBearingShape(old) && old.text !== s.text && !parent.locked) changes.set(parent.id, s.text ?? '');
  }
  for (const s of next) {
    if (s.type !== 'frame') continue;
    const source = titles.get(s.id),
      old = previous.get(s.id);
    if (source && old?.type === 'frame' && old.title !== s.title && !byId.get(source)?.locked)
      changes.set(source, s.title);
  }
  return next.map((s) => {
    const id = s.type === 'frame' ? titles.get(s.id) : isTextBearingShape(s) ? origin(s).id : undefined;
    const source = id && byId.get(id);
    if (!source || !isTextBearingShape(source)) return s;
    const value = changes.get(source.id) ?? source.text ?? '';
    if (s.type === 'frame') return s.title === value ? s : { ...s, title: value };
    return isTextBearingShape(s) && (s.text ?? '') !== value ? { ...s, text: value } : s;
  });
}
