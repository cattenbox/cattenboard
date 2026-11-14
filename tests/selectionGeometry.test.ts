import { describe, expect, test } from 'bun:test';
import { idsInMarquee, mergeSelection, rectFromPoints, rectsIntersect, toggleId, translateShapes } from '../src/features/board/selectionGeometry';
import type { BoardShape } from '../src/types';

describe('rectFromPoints', () => {
  test('normalizes a drag in any direction', () => {
    const expected = { x: 10, y: 20, width: 90, height: 30 };
    expect(rectFromPoints({ x: 10, y: 20 }, { x: 100, y: 50 })).toEqual(expected);
    expect(rectFromPoints({ x: 100, y: 50 }, { x: 10, y: 20 })).toEqual(expected);
    expect(rectFromPoints({ x: 100, y: 20 }, { x: 10, y: 50 })).toEqual(expected);
  });
});

describe('rectsIntersect', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 };

  test('overlapping, contained and touching rectangles intersect', () => {
    expect(rectsIntersect(a, { x: 50, y: 50, width: 100, height: 100 })).toBe(true);
    expect(rectsIntersect(a, { x: 10, y: 10, width: 5, height: 5 })).toBe(true);
    expect(rectsIntersect({ x: 10, y: 10, width: 5, height: 5 }, a)).toBe(true);
    expect(rectsIntersect(a, { x: 100, y: 0, width: 10, height: 10 })).toBe(true);
  });

  test('separated rectangles do not', () => {
    expect(rectsIntersect(a, { x: 101, y: 0, width: 10, height: 10 })).toBe(false);
    expect(rectsIntersect(a, { x: 0, y: -20, width: 100, height: 10 })).toBe(false);
  });
});

describe('idsInMarquee', () => {
  test('returns touched shapes in board order', () => {
    const shapes = [
      { id: 'far', rect: { x: 500, y: 500, width: 10, height: 10 } },
      { id: 'b', rect: { x: 80, y: 80, width: 50, height: 50 } },
      { id: 'a', rect: { x: 10, y: 10, width: 20, height: 20 } },
    ];
    expect(idsInMarquee({ x: 0, y: 0, width: 100, height: 100 }, shapes)).toEqual(['b', 'a']);
  });
});

describe('mergeSelection', () => {
  test('keeps the base selection first and appends only new hits', () => {
    expect(mergeSelection(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
    expect(mergeSelection([], ['x', 'y'])).toEqual(['x', 'y']);
    expect(mergeSelection(['a'], [])).toEqual(['a']);
  });
});

describe('toggleId', () => {
  test('adds a missing id and removes a present one', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleId([], 'a')).toEqual(['a']);
  });
});

describe('translateShapes', () => {
  const shapes: BoardShape[] = [
    { id: 'r', type: 'rectangle', x: 10, y: 20, width: 100, height: 60, fill: '#fff', stroke: '#000', strokeWidth: 2, opacity: 1 },
    { id: 'p', type: 'pen', points: [0, 0, 10, 5], stroke: '#000', strokeWidth: 2 },
    { id: 'c', type: 'connector', points: [1, 2, 3, 4], stroke: '#000', strokeWidth: 2, startBindingId: 'r' },
    { id: 't', type: 'text', x: 5, y: 5, text: 'hi', fill: '#000', fontSize: 18 },
  ];

  test('moves only the selected shapes, whatever their kind', () => {
    const moved = translateShapes(shapes, new Set(['r', 'p', 'c']), 7, -3);

    expect(moved[0]).toMatchObject({ x: 17, y: 17, width: 100 });
    expect(moved[1]).toMatchObject({ points: [7, -3, 17, 2] });
    expect(moved[2]).toMatchObject({ points: [8, -1, 10, 1], startBindingId: 'r' });
    expect(moved[3]).toBe(shapes[3]);
  });

  test('does not mutate its input and is a no-op for a zero offset', () => {
    translateShapes(shapes, new Set(['r']), 5, 5);
    expect(shapes[0]).toMatchObject({ x: 10, y: 20 });
    expect(translateShapes(shapes, new Set(['r']), 0, 0)).toBe(shapes);
  });
});
