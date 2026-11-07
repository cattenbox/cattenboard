import { describe, expect, test } from 'bun:test';
import { getFitViewport } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

const sticky = (id: string, x: number, y: number, width: number, height: number): BoardShape =>
  ({ id, type: 'sticky', x, y, width, height, fill: '#fff', text: '' });

describe('getFitViewport', () => {
  test('returns null for an empty board', () => {
    expect(getFitViewport([], { width: 1000, height: 800 })).toBeNull();
  });

  test('centres content and scales it to fit inside the padding', () => {
    const result = getFitViewport([sticky('a', 0, 0, 400, 200), sticky('b', 600, 400, 400, 200)], { width: 1000, height: 800 }, { padding: 100 });
    // content box: 0..1000 x 0..600 → available 800x600 → scale = min(0.8, 1) = 0.8
    expect(result?.scale).toBeCloseTo(0.8);
    // centre of content (500,300) maps to centre of viewport (500,400)
    expect(result!.position.x + 500 * result!.scale).toBeCloseTo(500);
    expect(result!.position.y + 300 * result!.scale).toBeCloseTo(400);
  });

  test('never zooms in past maxScale', () => {
    const result = getFitViewport([sticky('a', 0, 0, 10, 10)], { width: 1000, height: 800 }, { maxScale: 1 });
    expect(result?.scale).toBe(1);
  });

  test('never zooms out past minScale', () => {
    const result = getFitViewport([sticky('a', 0, 0, 100000, 100000)], { width: 1000, height: 800 }, { minScale: 0.2 });
    expect(result?.scale).toBe(0.2);
  });
});
