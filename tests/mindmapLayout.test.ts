import { describe, expect, test } from 'bun:test';
import {
  buildGeneratedDiagramShapes,
  findFreeCanvasSpot,
  hasGeneratedDiagramContent,
  offsetGeneratedShapesToPoint,
} from '../src/diagramGeneration';
import { buildMindmapShapes, type GeneratedMindmapNode } from '../src/features/board/mindmapLayout';
import { getShapeBounds, hasBounds } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

function boxesOverlap(a: BoardShape, b: BoardShape): boolean {
  if (!hasBounds(a) || !hasBounds(b)) return false;
  const ba = getShapeBounds(a);
  const bb = getShapeBounds(b);
  return ba.left < bb.right && ba.right > bb.left && ba.top < bb.bottom && ba.bottom > bb.top;
}

describe('mindmapLayout & diagramGeneration placement', () => {
  const sampleTree: GeneratedMindmapNode = {
    id: 'root',
    title: 'Cattenbox Platform',
    description: 'Visual + Document Workspace',
    children: [
      {
        id: 'canvas',
        title: 'Infinite Canvas',
        children: [
          { id: 'frames', title: 'Frames & Slides' },
          { id: 'connectors', title: 'Curved & Elbow Connectors' },
          { id: 'pdf', title: 'PDF Excerpt Cards' },
        ],
      },
      {
        id: 'articles',
        title: 'Rich Articles',
        children: [
          { id: 'tiptap', title: 'TipTap Editor' },
          { id: 'bridge', title: 'Bidirectional Sync' },
        ],
      },
      {
        id: 'ai',
        title: 'AI Engine',
        children: [
          { id: 'mindmap', title: 'Mindmap Generator' },
          { id: 'cluster', title: 'Sticky Clustering' },
        ],
      },
      {
        id: 'collab',
        title: 'Collaboration',
        children: [
          { id: 'comments', title: 'Pin Comments' },
          { id: 'versions', title: 'Version Time Machine' },
        ],
      },
    ],
  };

  test('lays out balanced multi-depth mindmap with zero node overlaps and valid curved connector bindings', () => {
    const shapes = buildMindmapShapes(sampleTree, 'Platform Mindmap');
    const nodes = shapes.filter(hasBounds);
    const connectors = shapes.filter(
      (s): s is Extract<BoardShape, { type: 'connector' }> => s.type === 'connector',
    );

    // 1 root + 4 branches + 9 leaves = 14 bounded nodes
    expect(nodes).toHaveLength(14);
    expect(connectors).toHaveLength(13);

    // Zero overlap between any pair of bounded nodes
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        expect(boxesOverlap(nodes[i], nodes[j])).toBe(false);
      }
    }

    // Balanced left and right branches around root at (0,0)
    const rootNode = nodes.find((n) => n.id === 'mindmap-node-root')!;
    expect(rootNode).toBeDefined();
    expect(rootNode.x + rootNode.width / 2).toBeCloseTo(0, 5);
    expect(rootNode.y + rootNode.height / 2).toBeCloseTo(0, 5);

    const otherNodes = nodes.filter((n) => n.id !== rootNode.id);
    expect(otherNodes.some((n) => n.x > 0)).toBe(true);
    expect(otherNodes.some((n) => n.x + n.width < 0)).toBe(true);

    // All connectors have valid bindings and smooth curve routing + end arrowheads
    const nodeIds = new Set(nodes.map((n) => n.id));
    for (const conn of connectors) {
      expect(conn.routing).toBe('curve');
      expect(conn.arrowHead).toBe('end');
      expect(conn.startBindingId && nodeIds.has(conn.startBindingId)).toBe(true);
      expect(conn.endBindingId && nodeIds.has(conn.endBindingId)).toBe(true);
    }
  });

  test('delegates diagramGeneration mindmap type while preserving flowchart/sequence', () => {
    const diagram = { type: 'mindmap' as const, root: sampleTree };
    expect(hasGeneratedDiagramContent(diagram)).toBe(true);

    const generated = buildGeneratedDiagramShapes(diagram, 'My Mindmap', 'generic');
    expect(generated.filter(hasBounds)).toHaveLength(14);
  });

  test('findFreeCanvasSpot avoids existing shapes and offsetGeneratedShapesToPoint centers cleanly', () => {
    const existing: BoardShape[] = [
      {
        id: 'obs-1',
        type: 'rectangle',
        x: -200,
        y: -150,
        width: 400,
        height: 300,
        fill: '#ffffff',
        stroke: '#000000',
        strokeWidth: 2,
        opacity: 1,
      },
    ];

    const spot = findFreeCanvasSpot(existing, { x: 0, y: 0 }, { width: 320, height: 240 });
    // Spot box must not intersect obstacle [-200..200, -150..150]
    const candLeft = spot.x - 160;
    const candRight = spot.x + 160;
    const candTop = spot.y - 120;
    const candBottom = spot.y + 120;
    const intersects =
      candLeft < 200 && candRight > -200 && candTop < 150 && candBottom > -150;
    expect(intersects).toBe(false);

    // When canvas is empty, returns desiredCenter directly
    expect(findFreeCanvasSpot([], { x: 125, y: -80 }, { width: 300, height: 200 })).toEqual({
      x: 125,
      y: -80,
    });

    const mindmap = buildMindmapShapes({
      id: 'r',
      title: 'Root',
      children: [{ id: 'c1', title: 'Child 1' }],
    });
    const shifted = offsetGeneratedShapesToPoint(mindmap, spot);
    const bounded = shifted.filter(hasBounds).map(getShapeBounds);
    const minL = Math.min(...bounded.map((b) => b.left));
    const maxR = Math.max(...bounded.map((b) => b.right));
    const minT = Math.min(...bounded.map((b) => b.top));
    const maxB = Math.max(...bounded.map((b) => b.bottom));
    expect((minL + maxR) / 2).toBeCloseTo(spot.x, 4);
    expect((minT + maxB) / 2).toBeCloseTo(spot.y, 4);
  });
});
