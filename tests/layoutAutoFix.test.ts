import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import { autoFixBoardLayout } from '../trigger/lib/layoutAutoFix';

describe('trigger/lib/layoutAutoFix', () => {
  test('fixes text_overflow by expanding shape to suggested minimum dimensions', () => {
    const shapes: BoardShape[] = [
      {
        id: 'node-overflow',
        type: 'rectangle',
        x: 100,
        y: 100,
        width: 110,
        height: 44,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        fontSize: 16,
        text: 'Distributed Event-Driven Architecture Pipeline with Durable Checkpointing',
      },
    ];

    const result = autoFixBoardLayout(shapes);

    expect(result.initialReport.countsByCode.text_overflow).toBe(1);
    expect(result.finalReport.issueCount).toBe(0);
    expect(result.finalReport.ok).toBe(true);
    expect(result.fixedCount).toBe(1);

    const fixed = result.shapes[0] as Extract<BoardShape, { type: 'rectangle' }>;
    expect(fixed.height).toBeGreaterThan(44);
    // Input must remain unmutated
    expect((shapes[0] as Extract<BoardShape, { type: 'rectangle' }>).height).toBe(44);
  });

  test('separates overlapping nodes iteratively across clusters', () => {
    const shapes: BoardShape[] = [
      {
        id: 'n1',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 200,
        height: 100,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Service A',
      },
      {
        id: 'n2',
        type: 'rectangle',
        x: 40,
        y: 20,
        width: 200,
        height: 100,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Service B',
      },
      {
        id: 'n3',
        type: 'rectangle',
        x: 80,
        y: 40,
        width: 200,
        height: 100,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Service C',
      },
    ];

    const result = autoFixBoardLayout(shapes);

    expect(result.initialReport.countsByCode.node_overlap).toBeGreaterThanOrEqual(2);
    expect(result.finalReport.issueCount).toBe(0);
    expect(result.finalReport.ok).toBe(true);
  });

  test('expands parent frame to enclose out-of-bounds children and clears orphaned frameIds', () => {
    const shapes: BoardShape[] = [
      {
        id: 'frame-1',
        type: 'frame',
        x: 100,
        y: 100,
        width: 240,
        height: 160,
        title: 'Backend Layer',
        fill: '#f8fafc',
        stroke: '#cbd5e1',
      },
      {
        id: 'child-left',
        type: 'rectangle',
        frameId: 'frame-1',
        x: 40,
        y: 110,
        width: 160,
        height: 80,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Gateway',
      },
      {
        id: 'child-right',
        type: 'rectangle',
        frameId: 'frame-1',
        x: 260,
        y: 220,
        width: 180,
        height: 80,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Worker',
      },
      {
        id: 'orphan-node',
        type: 'rectangle',
        frameId: 'frame-missing',
        x: 700,
        y: 100,
        width: 160,
        height: 80,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Orphan',
      },
    ];

    const result = autoFixBoardLayout(shapes);

    expect(result.initialReport.countsByCode.frame_out_of_bounds).toBe(3);
    expect(result.finalReport.issueCount).toBe(0);
    expect(result.finalReport.ok).toBe(true);

    const expandedFrame = result.shapes.find((s) => s.id === 'frame-1') as Extract<
      BoardShape,
      { type: 'frame' }
    >;
    expect(expandedFrame.x).toBeLessThanOrEqual(24);
    expect(expandedFrame.y).toBeLessThanOrEqual(66);
    expect(expandedFrame.x + expandedFrame.width).toBeGreaterThanOrEqual(456);
    expect(expandedFrame.y + expandedFrame.height).toBeGreaterThanOrEqual(316);

    const orphan = result.shapes.find((s) => s.id === 'orphan-node');
    expect(orphan?.frameId).toBeUndefined();
  });

  test('resolves combined text_overflow, node_overlap, frame_out_of_bounds, dangling_connector, and extreme_aspect_ratio to 0 issues', () => {
    const shapes: BoardShape[] = [
      {
        id: 'frame-main',
        type: 'frame',
        x: 0,
        y: 0,
        width: 260,
        height: 180,
        title: 'AI Durable Worker Pipeline',
        fill: '#f8fafc',
        stroke: '#94a3b8',
      },
      {
        id: 'box-a',
        type: 'rectangle',
        frameId: 'frame-main',
        x: 20,
        y: 50,
        width: 120,
        height: 44,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        fontSize: 16,
        text: 'Multi-step LLM generation with deterministic layout verification',
      },
      {
        id: 'box-b',
        type: 'rectangle',
        frameId: 'frame-main',
        x: 80,
        y: 70,
        width: 200,
        height: 120,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Human Draft Review',
      },
      {
        id: 'skinny-bar',
        type: 'rectangle',
        x: 520,
        y: 80,
        width: 480,
        height: 30,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
      },
      {
        id: 'conn-partial',
        type: 'connector',
        points: [140, 90, 260, 90],
        stroke: '#334155',
        strokeWidth: 2,
        startBindingId: 'box-a',
        endBindingId: 'deleted-node-99',
      },
      {
        id: 'conn-broken',
        type: 'connector',
        points: [0, 0, 10, 10],
        stroke: '#334155',
        strokeWidth: 2,
        startBindingId: 'missing-start',
        endBindingId: 'missing-end',
      },
    ];

    const result = autoFixBoardLayout(shapes);

    expect(result.initialReport.countsByCode.text_overflow).toBeGreaterThanOrEqual(1);
    expect(result.initialReport.countsByCode.node_overlap).toBeGreaterThanOrEqual(1);
    expect(result.initialReport.countsByCode.frame_out_of_bounds).toBeGreaterThanOrEqual(1);
    expect(result.initialReport.countsByCode.dangling_connector).toBe(2);
    expect(result.initialReport.countsByCode.extreme_aspect_ratio).toBe(1);

    expect(result.finalReport.issueCount).toBe(0);
    expect(result.finalReport.ok).toBe(true);
    expect(result.fixedCount).toBe(result.initialReport.issueCount);

    // Partial dangling connector kept with dangling endBindingId pruned
    const partialConn = result.shapes.find((s) => s.id === 'conn-partial') as
      | Extract<BoardShape, { type: 'connector' }>
      | undefined;
    expect(partialConn).toBeDefined();
    expect(partialConn?.startBindingId).toBe('box-a');
    expect(partialConn?.endBindingId).toBeUndefined();

    // Completely broken connector removed
    expect(result.shapes.find((s) => s.id === 'conn-broken')).toBeUndefined();
  });

  test('returns immediately with 0 passes on an already clean board', () => {
    const shapes: BoardShape[] = [
      {
        id: 'clean-1',
        type: 'rectangle',
        x: 50,
        y: 50,
        width: 220,
        height: 90,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Clean Node',
      },
    ];

    const result = autoFixBoardLayout(shapes);
    expect(result.initialReport.ok).toBe(true);
    expect(result.finalReport.ok).toBe(true);
    expect(result.passes).toBe(0);
    expect(result.fixedCount).toBe(0);
  });
});
