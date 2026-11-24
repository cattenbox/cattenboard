import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import {
  filterVisibleShapes,
  getBoardShapeRect,
  getBoardShapeRects,
  screenToWorldRect,
} from '../src/features/board/boardVisibility';

const rectangle = (id: string, x: number, y: number): BoardShape => ({
  id,
  type: 'rectangle',
  x,
  y,
  width: 100,
  height: 80,
  fill: '#fff',
  stroke: '#111',
  strokeWidth: 2,
  opacity: 1,
});

describe('screenToWorldRect', () => {
  test('maps the stage and a screen-pixel overscan into world coordinates', () => {
    expect(screenToWorldRect(
      { scale: 2, position: { x: 100, y: -50 } },
      { width: 800, height: 600 },
      100,
    )).toEqual({ x: -100, y: -25, width: 500, height: 400 });
  });
});

describe('getBoardShapeRect', () => {
  test('contains a rotated box', () => {
    const shape: BoardShape = { ...rectangle('turned', 100, 100), width: 200, height: 100, rotation: 90 };
    const rect = getBoardShapeRect(shape);
    expect(rect.x).toBeCloseTo(0);
    expect(rect.y).toBeCloseTo(100);
    expect(rect.width).toBeCloseTo(100);
    expect(rect.height).toBeCloseTo(200);
  });

  test('uses all points for pen strokes and connector point overrides', () => {
    const pen: BoardShape = { id: 'pen', type: 'pen', points: [20, 30, -10, 50, 40, -20], stroke: '#111', strokeWidth: 3 };
    const connector: BoardShape = { id: 'connector', type: 'connector', points: [0, 0, 10, 10], stroke: '#111', strokeWidth: 2 };

    expect(getBoardShapeRect(pen)).toEqual({ x: -10, y: -20, width: 50, height: 70 });
    expect(getBoardShapeRect(connector, [100, 200, 300, 250])).toEqual({ x: 100, y: 200, width: 200, height: 50 });
  });

  test('gives standalone text its rendered width and enough height for its content', () => {
    const text: BoardShape = { id: 'text', type: 'text', x: 10, y: 20, text: 'first\nsecond', fill: '#111', fontSize: 20 };
    const rect = getBoardShapeRect(text);

    expect(rect.x).toBe(10);
    expect(rect.y).toBe(20);
    expect(rect.width).toBe(420);
    expect(rect.height).toBeGreaterThanOrEqual(160);
  });
});

describe('filterVisibleShapes', () => {
  test('keeps a connector whose label extends into the viewport even when its path rect is outside', () => {
    const labelled: BoardShape = { id: 'labelled', type: 'connector', points: [0, 0, 120, 0], stroke: '#111', strokeWidth: 2, label: 'A visible label' };
    const viewport = { x: 0, y: 12, width: 120, height: 100 };
    expect(filterVisibleShapes([labelled], viewport, new Set())).toEqual([labelled]);
    expect(filterVisibleShapes([{ ...labelled, label: undefined }], viewport, new Set())).toEqual([]);
  });
  test('keeps intersecting and explicitly retained shapes in board order', () => {
    const inside = rectangle('inside', 20, 20);
    const outside = rectangle('outside', 500, 500);
    const selected = rectangle('selected', 900, 900);
    const shapes = [outside, inside, selected];
    const viewport = { x: 0, y: 0, width: 200, height: 200 };

    const visible = filterVisibleShapes(shapes, viewport, new Set(['selected']));
    expect(visible.map((shape) => shape.id)).toEqual(['inside', 'selected']);
    expect(visible[0]).toBe(inside);
    expect(visible[1]).toBe(selected);
  });

  test('uses supplied connector geometry when deciding visibility', () => {
    const connector: BoardShape = { id: 'connector', type: 'connector', points: [500, 500, 600, 600], stroke: '#111', strokeWidth: 2 };
    const rects = new Map([['connector', { x: 20, y: 20, width: 300, height: 10 }]]);

    expect(filterVisibleShapes([connector], { x: 0, y: 0, width: 100, height: 100 }, new Set(), rects)).toEqual([connector]);
  });
});

describe('getBoardShapeRects', () => {
  test('reuses unchanged geometry but invalidates changed connector points', () => {
    const box = rectangle('box', 10, 20);
    const text: BoardShape = { id: 'text', type: 'text', x: 0, y: 0, text: 'Measured', fill: '#111', fontSize: 18 };
    const connector: BoardShape = { id: 'connector', type: 'connector', points: [0, 0, 20, 20], stroke: '#111', strokeWidth: 2 };
    const cache = new WeakMap();
    const initialPoints = [0, 0, 20, 20];
    const first = getBoardShapeRects([box, text, connector], new Map([['connector', initialPoints]]), cache);
    const second = getBoardShapeRects([box, text, connector], new Map([['connector', initialPoints]]), cache);

    expect(second.get('box')).toBe(first.get('box'));
    expect(second.get('text')).toBe(first.get('text'));
    expect(second.get('connector')).toBe(first.get('connector'));

    const rerouted = getBoardShapeRects([box, text, connector], new Map([['connector', [0, 0, 200, 50]]]), cache);
    expect(rerouted.get('box')).toBe(first.get('box'));
    expect(rerouted.get('text')).toBe(first.get('text'));
    expect(rerouted.get('connector')).not.toBe(first.get('connector'));
    expect(rerouted.get('connector')?.width).toBe(200);
  });
});
