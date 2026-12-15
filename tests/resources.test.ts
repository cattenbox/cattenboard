import { renderBoardToSvg } from '../server/lib/boardSvgRenderer';
import { test, expect } from 'bun:test';
import * as Y from 'yjs';
import { parseResource, parseReference, referenceTo } from '../shared/resources';
import { newMap, addTopic, moveTopic, removeTopic } from '../src/features/resources/mindmap';
import { newSlides, copySlide, moveSlide } from '../src/features/resources/slides';

import { hydrateYDocFromSnapshot, exportSnapshotFromYDoc } from '../src/features/collaboration/boardYjsCodec';
import {
  exportBoardSnapshotFromYDoc,
  applyBoardSnapshotToYDoc,
  hydrateArticleYDocFromRecord,
  exportArticleFromYDoc,
} from '../server/collaboration/yjsPersistence';
import { validateAndNormalizeDraftShapes } from '../server/routes/mcp/draftShapes';
import type { BoardSnapshot } from '../src/types';
import { articleBlocksToBoardShapes, shapesToArticleBlocks } from '../src/features/board/articleCanvasBridge';
import { boardImports } from '../src/features/board/resourceImports';
import { addPage, orderPages } from '../src/features/board/studio/pages';
import { makeMap } from '../src/features/board/studio/topics';
import { Conflict, localResources } from '../src/features/resources/storage';
import { cloneShapes } from '../src/features/board/shapeClipboard';

test('moving a branch preserves children and rejects loops and orphaned topics', () => {
  const root = newMap('Plan');
  const a = addTopic(root, root.nodes[0].id, 'A');
  const b = addTopic(a, a.nodes[1].id, 'B');
  const c = addTopic(b, root.nodes[0].id, 'C');
  expect(moveTopic(c, c.nodes[1].id, c.nodes[2].id)).toBe(c);
  const moved = moveTopic(c, c.nodes[1].id, c.nodes[3].id);
  expect(moved.nodes.find((n) => n.label === 'B')?.parent).toBe(c.nodes[1].id);
  expect(removeTopic(moved, c.nodes[3].id).nodes).toEqual(root.nodes);
  expect(parseResource({ ...c, nodes: c.nodes.slice(1) })).toBeNull();
  expect(parseResource({ ...c, nodes: c.nodes.concat(c.nodes[0]) })).toBeNull();
  expect(parseResource(c)).toEqual(c);
});
test('decks own pages, theme and speaker notes, no mutable topic or frame references', () => {
  const deck = newSlides('Review');
  deck.pages[0].notes = 'Speaker';
  const copy = copySlide(deck, 0);
  expect(copy.pages[1].id).not.toBe(deck.pages[0].id);
  expect(copy.pages[1].notes).toBe('Speaker');
  expect(moveSlide(copy, 0, 1).pages[0]).toEqual(copy.pages[1]);
  expect(deck.pages).toHaveLength(1);
  expect(parseResource({ ...deck, kind: 'mindmap' })).toBeNull();
  expect(parseResource({ ...deck, pages: [] })).toBeNull();
  expect(parseResource({ ...deck, nodes: [], pages: [{ ...deck.pages[0], sourceId: 'board' }] })).toEqual(deck);
});
test('canvas and article references reuse one id without embedding a body or notes, Yjs and MCP preserve it', () => {
  const ref = referenceTo({ id: crypto.randomUUID(), version: 1, ...newSlides('Review') });
  expect(Object.keys(ref).sort()).toEqual(['resourceId', 'resourceKind', 'title']);
  expect(parseReference({ ...ref, resourceId: '../boards' })).toBeNull();
  const shape = { type: 'resource' as const, id: 'card', ...ref, x: 1, y: 2, width: 320, height: 144 };
  const doc = new Y.Doc();
  const snap: BoardSnapshot = {
    boardId: 'b',
    version: 1,
    language: 'zh',
    name: 'Plan',
    savedAt: '',
    viewport: { scale: 1, position: { x: 0, y: 0 } },
    shapes: [shape],
  };
  hydrateYDocFromSnapshot(doc, snap);
  const projected = exportBoardSnapshotFromYDoc(doc, { boardId: 'b' });
  expect(projected.shapes).toEqual([shape]);
  const svg = renderBoardToSvg([shape]).svg;
  expect(svg).toContain('SLIDES');
  expect(svg).toContain('Review');
  expect(svg).not.toContain(shape.resourceId);
  applyBoardSnapshotToYDoc(doc, { ...snap, name: 'x' }, snap);
  expect(exportSnapshotFromYDoc(doc).shapes).toEqual([shape]);
  expect(validateAndNormalizeDraftShapes([shape]).ok).toBe(true);
  expect(validateAndNormalizeDraftShapes([{ ...shape, resourceKind: 'unknown' }]).ok).toBe(false);
  doc.destroy();
});

