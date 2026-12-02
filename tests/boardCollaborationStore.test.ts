import { describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { getConnectorPointsForShapes, type ConnectorShape } from '../src/features/board/canvasGeometry';
import {
  BoardCollaborationStore,
  computeMinimalSortKeyAssignments,
  exportSnapshotFromYDoc,
  hydrateYDocFromSnapshot,
  LOCAL_ORIGIN,
  SORT_KEY_FIELD,
  type LocalEphemeralState,
} from '../src/features/collaboration';
import type { BoardShape, BoardSnapshot } from '../src/types';

function createAllVariantShapes(): BoardShape[] {
  return [
    {
      id: 'frame-1',
      type: 'frame',
      x: -40,
      y: -40,
      width: 680,
      height: 460,
      title: 'Architecture Scope',
      fill: '#f8fafc',
      stroke: '#cbd5e1',
      opacity: 0.92,
      order: 1,
      locked: false,
    },
    {
      id: 'rect-1',
      type: 'rectangle',
      x: 20,
      y: 40,
      width: 180,
      height: 110,
      fill: '#dbeafe',
      stroke: '#2563eb',
      strokeWidth: 2,
      opacity: 0.95,
      strokeStyle: 'dashed',
      sharpCorners: true,
      text: 'API Gateway',
      textColor: '#0f172a',
      fontFamily: 'Geist, sans-serif',
      fontSize: 16,
      textAlign: 'center',
      verticalAlign: 'middle',
      frameId: 'frame-1',
      groupId: 'grp-core',
      rotation: 12,
      locked: false,
    },
    {
      id: 'ellipse-1',
      type: 'ellipse',
      x: 260,
      y: 40,
      width: 160,
      height: 100,
      fill: '#dcfce7',
      stroke: '#059669',
      strokeWidth: 3,
      opacity: 1,
      strokeStyle: 'dotted',
      text: 'Auth',
      textColor: '#064e3b',
      fontFamily: 'Inter, sans-serif',
      fontSize: 15,
      textAlign: 'left',
      verticalAlign: 'top',
      frameId: 'frame-1',
      groupId: 'grp-core',
      rotation: -5,
    },
    {
      id: 'diamond-1',
      type: 'diamond',
      x: 460,
      y: 45,
      width: 140,
      height: 110,
      fill: '#fef3c7',
      stroke: '#d97706',
      strokeWidth: 2,
      opacity: 0.9,
      strokeStyle: 'solid',
      sharpCorners: false,
      text: 'Allowed?',
      textColor: '#78350f',
      fontSize: 14,
      textAlign: 'right',
      verticalAlign: 'bottom',
    },
    {
      id: 'pen-1',
      type: 'pen',
      points: [10, 200, 35, 215, 70, 205, 110, 225],
      stroke: '#e11d48',
      strokeWidth: 4,
      opacity: 0.85,
      frameId: 'frame-1',
    },
    {
      id: 'sticky-1',
      type: 'sticky',
      x: 20,
      y: 250,
      width: 220,
      height: 150,
      fill: '#fef08a',
      opacity: 1,
      text: 'Remember RBAC checks',
      textColor: '#1e293b',
      fontFamily: 'Inter, sans-serif',
      fontSize: 16,
      textAlign: 'left',
      verticalAlign: 'top',
      rotation: 2,
      frameId: 'frame-1',
    },
    {
      id: 'text-1',
      type: 'text',
      x: 280,
      y: 260,
      text: 'Real-time CRDT Engine',
      fill: '#0f172a',
      opacity: 0.98,
      textColor: '#0f172a',
      fontSize: 24,
      fontFamily: 'Geist, sans-serif',
      textAlign: 'center',
      verticalAlign: 'middle',
      rotation: 0,
    },
    {
      id: 'conn-1',
      type: 'connector',
      points: [200, 95, 230, 80, 260, 90],
      stroke: '#334155',
      strokeWidth: 2,
      opacity: 0.9,
      routing: 'curve',
      lineStyle: 'dashed',
      arrowHead: 'both',
      startBindingId: 'rect-1',
      endBindingId: 'ellipse-1',
      startBindingPoint: 'right',
      endBindingPoint: 'left',
      startAnchor: { x: 1, y: 0.5 },
      endAnchor: { x: 0, y: 0.5 },
      label: 'JWT verify',
      textColor: '#0f172a',
      fontFamily: 'Inter, sans-serif',
      fontSize: 13,
    },
    {
      id: 'img-1',
      type: 'image',
      x: 700,
      y: 20,
      width: 320,
      height: 200,
      src: '/board-files/org_1/abcd1234',
      fileId: 'abcd1234',
      name: 'diagram.png',
      opacity: 0.95,
      rotation: 3,
      locked: true,
    },
    {
      id: 'art-1',
      type: 'article',
      x: 700,
      y: 250,
      width: 300,
      height: 170,
      articleId: 'article-spec-1',
      title: 'Multiplayer RFC',
      excerpt: 'Yjs CRDT + Bun native WS',
    },
    {
      id: 'bmk-1',
      type: 'bookmark',
      x: 1050,
      y: 20,
      width: 320,
      height: 140,
      url: 'https://yjs.dev',
      title: 'Yjs Docs',
      description: 'Shared Editing CRDT',
      siteName: 'yjs.dev',
      faviconUrl: 'https://yjs.dev/favicon.ico',
      imageUrl: 'https://yjs.dev/og.png',
      loading: false,
    },
    {
      id: 'vid-1',
      type: 'video',
      x: 1050,
      y: 190,
      width: 320,
      height: 200,
      src: 'https://cdn.example.com/demo.mp4',
      fileId: 'vidfile01',
      assetId: 'asset-vid-1',
      posterUrl: 'https://cdn.example.com/demo.jpg',
      name: 'Walkthrough.mp4',
      opacity: 1,
    },
    {
      id: 'ref-1',
      type: 'boardRef',
      x: 1050,
      y: 420,
      width: 280,
      height: 150,
      targetBoardId: 'board-sub-42',
      title: 'Sub-Architecture',
      excerpt: 'Detailed service map',
      shapeCount: 27,
    },
    {
      id: 'pdf-1',
      type: 'pdfPage',
      x: 700,
      y: 450,
      width: 280,
      height: 360,
      fileName: 'whitepaper.pdf',
      pageNumber: 2,
      totalPages: 12,
      excerptText: 'CRDT strong eventual consistency proof',
      src: '/board-files/org_1/pdfpage02',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    },
  ];
}

function connectStores(storeA: BoardCollaborationStore, storeB: BoardCollaborationStore) {
  const unsubA = storeA.onLocalUpdate((update) => {
    storeB.applyRemoteUpdate(update);
  });
  const unsubB = storeB.onLocalUpdate((update) => {
    storeA.applyRemoteUpdate(update);
  });
  return () => {
    unsubA();
    unsubB();
  };
}

function syncByStateVector(storeA: BoardCollaborationStore, storeB: BoardCollaborationStore) {
  const svA = storeA.encodeStateVector();
  const svB = storeB.encodeStateVector();
  const deltaForA = storeB.encodeStateAsUpdate(svA);
  const deltaForB = storeA.encodeStateAsUpdate(svB);
  storeA.applyRemoteUpdate(deltaForA);
  storeB.applyRemoteUpdate(deltaForB);
}

describe('boardYjsCodec: 12 BoardShape union variants (14 types) lossless round-trip', () => {
  test('round-trips every BoardShape variant and all metadata fields losslessly', () => {
    const shapes = createAllVariantShapes();
    const snapshot: BoardSnapshot = {
      version: 1,
      boardId: 'board-roundtrip',
      workspaceId: 'org_acme',
      projectId: 'proj_collab',
      name: 'Multiplayer Spec Board',
      savedAt: '2026-12-01T12:00:00.000Z',
      language: 'zh',
      shapes,
      viewport: { scale: 1.25, position: { x: 140, y: -60 } },
    };

    const doc = new Y.Doc();
    hydrateYDocFromSnapshot(doc, snapshot);

    const exported = exportSnapshotFromYDoc(doc, {
      savedAt: snapshot.savedAt,
      viewport: snapshot.viewport,
    });

    expect(exported).toEqual(snapshot);
    // Internal `_z` sort key must never leak onto projected BoardShape objects.
    for (const shape of exported.shapes) {
      expect(SORT_KEY_FIELD in (shape as Record<string, unknown>)).toBe(false);
    }

    doc.destroy();
  });

  test('stripPdfDataUrl codec option omits inline pdfPage dataUrl while preserving board_files src', () => {
    const doc = new Y.Doc();
    const pdfShape = createAllVariantShapes().find((s) => s.type === 'pdfPage')!;
    const snapshot: BoardSnapshot = {
      version: 1,
      boardId: 'board-pdf',
      name: 'PDF Board',
      savedAt: '2026-12-01T12:00:00.000Z',
      language: 'en',
      shapes: [pdfShape],
      viewport: { scale: 1, position: { x: 0, y: 0 } },
    };

    hydrateYDocFromSnapshot(doc, snapshot, { stripPdfDataUrl: true });
    const exported = exportSnapshotFromYDoc(doc);
    const out = exported.shapes[0];
    expect(out.type).toBe('pdfPage');
    if (out.type === 'pdfPage') {
      expect(out.src).toBe('/board-files/org_1/pdfpage02');
      expect(out.dataUrl).toBeUndefined();
    }
    doc.destroy();
  });
});

describe('BoardCollaborationStore: concurrent multi-client CRDT merge (AC-01)', () => {
  test('concurrently adding shapes and editing different attributes on the same shape merge losslessly', () => {
    const initialRect: BoardShape = {
      id: 'rect-shared',
      type: 'rectangle',
      x: 100,
      y: 100,
      width: 200,
      height: 120,
      fill: '#ffffff',
      stroke: '#0f172a',
      strokeWidth: 2,
      opacity: 1,
      text: 'Initial',
    };

    const storeA = new BoardCollaborationStore({
      initialShapes: [initialRect],
      initialMeta: { boardId: 'b1', name: 'Shared Board', language: 'en' },
    });
    const storeB = new BoardCollaborationStore();
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());

    // Simulate concurrent offline edits before exchange:
    // User A moves `rect-shared` (x, y) AND adds `sticky-a`.
    storeA.commitShapes([
      { ...initialRect, x: 340, y: 260 },
      {
        id: 'sticky-a',
        type: 'sticky',
        x: 500,
        y: 100,
        width: 180,
        height: 140,
        fill: '#fef08a',
        text: 'From A',
      },
    ]);

    // User B concurrently changes `rect-shared` text & fill AND adds `ellipse-b`.
    storeB.commitShapes([
      { ...initialRect, text: 'Edited by B', fill: '#bbf7d0' },
      {
        id: 'ellipse-b',
        type: 'ellipse',
        x: 50,
        y: 350,
        width: 150,
        height: 90,
        fill: '#e0e7ff',
        stroke: '#4338ca',
        strokeWidth: 2,
        opacity: 1,
        text: 'From B',
      },
    ]);

    // Exchange state deltas
    syncByStateVector(storeA, storeB);

    const snapA = storeA.exportSnapshot({ savedAt: '2026-12-01T00:00:00.000Z' });
    const snapB = storeB.exportSnapshot({ savedAt: '2026-12-01T00:00:00.000Z' });

    // Both clients converge identically
    expect(snapA).toEqual(snapB);
    expect(snapA.shapes).toHaveLength(3);

    const mergedRect = snapA.shapes.find((s) => s.id === 'rect-shared');
    expect(mergedRect).toBeDefined();
    if (mergedRect && mergedRect.type === 'rectangle') {
      // A's coordinates + B's text and fill BOTH preserved!
      expect(mergedRect.x).toBe(340);
      expect(mergedRect.y).toBe(260);
      expect(mergedRect.text).toBe('Edited by B');
      expect(mergedRect.fill).toBe('#bbf7d0');
    }

    expect(snapA.shapes.some((s) => s.id === 'sticky-a')).toBe(true);
    expect(snapA.shapes.some((s) => s.id === 'ellipse-b')).toBe(true);

    storeA.destroy();
    storeB.destroy();
  });
});

