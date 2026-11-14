import { describe, expect, test } from 'bun:test';
import { alignShapes, distributeShapes } from '../src/features/board/alignDistribute';
import type { Bounds } from '../src/features/board/alignmentSnap';
import type { BoardShape } from '../src/types';

const rect = (id: string, x: number, y: number, width = 100, height = 50): BoardShape => ({
  id, type: 'rectangle', x, y, width, height, fill: '#fff', stroke: '#000', strokeWidth: 0, opacity: 1,
});
const boundsOf = (shape: BoardShape): Bounds => {
  if (!('width' in shape)) throw new Error('rect expected');
  return { left: shape.x, right: shape.x + shape.width, top: shape.y, bottom: shape.y + shape.height, centerX: shape.x + shape.width / 2, centerY: shape.y + shape.height / 2 };
};
const measure = (shapes: BoardShape[], ...ids: string[]) => shapes.filter((shape) => ids.includes(shape.id)).map((shape) => ({ ids: [shape.id], bounds: boundsOf(shape) }));
const xs = (shapes: BoardShape[]) => shapes.map((shape) => ('x' in shape ? shape.x : NaN));
const ys = (shapes: BoardShape[]) => shapes.map((shape) => ('y' in shape ? shape.y : NaN));

describe('alignShapes', () => {
  const shapes = [rect('a', 0, 0), rect('b', 200, 100, 60, 80), rect('c', 500, 500)];

  test('edges and centres of the selection\'s combined box', () => {
    const picked = measure(shapes, 'a', 'b');
    expect(xs(alignShapes(shapes, picked, 'left'))).toEqual([0, 0, 500]);
    expect(xs(alignShapes(shapes, picked, 'right'))).toEqual([160, 200, 500]);
    expect(xs(alignShapes(shapes, picked, 'centerX'))).toEqual([80, 100, 500]);
    expect(ys(alignShapes(shapes, picked, 'top'))).toEqual([0, 0, 500]);
    expect(ys(alignShapes(shapes, picked, 'bottom'))).toEqual([130, 100, 500]);
    expect(ys(alignShapes(shapes, picked, 'centerY'))).toEqual([65, 50, 500]);
  });

  test('moves point-based shapes too', () => {
    const pen: BoardShape = { id: 'p', type: 'pen', points: [300, 10, 320, 30], stroke: '#000', strokeWidth: 1 };
    const withPen = [shapes[0], pen];
    const picked = [{ ids: ['a'], bounds: boundsOf(shapes[0]) }, { ids: ['p'], bounds: { left: 300, right: 320, top: 10, bottom: 30, centerX: 310, centerY: 20 } }];
    expect(alignShapes(withPen, picked, 'left')[1]).toMatchObject({ points: [0, 10, 20, 30] });
  });

  test('a group moves as one piece', () => {
    const grouped = [rect('a', 0, 0), rect('g1', 300, 200, 40, 40), rect('g2', 360, 260, 40, 40)];
    const units = [
      { ids: ['a'], bounds: boundsOf(grouped[0]) },
      { ids: ['g1', 'g2'], bounds: { left: 300, right: 400, top: 200, bottom: 300, centerX: 350, centerY: 250 } },
    ];
    const next = alignShapes(grouped, units, 'left');
    expect(xs(next)).toEqual([0, 0, 60]);
    expect(ys(next)).toEqual([0, 200, 260]);
  });

  test('a single shape is left alone', () => {
    expect(alignShapes(shapes, measure(shapes, 'a'), 'left')).toBe(shapes);
  });
});

describe('distributeShapes', () => {
  test('equal gaps, outermost shapes stay', () => {
    const shapes = [rect('a', 0, 0, 100), rect('b', 110, 0, 50), rect('c', 400, 0, 100)];
    // span 0..500, occupied 250, two gaps of 125
    expect(xs(distributeShapes(shapes, measure(shapes, 'a', 'b', 'c'), 'horizontal'))).toEqual([0, 225, 400]);
  });

  test('vertical, in visual order rather than board order', () => {
    const shapes = [rect('a', 0, 300), rect('b', 0, 0), rect('c', 0, 20)];
    expect(ys(distributeShapes(shapes, measure(shapes, 'a', 'b', 'c'), 'vertical'))).toEqual([300, 0, 150]);
  });

  test('needs three shapes', () => {
    const shapes = [rect('a', 0, 0), rect('b', 300, 0)];
    expect(distributeShapes(shapes, measure(shapes, 'a', 'b'), 'horizontal')).toBe(shapes);
  });
});
