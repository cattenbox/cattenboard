import type { BoardShape } from '@/types';
import { createId } from '../canvasGeometry';
import { isTextBearingShape, type BoxShape, type TextBearingShape } from '../shapeKinds';
import { detach, edges, fills, freeSpot } from './pages';

export type Topic = BoxShape & { topicRoot: string };
export function topics(shapes: BoardShape[], root: string): Topic[] {
  return shapes.filter((s): s is Topic => s.type === 'rectangle' && s.topicRoot === root);
}
export function children(nodes: Topic[], parent: string) {
  return nodes
    .filter((n) => n.topicParent === parent)
    .sort((a, b) => (a.topicIndex ?? 0) - (b.topicIndex ?? 0) || (a.id < b.id ? -1 : 1));
}
export function branch(nodes: Topic[], id: string) {
  const ids = new Set([id]);
  for (const key of ids) for (const n of children(nodes, key)) ids.add(n.id);
  return ids;
}
export function layout(nodes: Topic[], root: string, folded: ReadonlySet<string> = new Set()) {
  const byParent = new Map<string, Topic[]>();
  const seen = new Set<string>();
  const boxes: { n: Topic; x: number; y: number; c: number }[] = [];
  let y = 50,
    width = 310;
  for (const n of nodes) {
    if (!n.topicParent) continue;
    const list = byParent.get(n.topicParent) ?? [];
    list.push(n);
    byParent.set(n.topicParent, list);
  }
  function place(n: Topic, d: number, c: number) {
    if (seen.has(n.id)) return undefined;
    seen.add(n.id);
    if (folded.has(n.id)) {
      const hidden = new Set([n.id]);
      for (const id of hidden) {
        for (const child of byParent.get(id) ?? []) {
          hidden.add(child.id);
          seen.add(child.id);
        }
      }
    }
    const kids = folded.has(n.id) ? [] : (byParent.get(n.id) ?? []);
    kids.sort((a, b) => (a.topicIndex ?? 0) - (b.topicIndex ?? 0) || (a.id < b.id ? -1 : 1));
    const centers: number[] = [];
    kids.forEach((k, i) => {
      const cy = place(k, d + 1, d ? c : i % 4);
      if (cy !== undefined) centers.push(cy);
    });
    const cy = centers.length ? (centers[0] + centers[centers.length - 1]) / 2 : y;
    if (!centers.length) y += 94;
    const x = 45 + d * 300;
    boxes.push({ n, x, y: cy, c });
    width = Math.max(width, x + 270);
    return cy;
  }
  const start = nodes.find((n) => n.id === root);
  if (start) place(start, 0, 0);
  // A concurrent reparent may leave an orphan or a cycle. Keep it visible and recoverable.
  for (const n of nodes) if (!seen.has(n.id)) place(n, 1, 0);
  return { boxes, width, height: y };
}

function newNode(text: string, root: string, parent: string | undefined, index: number, sourceId?: string): Topic {
  return {
    id: parent ? createId('topic') : root,
    type: 'rectangle',
    topicRoot: root,
    topicParent: parent,
    topicIndex: index,
    sourceId,
    x: 0,
    y: 0,
    width: 216,
    height: 62,
    stroke: '#1f3458',
    strokeWidth: 1.5,
    fill: '#1f3458',
    opacity: 1,
    text,
    textColor: parent ? '#1f3458' : '#ffffff',
    fontSize: 16,
    textAlign: 'center',
    verticalAlign: 'middle',
  };
}

export function arrange(shapes: BoardShape[], root: string): BoardShape[] {
  const nodes = topics(shapes, root);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const origin = nodes.find((n) => n.id === root);
  if (!origin) return shapes;
  const { boxes } = layout(nodes, root);
  const center = boxes.find((b) => b.n === origin)!;
  const next = new Map<string, BoardShape>();
  const oldEdges = new Map(
    shapes.flatMap((s) => (s.type === 'connector' && s.topicRoot === root ? [[s.endBindingId, s.id] as const] : [])),
  );
  for (const { n, x, y, c } of boxes) {
    const p = n.topicParent;
    next.set(n.id, {
      ...n,
      x: origin.x + x - center.x,
      y: origin.y + y - center.y,
      fill: !p ? '#1f3458' : p === root ? fills[c] : '#ffffff',
      stroke: p ? edges[c] : '#1f3458',
    });
    if (p && nodeIds.has(p)) {
      const id = oldEdges.get(n.id) ?? createId('branch');
      next.set(id, {
        id,
        type: 'connector',
        topicRoot: root,
        startBindingId: p,
        endBindingId: n.id,
        startBindingPoint: 'right',
        endBindingPoint: 'left',
        arrowHead: 'none',
        routing: 'curve',
        points: [0, 0, 0, 0],
        stroke: edges[c],
        strokeWidth: 2.5,
      });
    }
  }
  const result: BoardShape[] = [];
  for (const s of shapes) {
    if (s.topicRoot !== root || (s.type !== 'rectangle' && s.type !== 'connector')) {
      result.push(s);
      continue;
    }
    const updated = next.get(s.id);
    if (updated) {
      result.push(updated);
      next.delete(s.id);
    }
  }
  return [...result, ...next.values()];
}

