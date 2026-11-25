import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  countSnapshotShapes,
  createBoardVersionService,
  createInMemoryBoardVersionRepository,
  shouldRecordBoardVersion,
} from '../server/boardVersions';
import { createBoardVersionsRoutes } from '../server/routes/boardVersions';

const authed = async () => ({
  ok: true as const,
  scope: {
    actorUserId: 'user_1',
    dataOwnerId: 'user_1',
    workspaceId: 'default',
    claims: { sub: 'user_1' },
  },
});

describe('boardVersions throttling and pruning', () => {
  test('throttles auto checkpoints within 5 minutes unless checkpointLabel is provided', () => {
    const t0 = new Date('2026-11-25T00:00:00.000Z');
    const t2m = new Date(t0.getTime() + 120_000);
    const t5m = new Date(t0.getTime() + 300_000);

    expect(shouldRecordBoardVersion(null, t0)).toBe(true);
    expect(shouldRecordBoardVersion(t0, t2m)).toBe(false);
    expect(shouldRecordBoardVersion(t0, t2m, 'Milestone v1')).toBe(true);
    expect(shouldRecordBoardVersion(t0, t5m)).toBe(true);
  });

  test('counts snapshot shapes safely and prunes versions beyond newest 50', async () => {
    expect(countSnapshotShapes({ shapes: [{ id: '1' }, { id: '2' }] })).toBe(2);
    expect(countSnapshotShapes(null)).toBe(0);

    let clock = 1_700_000_000_000;
    const repo = createInMemoryBoardVersionRepository();
    const service = createBoardVersionService(repo, {
      now: () => new Date((clock += 301_000)),
      maxKeep: 50,
    });

    for (let rev = 1; rev <= 55; rev += 1) {
      await service.recordCheckpointIfNeeded({
        userId: 'user_1',
        boardId: 'board_1',
        revision: rev,
        snapshot: { version: 1, name: `Rev ${rev}`, shapes: [{ id: `s-${rev}` }] },
      });
    }

    const versions = await service.listVersions('user_1', 'board_1');
    expect(versions).toHaveLength(50);
    expect(versions[0].revision).toBe(55);
    expect(versions[49].revision).toBe(6);
  });
});

describe('boardVersions HTTP routes & restore flow', () => {
  test('lists versions, creates manual checkpoint, and restores with a pre-restore checkpoint', async () => {
    let clock = new Date('2026-11-25T01:00:00.000Z').getTime();
    const repo = createInMemoryBoardVersionRepository([
      {
        userId: 'user_1',
        workspaceId: 'default',
        projectId: 'default',
        boardId: 'arch-board',
        name: 'Arch v1',
        revision: 1,
        snapshot: {
          version: 1,
          boardId: 'arch-board',
          name: 'Arch v1',
          savedAt: '2026-11-25T01:00:00.000Z',
          language: 'en',
          shapes: [{ id: 's1', type: 'sticky', text: 'Initial' }],
          viewport: { scale: 1, position: { x: 0, y: 0 } },
        },
      },
    ]);

    const service = createBoardVersionService(repo, {
      now: () => new Date((clock += 1000)),
    });

    const app = new Hono();
    app.route(
      '/',
      createBoardVersionsRoutes({
        service,
        authenticate: authed,
        saveBoard: async (input) => {
          const current = repo.getBoard(input.userId, input.boardId);
          if (
            input.baseRevision !== undefined &&
            current &&
            current.revision !== input.baseRevision
          ) {
            return { ok: false, conflict: true, revision: current.revision, updatedAt: new Date() };
          }
          const nextRevision = (current?.revision ?? 0) + 1;
          repo.setBoard({
            userId: input.userId,
            workspaceId: input.workspaceId,
            projectId: input.projectId,
            boardId: input.boardId,
            name: input.name,
            revision: nextRevision,
            snapshot: input.snapshot,
          });
          await service.recordCheckpointIfNeeded({
            userId: input.userId,
            boardId: input.boardId,
            revision: nextRevision,
            snapshot: input.snapshot,
            checkpointLabel: input.checkpointLabel,
          });
          return { ok: true, revision: nextRevision };
        },
      }),
    );

    // 1. Create manual checkpoint at r1
    const manualRes = await app.request('/boards/arch-board/versions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Initial design' }),
    });
    expect(manualRes.status).toBe(200);
    const { version: v1 } = (await manualRes.json()) as {
      version: { versionId: string; revision: number; label: string; shapeCount: number };
    };
    expect(v1.revision).toBe(1);
    expect(v1.label).toBe('Initial design');
    expect(v1.shapeCount).toBe(1);

    // Simulate board advancing to r2
    repo.setBoard({
      userId: 'user_1',
      workspaceId: 'default',
      projectId: 'default',
      boardId: 'arch-board',
      name: 'Arch v2',
      revision: 2,
      snapshot: {
        version: 1,
        boardId: 'arch-board',
        name: 'Arch v2',
        savedAt: '2026-11-25T01:05:00.000Z',
        language: 'en',
        shapes: [
          { id: 's1', type: 'sticky', text: 'Modified' },
          { id: 's2', type: 'sticky', text: 'Second' },
        ],
        viewport: { scale: 1, position: { x: 0, y: 0 } },
      },
    });

    // 2. Inspect version detail
    const detailRes = await app.request(`/boards/arch-board/versions/${v1.versionId}`);
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as { version: { snapshot: { name: string } } };
    expect(detailBody.version.snapshot.name).toBe('Arch v1');

    // 3. Restore v1 from r2
    const restoreRes = await app.request(`/boards/arch-board/versions/${v1.versionId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseRevision: 2 }),
    });
    expect(restoreRes.status).toBe(200);
    const restored = (await restoreRes.json()) as {
      ok: boolean;
      revision: number;
      snapshot: { name: string; shapes: unknown[] };
    };
    expect(restored.ok).toBe(true);
    expect(restored.revision).toBe(3);
    expect(restored.snapshot.name).toBe('Arch v1');
    expect(restored.snapshot.shapes).toHaveLength(1);

    // 4. Verify pre-restore checkpoint + restored checkpoint were recorded
    const listRes = await app.request('/boards/arch-board/versions');
    const listed = (await listRes.json()) as { versions: Array<{ label: string; revision: number }> };
    expect(listed.versions.map((v) => v.label)).toEqual([
      'Restored from r1',
      'Before restore to r1',
      'Initial design',
    ]);
  });
});
