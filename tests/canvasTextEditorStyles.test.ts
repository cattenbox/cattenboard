import { describe, expect, test } from 'bun:test';

describe('canvas inline text editor styles', () => {
  test('keeps the editing surface transparent without forcing center alignment', async () => {
    const boardModule = (await import('../src/features/board/components/CanvasBoard')) as Record<string, unknown>;
    const className = boardModule.textEditorTextareaClassName;

    expect(typeof className).toBe('string');
    expect(className).toContain('bg-transparent');
    expect(className).toContain('dark:bg-transparent');
    expect(className).not.toContain('text-center');
    expect(className).not.toContain('bg-white');
  });

  test('does not override text alignment in the inline editor style', async () => {
    const boardModule = (await import('../src/features/board/components/CanvasBoard')) as Record<string, unknown>;
    const getTextEditorTextareaStyle = boardModule.getTextEditorTextareaStyle as
      | undefined
      | ((editor: { x: number; y: number; width: number; height: number; color: string; fontFamily: string; fontSize: number }, scale: number) => Record<string, unknown>);

    expect(typeof getTextEditorTextareaStyle).toBe('function');
    const style = getTextEditorTextareaStyle?.(
      {
        x: 10,
        y: 20,
        width: 300,
        height: 120,
        color: '#0f172a',
        fontFamily: 'Inter, ui-sans-serif, system-ui',
        fontSize: 18,
      },
      1,
    );

    expect(Object.prototype.hasOwnProperty.call(style, 'textAlign')).toBe(false);
  });

  test('places the text editing cursor at the end of the current value', async () => {
    const boardModule = (await import('../src/features/board/components/CanvasBoard')) as Record<string, unknown>;
    const getTextEditorSelectionEnd = boardModule.getTextEditorSelectionEnd as undefined | ((value: string) => number);

    expect(typeof getTextEditorSelectionEnd).toBe('function');
    expect(getTextEditorSelectionEnd?.('abc')).toBe(3);
    expect(getTextEditorSelectionEnd?.('第一行\n第二行')).toBe(7);
  });

  test('does not draw an input box around the edited text', async () => {
    const boardModule = (await import('../src/features/board/components/CanvasBoard')) as Record<string, unknown>;
    const className = boardModule.textEditorTextareaClassName;

    expect(typeof className).toBe('string');
    expect(className).toContain('border-0');
    expect(className).toContain('rounded-none');
    expect(className).toContain('shadow-none');
    expect(className).toContain('focus-visible:ring-0');
    expect(className).not.toContain('border-2');
    expect(className).not.toContain('shadow-[');
  });

  test('hides the original canvas text while inline editing the same shape', async () => {
    const boardModule = (await import('../src/features/board/components/CanvasBoard')) as Record<string, unknown>;
    const shouldRenderEditableShapeText = boardModule.shouldRenderEditableShapeText as undefined | ((shapeId: string, editor: { shapeId: string } | null) => boolean);

    expect(typeof shouldRenderEditableShapeText).toBe('function');
    expect(shouldRenderEditableShapeText?.('shape-1', { shapeId: 'shape-1' })).toBe(false);
    expect(shouldRenderEditableShapeText?.('shape-1', { shapeId: 'shape-2' })).toBe(true);
    expect(shouldRenderEditableShapeText?.('shape-1', null)).toBe(true);
  });

  test('does not show the transform selection layer for the shape currently being edited', async () => {
    const boardModule = (await import('../src/features/board/components/CanvasBoard')) as Record<string, unknown>;
    const shouldShowTransformerForShape = boardModule.shouldShowTransformerForShape as undefined | ((shapeId: string | undefined, shapeType: string | undefined, editor: { shapeId: string } | null) => boolean);

    expect(typeof shouldShowTransformerForShape).toBe('function');
    expect(shouldShowTransformerForShape?.('shape-1', 'text', { shapeId: 'shape-1' })).toBe(false);
    expect(shouldShowTransformerForShape?.('shape-1', 'sticky', { shapeId: 'shape-1' })).toBe(false);
    expect(shouldShowTransformerForShape?.('shape-1', 'text', { shapeId: 'shape-2' })).toBe(true);
    expect(shouldShowTransformerForShape?.('shape-1', 'connector', null)).toBe(false);
    expect(shouldShowTransformerForShape?.(undefined, undefined, null)).toBe(false);
  });
});