test('both hosts transfer references unchanged through TipTap, Yjs and canvas copy', () => {
  for (const body of [newSlides('<b>Plan</b>'), newMap('<b>Idea</b>')]) {
    const attrs = referenceTo({ ...body, id: crypto.randomUUID(), version: 1 });
    const block = { type: 'resourceEmbed', attrs };
    const cards = articleBlocksToBoardShapes([block], { x: 40, y: 60 });
    expect(cards.length).toBe(1);
    expect(shapesToArticleBlocks(cards)).toEqual([block]);
    expect(shapesToArticleBlocks(cloneShapes(cards, { x: 10, y: 10 }, () => crypto.randomUUID()))).toEqual([
      block,
    ]);
    const doc = new Y.Doc();
    hydrateArticleYDocFromRecord(doc, { articleId: 'doc', content: { type: 'doc', content: [block] } });
    const projection = exportArticleFromYDoc(doc);
    expect(projection.content.content).toEqual([block]);
    expect(projection.html).toContain('&lt;b&gt;');
    expect(projection.html).not.toContain(attrs.resourceId);
    doc.destroy();
  }
});
test('legacy import copies hierarchy and presentation order once without writing back or restoring hidden pages', () => {
  const map = makeMap([], { text: 'Central', items: [{ text: 'Child', items: [{ text: 'Leaf' }] }] });
  const a = addPage(map.shapes, [{ text: 'A' }, { text: 'Point' }], 0);
  const b = addPage(a.shapes, [{ text: 'Hidden' }], 1);
  const c = addPage(b.shapes, [{ text: 'C' }], 2);
  const shapes = orderPages(c.shapes, [c.id, a.id]);
  const original = structuredClone(shapes);
  const [m] = boardImports('mindmap', shapes, [], 'Board', 'Group');
  const [deck] = boardImports('slides', shapes, [], 'Board', 'Group');
  if (m.kind !== 'mindmap' || deck.kind !== 'slides') throw Error();
  expect(m.nodes.map((n) => n.label)).toEqual(['Central', 'Child', 'Leaf']);
  expect(m.nodes[2].parent).toBe(m.nodes[1].id);
  expect(deck.pages.map((p) => p.title)).toEqual(['C', 'A']);
  expect(deck.pages[1].body).toBe('Point');
  deck.pages[1].title = 'Edited';
  m.nodes[0].label = 'Edited';
  expect(shapes).toEqual(original);
  expect(JSON.stringify([m, deck])).not.toContain('sourceId');
});
test('workspace storage exposes summaries only, resolves live edits across hosts and rejects stale or mismatched saves', () => {
  const map = new Map<string, string>();
  const store = localResources({
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    key: (i: number) => [...map.keys()][i],
    get length() {
      return map.size;
    },
  } as Storage);
  const id = crypto.randomUUID();
  const doc = newSlides('Original');
  doc.pages[0].notes = 'secret';
  const saved = store.save(id, 0, doc);
  const first = referenceTo(saved),
    second = referenceTo(saved);
  store.save(first.resourceId, 1, { ...doc, title: 'Updated' });
  expect(store.read(second.resourceId)?.title).toBe('Updated');
  expect(JSON.stringify(store.list())).not.toContain('secret');
  expect(() => store.save(id, 1, doc)).toThrow(Conflict);
  expect(() => store.save(id, 2, newMap('Collision'))).toThrow(Conflict);
  expect(store.read(id)?.version).toBe(2);
});
