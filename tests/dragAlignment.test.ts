import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import { BoardCollaborationStore } from '../src/features/collaboration';
import { getShapeBounds } from '../src/features/board/canvasGeometry';
import { expandIdsWithFrameChildren } from '../src/features/board/frames';
import { DragAlignment } from '../src/features/board/dragAlignment';

function box(id: string, x: number, y = 0) {
  return { id, type: 'rectangle', x, y, width: 100, height: 60, fill: 'white', stroke: 'black', strokeWidth: 1, opacity: 1 } as const;
}

const moving = getShapeBounds(box('a', 104, 300));
const free = { dx: 0, dy: 0, guides: [] };

describe('DragAlignment', () => {
  test('a stable snapshot needs no further reads of target geometry', () => {
    let reads = 0;
    const target = { ...box('b', 100), get x() { reads++; return 100; } };
    const shapes = [box('a', 104), target];
    const drag = new DragAlignment(new Set(['a']));
    expect(drag.snap(moving, shapes, 1).dx).toBe(-4);
    expect(reads).toBeGreaterThan(0);
    const initialReads = reads;
    expect(drag.snap(moving, shapes, 1.5).dx).toBe(-4);
    expect(drag.snap(moving, shapes, 2)).toEqual(free);
    expect(reads).toBe(initialReads);

    // A second target appears, but the geometry of the first is still cached.
    expect(drag.snap(moving, [...shapes, box('c', 105)], 1).dx).toBe(1);
    expect(reads).toBe(initialReads);
  });

  test('Cmd and Ctrl suppress guides and releasing the key uses the newest targets', () => {
    const drag = new DragAlignment(new Set(['a']));
    const before = [box('b', 100)];
    const after = [box('b', 109)];
    expect(drag.snap(moving, before, 1).dx).toBe(-4);
    expect(drag.snap(moving, before, 1, { metaKey: true })).toEqual(free);
    expect(drag.snap(moving, after, 1, { ctrlKey: true })).toEqual(free);
    expect(drag.snap(moving, after, 1).dx).toBe(5);
  });

  test('frame children and unbounded shapes cannot attract their own selection', () => {
    const shapes: BoardShape[] = [
      { id: 'frame', type: 'frame', x: 104, y: 300, width: 300, height: 150, title: '', fill: '', stroke: '' },
      { ...box('child', 104, 300), frameId: 'frame' },
      { id: 'label', type: 'text', x: 104, y: 300, text: 'label', fontSize: 12, fill: 'black' },
      box('target', 100, -5000),
    ];
    const drag = new DragAlignment(new Set(expandIdsWithFrameChildren(shapes, ['frame'])));
    const selection = { ...moving, right: 404, centerX: 254, bottom: 450, centerY: 375 };
    expect(drag.snap(selection, shapes, 1)).toEqual({
      dx: -4, dy: 0, guides: [{ orientation: 'vertical', position: 100, start: -5000, end: 450 }],
    });
  });

  test('group snapping follows peer moves, additions and deletions during a local preview', () => {
    const local = new BoardCollaborationStore({ initialShapes: [box('a', 0), box('b', 100), box('c', 100, 900)] });
    const peer = new BoardCollaborationStore();
    try {
      peer.applyRemoteUpdate(local.encodeStateAsUpdate());
      const drag = new DragAlignment(new Set(['a', 'b']));
      const selection = { ...moving, centerX: 204, right: 304 };
      const snap = () => drag.snap(selection, local.getState().shapes, 1);
      const initial = local.getState().shapes;
      expect(snap().dx).toBe(-4);
      local.previewShapePatches([{ id: 'a', patch: { x: 104, y: 300 } }]);
      expect(local.getState().shapes).toBe(initial);

      peer.updateShape('c', { x: 109 });
      local.applyRemoteUpdate(peer.encodeStateAsUpdate());
      expect(snap().dx).toBe(5);
      peer.upsertShape(box('d', 103, -5000));
      local.applyRemoteUpdate(peer.encodeStateAsUpdate());
      expect(snap().dx).toBe(-1);
      peer.deleteShapes(['c', 'd']);
      local.applyRemoteUpdate(peer.encodeStateAsUpdate());
      expect(snap()).toEqual(free);
    } finally {
      peer.destroy();
      local.destroy();
    }
  });

  test('reordering otherwise identical shapes changes which tied target wins', () => {
    const drag = new DragAlignment(new Set(['a']));
    const left = box('b', 101);
    const right = box('c', 107);
    expect(drag.snap(moving, [left, right], 1).dx).toBe(-3);
    expect(drag.snap(moving, [right, left], 1).dx).toBe(3);
  });

  test('rotation, resizing and article title wrapping change the snap bounds', () => {
    const drag = new DragAlignment(new Set(['a']));
    const rect = box('b', 100);
    const nearCenter = getShapeBounds(box('a', 146, 300));
    expect(drag.snap(nearCenter, [rect], 1).dx).toBe(4);
    expect(drag.snap(nearCenter, [{ ...rect, rotation: 90 }], 1)).toEqual(free);
    expect(drag.snap(nearCenter, [{ ...rect, width: 48 }], 1).dx).toBe(2);

    const article: BoardShape = { id: 'b', type: 'article', x: 1000, y: 0, width: 282, height: 150, articleId: 'doc', title: 'Hi', excerpt: '' };
    const below = getShapeBounds(box('a', 0, 154));
    expect(drag.snap(below, [article], 1).dy).toBe(-4);
    expect(drag.snap(below, [{ ...article, title: 'a'.repeat(200) }], 1)).toEqual(free);
  });
});
