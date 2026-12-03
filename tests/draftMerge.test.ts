import { describe, expect, test } from 'bun:test';
import {
  buildDraftMergePlan,
  computeDraftChangeSummary,
  computeDraftThreeWayDiff,
} from '../server/lib/draftMerge';

describe('draftMerge 3-way diff and merge engine', () => {
  test('performs automatic attribute-level non-conflicting merge (human moves x/y while AI edits text/fill)', () => {
    const baseShapes = [
      { id: 's1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'Old', fill: '#ffffff' },
    ];
    const draftShapes = [
      { id: 's1', type: 'rectangle', x: 100, y: 100, width: 200, height: 100, text: 'AI Refined', fill: '#eff6ff' },
      { id: 's2', type: 'sticky', x: 400, y: 100, width: 180, height: 120, text: 'New AI note', fill: '#fef08a' },
    ];
    const mainShapes = [
      { id: 's1', type: 'rectangle', x: 260, y: 180, width: 200, height: 100, text: 'Old', fill: '#ffffff' },
      { id: 'human-added', type: 'text', x: 10, y: 10, text: 'Human comment' },
    ];

    const diff = computeDraftThreeWayDiff({
      baseShapes,
      draftShapes,
      mainShapes,
      currentMainRevision: 5,
    });

    expect(diff.currentMainRevision).toBe(5);
    expect(diff.summary).toEqual({ added: 1, modified: 1, deleted: 0, conflicts: 0 });
    const s1Diff = diff.items.find((i) => i.shapeId === 's1');
    expect(s1Diff?.kind).toBe('modified');
    expect(s1Diff?.changedFields).toEqual(['fill', 'text']);
    expect(s1Diff?.conflictingFields).toEqual([]);

    const plan = buildDraftMergePlan({
      baseShapes,
      draftShapes,
      mainShapes,
      currentMainRevision: 5,
    });

    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    expect(plan.appliedSummary).toEqual({ added: 1, modified: 1, deleted: 0 });
    expect(plan.deleteShapeIds).toEqual([]);

    const mergedS1 = plan.nextShapes.find((s) => s.id === 's1');
    expect(mergedS1).toMatchObject({
      id: 's1',
      x: 260, // Human move preserved!
      y: 180, // Human move preserved!
      text: 'AI Refined', // AI text edit merged!
      fill: '#eff6ff', // AI fill edit merged!
    });
    // Human-added shape untouched & preserved
    expect(plan.nextShapes.find((s) => s.id === 'human-added')).toBeDefined();
    // AI-added shape inserted
    expect(plan.nextShapes.find((s) => s.id === 's2')).toBeDefined();
  });

  test('detects overlapping field conflicts, delete-vs-modify conflicts, and blocks merge until resolved', () => {
    const baseShapes = [
      { id: 's1', type: 'sticky', x: 10, y: 10, text: 'Base', fill: '#fef08a' },
      { id: 's2', type: 'rectangle', x: 10, y: 200, text: 'To delete', fill: '#fff' },
      { id: 's3', type: 'rectangle', x: 10, y: 350, text: 'Will vanish in main', fill: '#fff' },
    ];
    const draftShapes = [
      { id: 's1', type: 'sticky', x: 10, y: 10, text: 'Draft text', fill: '#bfdbfe' },
      // s2 deleted in draft
      { id: 's3', type: 'rectangle', x: 10, y: 350, text: 'Draft modified s3', fill: '#fff' },
    ];
    const mainShapes = [
      { id: 's1', type: 'sticky', x: 10, y: 10, text: 'Main text', fill: '#fef08a' },
      { id: 's2', type: 'rectangle', x: 10, y: 200, text: 'Main updated s2', fill: '#fff' },
      // s3 deleted in main
    ];

    const diff = computeDraftThreeWayDiff({ baseShapes, draftShapes, mainShapes });
    expect(diff.summary).toEqual({ added: 0, modified: 0, deleted: 0, conflicts: 3 });

    const s1Conflict = diff.items.find((i) => i.shapeId === 's1');
    expect(s1Conflict?.kind).toBe('conflict');
    expect(s1Conflict?.conflictingFields).toEqual(['text']);

    const unresolved = buildDraftMergePlan({ baseShapes, draftShapes, mainShapes });
    expect(unresolved.ok).toBe(false);
    if (unresolved.ok) return;
    expect(unresolved.error).toBe('unresolved_draft_conflicts');
    expect(unresolved.unresolvedConflicts).toHaveLength(3);

    // Resolve all 3 conflicts explicitly
    const resolved = buildDraftMergePlan({
      baseShapes,
      draftShapes,
      mainShapes,
      conflictResolutions: {
        s1: 'accept_draft',
        s2: 'keep_main',
        s3: 'accept_draft',
      },
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    expect(resolved.nextShapes.find((s) => s.id === 's1')).toMatchObject({
      text: 'Draft text',
      fill: '#bfdbfe',
    });
    expect(resolved.nextShapes.find((s) => s.id === 's2')).toMatchObject({
      text: 'Main updated s2',
    });
    expect(resolved.nextShapes.find((s) => s.id === 's3')).toMatchObject({
      text: 'Draft modified s3',
    });
  });

  test('supports partial merge via acceptedShapeIds and excludedShapeIds', () => {
    const baseShapes = [
      { id: 's1', type: 'sticky', x: 0, y: 0, text: 'Keep' },
      { id: 's2', type: 'sticky', x: 200, y: 0, text: 'Remove me' },
    ];
    const draftShapes = [
      { id: 's1', type: 'sticky', x: 0, y: 0, text: 'Updated s1' },
      { id: 's3', type: 'sticky', x: 400, y: 0, text: 'Added s3' },
      { id: 's4', type: 'sticky', x: 600, y: 0, text: 'Added s4' },
    ];

    const partial = buildDraftMergePlan({
      baseShapes,
      draftShapes,
      mainShapes: baseShapes,
      acceptedShapeIds: ['s1', 's3'],
    });
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;

    expect(partial.appliedSummary).toEqual({ added: 1, modified: 1, deleted: 0 });
    expect(partial.nextShapes.map((s) => s.id).sort()).toEqual(['s1', 's2', 's3']);
    expect(partial.nextShapes.find((s) => s.id === 's1')?.text).toBe('Updated s1');

    const excluded = buildDraftMergePlan({
      baseShapes,
      draftShapes,
      mainShapes: baseShapes,
      excludedShapeIds: ['s4', 's2'],
    });
    expect(excluded.ok).toBe(true);
    if (!excluded.ok) return;
    expect(excluded.nextShapes.map((s) => s.id).sort()).toEqual(['s1', 's2', 's3']);
  });

  test('ignores internal _z sort keys and computes deep array equality for connector points', () => {
    const baseShapes = [
      { id: 'c1', type: 'connector', points: [0, 0, 100, 100], stroke: '#000', _z: 'a0' },
    ];
    const draftShapes = [
      { id: 'c1', type: 'connector', points: [0, 0, 100, 100], stroke: '#000', _z: 'b5' },
    ];

    const diff = computeDraftThreeWayDiff({
      baseShapes,
      draftShapes,
      mainShapes: baseShapes,
    });
    expect(diff.items).toHaveLength(0);

    const summary = computeDraftChangeSummary(
      { shapes: baseShapes },
      { shapes: [{ id: 'c1', type: 'connector', points: [0, 0, 150, 200], stroke: '#000' }] },
      [{ articleId: 'a1', title: 'Spec', baseMarkdown: 'v1', draftMarkdown: 'v2' }],
    );
    expect(summary).toEqual({ added: 0, modified: 1, deleted: 0, articlesChanged: 1 });
  });
});
