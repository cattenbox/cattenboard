import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { canEditBoard } from '../../shared/collaboration';
import { parseResource, validId, type Resource, type ResourceKind } from '../../shared/resources';
import { getAuthScope, resolveScopeDefaultBoardRole } from '../lib/auth';
import { defaultBoardAccessService } from '../boardAccess';
import { withRlsContext, buildRlsContextFromAuth, type DbRlsContext } from '../db/rls';
import { resources } from '../db/schema';

const match = (ownerId: string, id: string) => and(eq(resources.ownerId, ownerId), eq(resources.id, id));
const store = {
  async list(scope: DbRlsContext) {
    return withRlsContext(scope, async (db) => {
      const { ownerId } = scope;
      return db
        .select({
          id: resources.id,
          version: resources.version,
          kind: sql<ResourceKind>`${resources.body}->>'kind'`,
          title: sql<string>`${resources.body}->>'title'`,
        })
        .from(resources)
        .where(eq(resources.ownerId, ownerId))
        .orderBy(desc(resources.updatedAt));
    });
  },
  async read(scope: DbRlsContext, id: string) {
    return withRlsContext(scope, async (db) => {
      const { ownerId } = scope;
      const [row] = await db.select().from(resources).where(match(ownerId, id));
      return row ? { ...row.body, id, version: row.version } : null;
    });
  },
  async save(scope: DbRlsContext, id: string, version: number, body: Resource) {
    return withRlsContext(scope, async (db) => {
      const { ownerId } = scope;
      const [row] =
        version === 0
          ? await db
              .insert(resources)
              .values({ ownerId, id, body })
              .onConflictDoNothing()
              .returning({ version: resources.version })
          : await db
              .update(resources)
              .set({ body, version: version + 1, updatedAt: new Date() })
              .where(
                and(
                  match(ownerId, id),
                  eq(resources.version, version),
                  sql`${resources.body}->>'kind' = ${body.kind}`,
                ),
              )
              .returning({ version: resources.version });
      return row?.version ?? null;
    });
  },
};

export function createResourcesRoutes(
  storage = store,
  authenticate = getAuthScope,
  findRole = defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole,
) {
  const app = new Hono<{ Variables: { scope: DbRlsContext; editable: boolean } }>();
  app.use('/resources/*', async (c, next) => {
    const auth = await authenticate(c.req.header('Authorization'), c.req.query('workspaceId'));
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (auth.scope.authType === 'api_token') return c.json({ error: 'Session required' }, 403);
    c.header('Cache-Control', 'private, no-store');
    const role = auth.scope.orgId ? await findRole(auth.scope.dataOwnerId, auth.scope.workspaceId) : 'owner';
    const orgRole = resolveScopeDefaultBoardRole(auth.scope, role);
    c.set('scope', buildRlsContextFromAuth(auth.scope, { orgRole }));
    c.set('editable', canEditBoard(orgRole));
    return next();
  });
  app.get('/resources', async (c) =>
    c.json({ items: await storage.list(c.get('scope')), editable: c.get('editable') }),
  );
  app.get('/resources/:id', async (c) => {
    const id = c.req.param('id');
    const item = validId(id) ? await storage.read(c.get('scope'), id) : null;
    return item ? c.json({ item, editable: c.get('editable') }) : c.json({ error: 'Not found' }, 404);
  });
  app.put('/resources/:id', async (c) => {
    if (!c.get('editable')) return c.json({ error: 'Forbidden' }, 403);
    const id = c.req.param('id');
    const input = await c.req.json().catch(() => null);
    const body = parseResource(input?.body);
    if (
      !validId(id) ||
      !body ||
      !Number.isSafeInteger(input.version) ||
      input.version < 0 ||
      input.version >= 2147483647
    )
      return c.json({ error: 'Invalid resource' }, 400);
    const version = await storage.save(c.get('scope'), id, input.version, body);
    return version ? c.json({ item: { ...body, id, version } }) : c.json({ error: 'Version conflict' }, 409);
  });
  return app;
}
export const resourcesRoutes = createResourcesRoutes();
