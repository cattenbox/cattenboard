import { describe, expect, test } from 'bun:test';
import { createLinkedNode, getViewportToReveal } from '../src/features/board/linkedNode';
import { DEFAULT_BOARD_STYLE } from '../src/features/board/defaultStyle';
import type { BoardShape } from '../src/types';

const rect = (id = 'r', x = 0, y = 0): BoardShape => ({ id, type: 'rectangle', x, y, width: 200, height: 100, fill: '#eef', stroke: '#123456', strokeWidth: 4, opacity: 0.8, text: 'Source', fontSize: 20, sharpCorners: true });
let n = 0;
const createId = (prefix: string) => `${prefix}-${++n}`;

describe('createLinkedNode', () => {
  test('right creates a blank same-style node and a forward-bound connector', () => {
    const result = createLinkedNode([rect()], 'r', 'right', DEFAULT_BOARD_STYLE, { createId })!;
    expect(result.node).toMatchObject({ type: 'rectangle', x: 300, y: 0, width: 200, height: 100, fill: '#eef', stroke: '#123456', strokeWidth: 4, opacity: 0.8, fontSize: 20, sharpCorners: true });
    expect('text' in result.node && result.node.text).toBeFalsy();
    expect(result.connector).toMatchObject({ points: [200, 50, 300, 50], startBindingId: 'r', endBindingId: result.node.id, startBindingPoint: 'right', endBindingPoint: 'left', routing: 'straight', arrowHead: 'end' });
    expect(result.shapes.length).toBe(3);
    expect(result.selectionIds).toEqual([result.node.id]);
  });

  test('repeating in the same direction staggers to avoid the occupied slot', () => {
    const first = createLinkedNode([rect()], 'r', 'right', DEFAULT_BOARD_STYLE, { createId })!;
    const second = createLinkedNode(first.shapes, 'r', 'right', DEFAULT_BOARD_STYLE, { createId })!;
    expect(second.node).toMatchObject({ x: 300, y: 124 });
  });

  test('locked, missing or unsupported sources are rejected', () => {
    expect(createLinkedNode([{ ...rect(), locked: true }], 'r', 'right', DEFAULT_BOARD_STYLE, { createId })).toBeNull();
    expect(createLinkedNode([rect()], 'missing', 'right', DEFAULT_BOARD_STYLE, { createId })).toBeNull();
    const text: BoardShape = { id: 't', type: 'text', x: 0, y: 0, text: 'x', fill: '#000', fontSize: 18 };
    expect(createLinkedNode([text], 't', 'right', DEFAULT_BOARD_STYLE, { createId })).toBeNull();
  });
});

describe('getViewportToReveal', () => {
  test('does nothing when the rect is visible', () => {
    expect(getViewportToReveal({ x: 100, y: 100, width: 100, height: 100 }, { scale: 1, position: { x: 0, y: 0 } }, { width: 800, height: 600 })).toBeNull();
  });
  test('pans the minimal amount for an offscreen rect', () => {
    expect(getViewportToReveal({ x: 900, y: 100, width: 100, height: 100 }, { scale: 1, position: { x: 0, y: 0 } }, { width: 800, height: 600 })).toEqual({ x: -280, y: 0 });
  });
});

import {getLinkedNodeSourceSide} from '../src/features/board/linkedNode';
test('linked source side compares normals rather than shape dimensions',()=>{
 const source={...rect(),width:400,height:40,rotation:60};
 expect(getLinkedNodeSourceSide(source,'up')).toBe('left');
 expect(getLinkedNodeSourceSide(source,'right')).toBe('top');
});
