import { describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import type { BoardShape } from '../src/types';
import {
  BoardCollaborationStore,
  computeMinimalSortKeyAssignments,
  generateSortKeysBetween,
  getShapesYMap,
  isValidSortKey,
  SORT_KEY_FIELD,
} from '../src/features/collaboration';
import { getConnectorPointsForShapes, type ConnectorShape } from '../src/features/board/canvasGeometry';

function connectStores(storeA: BoardCollaborationStore, storeB: BoardCollaborationStore) {
  const unsubA = storeA.onLocalUpdate((u) => storeB.applyRemoteUpdate(u));
  const unsubB = storeB.onLocalUpdate((u) => storeA.applyRemoteUpdate(u));
  return () => {
    unsubA();
    unsubB();
  };
}

describe('PR #70 P0 #7: Concurrent drag isolation & remoteDrags UndoManager protection', () => {
  test('Peer B adding, editing, and deleting shapes during Peer A drag are 100% preserved on Peer A dragend', () => {
    const initialShapes: BoardShape[] = [
      {
        id: 'shape-a',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 60,
        fill: '#ffffff',
        stroke: '#0f172a',
        strokeWidth: 2,
        opacity: 1,
      },
      {
        id: 'shape-b',
        type: 'sticky',
        x: 200,
        y: 0,
        width: 140,
        height: 100,
        fill: '#fef08a',
        text: 'Original B',
      },
      {
        id: 'shape-c',
        type: 'text',
        x: 400,
        y: 0,
        text: 'To be deleted by B',
        fill: '#0f172a',
        fontSize: 18,
      },
    ];

    const storeA = new BoardCollaborationStore({ initialShapes, awarenessThrottleMs: 0 });
    const storeB = new BoardCollaborationStore({ awarenessThrottleMs: 0 });
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());
    const disconnect = connectStores(storeA, storeB);

    // Peer A starts dragging shape-a (ephemeral per-shape preview)
    storeA.previewShapePatches([{ id: 'shape-a', patch: { x: 80, y: 40 } }]);
    expect(storeA.getRenderedShapeById('shape-a')).toMatchObject({ x: 80, y: 40 });
    // Canonical shapes on A remain untouched during preview
    expect(storeA.getShapeById('shape-a')).toMatchObject({ x: 0, y: 0 });

    // Concurrently, Peer B adds shape-d, edits shape-b, and deletes shape-c!
    storeB.upsertShape({
      id: 'shape-d',
      type: 'ellipse',
      x: 500,
      y: 200,
      width: 90,
      height: 90,
      fill: '#bbf7d0',
      stroke: '#059669',
      strokeWidth: 2,
      opacity: 1,
    });
    storeB.updateShape('shape-b', { text: 'Edited by B', fill: '#fecdd3' });
    storeB.deleteShapes(['shape-c']);

    // Even while Peer A is still mid-drag, renderedShapes immediately shows Peer B's concurrent changes!
    expect(storeA.getRenderedShapeById('shape-d')).toBeDefined();
    expect(storeA.getRenderedShapeById('shape-b')).toMatchObject({ text: 'Edited by B', fill: '#fecdd3' });
    expect(storeA.getRenderedShapeById('shape-c')).toBeUndefined();
    expect(storeA.getRenderedShapeById('shape-a')).toMatchObject({ x: 80, y: 40 });

    // Peer A drops shape-a at (120, 60) via targeted patch commit
    const localUpdates: Uint8Array[] = [];
    const unsubTrack = storeA.onLocalUpdate((u) => localUpdates.push(u));
    storeA.commitShapePatches([{ id: 'shape-a', patch: { x: 120, y: 60 } }]);
    unsubTrack();

    expect(localUpdates).toHaveLength(1);

    // Verify ALL of Peer B's concurrent work survived on BOTH stores!
    for (const store of [storeA, storeB]) {
      expect(store.getShapeById('shape-a')).toMatchObject({ x: 120, y: 60 });
      expect(store.getShapeById('shape-b')).toMatchObject({ text: 'Edited by B', fill: '#fecdd3' });
      expect(store.getShapeById('shape-c')).toBeUndefined();
      expect(store.getShapeById('shape-d')).toBeDefined();
    }

    // One single Cmd+Z on Peer A reverts ONLY shape-a back to (0, 0), preserving Peer B's changes!
    expect(storeA.undo()).toBe(true);
    expect(storeA.getShapeById('shape-a')).toMatchObject({ x: 0, y: 0 });
    expect(storeA.getShapeById('shape-b')).toMatchObject({ text: 'Edited by B', fill: '#fecdd3' });
    expect(storeA.getShapeById('shape-c')).toBeUndefined();
    expect(storeA.getShapeById('shape-d')).toBeDefined();
    expect(storeA.canUndo()).toBe(false);

    disconnect();
    storeA.destroy();
    storeB.destroy();
  });

  test('commitShapePatches gracefully skips a shape deleted remotely during local drag without resurrecting it', () => {
    const initialShapes: BoardShape[] = [
      {
        id: 'doomed',
        type: 'rectangle',
        x: 10,
        y: 10,
        width: 100,
        height: 60,
        fill: '#fff',
        stroke: '#000',
        strokeWidth: 2,
        opacity: 1,
      },
      {
        id: 'survivor',
        type: 'rectangle',
        x: 150,
        y: 10,
        width: 100,
        height: 60,
        fill: '#fff',
        stroke: '#000',
        strokeWidth: 2,
        opacity: 1,
      },
    ];

    const storeA = new BoardCollaborationStore({ initialShapes, awarenessThrottleMs: 0 });
    const storeB = new BoardCollaborationStore({ awarenessThrottleMs: 0 });
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());
    const disconnect = connectStores(storeA, storeB);

    storeA.previewShapePatches([
      { id: 'doomed', patch: { x: 50, y: 50 } },
      { id: 'survivor', patch: { x: 190, y: 50 } },
    ]);

    // Peer B deletes `doomed` while Peer A is dragging both shapes
    storeB.deleteShapes(['doomed']);
    expect(storeA.getShapeById('doomed')).toBeUndefined();

    // Peer A drops: `doomed` is NOT resurrected, `survivor` commits cleanly
    storeA.commitShapePatches([
      { id: 'doomed', patch: { x: 60, y: 60 } },
      { id: 'survivor', patch: { x: 200, y: 60 } },
    ]);

    expect(storeA.getShapeById('doomed')).toBeUndefined();
    expect(storeB.getShapeById('doomed')).toBeUndefined();
    expect(storeA.getShapeById('survivor')).toMatchObject({ x: 200, y: 60 });
    expect(storeB.getShapeById('survivor')).toMatchObject({ x: 200, y: 60 });

    disconnect();
    storeA.destroy();
    storeB.destroy();
  });

  test('remoteDrags never enter canonical getShapes() or pollute Peer A personal UndoManager', () => {
    const initialShapes: BoardShape[] = [
      {
        id: 'box-a',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 60,
        fill: '#dbeafe',
        stroke: '#2563eb',
        strokeWidth: 2,
        opacity: 1,
      },
      {
        id: 'box-b',
        type: 'rectangle',
        x: 300,
        y: 0,
        width: 100,
        height: 60,
        fill: '#dcfce7',
        stroke: '#059669',
        strokeWidth: 2,
        opacity: 1,
      },
      {
        id: 'edge-ab',
        type: 'connector',
        points: [100, 30, 300, 30],
        stroke: '#0f172a',
        strokeWidth: 2,
        routing: 'straight',
        startBindingId: 'box-a',
        startBindingPoint: 'right',
        endBindingId: 'box-b',
        endBindingPoint: 'left',
      },
    ];

    const storeA = new BoardCollaborationStore({ initialShapes, awarenessThrottleMs: 0 });
    const storeB = new BoardCollaborationStore({ awarenessThrottleMs: 0 });
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());
    const disconnect = connectStores(storeA, storeB);

    storeB.onLocalEphemeralChange(() => {
      storeA.applyRemoteAwarenessUpdate(storeB.encodeAwarenessUpdate());
    });

    // Peer B starts dragging box-b to (500, 120) without committing yet
    storeB.previewShapePatches([{ id: 'box-b', patch: { x: 500, y: 120 } }]);

    // Store A's renderedShapes shows box-b live at (500, 120) and bound connector follows
    expect(storeA.getRenderedShapeById('box-b')).toMatchObject({ x: 500, y: 120 });
    const connector = storeA.getRenderedShapeById('edge-ab') as ConnectorShape;
    expect(getConnectorPointsForShapes(connector, storeA.getRenderedShapes())).toEqual([100, 30, 500, 150]);

    // CRITICAL: Store A's canonical shapes (getShapes() / getState().shapes) MUST STILL have box-b at (300, 0)!
    expect(storeA.getShapeById('box-b')).toMatchObject({ x: 300, y: 0 });
    expect(storeA.getState().shapes.find((s) => s.id === 'box-b')).toMatchObject({ x: 300, y: 0 });

    // Peer A commits an edit to box-a using canonical getShapes() while Peer B is mid-drag
    storeA.commitShapes(
      storeA.getShapes().map((s) => (s.id === 'box-a' && s.type === 'rectangle' ? { ...s, fill: '#f59e0b' } : s)),
    );

    // Peer B's ephemeral coordinates MUST NOT have been written into Y.Doc by Peer A!
    expect(storeA.getCommittedShapes().find((s) => s.id === 'box-b')).toMatchObject({ x: 300, y: 0 });
    expect(storeB.getCommittedShapes().find((s) => s.id === 'box-b')).toMatchObject({ x: 300, y: 0 });

    // Peer B finishes dragging box-b to (600, 200)
    storeB.commitShapePatches([{ id: 'box-b', patch: { x: 600, y: 200 } }]);
    expect(storeA.getShapeById('box-b')).toMatchObject({ x: 600, y: 200 });

    // Peer A presses Undo -> ONLY reverts box-a's fill, NEVER touches Peer B's box-b position!
    expect(storeA.undo()).toBe(true);
    expect(storeA.getShapeById('box-a')).toMatchObject({ fill: '#dbeafe' });
    expect(storeA.getShapeById('box-b')).toMatchObject({ x: 600, y: 200 });
    expect(storeB.getShapeById('box-b')).toMatchObject({ x: 600, y: 200 });

    disconnect();
    storeA.destroy();
    storeB.destroy();
  });
});