describe('BoardCollaborationStore: personal-scoped UndoManager (AC-04)', () => {
  test('A undoing only rolls back A edits while preserving B edits on both shared and separate shapes', () => {
    const storeA = new BoardCollaborationStore({
      initialMeta: { boardId: 'b-undo', name: 'Undo Test', language: 'en' },
    });
    const storeB = new BoardCollaborationStore();
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());
    const disconnect = connectStores(storeA, storeB);

    // Step 1 (A): A adds rect-1
    storeA.upsertShape({
      id: 'rect-1',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 120,
      height: 80,
      fill: '#ffffff',
      stroke: '#000000',
      strokeWidth: 2,
      opacity: 1,
      text: 'v1',
    });

    // Step 2 (B): B adds sticky-b
    storeB.upsertShape({
      id: 'sticky-b',
      type: 'sticky',
      x: 300,
      y: 20,
      width: 160,
      height: 120,
      fill: '#fef08a',
      text: 'B note',
    });

    // Step 3 (A): A moves rect-1
    storeA.updateShape('rect-1', { x: 200, y: 220 });

    // Step 4 (B): B edits rect-1's fill and text
    storeB.updateShape('rect-1', { fill: '#fecdd3', text: 'B updated text' });

    // Verify B's actions did not enter A's undo stack, and A's did not enter B's.
    expect(storeA.canUndo()).toBe(true);
    expect(storeB.canUndo()).toBe(true);

    // A presses Cmd+Z once -> should ONLY undo Step 3 (A's move of rect-1)
    expect(storeA.undo()).toBe(true);

    const rectAfterAFirstUndo = storeA.getShapeById('rect-1');
    expect(rectAfterAFirstUndo?.type).toBe('rectangle');
    if (rectAfterAFirstUndo?.type === 'rectangle') {
      expect(rectAfterAFirstUndo.x).toBe(10);
      expect(rectAfterAFirstUndo.y).toBe(20);
      // B's fill and text edits MUST survive untouched!
      expect(rectAfterAFirstUndo.fill).toBe('#fecdd3');
      expect(rectAfterAFirstUndo.text).toBe('B updated text');
    }
    // B's sticky note MUST survive untouched!
    expect(storeA.getShapeById('sticky-b')).toBeDefined();
    // Both stores remain converged!
    expect(storeA.getShapes()).toEqual(storeB.getShapes());

    // A presses Cmd+Z a second time -> removes rect-1 (Step 1), B's sticky-b STILL untouched!
    expect(storeA.undo()).toBe(true);
    expect(storeA.getShapeById('rect-1')).toBeUndefined();
    expect(storeA.getShapeById('sticky-b')).toBeDefined();
    expect(storeB.getShapeById('sticky-b')).toBeDefined();
    expect(storeA.canUndo()).toBe(false);

    // A presses Redo -> restores rect-1
    expect(storeA.redo()).toBe(true);
    expect(storeA.getShapeById('rect-1')).toBeDefined();
    expect(storeB.getShapeById('rect-1')).toBeDefined();

    disconnect();
    storeA.destroy();
    storeB.destroy();
  });

  test('non-tracked system updates (hydration, async unfurl, image URL migration) never pollute UndoManager', () => {
    const store = new BoardCollaborationStore({
      initialShapes: [
        {
          id: 'img-1',
          type: 'image',
          x: 0,
          y: 0,
          width: 200,
          height: 150,
          src: 'data:image/png;base64,AAA',
          name: 'photo.png',
          opacity: 1,
        },
      ],
    });

    // Hydration never creates an undo step.
    expect(store.canUndo()).toBe(false);

    // User adds a bookmark (tracked local step 1).
    store.upsertShape({
      id: 'bm-1',
      type: 'bookmark',
      x: 300,
      y: 0,
      width: 320,
      height: 136,
      url: 'https://example.com',
      title: 'example.com',
      description: 'Loading...',
      loading: true,
    });
    expect(store.canUndo()).toBe(true);

    // Async bookmark unfurl fills metadata without polluting undo stack.
    store.replaceShapesWithoutHistory(
      store.getCommittedShapes().map((s) =>
        s.id === 'bm-1' && s.type === 'bookmark'
          ? { ...s, title: 'Example Domain', description: 'Loaded', loading: false }
          : s,
      ),
    );

    // Background image URL migration rewrites data URL without polluting undo stack.
    const migrated = store.rewriteShapesWithoutHistory((shapes) =>
      shapes.map((s) =>
        s.id === 'img-1' && s.type === 'image'
          ? { ...s, src: '/board-files/u1/deadbeef', fileId: 'deadbeef' }
          : s,
      ),
    );
    expect(migrated).toBe(true);

    // Single undo should remove bm-1 (the ONLY user action), while keeping migrated img-1 URL!
    expect(store.undo()).toBe(true);
    expect(store.getShapeById('bm-1')).toBeUndefined();
    const img = store.getShapeById('img-1');
    expect(img?.type).toBe('image');
    if (img?.type === 'image') {
      expect(img.src).toBe('/board-files/u1/deadbeef');
      expect(img.fileId).toBe('deadbeef');
    }
    expect(store.canUndo()).toBe(false);

    store.destroy();
  });
});

