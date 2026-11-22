import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import {
  getConnectorPointsForShapes,
  moveBoundedShapeInShapes,
  movePositionedShapeInShapes,
} from '../src/features/board/canvasGeometry';

describe('canvas shape dragging and bound connectors', () => {
  test('moving a bounded shape in state lets bound connector endpoints recompute before drop', () => {
    const shapes: BoardShape[] = [
      {
        id: 'source',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 80,
        fill: '#fff',
        stroke: '#111',
        strokeWidth: 2,
        opacity: 1,
      },
      {
        id: 'target',
        type: 'rectangle',
        x: 300,
        y: 0,
        width: 100,
        height: 80,
        fill: '#fff',
        stroke: '#111',
        strokeWidth: 2,
        opacity: 1,
      },
      {
        id: 'connector',
        type: 'connector',
        points: [100, 40, 300, 40],
        stroke: '#111',
        strokeWidth: 2,
        startBindingId: 'source',
        endBindingId: 'target',
      },
    ];

    const movedShapes = moveBoundedShapeInShapes(shapes, 'source', { x: 80, y: 20 });
    const movedSource = movedShapes.find((shape) => shape.id === 'source');
    const connector = movedShapes.find((shape): shape is Extract<BoardShape, { type: 'connector' }> => shape.type === 'connector');

    expect(movedSource).toMatchObject({ x: 80, y: 20 });
    expect(getConnectorPointsForShapes(connector, movedShapes).slice(0, 2)).toEqual([180, 60]);
    expect(getConnectorPointsForShapes(connector, new Map(movedShapes.map((shape) => [shape.id, shape]))).slice(0, 2)).toEqual([180, 60]);
  });

  test('live drag position updates still apply to text shapes', () => {
    const shapes: BoardShape[] = [
      {
        id: 'text',
        type: 'text',
        x: 10,
        y: 20,
        text: 'Label',
        fill: '#111',
        fontSize: 24,
      },
    ];

    expect(movePositionedShapeInShapes(shapes, 'text', { x: 90, y: 120 })[0]).toMatchObject({
      x: 90,
      y: 120,
    });
  });
});
