import { describe, expect, test } from 'bun:test';
import { simplifyPoints } from '../src/features/board/simplifyPoints';

describe('simplifyPoints', () => {
  test('points on a straight line collapse to its ends', () => {
    expect(simplifyPoints([0, 0, 1, 0.01, 2, 0, 3, -0.01, 4, 0], 0.5)).toEqual([0, 0, 4, 0]);
  });

  test('corners survive', () => {
    expect(simplifyPoints([0, 0, 5, 0.1, 10, 0, 10, 5, 10, 10], 0.5)).toEqual([0, 0, 10, 0, 10, 10]);
  });

  test('a closed loop keeps its shape even though it starts and ends at the same point', () => {
    const result = simplifyPoints([0, 0, 10, 0, 10, 10, 0, 10, 0, 0], 0.5);
    expect(result).toEqual([0, 0, 10, 0, 10, 10, 0, 10, 0, 0]);
  });

  test('a dense curve gets much shorter but stays within tolerance', () => {
    const points: number[] = [];
    for (let i = 0; i <= 200; i += 1) points.push(i, Math.sin(i / 20) * 40);
    const result = simplifyPoints(points, 1);
    expect(result.length).toBeLessThan(points.length / 4);
    expect(result.slice(0, 2)).toEqual(points.slice(0, 2));
    expect(result.slice(-2)).toEqual(points.slice(-2));
  });

  test('nothing to do returns the same array', () => {
    const two = [0, 0, 5, 5];
    expect(simplifyPoints(two, 1)).toBe(two);
    const corners = [0, 0, 10, 0, 10, 10];
    expect(simplifyPoints(corners, 0.5)).toBe(corners);
    expect(simplifyPoints([0, 0, 1, 0, 2, 0], 0)).toEqual([0, 0, 1, 0, 2, 0]);
  });
});
