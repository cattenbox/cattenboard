import { describe, expect, test } from 'bun:test';
import { clampScale, getPinchViewport, zoomAroundPoint } from '../src/features/board/viewportMath';

describe('zoomAroundPoint', () => {
  const viewport = { scale: 1, position: { x: 50, y: -20 } };

  test('the world point under the anchor stays under it', () => {
    const anchor = { x: 400, y: 300 };
    const next = zoomAroundPoint(viewport, 2, anchor);
    const worldBefore = { x: (anchor.x - viewport.position.x) / viewport.scale, y: (anchor.y - viewport.position.y) / viewport.scale };
    const worldAfter = { x: (anchor.x - next.position.x) / next.scale, y: (anchor.y - next.position.y) / next.scale };
    expect(next.scale).toBe(2);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y);
  });

  test('clamps to the board limits and returns the same viewport when nothing changes', () => {
    expect(zoomAroundPoint(viewport, 100, { x: 0, y: 0 }).scale).toBe(clampScale(100));
    const atMax = { scale: clampScale(100), position: { x: 0, y: 0 } };
    expect(zoomAroundPoint(atMax, 100, { x: 10, y: 10 })).toBe(atMax);
  });
});

describe('getPinchViewport', () => {
  test('scales around the original midpoint and follows the current midpoint', () => {
    const next = getPinchViewport(
      { distance: 100, center: { x: 200, y: 200 }, scale: 1, position: { x: 0, y: 0 } },
      { distance: 200, center: { x: 220, y: 240 } },
    );

    expect(next.scale).toBe(2);
    expect(next.position.x).toBeCloseTo(-180);
    expect(next.position.y).toBeCloseTo(-160);
  });

  test('pans without scaling when the finger distance is unchanged', () => {
    const next = getPinchViewport(
      { distance: 120, center: { x: 100, y: 100 }, scale: 1.5, position: { x: 20, y: 30 } },
      { distance: 120, center: { x: 130, y: 140 } },
    );

    expect(next).toEqual({ scale: 1.5, position: { x: 50, y: 70 } });
  });

  test('ignores a degenerate zero-distance pinch', () => {
    const start = { distance: 0, center: { x: 100, y: 100 }, scale: 1, position: { x: 20, y: 30 } };
    expect(getPinchViewport(start, { distance: 200, center: { x: 120, y: 140 } })).toEqual({ scale: 1, position: { x: 20, y: 30 } });
  });
});
