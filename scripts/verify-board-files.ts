import { mock } from 'bun:test';

// This script creates and removes fixed test fixtures; never use a real workspace DB.
const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(database.hostname) || !database.pathname.startsWith('/whiteboard_plans_')) {
  throw new Error('Set DATABASE_URL to an isolated local whiteboard_plans_* database');
}

// Verification-only fake: routes get a fixed auth scope, as in a real Clerk request.
const realAuth = await import('../server/lib/auth');
await mock.module('../server/lib/auth', () => ({
  ...realAuth,
  getAuthScope: async (authorization?: string) =>
    authorization === 'Bearer test'
      ? { ok: true as const, scope: { actorUserId: 'user_1', dataOwnerId: 'user_1', workspaceId: 'default', claims: {} } }
      : { ok: false as const, status: 401 as const, error: 'Unauthorized' },
  getUserId: async (authorization?: string) => (authorization === 'Bearer test' ? 'user_1' : undefined),
}));

const { app } = await import('../server/app');
const { db, pool } = await import('../server/db/client');
const { boardFiles, boards } = await import('../server/db/schema');
const { eq } = await import('drizzle-orm');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const dataUrl = `data:image/png;base64,${PNG.toString('base64')}`;
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

await db.delete(boardFiles).where(eq(boardFiles.ownerId, 'user_1'));
await db.delete(boards).where(eq(boards.boardId, 'verify-board-1'));

const upload = () => app.request('/board-files', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test', Origin: 'http://localhost:5173' },
  body: JSON.stringify({ dataUrl }),
});

const unauthorized = await app.request('/board-files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) });
assert(unauthorized.status === 401, `expected 401, got ${unauthorized.status}`);

const first = await upload();
assert(first.status === 200, `upload status ${first.status}`);
const one = (await first.json()) as { fileId: string; url: string; mimeType: string; byteSize: number };
assert(one.url === `/board-files/user_1/${one.fileId}`, `unexpected url ${one.url}`);
assert(one.mimeType === 'image/png' && one.byteSize === PNG.length, 'bad summary');

const second = await upload();
const two = (await second.json()) as typeof one;
assert(two.fileId === one.fileId, `dedupe mismatch ${one.fileId} ${two.fileId}`);

const concurrent = await Promise.all([upload(), upload(), upload()]);
const concurrentIds = await Promise.all(concurrent.map(async (r) => ((await r.json()) as typeof one).fileId));
assert(new Set(concurrentIds).size === 1, `concurrent dedupe mismatch ${concurrentIds}`);
assert((await db.select().from(boardFiles).where(eq(boardFiles.ownerId, 'user_1'))).length === 1, 'expected exactly one row');

const read = await app.request(one.url);
assert(read.status === 200, `read status ${read.status}`);
assert(read.headers.get('Content-Type') === 'image/png', 'bad content type');
assert(read.headers.get('Cache-Control') === 'public, max-age=31536000, immutable', 'bad cache');
assert(read.headers.get('Access-Control-Allow-Origin') === '*', 'bad ACAO');
assert(Buffer.from(await read.arrayBuffer()).equals(PNG), 'bytes round-trip failed');

const readWithOrigin = await app.request(one.url, { headers: { Origin: 'http://localhost:5173' } });
assert(readWithOrigin.headers.get('Access-Control-Allow-Origin') === 'http://localhost:5173', `global CORS should reflect allowed origin, got ${readWithOrigin.headers.get('Access-Control-Allow-Origin')}`);
const readWithUnknownOrigin = await app.request(one.url, { headers: { Origin: 'https://evil.example.com' } });
assert(readWithUnknownOrigin.headers.get('Access-Control-Allow-Origin') === '*', 'unknown origin should keep the public route header');

for (const path of ['/board-files/user_1/nope', '/board-files/user_1/' + 'a'.repeat(32), '/board-files/%2Fetc/' + 'b'.repeat(32), '/board-files/user_1/' + 'f'.repeat(32)]) {
  const response = await app.request(path);
  assert(response.status === 404, `${path} expected 404 got ${response.status}`);
  assert((await response.json()).error === 'Not found', `${path} should use uniform not-found body`);
}

const bad = await app.request('/board-files', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' }, body: JSON.stringify({ dataUrl: 'data:image/png;base64,PGh0bWw+PGJvZHk+aGk8L2JvZHk+PC9odG1sPg==' }) });
assert(bad.status === 400 && (await bad.json()).error === 'invalid_file_data', 'mime sniff rejected wrong content');

// Board list projection must agree with extractReferencedArticleIds on live data.
const { extractReferencedArticleIds } = await import('../server/lib/validation');
const { normalizeReferencedArticleIds, referencedArticleIdsExpression } = await import('../server/boardArticleRefs');
await db.insert(boards).values([
  { userId: 'user_1', workspaceId: 'default', projectId: 'default', boardId: 'verify-board-1', name: 'refs', snapshot: { version: 1, name: 'refs', shapes: [{ type: 'article', articleId: 'b' }, null, { type: 'article', articleId: 42 }, [{ type: 'article', articleId: 'nested' }], { type: 'article', articleId: 'a' }, { type: 'article', articleId: 'b' }, { type: 'sticky', articleId: 'no' }], viewport: { scale: 1, position: { x: 0, y: 0 } } } },
]);
const [listed] = await db.select({ boardId: boards.boardId, snapshot: boards.snapshot, refs: referencedArticleIdsExpression() }).from(boards).where(eq(boards.boardId, 'verify-board-1'));
assert(JSON.stringify(normalizeReferencedArticleIds(listed.refs)) === JSON.stringify(extractReferencedArticleIds(listed.snapshot)), `SQL mismatch ${JSON.stringify(listed.refs)}`);

const savedListResponse = await app.request('/boards?workspaceId=default&projectId=default', { headers: { Authorization: 'Bearer test' } });
assert(savedListResponse.status === 200, savedListResponse.status.toString());
const savedList = (await savedListResponse.json()) as { boards: Array<Record<string, unknown> & { boardId?: string }> };
const entry = savedList.boards.find((board) => board.boardId === 'verify-board-1');
assert(entry && !('snapshot' in entry), 'list must not return snapshots');
assert(JSON.stringify(entry?.referencedArticleIds) === JSON.stringify(['b', 'a']), `bad list refs ${JSON.stringify(entry?.referencedArticleIds)}`);

await db.delete(boards).where(eq(boards.boardId, 'verify-board-1'));
await db.delete(boardFiles).where(eq(boardFiles.ownerId, 'user_1'));
await pool.end();
console.log('VERIFY OK:', JSON.stringify({ one, concurrentIds, refs: entry?.referencedArticleIds }));
