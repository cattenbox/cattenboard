import type { BoardShape } from '@/types';
import { groupSelection, topics, children, type Seed } from './studio/topics';
import { deck, frameContent, pageFields } from './studio/pages';
import { isTextBearingShape } from './shapeKinds';
import { newMap, topic } from '../resources/mindmap';
import { newSlides, blankSlide } from '../resources/slides';
import type { ResourceKind, Resource } from '../../../shared/resources';

function fromSeed(seed: Seed) {
  const map = newMap(seed.text.slice(0, 200));
  map.nodes[0].label = seed.text;
  function append(items: Seed[], parent: string) {
    for (const item of items) {
      const next = topic(item.text, parent);
      map.nodes.push(next);
      append(item.items ?? [], next.id);
    }
  }
  append(seed.items ?? [], map.nodes[0].id);
  return map;
}
export function boardImports(
  kind: ResourceKind,
  shapes: BoardShape[],
  selected: BoardShape[],
  title: string,
  group: string,
): Resource[] {
  if (kind === 'slides') {
    const frames = deck(shapes);
    if (!frames.length) return [];
    const result = newSlides(title.slice(0, 200));
    result.pages = frames.map((f) => {
      const fields = pageFields(shapes, f.id);
      const blocks = fields.length ? fields : frameContent(shapes, f).filter(isTextBearingShape);
      const body = blocks
        .filter((s) => s.pageSlot !== 0)
        .map((s) => s.text)
        .filter(Boolean)
        .join('\n');
      return blankSlide(fields.find((s) => s.pageSlot === 0)?.text || f.title, body);
    });
    return [result];
  }
  const maps = shapes.flatMap((s) => {
    if (s.type !== 'rectangle' || s.topicRoot !== s.id) return [];
    const nodes = topics(shapes, s.id);
    const visited = new Set([s.id]);
    function collect(id: string): Seed[] {
      return children(nodes, id).flatMap((child) => {
        if (visited.has(child.id)) return [];
        visited.add(child.id);
        return [{ text: child.text || '', items: collect(child.id) }];
      });
    }
    return [fromSeed({ text: s.text || title, items: collect(s.id) })];
  });
  const { seed } = groupSelection(selected, title, group, shapes);
  if (seed.items?.length) maps.unshift(fromSeed(seed));
  return maps;
}
