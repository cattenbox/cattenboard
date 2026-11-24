import { describe, expect, test } from 'bun:test';
import { cloneShapes, collectShapesForCopy, insertCopiesBehind } from '../src/features/board/shapeClipboard';
import type { BoardShape } from '../src/types';

const rect = (id: string, x = 0, y = 0): BoardShape => ({
  id, type: 'rectangle', x, y, width: 100, height: 60, fill: '#fff', stroke: '#000', strokeWidth: 2, opacity: 1,
});
const connector = (id: string, startBindingId?: string, endBindingId?: string): BoardShape => ({
  id, type: 'connector', points: [0, 0, 50, 50], stroke: '#000', strokeWidth: 2,
  startBindingId, endBindingId, startBindingPoint: startBindingId ? 'right' : undefined, endBindingPoint: endBindingId ? 'left' : undefined,
});
const counter = () => {
  let n = 0;
  return (prefix: string) => `${prefix}-new-${++n}`;
};

describe('cloneShapes', () => {
  test('labels survive copy, while anchors are dropped together with lost bindings', () => {
    const source: BoardShape = { id: 'c', type: 'connector', points: [0, 0, 50, 50], stroke: '#000', strokeWidth: 2, startBindingId: 'a', endBindingId: 'b', startAnchor: { x: 1, y: 0.3 }, endAnchor: { x: 0.2, y: 0 }, label: 'Yes' };
    const [copy] = cloneShapes([source], { x: 0, y: 0 }, counter());
    expect(copy).toMatchObject({ label: 'Yes' });
    expect((copy as { startAnchor?: unknown }).startAnchor).toBeUndefined();
    expect((copy as { endAnchor?: unknown }).endAnchor).toBeUndefined();
  });
  test('gives copies new ids and shifts them, leaving the originals untouched', () => {
    const original = rect('a', 10, 20);
    const [copy] = cloneShapes([original], { x: 24, y: 24 }, counter());

    expect(copy).toMatchObject({ id: 'rectangle-new-1', x: 34, y: 44, width: 100 });
    expect(original).toMatchObject({ id: 'a', x: 10, y: 20 });
  });

  test('shifts point-based shapes', () => {
    const pen: BoardShape = { id: 'p', type: 'pen', points: [0, 0, 10, 5], stroke: '#000', strokeWidth: 2 };
    const [copy] = cloneShapes([pen], { x: 3, y: 7 }, counter());

    expect(copy).toMatchObject({ points: [3, 7, 13, 12] });
  });

  test('a connector copied with both shapes stays attached to the copies', () => {
    const copies = cloneShapes([rect('a'), rect('b', 300), connector('c', 'a', 'b')], { x: 24, y: 24 }, counter());
    const copiedConnector = copies[2];

    expect(copiedConnector).toMatchObject({
      startBindingId: copies[0].id,
      endBindingId: copies[1].id,
      startBindingPoint: 'right',
      endBindingPoint: 'left',
    });
  });

  test('a connector copied without its shapes is detached instead of pointing at the originals', () => {
    const [copy] = cloneShapes([connector('c', 'a', 'b')], { x: 24, y: 24 }, counter());

    expect(copy).toMatchObject({ points: [24, 24, 74, 74] });
    expect((copy as { startBindingId?: string }).startBindingId).toBeUndefined();
    expect((copy as { endBindingPoint?: string }).endBindingPoint).toBeUndefined();
  });
});

describe('collectShapesForCopy', () => {
  const shapes = [rect('a'), rect('b'), rect('z'), connector('ab', 'a', 'b'), connector('az', 'a', 'z'), connector('free')];

  test('includes connectors that join two selected shapes', () => {
    expect(collectShapesForCopy(shapes, ['a', 'b']).map((shape) => shape.id)).toEqual(['a', 'b', 'ab']);
  });

  test('leaves out connectors that reach outside the selection', () => {
    expect(collectShapesForCopy(shapes, ['a']).map((shape) => shape.id)).toEqual(['a']);
  });

  test('explicitly selected connectors are always included', () => {
    expect(collectShapesForCopy(shapes, ['az', 'free']).map((shape) => shape.id)).toEqual(['az', 'free']);
  });
});

describe('insertCopiesBehind', () => {
  test('puts each copy directly beneath its original, in place', () => {
    const shapes = [rect('a', 10, 20), rect('b', 200, 20), rect('c', 400, 20)];
    const result = insertCopiesBehind(shapes, ['b'], counter());

    expect(result.map((shape) => shape.id)).toEqual(['a', 'rectangle-new-1', 'b', 'c']);
    expect(result[1]).toMatchObject({ x: 200, y: 20 });
    expect(result[2]).toBe(shapes[1]);
  });

  test('a connector between two copied shapes is copied and attached to the copies', () => {
    const shapes = [rect('a'), rect('b', 300), connector('link', 'a', 'b')];
    const result = insertCopiesBehind(shapes, ['a', 'b'], counter());

    expect(result).toHaveLength(6);
    const copiedLink = result.find((shape) => shape.type === 'connector' && shape.id !== 'link');
    expect(copiedLink).toMatchObject({ startBindingId: 'rectangle-new-1', endBindingId: 'rectangle-new-2' });
    expect(result.find((shape) => shape.id === 'link')).toMatchObject({ startBindingId: 'a', endBindingId: 'b' });
  });

  test('nothing selected returns the same array', () => {
    const shapes = [rect('a')];
    expect(insertCopiesBehind(shapes, [], counter())).toBe(shapes);
  });
});
