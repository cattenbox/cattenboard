import { describe, expect, test } from 'bun:test';
import { applyStylePatch, selectionStyle } from '../src/features/board/shapeStyle';
import { DEFAULT_BOARD_STYLE } from '../src/features/board/defaultStyle';
import type { BoardShape } from '../src/types';

const rect: BoardShape = { id: 'r', type: 'rectangle', x: 0, y: 0, width: 100, height: 60, fill: '#111111', stroke: '#222222', strokeWidth: 2, opacity: 0.5, fontSize: 20 };
const sticky: BoardShape = { id: 's', type: 'sticky', x: 0, y: 0, width: 100, height: 60, fill: '#fde68a', text: 'hi' };
const pen: BoardShape = { id: 'p', type: 'pen', points: [0, 0, 5, 5], stroke: '#333333', strokeWidth: 4 };
const text: BoardShape = { id: 't', type: 'text', x: 0, y: 0, text: 'hi', fill: '#444444', fontSize: 18 };
const curve: BoardShape = { id: 'c', type: 'connector', points: [0, 0, 50, 80, 100, 0], stroke: '#000000', strokeWidth: 2, routing: 'curve' };
const image: BoardShape = { id: 'i', type: 'image', x: 0, y: 0, width: 10, height: 10, src: 'x', name: 'x', opacity: 1 };
const all = [rect, sticky, pen, text, curve, image];
const ids = (...list: string[]) => new Set(list);

describe('applyStylePatch', () => {
  test('elbow routing also drops a stored curve control point', () => {
    expect(applyStylePatch(all, ids('c'), { connectorRouting: 'elbow' })[4]).toMatchObject({ routing: 'elbow', points: [0, 0, 100, 0] });
  });

  test('connector labels use the text colour, font and size controls but not text alignment', () => {
    const next = applyStylePatch(all, ids('c'), { fontSize: 15, textColor: '#123456', fontFamily: 'Georgia', textAlign: 'center', verticalAlign: 'middle' });
    expect(next[4]).toMatchObject({ fontSize: 15, textColor: '#123456', fontFamily: 'Georgia' });
    expect('textAlign' in next[4]).toBe(false);
    expect('verticalAlign' in next[4]).toBe(false);
  });
  test('changes only the patched setting and leaves the rest of each shape alone', () => {
    const [nextRect] = applyStylePatch(all, ids('r'), { stroke: '#ff0000' });
    expect(nextRect).toEqual({ ...rect, stroke: '#ff0000' });
  });

  test('applies each setting only where it makes sense', () => {
    const next = applyStylePatch(all, ids('r', 's', 'p', 't', 'c', 'i'), { fill: '#00ff00', strokeWidth: 9, opacity: 0.3 });
    expect(next[0]).toMatchObject({ fill: '#00ff00', strokeWidth: 9, opacity: 0.3 });
    expect(next[1]).toEqual({ ...sticky, fill: '#00ff00', opacity: 0.3 });
    expect(next[2]).toEqual({ ...pen, strokeWidth: 9, opacity: 0.3 });
    expect(next[3]).toEqual({ ...text, opacity: 0.3 });
    expect(next[4]).toMatchObject({ strokeWidth: 9, opacity: 0.3 });
    expect(next[5]).toEqual({ ...image, opacity: 0.3 });
  });

  test('the stroke colour of a text shape is its fill', () => {
    expect(applyStylePatch(all, ids('t'), { stroke: '#abcdef' })[3]).toEqual({ ...text, fill: '#abcdef' });
  });

  test('straightening a curved connector drops its control point', () => {
    expect(applyStylePatch(all, ids('c'), { connectorRouting: 'straight' })[4]).toMatchObject({ routing: 'straight', points: [0, 0, 100, 0] });
  });

  test('line style is the outline of a box shape and the stroke of a connector; corners are for rectangles', () => {
    const diamond: BoardShape = { ...rect, id: 'd', type: 'diamond' };
    const next = applyStylePatch([rect, diamond, curve, pen], ids('r', 'd', 'c', 'p'), { lineStyle: 'dotted', sharpCorners: true });
    expect(next[0]).toMatchObject({ strokeStyle: 'dotted', sharpCorners: true });
    expect(next[1]).toMatchObject({ strokeStyle: 'dotted' });
    expect('sharpCorners' in next[1]).toBe(false);
    expect(next[2]).toMatchObject({ lineStyle: 'dotted' });
    expect(next[3]).toBe(pen);
  });

  test('unselected shapes and no-op patches keep their identity', () => {
    const next = applyStylePatch(all, ids('r'), { stroke: '#222222' });
    expect(next[0]).toBe(rect);
    expect(next[2]).toBe(pen);
    expect(applyStylePatch(all, ids(), { stroke: '#fff' })).toBe(all);
  });
});

describe('selectionStyle', () => {
  test('nothing selected shows the defaults', () => {
    const { style, mixed } = selectionStyle([], DEFAULT_BOARD_STYLE);
    expect(style).toEqual(DEFAULT_BOARD_STYLE);
    expect(mixed.size).toBe(0);
  });

  test('shows the selected shape\'s own values and defaults for what it does not have', () => {
    const { style } = selectionStyle([rect], DEFAULT_BOARD_STYLE);
    expect(style).toMatchObject({ fill: '#111111', stroke: '#222222', strokeWidth: 2, opacity: 0.5, fontSize: 20 });
    expect(style.textColor).toBe(DEFAULT_BOARD_STYLE.textColor);
    expect(style.lineStyle).toBe(DEFAULT_BOARD_STYLE.lineStyle);
  });

  test('flags settings the selection disagrees on', () => {
    const { style, mixed } = selectionStyle([rect, pen, sticky], DEFAULT_BOARD_STYLE);
    expect(style.stroke).toBe('#222222');
    expect(mixed.has('stroke')).toBe(true);
    expect(mixed.has('strokeWidth')).toBe(true);
    expect(mixed.has('fill')).toBe(true);
    expect(mixed.has('fontSize')).toBe(false);
  });
});
