import { describe, expect, test } from 'bun:test';
import { clampScale, zoomAroundPoint } from '../src/features/board/viewportMath';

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
