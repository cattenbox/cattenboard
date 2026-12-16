import { test, expect } from 'bun:test';
import { createResourcesRoutes } from '../server/routes/resources';
import { newMap } from '../src/features/resources/mindmap';
import { newSlides } from '../src/features/resources/slides';

import type { SavedResource } from '../shared/resources';
import type { AuthResult } from '../server/lib/auth';
function setup() {
  const docs = new Map<string, SavedResource>();
  const app = createResourcesRoutes(
    {
      async list({ ownerId: owner }) {
        return [...docs.entries()].filter(([key]) => key.startsWith(owner + '/')).map(([, item]) => item);
      },
      async read({ ownerId: owner }, id) {
        return docs.get(owner + '/' + id) ?? null;
      },
      async locations({ ownerId }, item) {
        return [{ kind: 'article' as const, id: ownerId, title: item.title }];
      },
      async save({ ownerId: owner }, id, version, body) {
        const key = owner + '/' + id;
        if ((docs.get(key)?.version ?? 0) !== version) return null;
        docs.set(key, { id, version: version + 1, ...body });
        return version + 1;
      },
    },
    async (user): Promise<AuthResult> => {
      if (!user) return { ok: false, status: 401, error: 'missing' };
      const member = user === 'member';
      return {
        ok: true,
        scope: {
          workspaceId: member ? 'team' : 'default',
          dataOwnerId: member ? 'team' : user,
          actorUserId: user,
          orgId: member ? 'team' : undefined,
          orgRole: member ? 'org:member' : undefined,
          claims: {},
          authType: user === 'token' ? 'api_token' : 'clerk',
        },
      };
    },
    async () => 'viewer',
  );
  return (user: string, path: string, data?: unknown) =>
    app.request('/resources' + path, {
      headers: { authorization: user },
      method: data ? 'PUT' : 'GET',
      body: JSON.stringify(data),
    });
}
test('resource library scope comes from authenticated workspace only, including root listing', async () => {
  const call = setup();
  const id = '/' + crypto.randomUUID();
  expect((await call('', '')).status).toBe(401);
  expect((await call('token', '')).status).toBe(403);
  expect((await call('member', id, { body: newMap('Test'), version: 0 })).status).toBe(403);
  expect((await call('u', id, { body: newMap('Test'), version: 0, ownerId: 'other' })).status).toBe(200);
  expect((await call('other', id + '?owner=u')).status).toBe(404);
  expect((await call('u', id)).status).toBe(200);
  expect(await (await call('member', '')).json()).toEqual({ items: [], editable: false });
});
test('malformed content is rejected and stale edits produce explicit conflicts', async () => {
  const call = setup(),
    path = '/' + crypto.randomUUID();
  const body = newSlides('Launch');
  expect(
    (
      await call('u', path, {
        body: { ...body, pages: [{ ...body.pages[0], layout: { toString: 1 } }] },
        version: 0,
      })
    ).status,
  ).toBe(400);
  expect((await call('u', path, { body, version: 0 })).status).toBe(200);
  expect((await call('u', path, { body, version: 0 })).status).toBe(409);
  expect((await call('u', path, { body, version: 1 })).status).toBe(200);
});

test('locations require access to the original and ignore a supplied owner', async () => {
  const call = setup();
  const path = '/' + crypto.randomUUID();
  await call('a', path, { body: newMap('Ideas'), version: 0 });
  const locations = path + '/locations?owner=a';
  expect((await call('b', locations)).status).toBe(404);
  expect((await call('token', locations)).status).toBe(403);
  expect(await (await call('a', locations)).json()).toEqual({
    items: [{ kind: 'article', id: 'a', title: 'Ideas' }],
  });
});
