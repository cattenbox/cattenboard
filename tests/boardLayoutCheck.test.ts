import { describe, expect, test } from 'bun:test';
import { isBoardLayoutCheckReport, NODE_SEPARATION_GAP_PX } from '../shared/boardLayout';
import {
  checkBoardLayout,
  computeShapeAabb,
  LayoutTargetNotFoundError,
} from '../server/lib/boardLayoutCheck';
import { buildDiagramShapesForBoard } from '../server/lib/mermaidBoard';
import type { BoardShape } from '../src/types';

type BoxShape = Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' }>;

function makeRect(
  id: string,
  overrides: Partial<BoxShape> = {},
): BoxShape {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 240,
    height: 120,
    fill: '#f8fafc',
    stroke: '#475569',
    strokeWidth: 2,
    opacity: 1,
    ...overrides,
  };
}

function makeFrame(
  id: string,
  overrides: Partial<Extract<BoardShape, { type: 'frame' }>> = {},
): Extract<BoardShape, { type: 'frame' }> {
  return {
    id,
    type: 'frame',
    x: 0,
    y: 0,
    width: 640,
    height: 420,
    title: id,
    fill: '#f8fafc',
    stroke: '#cbd5e1',
    opacity: 1,
    ...overrides,
  };
}

describe('checkBoardLayout static layout check engine (AC-17)', () => {
  test('passes cleanly on well-spaced board shapes and generated flowcharts', () => {
    const cleanShapes: BoardShape[] = [
      makeFrame('f1', { x: 0, y: 0, width: 640, height: 320, title: 'Backend' }),
      makeRect('n1', { x: 32, y: 64, width: 220, height: 100, text: 'API Gateway', frameId: 'f1' }),
      makeRect('n2', { x: 320, y: 64, width: 220, height: 100, text: 'Postgres DB', frameId: 'f1' }),
      {
        id: 'c1',
        type: 'connector',
        points: [252, 114, 320, 114],
        stroke: '#475569',
        strokeWidth: 2,
        startBindingId: 'n1',
        endBindingId: 'n2',
      },
    ];

    const report = checkBoardLayout(cleanShapes);
    expect(isBoardLayoutCheckReport(report)).toBe(true);
    expect(report.ok).toBe(true);
    expect(report.issueCount).toBe(0);
    expect(report.shapeCount).toBe(4);
    expect(report.issues).toEqual([]);
    expect(report.countsByCode).toEqual({
      node_overlap: 0,
      text_overflow: 0,
      frame_out_of_bounds: 0,
      dangling_connector: 0,
      extreme_aspect_ratio: 0,
    });

    const flowchartShapes = buildDiagramShapesForBoard({
      name: 'Auth Flow',
      type: 'flowchart',
      nodes: [
        { id: 'web', title: 'Web Client', description: 'React SPA', kind: 'client' },
        { id: 'api', title: 'API Server', description: 'Hono + Bun', kind: 'service' },
        { id: 'db', title: 'PostgreSQL', description: 'Neon DB', kind: 'database' },
      ],
      edges: [
        { from: 'web', to: 'api', label: 'HTTPS' },
        { from: 'api', to: 'db', label: 'SQL' },
      ],
    });
    const flowReport = checkBoardLayout(flowchartShapes);
    expect(flowReport.ok).toBe(true);
    expect(flowReport.issueCount).toBe(0);
  });

  test('detects node_overlap above 15% ratio with minimal separation vector and ignores <= 15%', () => {
    // 200x100 boxes: A at [0..200, 0..100], B at [100..300, 0..100] -> 50% overlap
    const a = makeRect('a', { x: 0, y: 0, width: 200, height: 100 });
    const b = makeRect('b', { x: 100, y: 0, width: 200, height: 100 });
    // C overlaps A by only 10% (20x100 = 2000 / 20000 = 0.10 <= 0.15)
    const c = makeRect('c', { x: -180, y: 0, width: 200, height: 100 });

    const report = checkBoardLayout([a, b, c]);
    const overlaps = report.issues.filter((i) => i.code === 'node_overlap');
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].shapeIds).toEqual(['a', 'b']);
    expect(overlaps[0].overlapArea).toBe(10000);
    expect(overlaps[0].overlapRatio).toBe(0.5);

    const vec = overlaps[0].suggestion.translate;
    expect(vec).toBeDefined();
    // Applying the suggested translation vector must fully separate A and B with >= 16px gap
    const movedB = makeRect('b', { x: b.x + vec!.dx, y: b.y + vec!.dy, width: b.width, height: b.height });
    const afterFix = checkBoardLayout([a, movedB]);
    expect(afterFix.countsByCode.node_overlap).toBe(0);

    const aBox = computeShapeAabb(a)!;
    const bBox = computeShapeAabb(movedB)!;
    const gapX = Math.max(bBox.left - aBox.right, aBox.left - bBox.right);
    const gapY = Math.max(bBox.top - aBox.bottom, aBox.top - bBox.bottom);
    expect(Math.max(gapX, gapY)).toBeGreaterThanOrEqual(NODE_SEPARATION_GAP_PX);
  });

  test('detects node_overlap between unparented node and frame child at identical world coordinates while excluding the enclosing frame container', () => {
    const frame = makeFrame('frame-1', { x: 0, y: 0, width: 520, height: 320 });
    const child = makeRect('child-in-frame', {
      x: 40,
      y: 80,
      width: 200,
      height: 100,
      frameId: 'frame-1',
    });
    const unparented = makeRect('unparented-on-top', {
      x: 40,
      y: 80,
      width: 200,
      height: 100,
      // Intentionally unparented (frameId undefined) at exact same world coords as child
    });

    const report = checkBoardLayout([frame, child, unparented]);
    const overlaps = report.issues.filter((i) => i.code === 'node_overlap');
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].shapeIds).toEqual(['child-in-frame', 'unparented-on-top']);
    expect(overlaps[0].overlapRatio).toBe(1);
    // Enclosing frame container must never be flagged as overlapping its children
    expect(overlaps.some((i) => i.shapeIds.includes('frame-1'))).toBe(false);

    // Without the unparented node, child inside frame has zero overlap issues
    const cleanReport = checkBoardLayout([frame, child]);
    expect(cleanReport.countsByCode.node_overlap).toBe(0);
  });

  test('throws LayoutTargetNotFoundError when frameId does not match any frame or is empty', () => {
    const frame = makeFrame('f1', { x: 0, y: 0, width: 400, height: 300 });
    const rect = makeRect('r1', { x: 40, y: 80, width: 160, height: 80, frameId: 'f1' });

    expect(() => checkBoardLayout([frame, rect], { frameId: 'missing-frame' })).toThrow(
      LayoutTargetNotFoundError,
    );
    // Passing a non-frame shape ID must also throw LayoutTargetNotFoundError
    expect(() => checkBoardLayout([frame, rect], { frameId: 'r1' })).toThrow(
      LayoutTargetNotFoundError,
    );
    // Empty/whitespace frameId must throw LayoutTargetNotFoundError
    expect(() => checkBoardLayout([frame, rect], { frameId: '   ' })).toThrow(
      LayoutTargetNotFoundError,
    );
  });

  test('aligns standalone text AABB wrapping to 420px max width while preserving tight width for short labels', () => {
    const shortText: BoardShape = {
      id: 'txt-short',
      type: 'text',
      x: 0,
      y: 0,
      text: 'Short Label',
      fill: '#0f172a',
      fontSize: 20,
    };
    const shortBox = computeShapeAabb(shortText)!;
    expect(shortBox.width).toBeLessThan(200);
    expect(shortBox.height).toBeLessThanOrEqual(40);

    const longText: BoardShape = {
      id: 'txt-long',
      type: 'text',
      x: 0,
      y: 0,
      text: 'This is a very long standalone whiteboard caption that exceeds four hundred twenty pixels and should wrap across multiple lines consistently with the SVG renderer',
      fill: '#0f172a',
      fontSize: 20,
    };
    const longBox = computeShapeAabb(longText)!;
    expect(longBox.width).toBeLessThanOrEqual(420);
    expect(longBox.height).toBeGreaterThanOrEqual(78); // >= 3 wrapped lines at 20 * 1.3
  });

  test('estimates standalone text shape AABB for node_overlap detection', () => {
    const label: BoardShape = {
      id: 'txt-1',
      type: 'text',
      x: 10,
      y: 10,
      text: 'Architecture Overview Title',
      fill: '#0f172a',
      fontSize: 24,
    };
    const box = makeRect('box-1', { x: 10, y: 10, width: 220, height: 90 });

    const report = checkBoardLayout([label, box]);
    expect(report.countsByCode.node_overlap).toBe(1);
    expect(report.issues[0].shapeIds).toEqual(['txt-1', 'box-1']);
  });

  test('detects text_overflow for Latin, CJK, multi-line, diamond, and unbreakable token widths', () => {
    // 1. Multi-line CJK text overflowing a small rectangle height
    const cjkOverflow = makeRect('cjk-box', {
      x: 0,
      y: 0,
      width: 140,
      height: 64,
      fontSize: 18,
      text: '这是一个非常长的中文架构说明节点文本内容，需要多行换行展示',
    });

    // 2. Diamond inscribed area is 50% width x 50% height
    const diamondOverflow: BoardShape = {
      id: 'dia-1',
      type: 'diamond',
      x: 300,
      y: 0,
      width: 160,
      height: 100,
      fill: '#fefce8',
      stroke: '#ca8a04',
      strokeWidth: 2,
      opacity: 1,
      fontSize: 16,
      text: 'Check user auth and rate limit',
    };

    // 3. Unbreakable long token overflowing a narrow sticky note
    const narrowSticky: BoardShape = {
      id: 'sticky-token',
      type: 'sticky',
      x: 600,
      y: 0,
      width: 120,
      height: 180,
      fill: '#fef08a',
      fontSize: 16,
      text: 'SUPERLONGUNBREAKABLEIDENTIFIERNOSPACES',
    };

    const report = checkBoardLayout([cjkOverflow, diamondOverflow, narrowSticky]);
    const overflows = report.issues.filter((i) => i.code === 'text_overflow');
    expect(overflows).toHaveLength(3);

    for (const issue of overflows) {
      expect(issue.suggestion.minSize).toBeDefined();
      expect(issue.suggestion.minSize!.minWidth).toBeGreaterThan(0);
      expect(issue.suggestion.minSize!.minHeight).toBeGreaterThan(0);
    }

    // Applying the recommended minWidth & minHeight resolves all text_overflow issues!
    const resized = [cjkOverflow, diamondOverflow, narrowSticky].map((shape) => {
      const issue = overflows.find((i) => i.shapeIds[0] === shape.id)!;
      return {
        ...shape,
        width: issue.suggestion.minSize!.minWidth,
        height: issue.suggestion.minSize!.minHeight,
      };
    });
    const afterResize = checkBoardLayout(resized);
    expect(afterResize.countsByCode.text_overflow).toBe(0);
  });

  test('detects frame_out_of_bounds for missing parent frame, 44px header overlap, and exterior protrusion (respecting 4px tolerance)', () => {
    const frame = makeFrame('frame-main', { x: 100, y: 100, width: 400, height: 300 });
    // Right at header boundary with 4px tolerance: y = 100 + 44 - 4 = 140 -> allowed!
    const validChild = makeRect('child-ok', {
      x: 112,
      y: 140,
      width: 140,
      height: 80,
      frameId: 'frame-main',
    });
    // Intrudes into top 44px header (y = 110 < 140)
    const headerOverlapChild = makeRect('child-header', {
      x: 280,
      y: 110,
      width: 140,
      height: 80,
      frameId: 'frame-main',
    });
    // Extends past right & bottom edges
    const protrudingChild = makeRect('child-out', {
      x: 420,
      y: 350,
      width: 160,
      height: 100,
      frameId: 'frame-main',
    });
    // References nonexistent frame
    const orphanChild = makeRect('child-orphan', {
      x: 800,
      y: 100,
      width: 180,
      height: 80,
      frameId: 'frame-missing',
    });

    const report = checkBoardLayout([frame, validChild, headerOverlapChild, protrudingChild, orphanChild]);
    const frameIssues = report.issues.filter((i) => i.code === 'frame_out_of_bounds');
    expect(frameIssues).toHaveLength(3);
    expect(frameIssues.map((i) => i.shapeIds[0]).sort()).toEqual([
      'child-header',
      'child-orphan',
      'child-out',
    ]);

    const outIssue = frameIssues.find((i) => i.shapeIds[0] === 'child-out')!;
    expect(outIssue.frameId).toBe('frame-main');
    expect(outIssue.suggestion.expandedFrame).toEqual({
      x: 100,
      y: 100,
      width: 496, // 580 + 16 - 100
      height: 366, // 450 + 16 - 100
    });

    const orphanIssue = frameIssues.find((i) => i.shapeIds[0] === 'child-orphan')!;
    expect(orphanIssue.suggestion.expandedFrame).toBeUndefined();
    expect(orphanIssue.message).toContain('frame-missing');
  });

  test('detects dangling_connector and preserves valid cross-frame bindings when scoped by frameId', () => {
    const f1 = makeFrame('f1', { x: 0, y: 0, width: 400, height: 300 });
    const f2 = makeFrame('f2', { x: 500, y: 0, width: 400, height: 300 });
    const n1 = makeRect('n1', { x: 40, y: 80, width: 160, height: 90, frameId: 'f1' });
    const n2 = makeRect('n2', { x: 540, y: 80, width: 160, height: 90, frameId: 'f2' });

    const validCrossFrameConn: BoardShape = {
      id: 'conn-valid',
      type: 'connector',
      points: [200, 125, 540, 125],
      stroke: '#475569',
      strokeWidth: 2,
      startBindingId: 'n1',
      endBindingId: 'n2',
    };
    const danglingConn: BoardShape = {
      id: 'conn-bad',
      type: 'connector',
      points: [200, 125, 350, 200],
      stroke: '#ef4444',
      strokeWidth: 2,
      startBindingId: 'n1',
      endBindingId: 'deleted-node-99',
    };

    const fullReport = checkBoardLayout([f1, f2, n1, n2, validCrossFrameConn, danglingConn]);
    expect(fullReport.countsByCode.dangling_connector).toBe(1);
    expect(fullReport.issues[0].shapeIds).toEqual(['conn-bad']);
    expect(fullReport.issues[0].suggestion.missingBindingIds).toEqual(['deleted-node-99']);

    // Scoping to f1 must still see n2 as existing on the board so conn-valid is NOT falsely flagged!
    const scopedReport = checkBoardLayout([f1, f2, n1, n2, validCrossFrameConn, danglingConn], {
      frameId: 'f1',
    });
    expect(scopedReport.countsByCode.dangling_connector).toBe(1);
    expect(scopedReport.issues[0].shapeIds).toEqual(['conn-bad']);
  });

  test('detects extreme_aspect_ratio (> 8:1 and degenerate <= 0) while ignoring connectors and pens', () => {
    const skinny = makeRect('skinny-bar', { x: 0, y: 0, width: 900, height: 40 }); // 22.5:1
    const zeroDim = makeRect('zero-box', { x: 0, y: 200, width: 200, height: 0 });
    const okWide = makeRect('ok-wide', { x: 0, y: 400, width: 800, height: 100 }); // exactly 8:1 -> ok
    const pen: BoardShape = {
      id: 'pen-1',
      type: 'pen',
      points: [0, 600, 1000, 601],
      stroke: '#111',
      strokeWidth: 2,
    };

    const report = checkBoardLayout([skinny, zeroDim, okWide, pen]);
    const ratioIssues = report.issues.filter((i) => i.code === 'extreme_aspect_ratio');
    expect(ratioIssues).toHaveLength(2);
    expect(ratioIssues.map((i) => i.shapeIds[0]).sort()).toEqual(['skinny-bar', 'zero-box']);

    const skinnyIssue = ratioIssues.find((i) => i.shapeIds[0] === 'skinny-bar')!;
    expect(skinnyIssue.aspectRatio).toBe(22.5);
    expect(skinnyIssue.suggestion.balancedSize).toEqual({ width: 900, height: 225 });
  });

  test('handles frameId scoping to ignore unrelated issues in other frames', () => {
    const f1 = makeFrame('f1', { x: 0, y: 0, width: 500, height: 300 });
    const f1Clean = makeRect('f1-n1', { x: 40, y: 70, width: 200, height: 100, frameId: 'f1' });

    const f2 = makeFrame('f2', { x: 700, y: 0, width: 500, height: 300 });
    const f2OverlapA = makeRect('f2-a', { x: 740, y: 70, width: 200, height: 100, frameId: 'f2' });
    const f2OverlapB = makeRect('f2-b', { x: 760, y: 80, width: 200, height: 100, frameId: 'f2' });

    const f1Report = checkBoardLayout([f1, f1Clean, f2, f2OverlapA, f2OverlapB], { frameId: 'f1' });
    expect(f1Report.ok).toBe(true);
    expect(f1Report.shapeCount).toBe(2);

    const f2Report = checkBoardLayout([f1, f1Clean, f2, f2OverlapA, f2OverlapB], { frameId: 'f2' });
    expect(f2Report.ok).toBe(false);
    expect(f2Report.countsByCode.node_overlap).toBe(1);
    expect(f2Report.issues[0].shapeIds).toEqual(['f2-a', 'f2-b']);
  });
});
