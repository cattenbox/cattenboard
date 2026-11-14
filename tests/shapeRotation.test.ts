import { describe, expect, test } from 'bun:test';
import { boardToShapeLocal, getCardinalPointForSide, getCardinalSide, getShapeBounds, getShapeCenter, shapeLocalToBoard } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

type Rect = Extract<BoardShape, { type: 'rectangle' }>;
const rect = (rotation?: number): Rect => ({ id: 'r', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, fill: '#fff', stroke: '#000', strokeWidth: 0, opacity: 1, rotation });
const close = (actual: { x: number; y: number }, x: number, y: number) => {
  expect(actual.x).toBeCloseTo(x);
  expect(actual.y).toBeCloseTo(y);
};

describe('unrotated shapes behave as before', () => {
  test('bounds, centre and side midpoints', () => {
    expect(getShapeBounds(rect())).toEqual({ left: 100, right: 300, top: 100, bottom: 200, centerX: 200, centerY: 150 });
    expect(getShapeCenter(rect())).toEqual({ x: 200, y: 150 });
    expect(getCardinalPointForSide(rect(), 'right')).toEqual({ x: 300, y: 150 });
    expect(getCardinalSide(rect(), { x: 400, y: 150 })).toBe('right');
    expect(getCardinalSide(rect(), { x: 200, y: 0 })).toBe('top');
  });
});

describe('rotated shapes', () => {
  // 90° clockwise around the origin (100,100): the box now spans x 0..100, y 100..300.
  const turned = rect(90);

  test('bounds are the axis-aligned box around the rotated shape', () => {
    const bounds = getShapeBounds(turned);
    expect(bounds.left).toBeCloseTo(0);
    expect(bounds.right).toBeCloseTo(100);
    expect(bounds.top).toBeCloseTo(100);
    expect(bounds.bottom).toBeCloseTo(300);
    close(getShapeCenter(turned), 50, 200);
  });

  test('sides turn with the shape', () => {
    // The shape's own "top" edge now faces right on the board.
    close(getCardinalPointForSide(turned, 'top'), 100, 200);
    close(getCardinalPointForSide(turned, 'right'), 50, 300);
    expect(getCardinalSide(turned, { x: 400, y: 200 })).toBe('top');
    expect(getCardinalSide(turned, { x: 50, y: 500 })).toBe('right');
  });

  test('side midpoints lie on the shape at any angle', () => {
    const tilted = rect(30);
    const center = getShapeCenter(tilted);
    const right = getCardinalPointForSide(tilted, 'right');
    const top = getCardinalPointForSide(tilted, 'top');
    expect(Math.hypot(right.x - center.x, right.y - center.y)).toBeCloseTo(100);
    expect(Math.hypot(top.x - center.x, top.y - center.y)).toBeCloseTo(50);
  });

  test('local and board coordinates round-trip', () => {
    const tilted = rect(37);
    const board = shapeLocalToBoard(tilted, { x: 40, y: 70 });
    close(boardToShapeLocal(tilted, board), 40, 70);
  });
});
