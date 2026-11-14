import { describe, expect, test } from 'bun:test';
import { boxFromDrag, isClickSizedDrag, snapPointToAngle } from '../src/features/board/drawGesture';

describe('boxFromDrag', () => {
  const start = { x: 100, y: 100 };

  test('a plain drag keeps the press point as a corner and the drag direction as sign', () => {
    expect(boxFromDrag(start, { x: 160, y: 130 })).toEqual({ x: 100, y: 100, width: 60, height: 30 });
    expect(boxFromDrag(start, { x: 40, y: 130 })).toEqual({ x: 100, y: 100, width: -60, height: 30 });
  });

  test('square uses the longer side in the direction dragged', () => {
    expect(boxFromDrag(start, { x: 160, y: 130 }, { square: true })).toEqual({ x: 100, y: 100, width: 60, height: 60 });
    expect(boxFromDrag(start, { x: 90, y: 20 }, { square: true })).toEqual({ x: 100, y: 100, width: -80, height: -80 });
  });

  test('fromCenter grows around the press point', () => {
    expect(boxFromDrag(start, { x: 160, y: 130 }, { fromCenter: true })).toEqual({ x: 40, y: 70, width: 120, height: 60 });
  });

  test('both modifiers combine', () => {
    expect(boxFromDrag(start, { x: 160, y: 130 }, { square: true, fromCenter: true })).toEqual({ x: 40, y: 40, width: 120, height: 120 });
  });
});

describe('snapPointToAngle', () => {
  const start = { x: 0, y: 0 };

  test('nearly horizontal and nearly diagonal lines straighten', () => {
    const horizontal = snapPointToAngle(start, { x: 100, y: 4 });
    expect(horizontal.y).toBeCloseTo(0);
    expect(horizontal.x).toBeCloseTo(Math.hypot(100, 4));

    const diagonal = snapPointToAngle(start, { x: 100, y: 96 });
    expect(diagonal.x).toBeCloseTo(diagonal.y);
  });

  test('a zero-length line is left alone', () => {
    expect(snapPointToAngle(start, start)).toEqual(start);
  });
});

describe('isClickSizedDrag', () => {
  test('measures in screen pixels', () => {
    expect(isClickSizedDrag({ x: 0, y: 0 }, { x: 2, y: 1 }, 1)).toBe(true);
    expect(isClickSizedDrag({ x: 0, y: 0 }, { x: 2, y: 1 }, 3)).toBe(false);
    expect(isClickSizedDrag({ x: 0, y: 0 }, { x: 30, y: 0 }, 0.1)).toBe(true);
  });
});