describe('BoardCollaborationStore: atomic compound transactions & single-step undo', () => {
  test('moving a frame with children executes in a single Yjs transaction and undoes atomically', () => {
    const store = new BoardCollaborationStore({
      initialShapes: [
        {
          id: 'frame-1',
          type: 'frame',
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          title: 'Sprint',
          fill: '#f8fafc',
          stroke: '#cbd5e1',
        },
        {
          id: 'child-1',
          type: 'sticky',
          x: 40,
          y: 60,
          width: 120,
          height: 100,
          fill: '#fef08a',
          text: 'Task 1',
          frameId: 'frame-1',
        },
        {
          id: 'child-locked',
          type: 'rectangle',
          x: 200,
          y: 60,
          width: 100,
          height: 80,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 2,
          opacity: 1,
          frameId: 'frame-1',
          locked: true,
        },
        {
          id: 'conn-1',
          type: 'connector',
          points: [160, 110, 200, 100],
          stroke: '#0f172a',
          strokeWidth: 2,
          startBindingId: 'child-1',
          endBindingId: 'child-locked',
        },
      ],
    });

    const updates: Uint8Array[] = [];
    store.onLocalUpdate((u) => updates.push(u));

    // Move frame by (+100, +50): must emit EXACTLY ONE atomic Yjs update!
    expect(store.moveShapes(['frame-1'], 100, 50)).toBe(true);
    expect(updates).toHaveLength(1);

    const frame = store.getShapeById('frame-1');
    const child = store.getShapeById('child-1');
    const lockedChild = store.getShapeById('child-locked');
    expect(frame && 'x' in frame ? [frame.x, frame.y] : null).toEqual([100, 50]);
    expect(child && 'x' in child ? [child.x, child.y] : null).toEqual([140, 110]);
    // Locked child stays anchored
    expect(lockedChild && 'x' in lockedChild ? [lockedChild.x, lockedChild.y] : null).toEqual([200, 60]);

    // One single undo restores both frame and unlocked child!
    expect(store.undo()).toBe(true);
    const frameReverted = store.getShapeById('frame-1');
    const childReverted = store.getShapeById('child-1');
    expect(frameReverted && 'x' in frameReverted ? [frameReverted.x, frameReverted.y] : null).toEqual([0, 0]);
    expect(childReverted && 'x' in childReverted ? [childReverted.x, childReverted.y] : null).toEqual([40, 60]);

    store.destroy();
  });

  test('deleting a bound shape atomically unbinds surviving connectors and undoes cleanly', () => {
    const store = new BoardCollaborationStore({
      initialShapes: [
        {
          id: 'n1',
          type: 'rectangle',
          x: 0,
          y: 0,
          width: 100,
          height: 60,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 2,
          opacity: 1,
        },
        {
          id: 'n2',
          type: 'rectangle',
          x: 240,
          y: 0,
          width: 100,
          height: 60,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 2,
          opacity: 1,
        },
        {
          id: 'c1',
          type: 'connector',
          points: [100, 30, 240, 30],
          stroke: '#000',
          strokeWidth: 2,
          startBindingId: 'n1',
          startBindingPoint: 'right',
          startAnchor: { x: 1, y: 0.5 },
          endBindingId: 'n2',
          endBindingPoint: 'left',
          endAnchor: { x: 0, y: 0.5 },
        },
      ],
    });

    const updates: Uint8Array[] = [];
    store.onLocalUpdate((u) => updates.push(u));

    expect(store.deleteShapes(['n1'])).toBe(true);
    expect(updates).toHaveLength(1);
    expect(store.getShapeById('n1')).toBeUndefined();

    const c1 = store.getShapeById('c1') as ConnectorShape;
    expect(c1.startBindingId).toBeUndefined();
    expect(c1.startBindingPoint).toBeUndefined();
    expect(c1.startAnchor).toBeUndefined();
    expect(c1.endBindingId).toBe('n2');

    // Single undo restores both n1 and c1's start binding!
    expect(store.undo()).toBe(true);
    expect(store.getShapeById('n1')).toBeDefined();
    const c1Restored = store.getShapeById('c1') as ConnectorShape;
    expect(c1Restored.startBindingId).toBe('n1');
    expect(c1Restored.startAnchor).toEqual({ x: 1, y: 0.5 });

    store.destroy();
  });

  test('groupShapes and ungroupShapes execute atomically in single transactions', () => {
    const store = new BoardCollaborationStore({
      initialShapes: [
        {
          id: 's1',
          type: 'rectangle',
          x: 0,
          y: 0,
          width: 80,
          height: 80,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 2,
          opacity: 1,
        },
        {
          id: 's2',
          type: 'ellipse',
          x: 120,
          y: 0,
          width: 80,
          height: 80,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 2,
          opacity: 1,
        },
      ],
    });

    const updates: Uint8Array[] = [];
    store.onLocalUpdate((u) => updates.push(u));

    const gid = store.groupShapes(['s1', 's2'], 'grp-1');
    expect(gid).toBe('grp-1');
    expect(updates).toHaveLength(1);
    expect(store.getShapeById('s1')?.groupId).toBe('grp-1');
    expect(store.getShapeById('s2')?.groupId).toBe('grp-1');

    expect(store.ungroupShapes(['s1'])).toBe(true);
    expect(updates).toHaveLength(2);
    expect(store.getShapeById('s1')?.groupId).toBeUndefined();
    expect(store.getShapeById('s2')?.groupId).toBeUndefined();

    // Undo ungroup -> both grouped again
    expect(store.undo()).toBe(true);
    expect(store.getShapeById('s1')?.groupId).toBe('grp-1');
    expect(store.getShapeById('s2')?.groupId).toBe('grp-1');

    store.destroy();
  });

  test('store.transact batches multiple mutations into a single atomic Yjs update and single undo step', () => {
    const store = new BoardCollaborationStore();
    const updates: Uint8Array[] = [];
    store.onLocalUpdate((u) => updates.push(u));

    store.transact(
      () => {
        store.upsertShape({
          id: 't1',
          type: 'text',
          x: 10,
          y: 20,
          text: 'Hello',
          fill: '#0f172a',
          fontSize: 18,
        });
        store.upsertShape({
          id: 't2',
          type: 'text',
          x: 100,
          y: 20,
          text: 'World',
          fill: '#0f172a',
          fontSize: 18,
        });
        store.updateShape('t1', { text: 'Hello CRDT' });
      },
      { origin: LOCAL_ORIGIN },
    );

    expect(updates).toHaveLength(1);
    expect(store.getShapes()).toHaveLength(2);
    expect(store.undo()).toBe(true);
    expect(store.getShapes()).toHaveLength(0);

    store.destroy();
  });
});

