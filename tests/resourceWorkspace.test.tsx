import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { messages } from '../src/i18n';
import { newMap, addTopic } from '../src/features/resources/mindmap';
import { newSlides } from '../src/features/resources/slides';
import { localResources } from '../src/features/resources/storage';
import { ResourcePreview } from '../src/features/resources/ResourcePreview';
import { recentFirst, resourceResults } from '../src/features/resources/recent';
import { locationHref } from '../src/features/resources/Locations';

function memoryStore() {
  const db = new Map<string, string>();
  return localResources({
    getItem: (k: string) => db.get(k) ?? null,
    setItem: (k: string, v: string) => db.set(k, v),
    key: (i: number) => [...db.keys()][i],
    get length() {
      return db.size;
    },
  } as Storage);
}

test('independent library previews keep the real tree and exclude speaker notes', () => {
  const store = memoryStore();
  const root = newMap('Query <root>');
  const map = addTopic(root, root.nodes[0].id, 'A');
  store.save(crypto.randomUUID(), 0, addTopic(map, map.nodes[1].id, 'Leaf'));
  const slides = newSlides('Release');
  slides.pages[0].notes = 'private cue';
  slides.pages[0].body = 'Visible subtitle';
  store.save(crypto.randomUUID(), 0, slides);
  const { items } = store.list();
  expect(items.length).toBe(2);
  expect(JSON.stringify(items)).not.toContain('private cue');
  const tree = items.find((v) => v.kind === 'mindmap')!;
  expect(tree.count).toBe(3);
  expect(tree.outline?.[2].parent).toBe(tree.outline?.[1].id);
  const preview = renderToStaticMarkup(<ResourcePreview item={tree} />);
  expect(preview).toContain('Query &lt;');
  expect(preview).toContain('Leaf');
  const deck = items.find((v) => v.kind === 'slides')!;
  expect(renderToStaticMarkup(<ResourcePreview item={deck} />)).toContain('Visible subtitle');
});

test('recent visits reorder visible items only and workspace search preserves original IDs and types', () => {
  const items = [
    { kind: 'mindmap' as const, id: '1', title: 'Plan', version: 1 },
    { kind: 'slides' as const, id: '2', title: 'PLAN', version: 1 },
    { kind: 'slides' as const, id: '3', title: 'Demo', version: 1 },
  ];
  const recent = recentFirst(items, [
    { kind: 'slides', id: 'missing' },
    { kind: 'slides', id: '2' },
  ]);
  expect(recent.map((item) => item.id)).toEqual(['2', '1', '3']);
  expect(resourceResults(items, ' plan ', messages.zh)).toEqual([
    { kind: 'mindmap', id: '1', title: 'Plan', description: '脑图' },
    { kind: 'slides', id: '2', title: 'PLAN', description: '幻灯片' },
  ]);
  expect(resourceResults(items, '  ', messages.en)).toEqual([]);
});

test('a location opens its host at the original reference, keeping special characters out of the route', () => {
  for (const kind of ['article', 'board'] as const) {
    const id = crypto.randomUUID();
    expect(locationHref({ kind, id: 'a/b?x', title: 'Example' }, id)).toBe(
      '/' + kind + 's/a%2Fb%3Fx?reference=' + id,
    );
  }
});
