import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import { BoardCollaborationStore } from '../src/features/collaboration/BoardCollaborationStore';
import { getOrderedFrames, type FrameShape } from '../src/features/board/frames';
import { shapesToArticleBlocks } from '../src/features/board/articleCanvasBridge';
import {
  addPage,
  branchLines,
  copyPage,
  deck,
  detach,
  frameContent,
  orderPages,
  pageFields,
  updatePage,
} from '../src/features/board/studio/pages';
import {
  addTopic,
  children,
  groupSelection,
  layout,
  makeMap,
  moveTopic,
  removeBranch,
  topics,
} from '../src/features/board/studio/topics';
import { cloneShapes } from '../src/features/board/shapeClipboard';
import { createId } from '../src/features/board/canvasGeometry';

function note(id: string, x = 0): BoardShape {
  return { id, type: 'sticky', x, y: 20, width: 100, height: 80, fill: '#fef08a', text: id };
}
function frame(id: string, x: number, order: number): FrameShape {
  return { id, type: 'frame', title: id, x, y: 0, width: 400, height: 300, order, fill: 'white', stroke: 'blue' };
}
function sample() {
  const original = [note('first'), note('second', 120)];
  const { seed } = groupSelection(original, 'launch', 'group', original);
  const map = makeMap(original, seed);
  const nodes = topics(map.shapes, map.id);
  const group = children(nodes, map.id)[0];
  const leaves = children(nodes, group.id);
  const page = addPage(map.shapes, branchLines([group, ...leaves]), 0);
  return { original, map, nodes, group, leaves, page };
}

describe('V2 slides', () => {
  test('legacy playback, manual order, empty deck and restoration never rewrite spatial or article order', () => {
    const original = [frame('A', 500, 1), frame('B', 0, 2)];
    expect(deck(original).map((f) => f.id)).toEqual(['A', 'B']);
    const next = orderPages(original, ['B', 'A']);
    expect(deck(next).map((f) => f.id)).toEqual(['B', 'A']);
    expect(getOrderedFrames(next).map((f) => [f.id, f.x, f.order])).toEqual([
      ['A', 500, 1],
      ['B', 0, 2],
    ]);
    expect(shapesToArticleBlocks(next)).toEqual(shapesToArticleBlocks(original));
    const empty = orderPages(next, []);
    expect(deck(empty)).toHaveLength(0);
    expect(empty).toHaveLength(2);
    expect(deck(orderPages(empty, ['B']))[0].id).toBe('B');
    expect(deck([...next, frame('new', 900, 3)])).toHaveLength(2);
  });
  test('frame content excludes private notes outside, nested frames and other frames’ children', () => {
    const f = frame('F', 0, 1);
    const all = [
      f,
      note('inside', 40),
      note('private', 600),
      { ...note('foreign', 90), frameId: 'B' },
      frame('B', 90, 2),
    ];
    expect(frameContent(all, f).map((s) => s.id)).toEqual(['inside']);
  });
  test('generated slides use 16:9, copies have fresh IDs and no source bindings', () => {
    const { page } = sample();
    const f = deck(page.shapes)[0];
    expect(f.width / f.height).toBeCloseTo(16 / 9);
    const copy = copyPage(page.shapes, f);
    expect(deck(copy.shapes).map((f) => f.id)).toEqual([f.id, copy.id]);
    expect(pageFields(copy.shapes, copy.id).map((s) => s.text)).toEqual(['group 1', 'first', 'second']);
    expect(pageFields(copy.shapes, copy.id).every((s) => !s.sourceId)).toBe(true);
    expect(pageFields(copy.shapes, f.id).every((s) => !!s.sourceId)).toBe(true);
    expect(new Set(copy.shapes.map((s) => s.id)).size).toBe(copy.shapes.length);
  });
});