describe('BoardCollaborationStore: ephemeral drag preview, throttling & live connector follow', () => {
  test('high-frequency drag previews do not touch Y.Doc, throttle Awareness, live-recompute remote connectors, and undo in 1 step', async () => {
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

    const storeA = new BoardCollaborationStore({
      initialShapes,
      awarenessThrottleMs: 35,
    });
    const storeB = new BoardCollaborationStore({ awarenessThrottleMs: 35 });
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());

    const localUpdates: Uint8Array[] = [];
    storeA.onLocalUpdate((u) => {
      localUpdates.push(u);
      storeB.applyRemoteUpdate(u);
    });

    const ephemeralEmits: LocalEphemeralState[] = [];
    storeA.onLocalEphemeralChange((ephemeral) => {
      ephemeralEmits.push(ephemeral);
      // Forward A's awareness frame to B
      storeB.applyRemoteAwarenessUpdate(storeA.encodeAwarenessUpdate());
    });

    // Simulate 15 rapid 60fps pointermove preview frames
    for (let step = 1; step <= 15; step += 1) {
      storeA.previewShapes(
        initialShapes.map((s) =>
          s.id === 'box-a' && s.type === 'rectangle' ? { ...s, x: step * 10, y: step * 5 } : s,
        ),
      );
    }

    // Immediate local 60fps rendered preview reflects step 15, while canonical Y.Doc stays untouched!
    const localPreviewBox = storeA.getRenderedShapeById('box-a');
    expect(localPreviewBox && 'x' in localPreviewBox ? [localPreviewBox.x, localPreviewBox.y] : null).toEqual([150, 75]);
    const canonicalBoxA = storeA.getShapeById('box-a');
    expect(canonicalBoxA && 'x' in canonicalBoxA ? [canonicalBoxA.x, canonicalBoxA.y] : null).toEqual([0, 0]);
    // ZERO Y.Doc transactions or undo steps during preview!
    expect(localUpdates).toHaveLength(0);
    expect(storeA.canUndo()).toBe(false);
    // Throttled: only leading emit fired immediately, NOT all 15!
    expect(ephemeralEmits.length).toBe(1);

    // Wait for trailing throttle flush (~45ms)
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ephemeralEmits.length).toBe(2);
    expect(ephemeralEmits[1].dragging?.['box-a']).toMatchObject({ x: 150, y: 75 });

    // On remote Store B, box-a renders at ephemeral (150, 75) and connector dynamically follows,
    // while canonical storeB.getShapes() remains untouched at (0, 0) so B cannot accidentally commit A's drag!
    const remoteBoxA = storeB.getRenderedShapeById('box-a');
    expect(remoteBoxA && 'x' in remoteBoxA ? [remoteBoxA.x, remoteBoxA.y] : null).toEqual([150, 75]);
    const remoteCanonicalBoxA = storeB.getShapeById('box-a');
    expect(remoteCanonicalBoxA && 'x' in remoteCanonicalBoxA ? [remoteCanonicalBoxA.x, remoteCanonicalBoxA.y] : null).toEqual([0, 0]);
    const remoteConnector = storeB.getRenderedShapeById('edge-ab') as ConnectorShape;
    const computedPoints = getConnectorPointsForShapes(remoteConnector, storeB.getRenderedShapes());
    // box-a right midpoint is now (150 + 100, 75 + 30) = (250, 105); box-b left midpoint is (300, 30)
    expect(computedPoints).toEqual([250, 105, 300, 30]);

    // Pointerup (dragend): single commit writes final position (150, 75) into Y.Doc
    storeA.commitShapes(
      initialShapes.map((s) =>
        s.id === 'box-a' && s.type === 'rectangle' ? { ...s, x: 150, y: 75 } : s,
      ),
    );
    expect(localUpdates).toHaveLength(1);
    expect(ephemeralEmits[ephemeralEmits.length - 1].dragging).toBeNull();

    // One single Cmd+Z reverts the ENTIRE drag back to (0, 0) ("一拖一撤")!
    expect(storeA.undo()).toBe(true);
    const revertedA = storeA.getShapeById('box-a');
    expect(revertedA && 'x' in revertedA ? [revertedA.x, revertedA.y] : null).toEqual([0, 0]);
    expect(storeA.canUndo()).toBe(false);

    storeA.destroy();
    storeB.destroy();
  });
});

