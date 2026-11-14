import type { BoardShape, LineStyle, Tool } from '@/types';

/** Rectangle, ellipse and diamond: drawn by dragging out a box, with an outline, a fill and optional text. */
export type BoxShape = Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' }>;
export type BoxTool = BoxShape['type'];

export function isBoxShape(shape: BoardShape): shape is BoxShape {
  return shape.type === 'rectangle' || shape.type === 'ellipse' || shape.type === 'diamond';
}

export function isBoxTool(tool: Tool): tool is BoxTool {
  return tool === 'rectangle' || tool === 'ellipse' || tool === 'diamond';
}

/** Shapes whose text is edited in place. */
export type TextBearingShape = BoxShape | Extract<BoardShape, { type: 'sticky' | 'text' }>;

export function isTextBearingShape(shape: BoardShape): shape is TextBearingShape {
  return isBoxShape(shape) || shape.type === 'sticky' || shape.type === 'text';
}

/** Konva dash pattern for a line style; undefined for solid. */
export function dashForLineStyle(style: LineStyle | undefined, strokeWidth: number): number[] | undefined {
  if (style === 'dashed') return [12, 8];
  // Round caps turn near-zero dashes into dots the width of the stroke.
  if (style === 'dotted') return [0.1, Math.max(6, strokeWidth * 2.2)];
  return undefined;
}