describe('V2 mind maps', () => {
  test('preview skips unsupported objects, groups by color in stable batches, keeps source positions', () => {
    const selected = [
      ...Array.from({ length: 7 }, (_, i) => note(String(i), i * 120)),
      frame('skip', 0, 1),
      { ...note('lock'), locked: true },
    ];
    const { seed, skipped } = groupSelection(selected, 'root', 'g', selected);
    expect(skipped.map((s) => s.id)).toEqual(['skip', 'lock']);
    expect(seed.items?.map((s) => s.items?.length)).toEqual([3, 3, 1]);
    expect(seed.items?.flatMap((s) => s.items?.map((n) => n.text))).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    const result = makeMap(selected, seed);
    expect(result.shapes.slice(0, selected.length)).toEqual(selected);
    const copied = cloneShapes(
      result.shapes.filter((s) => s.topicRoot),
      { x: 50, y: 20 },
      createId,
    );
    expect(copied.every((s) => !s.sourceId && s.topicRoot !== result.id)).toBe(true);
  });
  test('recognises a tree only after selecting it, rejects an ambiguous cycle', () => {
    const edge: BoardShape = {
      id: 'edge',
      type: 'connector',
      startBindingId: 'a',
      endBindingId: 'b',
      points: [0, 0, 50, 10],
      stroke: 'blue',
      strokeWidth: 2,
    };
    const notes = [note('a'), note('b')];
    const group = groupSelection(notes, 'r', 'g', [...notes, edge]);
    expect(group.recognised).toBe(true);
    expect(group.seed.items?.[0].sourceId).toBe('b');
    expect(
      groupSelection(notes, 'r', 'g', [...notes, edge, { ...edge, id: 'back', startBindingId: 'b', endBindingId: 'a' }])
        .recognised,
    ).toBe(false);
  });
  test('collapse is local, cycle rejected, siblings reorder, reparent updates only after review', () => {
    const { map, nodes, group, leaves, page } = sample();
    expect(layout(nodes, map.id, new Set([group.id])).boxes.length).toBe(2);
    expect(layout(nodes, map.id).boxes.length).toBe(4);
    expect(moveTopic(page.shapes, group, leaves[0])).toBe(page.shapes);
    const moved = moveTopic(page.shapes, leaves[1], group, 0);
    expect(children(topics(moved, map.id), group.id)[0].id).toBe(leaves[1].id);
    const shifted = moveTopic(moved, leaves[0], leaves[1]);
    expect(pageFields(shifted, page.id)).toHaveLength(3);
    const updated = updatePage(
      shifted,
      deck(shifted)[0],
      branchLines([group, ...children(topics(shifted, map.id), group.id)]),
    );
    expect(pageFields(updated, page.id).map((s) => s.text)).toEqual(['group 1', 'second']);
    const added = addTopic(shifted, group, 'new', leaves[1].id);
    expect(children(topics(added.shapes, map.id), group.id).map((n) => n.text)).toEqual(['second', 'new']);
  });
  test('deleting a branch detaches the entire affected slide and preserves original stickies', () => {
    const { original, group, page } = sample();
    const next = removeBranch(page.shapes, group);
    expect(next.filter((s) => s.type === 'sticky')).toEqual(original);
    const fields = pageFields(next, page.id);
    expect(fields.every((s) => !s.sourceId)).toBe(true);
    expect(fields.map((s) => s.text)).toEqual(['group 1', 'first', 'second']);
  });
});