describe('BoardCollaborationStore: offline disconnect/reconnect convergence (AC-06)', () => {
  test('divergent multi-step offline edits converge 100% after state vector exchange and export unsynced JSON', () => {
    const storeA = new BoardCollaborationStore({
      initialShapes: createAllVariantShapes(),
      initialMeta: { boardId: 'board-offline', name: 'Offline Test', language: 'en' },
    });
    const storeB = new BoardCollaborationStore();
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());
    storeA.markSynced();
    storeB.markSynced();

    expect(storeA.hasUnsyncedLocalChanges()).toBe(false);

    // Offline Phase: Store A performs multiple mutations
    storeA.moveShapes(['frame-1'], 50, 30);
    storeA.updateShape('sticky-1', { text: 'Updated offline by A' });
    storeA.upsertShape({
      id: 'offline-a-1',
      type: 'text',
      x: 800,
      y: 800,
      text: 'Created offline by A',
      fill: '#0f172a',
      fontSize: 18,
    });
    storeA.bringToFront('diamond-1');

    // Verify AC-06 unsynced backup tracking & JSON export before reconnect
    expect(storeA.hasUnsyncedLocalChanges()).toBe(true);
    expect(storeA.getUnsyncedUpdate().byteLength).toBeGreaterThan(0);
    const backupJson = storeA.exportSnapshotJson({ viewport: { scale: 1.1, position: { x: 10, y: 20 } } });
    const parsedBackup = JSON.parse(backupJson) as BoardSnapshot;
    expect(parsedBackup.version).toBe(1);
    expect(parsedBackup.boardId).toBe('board-offline');
    expect(parsedBackup.shapes.some((s) => s.id === 'offline-a-1')).toBe(true);

    // Offline Phase: Store B independently performs multiple mutations
    storeB.updateShape('sticky-1', { fill: '#fbcfe8' });
    storeB.deleteShapes(['bmk-1']);
    storeB.upsertShape({
      id: 'offline-b-1',
      type: 'rectangle',
      x: -200,
      y: 120,
      width: 160,
      height: 100,
      fill: '#e0f2fe',
      stroke: '#0284c7',
      strokeWidth: 2,
      opacity: 1,
      text: 'Created offline by B',
    });
    storeB.updateShape('art-1', { title: 'Updated RFC v2' });

    // Reconnect: exchange state vectors and incremental updates
    syncByStateVector(storeA, storeB);
    storeA.markSynced();
    storeB.markSynced();

    const snapA = storeA.exportSnapshot({ savedAt: '2026-12-01T10:00:00.000Z' });
    const snapB = storeB.exportSnapshot({ savedAt: '2026-12-01T10:00:00.000Z' });

    expect(snapA).toEqual(snapB);
    expect(storeA.hasUnsyncedLocalChanges()).toBe(false);

    // Verify both sides' edits survived
    const sticky = snapA.shapes.find((s) => s.id === 'sticky-1');
    expect(sticky?.type).toBe('sticky');
    if (sticky?.type === 'sticky') {
      expect(sticky.text).toBe('Updated offline by A');
      expect(sticky.fill).toBe('#fbcfe8');
    }
    expect(snapA.shapes.some((s) => s.id === 'offline-a-1')).toBe(true);
    expect(snapA.shapes.some((s) => s.id === 'offline-b-1')).toBe(true);
    expect(snapA.shapes.some((s) => s.id === 'bmk-1')).toBe(false);
    const art = snapA.shapes.find((s) => s.id === 'art-1');
    expect(art?.type === 'article' ? art.title : null).toBe('Updated RFC v2');

    storeA.destroy();
    storeB.destroy();
  });
});

