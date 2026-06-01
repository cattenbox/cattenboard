import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import { getAutoExpandedTextHeight, updateShapeTextAndAutoHeight } from '../src/features/board/textSizing';

describe('canvas shape text sizing', () => {
  test('expands a rectangle height when edited text needs more vertical room', () => {
    const shape: Extract<BoardShape, { type: 'rectangle' | 'ellipse' }> = {
      id: 'rectangle',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 180,
      height: 60,
      fill: '#fff',
      stroke: '#111',
      strokeWidth: 2,
      opacity: 1,
      fontSize: 24,
    };
    const text = '第一行内容\n第二行内容\n第三行内容\n第四行内容';
    const requiredHeight = getAutoExpandedTextHeight(shape, text);
    const next = updateShapeTextAndAutoHeight(shape, text);

    expect(next).toMatchObject({ text });
    expect(next.type).toBe('rectangle');
    expect(Math.abs((next as typeof shape).height)).toBe(requiredHeight);
    expect(Math.abs((next as typeof shape).height)).toBeGreaterThan(60);
  });

  test('keeps the existing sticky height when shorter text does not need expansion', () => {
    const shape: Extract<BoardShape, { type: 'sticky' }> = {
      id: 'sticky',
      type: 'sticky',
      x: 0,
      y: 0,
      width: 220,
      height: 180,
      fill: '#fef3c7',
      text: '原始文字',
      fontSize: 18,
    };
    const next = updateShapeTextAndAutoHeight(shape, '短文本');

    expect(next).toMatchObject({ text: '短文本', height: 180 });
  });

  test('only updates text for standalone text elements', () => {
    const shape: Extract<BoardShape, { type: 'text' }> = {
      id: 'text',
      type: 'text',
      x: 0,
      y: 0,
      text: 'old',
      fill: '#111',
      fontSize: 24,
    };

    expect(updateShapeTextAndAutoHeight(shape, 'new')).toEqual({
      ...shape,
      text: 'new',
    });
  });
});
