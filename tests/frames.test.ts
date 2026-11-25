import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import {
  applyAiClustersToShapes,
  enforceFrameStackingOrder,
  expandIdsWithFrameChildren,
  frameSelection,
  getOrderedFrames,
  rebindShapesToContainingFrames,
} from '../src/features/board/frames';

const makeSticky = (id: string, x: number, y: number, frameId?: string): BoardShape => ({
  id,
  type: 'sticky',
  x,
  y,
  width: 180,
  height: 140,
  fill: '#fef08a',
  text: id,
  ...(frameId ? { frameId } : {}),
});

const makeFrame = (id: string, x: number, y: number, width = 400, height = 300, order?: number): BoardShape => ({
  id,
  type: 'frame',
  x,
  y,
  width,
  height,
  title: id,
  fill: '#f8fafc',
  stroke: '#cbd5e1',
  ...(order !== undefined ? { order } : {}),
});

describe('frames spatial container logic', () => {
  test('enforceFrameStackingOrder keeps frames behind regular shapes while preserving internal order', () => {
    const s1 = makeSticky('s1', 10, 10);
    const f1 = makeFrame('f1', 0, 0);
    const s2 = makeSticky('s2', 50, 50);
    const f2 = makeFrame('f2', 500, 0);

    const ordered = enforceFrameStackingOrder([s1, f1, s2, f2]);
    expect(ordered.map((s) => s.id)).toEqual(['f1', 'f2', 's1', 's2']);

    // Idempotent when already ordered
    expect(enforceFrameStackingOrder(ordered)).toBe(ordered);
  });

  test('rebindShapesToContainingFrames binds shapes dropped inside a frame and unbinds shapes moved outside', () => {
    const f1 = makeFrame('f1', 0, 0, 400, 300);
    const inside = makeSticky('inside', 50, 50);
    const outside = makeSticky('outside', 600, 600, 'f1');

    const rebound = rebindShapesToContainingFrames([f1, inside, outside], new Set(['inside', 'outside']));
    expect(rebound.find((s) => s.id === 'inside')?.frameId).toBe('f1');
    expect(rebound.find((s) => s.id === 'outside')?.frameId).toBeUndefined();
  });

  test('expandIdsWithFrameChildren pulls unlocked child shapes when a frame is selected', () => {
    const f1 = makeFrame('f1', 0, 0);
    const child1 = makeSticky('c1', 20, 40, 'f1');
    const lockedChild: BoardShape = { ...makeSticky('c2', 40, 40, 'f1'), locked: true };
    const unrelated = makeSticky('u1', 500, 500);

    const expanded = expandIdsWithFrameChildren([f1, child1, lockedChild, unrelated], ['f1']);
    expect(expanded).toEqual(['f1', 'c1']);
  });

  test('frameSelection wraps selected nodes in a padded frame at the bottom of z-order', () => {
    const s1 = makeSticky('s1', 100, 100);
    const s2 = makeSticky('s2', 320, 180);
    let seq = 0;
    const result = frameSelection([s1, s2], ['s1', 's2'], (p) => `${p}-${++seq}`, 'Section');

    expect(result).not.toBeNull();
    expect(result!.frameId).toBe('frame-1');
    expect(result!.shapes[0].type).toBe('frame');
    if (result!.shapes[0].type === 'frame') {
      expect(result!.shapes[0].title).toBe('Section 1');
      expect(result!.shapes[0].x).toBeLessThan(100);
      expect(result!.shapes[0].y).toBeLessThan(100);
    }
    expect(result!.shapes.find((s) => s.id === 's1')?.frameId).toBe('frame-1');
    expect(result!.shapes.find((s) => s.id === 's2')?.frameId).toBe('frame-1');
  });

  test('getOrderedFrames sorts by explicit order first, then visual reading order', () => {
    const fA = makeFrame('fA', 600, 0);
    const fB = makeFrame('fB', 0, 0);
    const fExplicit = makeFrame('fExplicit', 900, 900, 400, 300, 1);

    expect(getOrderedFrames([fA, fB, fExplicit]).map((f) => f.id)).toEqual(['fExplicit', 'fB', 'fA']);
  });

  test('applyAiClustersToShapes creates themed frames, rebinds stickies, and adds a summary card', () => {
    const s1 = makeSticky('s1', 0, 0);
    const s2 = makeSticky('s2', 20, 20);
    const s3 = makeSticky('s3', 40, 40);
    let seq = 0;

    const { shapes, createdFrameIds } = applyAiClustersToShapes(
      [s1, s2, s3],
      [
        { title: 'User Pain Points', itemIds: ['s1', 's2'] },
        { title: 'Opportunities', itemIds: ['s3'] },
      ],
      'Users struggle with tab switching.',
      ['Ship split-view drawer'],
      (p) => `${p}-${++seq}`,
    );

    expect(createdFrameIds).toHaveLength(2);
    expect(shapes[0].type).toBe('frame');
    expect(shapes[1].type).toBe('frame');
    expect(shapes.find((s) => s.id === 's1')?.frameId).toBe(createdFrameIds[0]);
    expect(shapes.find((s) => s.id === 's3')?.frameId).toBe(createdFrameIds[1]);
    expect(shapes.some((s) => s.type === 'sticky' && s.text.includes('Ship split-view drawer'))).toBe(true);
  });
});
