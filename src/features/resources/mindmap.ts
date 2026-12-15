import type { MindMap, Topic } from '../../../shared/resources';

export function topic(label: string, parent: string | null, color = '#177c72'): Topic {
  return { id: crypto.randomUUID(), parent, label, color, folded: false };
}
export function newMap(title: string): MindMap {
  return { kind: 'mindmap', title, nodes: [topic(title, null)], layout: 'tree' };
}
export function addTopic(map: MindMap, parent: string, label: string, after?: string): MindMap {
  const target = map.nodes.find((n) => n.id === parent);
  if (!target) return map;
  const nodes = map.nodes.map((n) => (n === target ? { ...n, folded: false } : n));
  const index = nodes.findIndex((n) => n.id === after && n.parent === parent);
  nodes.splice(index < 0 ? nodes.length : index + 1, 0, topic(label, parent, target.color));
  return { ...map, nodes };
}
export function branch(map: MindMap, id: string) {
  const children = new Map<string, string[]>();
  for (const n of map.nodes) {
    if (!n.parent) continue;
    const list = children.get(n.parent) ?? [];
    list.push(n.id);
    children.set(n.parent, list);
  }
  const ids = new Set([id]);
  for (const key of ids) for (const child of children.get(key) ?? []) ids.add(child);
  return ids;
}
export function moveTopic(map: MindMap, id: string, parent: string): MindMap {
  if (map.nodes[0].id === id || !map.nodes.some((n) => n.id === parent) || branch(map, id).has(parent))
    return map;
  return {
    ...map,
    nodes: map.nodes.map((n) =>
      n.id === id ? { ...n, parent } : n.id === parent ? { ...n, folded: false } : n,
    ),
  };
}
export function removeTopic(map: MindMap, id: string): MindMap {
  if (map.nodes[0].id === id) return map;
  const removed = branch(map, id);
  return { ...map, nodes: map.nodes.filter((n) => !removed.has(n.id)) };
}