describe('V2 linked edits and collaboration', () => {
  test('legacy slide, topic and sticky edits do not propagate across models, including after undo', () => {
    const { leaves, page } = sample();
    const store = new BoardCollaborationStore({ initialShapes: page.shapes });
    try {
      const fields = () => pageFields(store.getShapes(), page.id);
      store.commitShapePatches([{ id: 'first', patch: { text: 'sync' } }]);
      expect(fields()[1].text).toBe('first');
      expect(store.getShapeById(leaves[0].id)).toMatchObject({ text: 'first' });
      store.undo();
      expect(fields()[1].text).toBe('first');
      store.commitShapes(store.getShapes().map((s) => (s.id === leaves[0].id ? { ...s, text: 'topic' } : s)));
      expect(store.getShapeById('first')).toMatchObject({ text: 'first' });
      expect(store.getShapeById(leaves[0].id)).toMatchObject({ text: 'topic' });
      expect(fields()[1].text).toBe('first');
      store.commitShapes(detach(store.getShapes(), page.id));
      store.commitShapePatches([{ id: 'first', patch: { text: 'changed' } }]);
      expect(fields()[1].text).toBe('first');
      store.commitShapePatches([{ id: fields()[1].id, patch: { text: 'independent' } }]);
      expect(store.getShapeById('first')).toMatchObject({ text: 'changed' });
    } finally {
      store.destroy();
    }
  });
  test('new peers see ranks and tree structure, personal undo keeps remote edits; viewers cannot edit', () => {
    const { page, map } = sample();
    const other = addPage(page.shapes, [{ text: 'Second slide' }], 1);
    const a = new BoardCollaborationStore({ initialShapes: other.shapes });
    const b = new BoardCollaborationStore();
    try {
      b.applyRemoteUpdate(a.encodeStateAsUpdate());
      expect(topics(b.getShapes(), map.id)).toHaveLength(4);
      a.commitShapes(orderPages(a.getShapes(), [other.id, page.id]));
      b.commitShapePatches([{ id: 'first', patch: { text: 'remote' } }]);
      a.applyRemoteUpdate(b.encodeStateAsUpdate());
      b.applyRemoteUpdate(a.encodeStateAsUpdate());
      expect(deck(b.getShapes())[0].id).toBe(other.id);
      a.undo();
      expect(deck(a.getShapes())[0].id).toBe(page.id);
      expect(a.getShapeById('first')).toMatchObject({ text: 'remote' });
      expect(pageFields(a.getShapes(), page.id)[1].text).toBe('first');
      b.setReadOnly(true);
      expect(b.commitShapes([])).toBe(false);
      expect(b.getShapes().length).toBeGreaterThan(0);
    } finally {
      a.destroy();
      b.destroy();
    }
  });
});

describe('V2 persistence and recovery', () => {
  test('snapshot round trip preserves detached copies, source links, excluded frames and fallback text', () => {
    const { page, map, leaves } = sample();
    const copy = copyPage(page.shapes, deck(page.shapes)[0]);
    const initialShapes = orderPages(copy.shapes, [page.id]);
    const store = new BoardCollaborationStore({ initialShapes });
    const restored = new BoardCollaborationStore({
      initialShapes: JSON.parse(JSON.stringify(store.exportSnapshot())).shapes,
    });
    try {
      expect(deck(restored.getShapes()).map((s) => s.id)).toEqual([page.id]);
      expect(topics(restored.getShapes(), map.id)).toHaveLength(4);
      expect(pageFields(restored.getShapes(), copy.id)[1].sourceId).toBeUndefined();
      restored.commitShapePatches([{ id: 'first', patch: { text: 'last known' } }]);
      restored.commitShapes(restored.getShapes().filter((s) => s.id !== leaves[0].id));
      expect(pageFields(restored.getShapes(), page.id)[1].text).toBe('first');
      expect(restored.getShapeById('first')).toMatchObject({ text: 'last known' });
      expect(pageFields(restored.getShapes(), copy.id)[1].text).toBe('first');
    } finally {
      store.destroy();
      restored.destroy();
    }
  });
  test('legacy frame title follows only its own heading, never a renamed branch', () => {
    const { page, group } = sample();
    const store = new BoardCollaborationStore({ initialShapes: page.shapes });
    try {
      store.commitShapePatches([{ id: group.id, patch: { text: 'chapter' } }]);
      expect(deck(store.getShapes())[0].title).toBe(group.text!);
      store.commitShapes(detach(store.getShapes(), page.id));
      store.commitShapePatches([{ id: page.id, patch: { title: 'standalone' } }]);
      expect(pageFields(store.getShapes(), page.id)[0].text).toBe('standalone');
      expect(store.getShapeById(group.id)).toMatchObject({ text: 'chapter' });
    } finally {
      store.destroy();
    }
  });
});

