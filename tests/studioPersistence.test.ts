import { expect, test } from 'bun:test';
import * as Y from 'yjs';
import {
  applyBoardSnapshotToYDoc,
  exportBoardSnapshotFromYDoc,
  hydrateBoardYDocFromSnapshot,
} from '../server/collaboration/yjsPersistence';
import { validateAndNormalizeDraftShapes } from '../server/routes/mcp/draftShapes';
import { exportSnapshotFromYDoc, hydrateYDocFromSnapshot } from '../src/features/collaboration/boardYjsCodec';
import { addPage, deck, orderPages } from '../src/features/board/studio/pages';
import { makeMap } from '../src/features/board/studio/topics';
import type { BoardSnapshot, BoardShape } from '../src/types';

function fixture(): BoardSnapshot {
  const map = makeMap([], { text: 'launch', items: [{ text: 'plan', sourceId: 'note' }] });
  const a = addPage(map.shapes, [{ text: 'launch', sourceId: map.id }], 0);
  const b = addPage(a.shapes, [{ text: 'private' }], 1);
  const c = addPage(b.shapes, [{ text: 'cover' }], 2);
  return {
    version: 1,
    boardId: 'v2',
    language: 'zh',
    name: 'Test',
    savedAt: '2026-12-15T00:00:00Z',
    viewport: { scale: 1, position: { x: 0, y: 0 } },
    shapes: orderPages(c.shapes, [c.id, a.id]),
  };
}
const metadata = (shapes: BoardShape[]) =>
  shapes.map(({ id, topicRoot, topicParent, topicIndex, sourceId, pageRank, pageSlot }) => ({
    id,
    topicRoot,
    topicParent,
    topicIndex,
    sourceId,
    pageRank,
    pageSlot,
  }));
test('public snapshot preserves custom order and keeps removed slides out of playback', () => {
  const doc = new Y.Doc(),
    snapshot = fixture();
  hydrateYDocFromSnapshot(doc, snapshot);
  const cloud = exportBoardSnapshotFromYDoc(doc, { boardId: snapshot.boardId });
  expect(deck(cloud.shapes as BoardShape[]).map((s) => s.title)).toEqual(['cover', 'launch']);
  expect(metadata(cloud.shapes as BoardShape[])).toEqual(metadata(snapshot.shapes));
  doc.destroy();
});
test('restoring or merging a server snapshot retains all six Studio fields, including zero', () => {
  const snapshot = fixture();
  for (const mode of ['hydrate', 'writeback']) {
    const doc = new Y.Doc();
    if (mode === 'hydrate') hydrateBoardYDocFromSnapshot(doc, snapshot, snapshot);
    else {
      hydrateYDocFromSnapshot(doc, snapshot);
      applyBoardSnapshotToYDoc(doc, { ...snapshot, name: 'edited' }, snapshot);
    }
    expect(metadata(exportSnapshotFromYDoc(doc).shapes)).toEqual(metadata(snapshot.shapes));
    doc.destroy();
  }
});
test('MCP rejects invalid Studio properties and preserves valid zero values', () => {
  const s = fixture();
  for (const [key, val] of Object.entries({
    topicRoot: 7,
    topicParent: [],
    topicIndex: '1',
    sourceId: true,
    pageSlot: 4,
    pageRank: -1,
  })) {
    expect(validateAndNormalizeDraftShapes([{ ...s.shapes[0], [key]: val }]).ok).toBe(false);
  }
  const result = validateAndNormalizeDraftShapes(s.shapes);
  expect(result.ok).toBe(true);
  if (result.ok) expect(metadata(result.shapes as BoardShape[])).toEqual(metadata(s.shapes));
});