export type Seed = { text: string; sourceId?: string; items?: Seed[] };
export function makeMap(shapes: BoardShape[], seed: Seed) {
  const id = createId('map');
  const root = { ...newNode(seed.text, id, undefined, 0, seed.sourceId), ...freeSpot(shapes) };
  const nodes = [root];
  function add(items: Seed[], parent: string) {
    items.forEach((s, i) => {
      const n = newNode(s.text, id, parent, i, s.sourceId);
      nodes.push(n);
      if (s.items) add(s.items, n.id);
    });
  }
  add(seed.items ?? [], id);
  return { id, shapes: arrange([...shapes, ...nodes], id) };
}

// Reuse an old diagram only if its selected graph has a single, unambiguous tree.
export function recognise(shapes: BoardShape[], selected: TextBearingShape[]): Seed | undefined {
  if (selected.length < 2) return;
  const seeds = new Map<string, Seed>(selected.map((s) => [s.id, { text: s.text ?? '', sourceId: s.id, items: [] }]));
  const parents = new Set<string>();
  for (const s of shapes) {
    if (s.type !== 'connector' || !s.startBindingId || !s.endBindingId) continue;
    const parent = seeds.get(s.startBindingId),
      child = seeds.get(s.endBindingId);
    if (!parent || !child) continue;
    if (parents.has(s.endBindingId)) return;
    parents.add(s.endBindingId);
    parent.items!.push(child);
  }
  const roots = selected.filter((s) => !parents.has(s.id));
  if (roots.length !== 1) return;
  const root = seeds.get(roots[0].id)!;
  const visited = new Set([root]);
  for (const s of visited) for (const c of s.items ?? []) visited.add(c);
  if (visited.size === selected.length) return root;
}

export function groupSelection(selected: BoardShape[], title: string, label: string, shapes: BoardShape[]) {
  const notes = selected
    .filter(isTextBearingShape)
    .filter((s) => !s.locked && !s.topicRoot && s.pageSlot === undefined && s.text?.trim());
  const groups: Seed[] = [];
  const byKey = new Map<string, Seed>();
  for (const s of notes) {
    const key = s.frameId || s.fill;
    let group = byKey.get(key);
    if (!group || group.items!.length === 3) {
      const f = shapes.find((f) => f.id === s.frameId);
      group = { text: f?.type === 'frame' ? f.title : label + ' ' + (groups.length + 1), items: [] };
      groups.push(group);
      byKey.set(key, group);
    }
    group.items!.push({ text: s.text!, sourceId: s.id });
  }
  const tree = recognise(shapes, notes);
  const used = new Set(notes.map((n) => n.id));
  return {
    seed: tree ?? { text: title, items: groups },
    skipped: selected.filter((s) => {
      if (used.has(s.id)) return false;
      return !(
        tree &&
        s.type === 'connector' &&
        s.startBindingId &&
        s.endBindingId &&
        used.has(s.startBindingId) &&
        used.has(s.endBindingId)
      );
    }),
    recognised: Boolean(tree),
  };
}

export function addTopic(shapes: BoardShape[], parent: Topic, text: string, after?: string) {
  const peers = children(topics(shapes, parent.topicRoot), parent.id);
  const index = after ? peers.findIndex((n) => n.id === after) + 1 : peers.length;
  const n = newNode(text, parent.topicRoot, parent.id, index);
  peers.splice(index, 0, n);
  const order = new Map(peers.map((item, i) => [item.id, i]));
  const next = shapes.map((s) => (order.has(s.id) ? { ...s, topicIndex: order.get(s.id) } : s));
  return { id: n.id, shapes: arrange([...next, n], parent.topicRoot) };
}

export function moveTopic(shapes: BoardShape[], n: Topic, parent: Topic, index?: number) {
  const nodes = topics(shapes, n.topicRoot);
  if (n.id === n.topicRoot || n.topicRoot !== parent.topicRoot || branch(nodes, n.id).has(parent.id)) return shapes;
  const peers = children(nodes, parent.id).filter((s) => s.id !== n.id);
  peers.splice(index ?? peers.length, 0, n);
  const ranks = new Map(peers.map((p, i) => [p.id, i]));
  return arrange(
    shapes.map((s) => (ranks.has(s.id) ? { ...s, topicParent: parent.id, topicIndex: ranks.get(s.id) } : s)),
    n.topicRoot,
  );
}

export function affectedPages(shapes: BoardShape[], ids: Set<string>) {
  return new Set(
    shapes.flatMap((s) =>
      s.frameId && s.pageSlot !== undefined && s.sourceId && ids.has(s.sourceId) ? [s.frameId] : [],
    ),
  );
}
export function removeBranch(shapes: BoardShape[], n: Topic) {
  const ids = branch(topics(shapes, n.topicRoot), n.id);
  if (ids.has(n.topicRoot)) return shapes;
  let next = shapes.filter((s) => !ids.has(s.id));
  for (const id of affectedPages(shapes, ids)) next = detach(next, id);
  return arrange(next, n.topicRoot);
}