describe('PR #70 P2: boardYjsCodec malformed _z sortKey resilience', () => {
  test('generateSortKeysBetween never throws on malformed or corrupted sort keys', () => {
    expect(isValidSortKey('a0')).toBe(true);
    expect(isValidSortKey('!corrupt')).toBe(false);
    expect(isValidSortKey('a00')).toBe(false);

    const keys1 = generateSortKeysBetween('!corrupt', '~~~bad', 3);
    expect(keys1).toHaveLength(3);
    expect(keys1.every((k) => isValidSortKey(k))).toBe(true);
    expect(keys1[0] < keys1[1] && keys1[1] < keys1[2]).toBe(true);

    const keys2 = generateSortKeysBetween('a00', 'a0', 2);
    expect(keys2).toHaveLength(2);
    expect(keys2.every((k) => isValidSortKey(k))).toBe(true);

    const keys3 = generateSortKeysBetween('a5', 'a5', 2);
    expect(keys3).toHaveLength(2);
    expect(keys3[0] > 'a5' && keys3[1] > keys3[0]).toBe(true);
  });

  test('computeMinimalSortKeyAssignments and BoardCollaborationStore heal corrupted _z keys without crashing', () => {
    const assignments = computeMinimalSortKeyAssignments(
      [
        { id: 's1', sortKey: '!corrupt' },
        { id: 's2', sortKey: 'a00' },
        { id: 's3', sortKey: 'a1' },
      ],
      ['s1', 's2', 's3'],
    );
    expect(assignments.has('s1')).toBe(true);
    expect(assignments.has('s2')).toBe(true);
    expect(isValidSortKey(assignments.get('s1')!)).toBe(true);
    expect(isValidSortKey(assignments.get('s2')!)).toBe(true);

    const doc = new Y.Doc();
    const store = new BoardCollaborationStore({ doc });
    store.upsertShape({
      id: 's1',
      type: 'text',
      x: 0,
      y: 0,
      text: 'One',
      fill: '#000',
      fontSize: 16,
    });
    store.upsertShape({
      id: 's2',
      type: 'text',
      x: 50,
      y: 0,
      text: 'Two',
      fill: '#000',
      fontSize: 16,
    });

    // Inject corrupted `_z` key directly into Y.Doc as if from external/corrupt state
    doc.transact(() => {
      getShapesYMap(doc).get('s1')?.set(SORT_KEY_FIELD, '!invalid_key');
      getShapesYMap(doc).get('s2')?.set(SORT_KEY_FIELD, 'a00');
    });

    // Reordering and upserting MUST succeed without throwing!
    expect(() => store.bringToFront('s1')).not.toThrow();
    expect(() =>
      store.upsertShape({
        id: 's3',
        type: 'text',
        x: 100,
        y: 0,
        text: 'Three',
        fill: '#000',
        fontSize: 16,
      }),
    ).not.toThrow();

    expect(store.getShapes().map((s) => s.id)).toContain('s3');
    store.destroy();
  });
});
