import { describe, expect, test } from 'bun:test';
import { BoardConflictError, createBoardSaveClient } from '../src/features/board/boardSaveClient';
import type { BoardSnapshot } from '../src/types';

const snapshot = (boardId = 'board-1') =>
  ({
    version: 1,
    boardId,
    workspaceId: 'default',
    projectId: 'default',
    name: 'Board',
    shapes: [],
    viewport: { scale: 1, position: { x: 0, y: 0 } },
  }) as unknown as BoardSnapshot;

type Call = { url: string; body: { baseRevision?: number } };

function fakeServer(respond: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const call = { url, body: JSON.parse(String(init.body)) };
    calls.push(call);
    return respond(call, calls.length - 1);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const ok = (revision: number) => Response.json({ ok: true, revision });
const request = (boardId?: string, force?: boolean) => ({
  endpoint: 'https://api.test',
  snapshot: snapshot(boardId),
  getToken: async () => 'token',
  force,
});

describe('board save client', () => {
  test('a board never loaded from the server is saved as new', async () => {
    const server = fakeServer(() => ok(1));
    const client = createBoardSaveClient(server.fetchImpl);

    await client.save(request());

    expect(server.calls[0].url).toBe('https://api.test/boards/board-1');
    expect(server.calls[0].body.baseRevision).toBe(0);
    expect(client.getRevision('board-1')).toBe(1);
  });

  test('sends the loaded revision and tracks the one the server returns', async () => {
    const server = fakeServer((call) => ok((call.body.baseRevision ?? 0) + 1));
    const client = createBoardSaveClient(server.fetchImpl);
    client.setRevision('board-1', 7);

    await client.save(request());
    await client.save(request());

    expect(server.calls.map((call) => call.body.baseRevision)).toEqual([7, 8]);
    expect(client.getRevision('board-1')).toBe(9);
  });

  test('overlapping saves wait for each other instead of reusing a stale revision', async () => {
    const server = fakeServer(async (call) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return ok((call.body.baseRevision ?? 0) + 1);
    });
    const client = createBoardSaveClient(server.fetchImpl);
    client.setRevision('board-1', 3);

    await Promise.all([client.save(request()), client.save(request()), client.save(request())]);

    expect(server.calls.map((call) => call.body.baseRevision)).toEqual([3, 4, 5]);
  });

  test('late saves cannot replace the revision of a reopened board or borrow its new revision', async () => {
    const first = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const server = fakeServer((_call, index) => {
      if (index !== 0) return ok(6);
      started.resolve();
      return first.promise;
    });
    const client = createBoardSaveClient(server.fetchImpl);
    client.setRevision('board-1', 3);
    const saving = client.save(request());
    const queued = client.save(request());
    await started.promise;
    client.setRevision('board-1', 12);
    first.resolve(ok(4));
    await Promise.all([saving, queued]);

    expect(server.calls.map((call) => call.body.baseRevision)).toEqual([3, 4]);
    expect(client.getRevision('board-1')).toBe(12);
  });

  test('a pending save does not block saving a different board', async () => {
    const first = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const server = fakeServer((call) => {
      if (call.url.endsWith('/board-2')) return ok(7);
      started.resolve();
      return first.promise;
    });
    const client = createBoardSaveClient(server.fetchImpl);
    const saving = client.save(request('board-1'));
    await started.promise;

    try {
      await client.save(request('board-2'));
      expect(client.getRevision('board-2')).toBe(7);
      expect(client.getRevision('board-1')).toBeUndefined();
    } finally {
      first.resolve(ok(2));
      await saving;
    }
    expect(client.getRevision('board-1')).toBe(2);
  });

  test('a 409 rejects with BoardConflictError and keeps the known revision', async () => {
    const server = fakeServer(() => Response.json({ error: 'board_conflict', revision: 9 }, { status: 409 }));
    const client = createBoardSaveClient(server.fetchImpl);
    client.setRevision('board-1', 4);

    expect(client.save(request())).rejects.toBeInstanceOf(BoardConflictError);
    await client.save(request()).catch(() => undefined);
    expect(client.getRevision('board-1')).toBe(4);
  });

  test('force omits the revision check and adopts the new revision', async () => {
    const server = fakeServer(() => ok(10));
    const client = createBoardSaveClient(server.fetchImpl);
    client.setRevision('board-1', 4);

    await client.save(request('board-1', true));

    expect('baseRevision' in server.calls[0].body).toBe(false);
    expect(client.getRevision('board-1')).toBe(10);
  });

  test('a failed save does not block later saves', async () => {
    const server = fakeServer((_call, index) => (index === 0 ? new Response('nope', { status: 500 }) : ok(2)));
    const client = createBoardSaveClient(server.fetchImpl);
    client.setRevision('board-1', 1);

    expect(client.save(request())).rejects.toThrow('Save failed');
    await client.save(request());

    expect(client.getRevision('board-1')).toBe(2);
  });

  test('revisions are tracked per board', async () => {
    const server = fakeServer(() => ok(1));
    const client = createBoardSaveClient(server.fetchImpl);
    client.setRevision('board-1', 5);

    await client.save(request('board-2'));

    expect(server.calls[0].body.baseRevision).toBe(0);
    expect(client.getRevision('board-1')).toBe(5);
  });

  test('servers that predate revisions leave the revision unknown', async () => {
    const server = fakeServer(() => Response.json({ ok: true }));
    const client = createBoardSaveClient(server.fetchImpl);

    await client.save(request());

    expect(client.getRevision('board-1')).toBeUndefined();
  });
});
