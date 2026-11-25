import { describe, expect, test } from 'bun:test';
import type { JSONContent } from '@tiptap/core';
import { articleBlocksToBoardShapes, shapesToArticleBlocks } from '../src/features/board/articleCanvasBridge';
import { getShapeBounds, hasBounds } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

function collectText(blocks: JSONContent[]): string {
  const visit = (node: JSONContent): string => {
    if (typeof node.text === 'string') return node.text;
    return (node.content ?? []).map(visit).join(' ');
  };
  return blocks.map(visit).join('\n');
}

describe('articleCanvasBridge', () => {
  test('groups shapes by parent frame (h2), sorts row-banded (~60px) left-to-right, and appends outgoing connector targets', () => {
    const shapes: BoardShape[] = [
      {
        id: 'frame-1',
        type: 'frame',
        x: 0,
        y: 0,
        width: 800,
        height: 500,
        title: 'Discovery & Architecture',
        fill: '#f8fafc',
        stroke: '#cbd5e1',
      },
      // Right item placed slightly higher (y = 100), left item at y = 140 (within 60px band!) -> left item MUST come first
      {
        id: 'sticky-right',
        type: 'sticky',
        frameId: 'frame-1',
        x: 380,
        y: 100,
        width: 200,
        height: 150,
        fill: '#fef08a',
        text: 'Second note on right',
      },
      {
        id: 'sticky-left',
        type: 'sticky',
        frameId: 'frame-1',
        x: 60,
        y: 140,
        width: 200,
        height: 150,
        fill: '#fef08a',
        text: 'First note on left',
      },
      {
        id: 'rect-gateway',
        type: 'rectangle',
        frameId: 'frame-1',
        x: 60,
        y: 320,
        width: 220,
        height: 100,
        fill: '#eff6ff',
        stroke: '#2563eb',
        strokeWidth: 2,
        opacity: 1,
        text: '**API Gateway**',
      },
      {
        id: 'diamond-auth',
        type: 'diamond',
        frameId: 'frame-1',
        x: 380,
        y: 325,
        width: 200,
        height: 100,
        fill: '#fefce8',
        stroke: '#ca8a04',
        strokeWidth: 2,
        opacity: 1,
        text: 'Token Valid?',
      },
      {
        id: 'edge-1',
        type: 'connector',
        points: [280, 370, 380, 375],
        stroke: '#2563eb',
        strokeWidth: 2,
        startBindingId: 'rect-gateway',
        endBindingId: 'diamond-auth',
        label: 'JWT check',
        arrowHead: 'end',
      },
    ];

    const blocks = shapesToArticleBlocks(shapes);
    expect(blocks[0]).toEqual({
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Discovery & Architecture' }],
    });

    expect(blocks[1]?.type).toBe('bulletList');
    const listItems = blocks[1]?.content ?? [];
    expect(listItems).toHaveLength(2);
    expect(collectText([listItems[0]])).toContain('First note on left');
    expect(collectText([listItems[1]])).toContain('Second note on right');

    const fullText = collectText(blocks);
    expect(fullText).toContain('API Gateway');
    expect(fullText).toContain('-> Token Valid? (JWT check)');
  });

  test('converts ellipse, text headings, bookmark links, and pdfPage excerpts', () => {
    const shapes: BoardShape[] = [
      {
        id: 't1',
        type: 'text',
        x: 0,
        y: 0,
        text: 'Research Sources',
        fill: '#0f172a',
        fontSize: 34,
      },
      {
        id: 'b1',
        type: 'bookmark',
        x: 0,
        y: 120,
        width: 300,
        height: 110,
        url: 'https://example.com/spec',
        title: 'Protocol Spec',
        description: 'Core wire format reference',
      },
      {
        id: 'p1',
        type: 'pdfPage',
        x: 0,
        y: 280,
        width: 280,
        height: 340,
        fileName: 'paper.pdf',
        pageNumber: 2,
        totalPages: 10,
        excerptText: 'Latency dropped by 42% under load.',
      },
      {
        id: 'e1',
        type: 'ellipse',
        x: 0,
        y: 680,
        width: 180,
        height: 100,
        fill: '#ecfdf5',
        stroke: '#059669',
        strokeWidth: 2,
        opacity: 1,
        text: 'Validated Hypothesis',
      },
    ];

    const blocks = shapesToArticleBlocks(shapes);
    expect(blocks[0]?.type).toBe('heading');
    expect(blocks[1]?.type).toBe('paragraph');
    const linkNode = blocks[1]?.content?.[0];
    expect(linkNode?.marks?.[0]).toEqual({
      type: 'link',
      attrs: { href: 'https://example.com/spec' },
    });

    const text = collectText(blocks);
    expect(text).toContain('paper.pdf (p. 2/10)');
    expect(text).toContain('Latency dropped by 42% under load.');
    expect(text).toContain('Validated Hypothesis');
  });

  test('converts article blocks into a centered multi-column grid and connects orderedList items sequentially', () => {
    let seq = 0;
    const makeId = (prefix: string) => `${prefix}-${++seq}`;

    const blocks: JSONContent[] = [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Launch Sequence' }],
      },
      {
        type: 'orderedList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Freeze schema' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Run canary' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Promote prod' }] }] },
        ],
      },
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Monitor alerts' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Post changelog' }] }] },
        ],
      },
    ];

    const center = { x: 400, y: -200 };
    const shapes = articleBlocksToBoardShapes(blocks, center, makeId);

    const bounded = shapes.filter(hasBounds);
    const connectors = shapes.filter(
      (shape): shape is Extract<BoardShape, { type: 'connector' }> => shape.type === 'connector',
    );

    expect(bounded).toHaveLength(6);
    expect(bounded.some((s) => s.type === 'sticky')).toBe(true);
    expect(bounded.some((s) => s.type === 'rectangle')).toBe(true);

    // Ordered list has 3 items -> 2 sequential connectors
    expect(connectors).toHaveLength(2);
    expect(connectors[0]).toMatchObject({
      startBindingId: 'rectangle-2',
      endBindingId: 'rectangle-3',
      arrowHead: 'end',
    });
    expect(connectors[1]).toMatchObject({
      startBindingId: 'rectangle-3',
      endBindingId: 'rectangle-4',
      arrowHead: 'end',
    });

    // Verify exact centering around `center`
    const allBounds = bounded.map(getShapeBounds);
    const minLeft = Math.min(...allBounds.map((b) => b.left));
    const maxRight = Math.max(...allBounds.map((b) => b.right));
    const minTop = Math.min(...allBounds.map((b) => b.top));
    const maxBottom = Math.max(...allBounds.map((b) => b.bottom));

    expect((minLeft + maxRight) / 2).toBeCloseTo(center.x, 5);
    expect((minTop + maxBottom) / 2).toBeCloseTo(center.y, 5);
  });
});
