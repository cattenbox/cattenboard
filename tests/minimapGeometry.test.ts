import { describe, expect, test } from 'bun:test';
import { createMinimapLayout, minimapToWorld, worldToMinimap } from '../src/features/board/components/minimapGeometry';

const options = { width: 180, height: 120, padding: 10 };

describe('createMinimapLayout', () => {
  test('fits the combined item and viewport bounds with aspect-preserving padding', () => {
    const layout = createMinimapLayout(
      [{ x: 0, y: 0, width: 100, height: 50 }],
      { x: 100, y: 50, width: 100, height: 50 },
      options,
    );

    expect(layout.bounds).toEqual({ x: 0, y: 0, width: 200, height: 100 });
    expect(layout.scale).toBeCloseTo(0.8);
    expect(layout.offset).toEqual({ x: 10, y: 20 });
    expect(worldToMinimap({ x: 0, y: 0 }, layout)).toEqual({ x: 10, y: 20 });
    expect(worldToMinimap({ x: 200, y: 100 }, layout)).toEqual({ x: 170, y: 100 });
  });

  test('uses the viewport as safe bounds when there are no items', () => {
    const layout = createMinimapLayout([], { x: 20, y: -10, width: 40, height: 20 }, options);

    expect(layout.bounds).toEqual({ x: 20, y: -10, width: 40, height: 20 });
    expect(worldToMinimap({ x: 40, y: 0 }, layout)).toEqual({ x: 90, y: 60 });
  });

  test('centers a single zero-size point with a finite positive scale', () => {
    const point = { x: 5, y: -3, width: 0, height: 0 };
    const layout = createMinimapLayout([point], point, options);

    expect(layout.bounds).toEqual(point);
    expect(Number.isFinite(layout.scale)).toBe(true);
    expect(layout.scale).toBeGreaterThan(0);
    expect(worldToMinimap({ x: 5, y: -3 }, layout)).toEqual({ x: 90, y: 60 });
    expect(minimapToWorld({ x: 90, y: 60 }, layout)).toEqual({ x: 5, y: -3 });
  });

  test('fits bounds that are zero-size on only one axis', () => {
    const verticalLine = { x: 10, y: 20, width: 0, height: 50 };
    const layout = createMinimapLayout([verticalLine], verticalLine, options);

    expect(layout.scale).toBe(2);
    expect(worldToMinimap({ x: 10, y: 20 }, layout)).toEqual({ x: 90, y: 10 });
    expect(worldToMinimap({ x: 10, y: 70 }, layout)).toEqual({ x: 90, y: 110 });
  });

  test('normalizes negative rectangle dimensions before combining bounds', () => {
    const layout = createMinimapLayout(
      [{ x: 10, y: 10, width: -20, height: -30 }],
      { x: -30, y: 20, width: 10, height: -50 },
      options,
    );

    expect(layout.bounds).toEqual({ x: -30, y: -30, width: 40, height: 50 });
    expect(worldToMinimap({ x: -30, y: -30 }, layout)).toEqual({ x: 50, y: 10 });
    expect(worldToMinimap({ x: 10, y: 20 }, layout)).toEqual({ x: 130, y: 110 });
  });
});

describe('minimap coordinate transforms', () => {
  test('round-trips world and screen points without clamping navigation', () => {
    const layout = createMinimapLayout(
      [{ x: -120, y: -80, width: 400, height: 200 }],
      { x: -20, y: -10, width: 80, height: 60 },
      options,
    );

    for (const point of [{ x: -500, y: 250 }, { x: 0, y: 0 }, { x: 1000, y: -100 }]) {
      const roundTrip = minimapToWorld(worldToMinimap(point, layout), layout);
      expect(roundTrip.x).toBeCloseTo(point.x, 10);
      expect(roundTrip.y).toBeCloseTo(point.y, 10);
    }

    const outsideSvg = { x: -30, y: 170 };
    const roundTrip = worldToMinimap(minimapToWorld(outsideSvg, layout), layout);
    expect(roundTrip.x).toBeCloseTo(outsideSvg.x, 10);
    expect(roundTrip.y).toBeCloseTo(outsideSvg.y, 10);
  });
});
