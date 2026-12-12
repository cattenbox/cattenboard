import { describe, expect, test } from 'bun:test';
import { parseProjectList, projectListPage } from '../server/projectList';
import { fetchProjectPage } from '../src/features/home/projectLists';

describe('project list cursors', () => {
  test('preserves microseconds and uses the last visible ID, not the lookahead row', () => {
    const time = '2026-01-01T00:00:00.000009Z';
    const rows = ['z', 'y', 'x'].map(id => ({ id, cursorTime: time }));
    const { items, pagination } = projectListPage(rows, 2, row => row.id);
    expect(items.map(row => row.id)).toEqual(['z', 'y']);
    expect(parseProjectList({ cursor: pagination.nextCursor! })?.after).toEqual({ time, id: 'y' });
    expect(projectListPage(rows, 3, row => row.id).pagination).toEqual({ nextCursor: null });
    expect(projectListPage([], 2, () => '').pagination).toEqual({ nextCursor: null });
    expect(parseProjectList({})).toMatchObject({ limit: undefined, includeReferences: true });
    expect(parseProjectList({ limit: '40', includeReferences: 'false' })).toMatchObject({ limit: 40, includeReferences: false });
  });

  test('rejects malformed timestamps, missing IDs and invalid request options', () => {
    for (const record of [null, {}, [], ['2026-01-02', 'x'], ['2025-02-29T00:00:00.000000Z', 'y'],
      ['2026-02-01T00:00:00.000000Z', ''], ['2026-02-01T00:00:00.000000Z', 1]]) {
      expect(parseProjectList({ cursor: Buffer.from(JSON.stringify(record)).toString('base64url') })).toBeNull();
    }
    for (const limit of ['-1', '0', '1.2', '101', '1e1', '']) expect(parseProjectList({ limit })).toBeNull();
    expect(parseProjectList({ includeReferences: 'maybe' })).toBeNull();
  });
});

const scope = { apiEndpoint: 'https://example.test/api/', workspaceId: 'org-1', projectId: 'project-1' };

describe('project list clients', () => {
  test('summary requests scope the query, omit references and support a legacy response', async () => {
    const page = await fetchProjectPage('boards', scope, null, 'token', new AbortController().signal, async (url, init) => {
      const request = new Request(url, init);
      expect(request.headers.get('authorization')).toBe('Bearer token');
      expect(new URL(request.url).pathname).toBe('/api/boards');
      expect(Object.fromEntries(new URL(request.url).searchParams)).toEqual({
        workspaceId: 'org-1', projectId: 'project-1', limit: '40', includeReferences: 'false',
      });
      return Response.json({ boards: [{ boardId: 'b' }] });
    });
    expect(page).toEqual({ items: [{ boardId: 'b' }], nextCursor: null });
  });

  test('an entirely blocked page does not hide later eligible articles', async () => {
    const cursors: (string | null)[] = [];
    const page = await fetchProjectPage('articles', { ...scope, excludeReferenceTo: 'b' }, null, 'token', new AbortController().signal, async url => {
      const query = new URL(String(url)).searchParams;
      expect(query.get('includeReferences')).toBe('true');
      cursors.push(query.get('cursor'));
      if (!query.has('cursor')) return Response.json({
        articles: [{ articleId: 'a', boardId: 'b' }, { articleId: 'c', embeddedBoardIds: ['b'] }],
        nextCursor: 'second',
      });
      return Response.json({ articles: [{ articleId: 'd' }, { articleId: 'e', boardId: 'b' }], nextCursor: 'third' });
    });
    expect(page).toEqual({ items: [{ articleId: 'd' }], nextCursor: 'third' });
    expect(cursors).toEqual([null, 'second']);
  });

  test('an empty picker stops on a repeated cursor and propagates a failed next page', async () => {
    const picker = { ...scope, excludeReferenceTo: 'b' };
    const signal = new AbortController().signal;
    await expect(fetchProjectPage('articles', picker, 'same', 'token', signal, async () =>
      Response.json({ articles: [], nextCursor: 'same' }),
    )).rejects.toThrow('Repeated list cursor');
    await expect(fetchProjectPage('articles', picker, 'another', 'token', signal, async () =>
      new Response(null, { status: 503 }),
    )).rejects.toThrow('Failed to load articles');
  });

  test('board pickers exclude any board referencing the current article on later pages', async () => {
    const page = await fetchProjectPage('boards', { ...scope, excludeReferenceTo: 'a' }, 'second', 'token', new AbortController().signal, async url => {
      expect(new URL(String(url)).searchParams.get('cursor')).toBe('second');
      return Response.json({ boards: [{ boardId: 'b', referencedArticleIds: ['a'] }, { boardId: 'c' }] });
    });
    expect(page).toEqual({ items: [{ boardId: 'c' }], nextCursor: null });
  });
});
