import { describe, expect, test } from 'bun:test';
import { NODE_SEPARATION_GAP_PX } from '../shared/boardLayout';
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

  test('resolves 3-node vertical sandwich in adversarial order to 0 overlaps without oscillation', () => {
    // Adversarial order [A (top), C (bottom), B (sandwiched middle)]:
    // Previously B ping-ponged between A (+dy) and C (-dy) without converging.
    const shapes: BoardShape[] = [
      {
        id: 'node-a',
        type: 'rectangle',
        x: 100,
        y: 0,
        width: 200,
        height: 100,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Top',
      },
      {
        id: 'node-c',
        type: 'rectangle',
        x: 100,
        y: 130,
        width: 200,
        height: 100,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Bottom',
      },
      {
        id: 'node-b',
        type: 'rectangle',
        x: 100,
        y: 60,
        width: 200,
        height: 100,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Middle',
      },
    ];

    const result = autoFixBoardLayout(shapes);

    expect(result.initialReport.countsByCode.node_overlap).toBe(2);
    expect(result.finalReport.countsByCode.node_overlap).toBe(0);
    expect(result.finalReport.issueCount).toBe(0);
    expect(result.finalReport.ok).toBe(true);

    const a = result.shapes.find((s) => s.id === 'node-a') as Extract<
      BoardShape,
      { type: 'rectangle' }
    >;
    const b = result.shapes.find((s) => s.id === 'node-b') as Extract<
      BoardShape,
      { type: 'rectangle' }
    >;
    const c = result.shapes.find((s) => s.id === 'node-c') as Extract<
      BoardShape,
      { type: 'rectangle' }
    >;
    // Monotonic top-to-bottom ordering preserved with separation gap
    expect(a.y).toBe(0);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height + NODE_SEPARATION_GAP_PX);
    expect(c.y).toBeGreaterThanOrEqual(b.y + b.height + NODE_SEPARATION_GAP_PX);
  });

  test('resolves 3-node horizontal sandwich to 0 overlaps without oscillation', () => {
    const shapes: BoardShape[] = [
      {
        id: 'h-left',
        type: 'rectangle',
        x: 0,
        y: 100,
        width: 120,
        height: 220,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Left',
      },
      {
        id: 'h-right',
        type: 'rectangle',
        x: 145,
        y: 100,
        width: 120,
        height: 220,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Right',
      },
      {
        id: 'h-mid',
        type: 'rectangle',
        x: 70,
        y: 100,
        width: 120,
        height: 220,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: 'Mid',
      },
    ];

    const result = autoFixBoardLayout(shapes);

    expect(result.initialReport.countsByCode.node_overlap).toBe(2);
    expect(result.finalReport.countsByCode.node_overlap).toBe(0);
    expect(result.finalReport.issueCount).toBe(0);
    expect(result.finalReport.ok).toBe(true);
  });

  test('dangling connector removal with mixed shapes (with and without explicit IDs) preserves exact shape identities', () => {
    // Broken connector at index 0 is removed; shape at index 1 has NO explicit `id`
    // (fallback `shape-1` in initial report) and has text_overflow; shape at index 2 has an
    // explicit ID and extreme_aspect_ratio; shape at index 3 has NO explicit `id` and is clean.
    const mixedShapes: Array<Record<string, unknown>> = [
      {
        id: 'broken-conn-first',
        type: 'connector',
        points: [0, 0, 10, 10],
        stroke: '#334155',
        strokeWidth: 2,
        startBindingId: 'gone-a',
        endBindingId: 'gone-b',
      },
      {
        // Intentionally missing `id`!
        type: 'rectangle',
        x: 50,
        y: 50,
        width: 100,
        height: 40,
        fontSize: 16,
        text: 'Long overflow text that must expand this exact unnamed rectangle',
        tag: 'unnamed-overflow-target',
      },
      {
        id: 'explicit-skinny',
        type: 'rectangle',
        x: 400,
        y: 50,
        width: 500,
        height: 28,
        tag: 'named-aspect-target',
      },
      {
        // Intentionally missing `id` and already clean — must NOT be mutated by shifted index!
        type: 'rectangle',
        x: 50,
        y: 400,
        width: 200,
        height: 100,
        text: 'Untouched',
        tag: 'unnamed-clean-target',
      },
    ];

    const result = autoFixBoardLayout(mixedShapes);

    expect(result.initialReport.countsByCode.dangling_connector).toBe(1);
    expect(result.initialReport.countsByCode.text_overflow).toBe(1);
    expect(result.initialReport.countsByCode.extreme_aspect_ratio).toBe(1);
    expect(result.finalReport.issueCount).toBe(0);
    expect(result.finalReport.ok).toBe(true);

    // Broken connector removed, all 3 other shapes preserved with exact identities
    expect(result.shapes).toHaveLength(3);
    const unnamedOverflow = result.shapes.find((s) => s.tag === 'unnamed-overflow-target');
    const namedSkinny = result.shapes.find((s) => s.id === 'explicit-skinny');
    const unnamedClean = result.shapes.find((s) => s.tag === 'unnamed-clean-target');

    expect(unnamedOverflow).toBeDefined();
    expect(Number(unnamedOverflow!.height)).toBeGreaterThan(40);
    expect(namedSkinny).toBeDefined();
    expect(Number(namedSkinny!.height)).toBeGreaterThan(28);
    expect(unnamedClean).toBeDefined();
    expect(unnamedClean!.width).toBe(200);
    expect(unnamedClean!.height).toBe(100);
  });
});