describe('BoardCollaborationStore: fractional Z-Order & frame stacking', () => {
  test('bringToFront / sendToBack / bringForward / sendBackward mutate minimal _z keys and preserve frame-behind-all invariant', () => {
    const mkRect = (id: string): BoardShape => ({
      id,
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 100,
      height: 80,
      fill: '#fff',
      stroke: '#000',
      strokeWidth: 2,
      opacity: 1,
    });
    const mkFrame = (id: string): BoardShape => ({
      id,
      type: 'frame',
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      title: id,
      fill: '#f8fafc',
      stroke: '#cbd5e1',
    });

    const store = new BoardCollaborationStore({
      initialShapes: [mkFrame('f1'), mkFrame('f2'), mkRect('a'), mkRect('b'), mkRect('c'), mkRect('d')],
    });

    const getKey = (id: string) => store.yShapes.get(id)?.get(SORT_KEY_FIELD);
    const initialKeys = { b: getKey('b'), c: getKey('c'), d: getKey('d') };

    // Bring 'a' to front -> ONLY 'a' should change `_z`!
    expect(store.bringToFront('a')).toBe(true);
    expect(store.getShapes().map((s) => s.id)).toEqual(['f1', 'f2', 'b', 'c', 'd', 'a']);
    expect(getKey('b')).toBe(initialKeys.b);
    expect(getKey('c')).toBe(initialKeys.c);
    expect(getKey('d')).toBe(initialKeys.d);

    // Send 'd' to back (among non-frames, still after frames!)
    expect(store.sendToBack('d')).toBe(true);
    expect(store.getShapes().map((s) => s.id)).toEqual(['f1', 'f2', 'd', 'b', 'c', 'a']);

    // Bring 'd' forward by one layer
    expect(store.bringForward('d')).toBe(true);
    expect(store.getShapes().map((s) => s.id)).toEqual(['f1', 'f2', 'b', 'd', 'c', 'a']);

    // Send 'c' backward by one layer
    expect(store.sendBackward('c')).toBe(true);
    expect(store.getShapes().map((s) => s.id)).toEqual(['f1', 'f2', 'b', 'c', 'd', 'a']);

    // Frame reordering stays strictly within the frame layer (before all non-frames)
    expect(store.bringToFront('f1')).toBe(true);
    expect(store.getShapes().map((s) => s.id)).toEqual(['f2', 'f1', 'b', 'c', 'd', 'a']);

    // Heals duplicate sortKey collisions cleanly without throwing
    const assignments = computeMinimalSortKeyAssignments(
      [
        { id: 'x', sortKey: 'a1' },
        { id: 'y', sortKey: 'a1' },
      ],
      ['x', 'z', 'y'],
    );
    expect(assignments.has('z')).toBe(true);

    store.destroy();
  });
});

