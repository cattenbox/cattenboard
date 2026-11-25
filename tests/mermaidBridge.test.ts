import { describe, expect, test } from 'bun:test';
import { looksLikeMermaid, parseMermaidToShapes } from '../src/features/board/mermaidImport';
import { shapesToMermaid } from '../src/features/board/mermaidExport';
import { hasBounds } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

describe('Mermaid bidirectional import & export', () => {
  test('looksLikeMermaid detects fenced and unfenced Mermaid diagrams without false positives', () => {
    expect(looksLikeMermaid('flowchart TD\n  A[Start] --> B[End]')).toBe(true);
    expect(looksLikeMermaid('```mermaid\ngraph LR\n  A --> B\n```')).toBe(true);
    expect(looksLikeMermaid('sequenceDiagram\n  Alice->>Bob: Hello')).toBe(true);
    expect(looksLikeMermaid('mindmap\n  root((Product))\n    Design\n    Engineering')).toBe(true);

    expect(looksLikeMermaid('Hello world, this is a normal note.')).toBe(false);
    expect(looksLikeMermaid('# Heading\n- bullet 1\n- bullet 2')).toBe(false);
    expect(looksLikeMermaid('')).toBe(false);
  });

  test('parses flowchart with subgraphs (frames), diamonds, circles, and edge labels', () => {
    const code = `\`\`\`mermaid
flowchart TD
  subgraph Edge ["Client & Edge"]
    A[Browser App] --> B{Authenticated?}
  end
  subgraph Core ["Core Services"]
    C((Token Store))
    D(API Worker)
  end
  B -->|Yes| D
  B -.->|No| C
  D --- C
\`\`\``;

    const result = parseMermaidToShapes(code, { x: 200, y: 100 });
    expect(result).not.toBeNull();
    const shapes = result!.shapes;

    const frames = shapes.filter((s) => s.type === 'frame');
    expect(frames).toHaveLength(2);
    expect(frames.map((f) => (f.type === 'frame' ? f.title : ''))).toEqual([
      'Client & Edge',
      'Core Services',
    ]);

    const diamonds = shapes.filter((s) => s.type === 'diamond');
    expect(diamonds).toHaveLength(1);
    expect(diamonds[0].type === 'diamond' ? diamonds[0].text : '').toBe('Authenticated?');

    const ellipses = shapes.filter((s) => s.type === 'ellipse');
    expect(ellipses).toHaveLength(1);
    expect(ellipses[0].type === 'ellipse' ? ellipses[0].text : '').toBe('Token Store');

    const connectors = shapes.filter(
      (s): s is Extract<BoardShape, { type: 'connector' }> => s.type === 'connector',
    );
    expect(connectors).toHaveLength(4);
    expect(connectors.some((c) => c.label === 'Yes' && c.lineStyle === 'solid' && c.arrowHead === 'end')).toBe(true);
    expect(connectors.some((c) => c.label === 'No' && c.lineStyle === 'dashed' && c.arrowHead === 'end')).toBe(true);
    expect(connectors.some((c) => c.arrowHead === 'none')).toBe(true);
  });

  test('parses sequenceDiagram participants and request/reply arrows', () => {
    const code = `
sequenceDiagram
  title Checkout Flow
  participant U as Browser User
  participant G as Gateway
  U->>G: POST /checkout
  G-->>U: 200 Session Ready
`;
    const result = parseMermaidToShapes(code);
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Checkout Flow');

    const rects = result!.shapes.filter((s) => s.type === 'rectangle');
    expect(rects).toHaveLength(2);
    const connectors = result!.shapes.filter(
      (s): s is Extract<BoardShape, { type: 'connector' }> => s.type === 'connector',
    );
    // 2 lifelines + 2 message arrows
    expect(connectors.length).toBeGreaterThanOrEqual(4);
    expect(connectors.some((c) => c.lineStyle === 'dashed')).toBe(true);
  });

  test('parses mindmap indentation hierarchy into balanced mindmap shapes', () => {
    const code = `mindmap
  root((Knowledge OS))
    Canvas
      Frames
      Stickies
    Articles
      Markdown
      Slash Menu
`;
    const result = parseMermaidToShapes(code);
    expect(result).not.toBeNull();
    expect(result!.name).toBe('Knowledge OS');
    expect(result!.shapes.filter(hasBounds)).toHaveLength(7);
  });

  test('exports shapesToMermaid and round-trips back through parseMermaidToShapes', () => {
    const original: BoardShape[] = [
      {
        id: 'f-1',
        type: 'frame',
        x: 0,
        y: 0,
        width: 600,
        height: 400,
        title: 'Auth Layer',
        fill: '#f8fafc',
        stroke: '#94a3b8',
      },
      {
        id: 'n-1',
        type: 'rectangle',
        frameId: 'f-1',
        x: 40,
        y: 80,
        width: 200,
        height: 90,
        fill: '#eff6ff',
        stroke: '#2563eb',
        strokeWidth: 2,
        opacity: 1,
        text: 'Login Request',
      },
      {
        id: 'n-2',
        type: 'diamond',
        frameId: 'f-1',
        x: 320,
        y: 80,
        width: 200,
        height: 100,
        fill: '#fefce8',
        stroke: '#ca8a04',
        strokeWidth: 2,
        opacity: 1,
        text: 'Valid Session?',
      },
      {
        id: 'n-3',
        type: 'ellipse',
        x: 320,
        y: 500,
        width: 180,
        height: 100,
        fill: '#ecfdf5',
        stroke: '#059669',
        strokeWidth: 2,
        opacity: 1,
        text: 'Dashboard',
      },
      {
        id: 'c-1',
        type: 'connector',
        points: [240, 125, 320, 130],
        stroke: '#475569',
        strokeWidth: 2,
        lineStyle: 'solid',
        arrowHead: 'end',
        startBindingId: 'n-1',
        endBindingId: 'n-2',
        label: 'verify',
      },
      {
        id: 'c-2',
        type: 'connector',
        points: [420, 180, 410, 500],
        stroke: '#475569',
        strokeWidth: 2,
        lineStyle: 'dashed',
        arrowHead: 'end',
        startBindingId: 'n-2',
        endBindingId: 'n-3',
        label: 'allow',
      },
    ];

    const mermaid = shapesToMermaid(original);
    expect(mermaid).toContain('flowchart TD');
    expect(mermaid).toContain('subgraph SG1 ["Auth Layer"]');
    expect(mermaid).toContain('-->|verify|');
    expect(mermaid).toContain('-.->|allow|');

    expect(looksLikeMermaid(mermaid)).toBe(true);
    const roundTripped = parseMermaidToShapes(mermaid);
    expect(roundTripped).not.toBeNull();
    expect(roundTripped!.shapes.filter((s) => s.type === 'frame')).toHaveLength(1);
    expect(roundTripped!.shapes.filter((s) => s.type === 'diamond')).toHaveLength(1);
    expect(roundTripped!.shapes.filter((s) => s.type === 'ellipse')).toHaveLength(1);
    expect(roundTripped!.shapes.filter((s) => s.type === 'connector')).toHaveLength(2);
  });
});
