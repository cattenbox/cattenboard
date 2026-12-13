import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../server/db/client';
import { createArticlesRoutes } from '../server/routes/articles';
import { createBoardsRoutes } from '../server/routes/boards';
import { createWorkspacesRoutes } from '../server/routes/workspaces';

// Opt in only with DATABASE_URL pointing to a migrated, disposable PostgreSQL database.
if (process.env.TEST_PROJECT_LISTS === '1') {
  test('project lists keep full-precision cursors, scopes, search and references across pages', async () => {
    const owner = 'list-test-' + randomUUID();
    const foreign = owner + '-other';
    const deps = {
      authenticate: async () => ({
        ok: true as const,
        scope: { dataOwnerId: owner, workspaceId: 'work', actorUserId: owner, claims: {} },
      }),
    };
    const boards = createBoardsRoutes(deps);
    const articles = createArticlesRoutes(deps);
    const search = createWorkspacesRoutes(deps);
    try {
      // Two ties and two distinct microseconds within the same JS millisecond.
      for (const [id, us, user, space, project] of [
        ['a', '000001', owner, 'work', 'p'], ['b', '000001', owner, 'work', 'p'],
        ['c', '000002', owner, 'work', 'p'], ['d', '000002', owner, 'work', 'p'],
        ['e', '000003', owner, 'elsewhere', 'p'], ['f', '000003', owner, 'work', 'other'],
        ['g', '000003', foreign, 'work', 'p'],
      ]) {
        const values = [user, space, project, id, '2026-01-01T00:00:00.' + us + 'Z'];
        await pool.query(`insert into boards (user_id,workspace_id,project_id,board_id,updated_at,name,snapshot)
          values ($1,$2,$3,$4,$5,$6,$7)`, [...values, 'Canvas-' + id, {
          shapes: [null, { type: 'article', articleId: 'ref-' + id }, { type: 'article', articleId: 'ref-' + id }],
        }]);
        await pool.query(`insert into articles (user_id,workspace_id,project_id,article_id,updated_at,title,board_id,content)
          values ($1,$2,$3,$4,$5,$6,'linked',$7)`, [...values, 'Note-' + id, {
          type: 'doc', content: [{ type: 'callout', content: [
            { type: 'boardEmbed', attrs: { boardId: 'ref-' + id } },
            { type: 'boardEmbed', attrs: { boardId: 'linked' } },
          ] }],
        }]);
      }

      for (const [kind, api, key, refs] of [
        ['boards', boards, 'boardId', 'referencedArticleIds'],
        ['articles', articles, 'articleId', 'embeddedBoardIds'],
      ] as const) {
        const url = '/' + kind + '?workspaceId=work&projectId=p';
        const request = async (params = '') => {
          const response = await api.request(url + params);
          expect(response.status).toBe(200);
          return response.json();
        };
        const legacy = await request();
        expect(legacy[kind]).toHaveLength(4);
        expect(legacy).not.toHaveProperty('nextCursor');
        const one = await request('&limit=1');
        const tied = await request('&limit=1&cursor=' + encodeURIComponent(one.nextCursor));
        expect([one[kind][0][key], tied[kind][0][key]]).toEqual(['d', 'c']);
        const first = await request('&limit=2&includeReferences=false');
        expect(first[kind].map((item: Record<string, string>) => item[key])).toEqual(['d', 'c']);
        expect(first[kind][0]).not.toHaveProperty(refs);
        expect(first.nextCursor).toBeString();
        const second = await request('&limit=2&cursor=' + encodeURIComponent(first.nextCursor));
        expect(second[kind].map((item: Record<string, string>) => item[key])).toEqual(['b', 'a']);
        expect(second.nextCursor).toBeNull();
        expect(second[kind][1][refs]).toEqual(kind === 'boards' ? ['ref-a'] : ['linked', 'ref-a']);
        expect(second[kind][1]).not.toHaveProperty('snapshot');
        expect(second[kind][1]).not.toHaveProperty('content');
        expect(second[kind][1]).not.toHaveProperty('cursorTime');
        for (const invalid of ['&limit=0', '&limit=101', '&limit=1.5', '&cursor=oops']) {
          expect((await api.request(url + invalid)).status).toBe(400);
        }
      }
      for (const q of ['Canvas-a', 'Note-a']) {
        const response = await search.request('/search?workspaceId=work&projectId=p&q=' + q);
        const { results } = await response.json();
        expect(results.map((item: { id: string }) => item.id)).toEqual(['a']);
      }
    } finally {
      for (const table of ['articles', 'boards', 'projects']) {
        await pool.query('delete from ' + table + ' where user_id = any($1::text[])', [[owner, foreign]]);
      }
    }
  });
}