describe('Studio canvas deletion', () => {
  test('deleting an intermediate node attaches survivors to the nearest remaining ancestor in one undo step', () => {
    const { map, group, leaves, page } = sample();
    const store = new BoardCollaborationStore({ initialShapes: page.shapes });
    try {
      store.commitShapes(store.getShapes().filter((s) => s.id !== group.id));
      expect(children(topics(store.getShapes(), map.id), map.id).map((n) => n.id)).toEqual(leaves.map((n) => n.id));
      const edges = store.getShapes().filter((s) => s.type === 'connector' && s.topicRoot === map.id);
      expect(edges).toHaveLength(2);
      expect(edges.every((s) => s.type === 'connector' && s.startBindingId === map.id)).toBe(true);
      store.undo();
      expect(children(topics(store.getShapes(), map.id), group.id)).toHaveLength(2);
    } finally {
      store.destroy();
    }
  });
  test('deleting a root promotes its first surviving branch and keeps connections editable', () => {
    const { map, group, page } = sample();
    const store = new BoardCollaborationStore({ initialShapes: page.shapes });
    try {
      store.commitShapePatches([], { deleteIds: [map.id] });
      expect(topics(store.getShapes(), group.id)).toHaveLength(3);
      expect(store.getShapeById(group.id)?.topicParent).toBeUndefined();
      expect(store.getShapes().some((s) => s.topicRoot === map.id)).toBe(false);
      store.undo();
      expect(topics(store.getShapes(), map.id)).toHaveLength(4);
    } finally {
      store.destroy();
    }
  });
  test('removing a frame leaves ordinary unlinked text boxes even after the canvas has cleared frameId', () => {
    const { page } = sample();
    const store = new BoardCollaborationStore({ initialShapes: page.shapes });
    try {
      const fields = pageFields(store.getShapes(), page.id);
      store.commitShapes(
        store
          .getShapes()
          .filter((s) => s.id !== page.id)
          .map((s) => (s.frameId === page.id ? { ...s, frameId: undefined } : s)),
      );
      for (const old of fields) {
        const s = store.getShapeById(old.id);
        expect(s?.pageSlot).toBeUndefined();
        expect(s?.sourceId).toBeUndefined();
        expect(s).toMatchObject({ text: old.text });
      }
      store.undo();
      expect(pageFields(store.getShapes(), page.id)).toHaveLength(3);
      store.deleteShapes([page.id]);
      expect(store.getShapeById(fields[1].id)?.pageSlot).toBeUndefined();
    } finally {
      store.destroy();
    }
  });
  test('used connector is not listed as skipped; slide rows stay within aspect-ratio limit', () => {
    const notes = [note('a'), note('b')];
    const edge: BoardShape = {
      id: 'edge',
      type: 'connector',
      startBindingId: 'a',
      endBindingId: 'b',
      points: [0, 0, 30, 20],
      stroke: 'black',
      strokeWidth: 2,
    };
    const selection = [...notes, edge];
    expect(groupSelection(selection, 'test', 'group', selection).skipped).toEqual([]);
    const { page } = sample();
    const row = pageFields(page.shapes, page.id)[1];
    expect('width' in row && row.width / row.height <= 10).toBe(true);
  });
});

test('deleting only a slide heading leaves editable rows, undo restores references', () => {
  const { page } = sample();
  const store = new BoardCollaborationStore({ initialShapes: page.shapes });
  try {
    const fields = pageFields(store.getShapes(), page.id);
    store.deleteShapes([fields[0].id]);
    const rows = pageFields(store.getShapes(), page.id);
    expect(rows.map((s) => s.text)).toEqual(['first', 'second']);
    expect(rows.every((s) => !s.sourceId)).toBe(true);
    store.undo();
    expect(pageFields(store.getShapes(), page.id).map((s) => s.sourceId)).toEqual(fields.map((s) => s.sourceId));
  } finally {
    store.destroy();
  }
});