describe('BoardCollaborationStore: readOnly / seat degradation hard protection', () => {
  test('blocks all local writes in Viewer / Commenter / readonly_overflow modes while still accepting remote updates', () => {
    const storeA = new BoardCollaborationStore({
      initialShapes: [
        {
          id: 'r1',
          type: 'rectangle',
          x: 0,
          y: 0,
          width: 100,
          height: 80,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 2,
          opacity: 1,
          text: 'Initial',
        },
        {
          id: 'r2',
          type: 'rectangle',
          x: 200,
          y: 0,
          width: 100,
          height: 80,
          fill: '#fff',
          stroke: '#000',
          strokeWidth: 2,
          opacity: 1,
        },
      ],
      role: 'editor',
      effectiveMode: 'edit',
    });

    const storeB = new BoardCollaborationStore({
      role: 'editor',
      effectiveMode: 'readonly_overflow',
    });
    storeB.applyRemoteUpdate(storeA.encodeStateAsUpdate());

    expect(storeB.isReadOnly()).toBe(true);

    const emittedFromB: Uint8Array[] = [];
    storeB.onLocalUpdate((u) => emittedFromB.push(u));

    // All local write methods must be rejected silently with zero Y.Doc mutations
    expect(storeB.commitShapes([])).toBe(false);
    expect(storeB.upsertShape({
      id: 'evil',
      type: 'text',
      x: 0,
      y: 0,
      text: 'Injected',
      fill: '#000',
      fontSize: 16,
    })).toBe(false);
    expect(storeB.updateShape('r1', { x: 999 })).toBe(false);
    expect(storeB.deleteShapes(['r1'])).toBe(false);
    expect(storeB.moveShapes(['r1'], 50, 50)).toBe(false);
    expect(storeB.groupShapes(['r1', 'r2'])).toBeNull();
    expect(storeB.ungroupShapes(['r1'])).toBe(false);
    expect(storeB.bringToFront('r1')).toBe(false);
    expect(storeB.previewShapes([])).toBe(false);
    expect(storeB.replaceShapesWithoutHistory([])).toBe(false);
    expect(storeB.rewriteShapesWithoutHistory(() => [])).toBe(false);
    expect(storeB.setMeta({ name: 'Hacked' })).toBe(false);
    expect(storeB.undo()).toBe(false);
    expect(storeB.redo()).toBe(false);

    expect(emittedFromB).toHaveLength(0);
    expect(storeB.getShapes()).toHaveLength(2);

    // Remote updates from Store A MUST still apply smoothly to read-only Store B!
    storeA.onLocalUpdate((u) => storeB.applyRemoteUpdate(u));
    storeA.updateShape('r1', { text: 'Live from editor A', x: 120 });

    const r1OnB = storeB.getShapeById('r1');
    expect(r1OnB?.type === 'rectangle' ? [r1OnB.text, r1OnB.x] : null).toEqual(['Live from editor A', 120]);

    // Exporting local snapshot still works in read-only mode
    expect(storeB.exportSnapshot().shapes).toHaveLength(2);

    // Claiming an edit seat restores write capability cleanly
    storeB.setPermissionState({ role: 'editor', effectiveMode: 'edit' });
    expect(storeB.isReadOnly()).toBe(false);
    expect(storeB.updateShape('r1', { text: 'Now editable by B' })).toBe(true);
    expect(emittedFromB).toHaveLength(1);

    storeA.destroy();
    storeB.destroy();
  });

  test('attaching and detaching a provider toggles remoteSyncActive cleanly', () => {
    const store = new BoardCollaborationStore();
    expect(store.isRemoteSyncActive()).toBe(false);

    let connected = 0;
    let disconnected = 0;
    const detach = store.attachProvider({
      connect: () => {
        connected += 1;
      },
      disconnect: () => {
        disconnected += 1;
      },
    });

    expect(connected).toBe(1);
    expect(store.isRemoteSyncActive()).toBe(true);

    detach();
    expect(disconnected).toBe(1);
    expect(store.isRemoteSyncActive()).toBe(false);

    store.destroy();
  });
});
