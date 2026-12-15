import type { BoardShape } from '@/types';
import { arrange, children, topics } from './topics';

// Delete, cut, eraser and targeted Yjs patches must leave the same editable
// structure. Keep repairs in the initiating transaction, never on a remote read.
export function repairStudioDeletion(before: BoardShape[], next: BoardShape[]): BoardShape[] {
  const live = new Set(next.map((s) => s.id));
  const removed = before.filter((s) => !live.has(s.id));
  const frames = new Set(removed.filter((s) => s.type === 'frame').map((s) => s.id));
  const headings = new Set(removed.filter((s) => s.pageSlot === 0 && s.frameId).map((s) => s.frameId));
  const roots = new Set(removed.flatMap((s) => (s.type === 'rectangle' && s.topicRoot ? [s.topicRoot] : [])));
  let result = next;
  if (frames.size || headings.size) {
    const old = new Map(before.map((s) => [s.id, s]));
    result = next.map((s) => {
      if (s.pageSlot === undefined) return s;
      // The canvas delete command may already have cleared frameId.
      const frame = s.frameId ?? old.get(s.id)?.frameId;
      if (frame && frames.has(frame)) {
        const { frameId, pageSlot, sourceId, ...plain } = s;
        return plain;
      }
      if (frame && headings.has(frame) && s.sourceId) return { ...s, sourceId: undefined };
      return s;
    });
  }
  for (const root of roots) {
    const survivors = topics(result, root);
    if (!survivors.length) {
      result = result.filter((s) => s.type !== 'connector' || s.topicRoot !== root);
      continue;
    }
    const prior = new Map(topics(before, root).map((s) => [s.id, s]));
    const ids = new Set(survivors.map((s) => s.id));
    const promoted = ids.has(root) ? root : (children(survivors, root)[0] ?? survivors[0]).id;
    result = result.map((s) => {
      if (s.topicRoot !== root) return s;
      if (s.type === 'connector') return { ...s, topicRoot: promoted };
      if (s.type !== 'rectangle') return s;
      if (s.id === promoted)
        return { ...s, topicRoot: promoted, topicParent: undefined, topicIndex: 0, textColor: '#fff' };
      let parent = s.topicParent;
      const visited = new Set([s.id]);
      while (parent && !ids.has(parent) && !visited.has(parent)) {
        visited.add(parent);
        parent = prior.get(parent)?.topicParent;
      }
      return {
        ...s,
        topicRoot: promoted,
        topicParent: parent && ids.has(parent) && parent !== s.id ? parent : promoted,
      };
    });
    result = arrange(result, promoted);
  }
  return result;
}
