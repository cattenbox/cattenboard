import { describe, expect, test } from 'bun:test';
import { getPathMidpoint, sampleConnectorPath } from '../src/features/board/connectorPath';

describe('getPathMidpoint', () => {
  test('straight line uses its middle', () => {
    expect(getPathMidpoint([0, 0, 400, 100], 'straight')).toEqual({ x: 200, y: 50 });
    expect(getPathMidpoint([0, 0, 400, 100])).toEqual({ x: 200, y: 50 });
  });

  test('polyline uses arc length, not vertex count', () => {
    expect(getPathMidpoint([0, 0, 300, 0, 300, 100], 'elbow')).toEqual({ x: 200, y: 0 });
    expect(getPathMidpoint([0, 0, 100, 0, 100, 300, 300, 300], 'elbow')).toEqual({ x: 100, y: 200 });
  });

  test('symmetric cubic curve midpoint matches t=0.5', () => {
    const midpoint = getPathMidpoint([0, 0, 0, 100, 200, 100, 200, 0], 'curve');
    expect(midpoint.x).toBeCloseTo(100, 1);
    expect(midpoint.y).toBeCloseTo(75, 1);
  });

  test('curve control points are not vertices of the path', () => {
    const sampled = sampleConnectorPath([0, 0, 0, 100, 200, 100, 200, 0], 'curve');
    expect(sampled.length).toBeGreaterThan(30);
    expect(sampled[0]).toEqual({ x: 0, y: 0 });
    expect(sampled[sampled.length - 1]).toEqual({ x: 200, y: 0 });
  });

  test('degenerate input is safe', () => {
    expect(getPathMidpoint([], 'straight')).toEqual({ x: 0, y: 0 });
    expect(getPathMidpoint([10, 20], 'straight')).toEqual({ x: 10, y: 20 });
    expect(getPathMidpoint([5, 5, 5, 5], 'straight')).toEqual({ x: 5, y: 5 });
  });
});
