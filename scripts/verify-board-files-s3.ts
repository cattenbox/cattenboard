import { mock } from 'bun:test';

// Exercise the actual AWS SDK/storage adapter against a disposable HTTP S3
// fixture. This verifies our integration, not a deployed bucket's CORS policy.
const database = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(database.hostname) || !database.pathname.startsWith('/whiteboard_plans_')) {
  throw new Error('Set DATABASE_URL to an isolated local whiteboard_plans_* database');
}
const ownerId = `user_s3_${crypto.randomUUID().replaceAll('-', '')}`;
const objects = new Map<string, { bytes: Buffer; mimeType: string; cacheControl: string | null }>();
const deleted: string[] = [];
let writes = 0;
let releaseWrites: () => void = () => {};
const concurrentWrites = new Promise<void>((resolve) => { releaseWrites = resolve; });
const raceTimeout = setTimeout(() => releaseWrites(), 5_000);
const fixture = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(request) {
    const key = new URL(request.url).pathname;
    if (request.method === 'PUT') {
      objects.set(key, { bytes: Buffer.from(await request.arrayBuffer()), mimeType: request.headers.get('content-type') ?? '', cacheControl: request.headers.get('cache-control') });
      if (++writes === 3) releaseWrites();
      await concurrentWrites; // All three POSTs must reach the SQL uniqueness race.
      return new Response(null, { status: 200, headers: { ETag: '"fixture"' } });
    }
    if (request.method === 'DELETE') {
      objects.delete(key);
      deleted.push(key);
      return new Response(null, { status: 204 });
    }
    const file = objects.get(key);
    if (!file) return new Response('Not found', { status: 404 });
    return new Response(file.bytes, { headers: {
      'Content-Type': file.mimeType,
      'Cache-Control': file.cacheControl ?? '',
      'Access-Control-Allow-Origin': '*',
    } });
  },
});
const endpoint = `http://127.0.0.1:${fixture.port}`;
process.env.S3_ENDPOINT = endpoint;
process.env.S3_PUBLIC_URL = `${endpoint}/board-files-test`;
process.env.S3_BUCKET = 'board-files-test';
process.env.S3_REGION = 'us-east-1';
process.env.S3_ACCESS_KEY_ID = 'local-test';
process.env.S3_SECRET_ACCESS_KEY = 'local-test';
const realAuth = await import('../server/lib/auth');
mock.module('../server/lib/auth', () => ({
  ...realAuth,
  getAuthScope: async () => ({ ok: true as const, scope: { actorUserId: ownerId, dataOwnerId: ownerId, workspaceId: 'default', claims: {} } }),
}));
const { app } = await import('../server/app');
const { db, pool } = await import('../server/db/client');
const { boardFiles } = await import('../server/db/schema');
const { deleteAsset } = await import('../server/storage');
const { eq } = await import('drizzle-orm');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const upload = () => app.request('/board-files', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' }, body: JSON.stringify({ dataUrl: `data:image/png;base64,${PNG.toString('base64')}` }) });

try {
  const results = await Promise.all([upload(), upload(), upload()]);
  assert(results.every((result) => result.status === 200), `Upload statuses: ${results.map((r) => r.status)}`);
  const files = await Promise.all(results.map((result) => result.json() as Promise<{ fileId: string; url: string }>));
  assert(new Set(files.map((file) => file.fileId)).size === 1, 'Concurrent uploads must return the same winner');
  assert(writes === 3 && deleted.length === 2 && objects.size === 1, 'Losing concurrent objects must be deleted');
  const file = files[0];
  const rows = await db.select().from(boardFiles).where(eq(boardFiles.ownerId, ownerId));
  assert(rows.length === 1 && rows[0].data === null, 'Exactly one metadata row, no bytea in S3 mode');
  const again = await upload();
  assert((await again.json()).fileId === file.fileId && writes === 3, 'Cache hit must not upload another object');
  const redirect = await app.request(`/board-files/${ownerId}/${file.fileId}`);
  assert(redirect.status === 302 && redirect.headers.get('Location') === file.url, 'Public route must redirect to stored object');
  assert(redirect.headers.get('Access-Control-Allow-Origin') === '*', 'Redirect must be CORS readable');
  const read = await fetch(file.url, { headers: { Origin: 'http://localhost:5173' } });
  assert(Buffer.from(await read.arrayBuffer()).equals(PNG), 'Actual SDK bytes must round-trip through HTTP');
  assert(read.headers.get('Content-Type') === 'image/png', 'Stored MIME type');
  assert(read.headers.get('Cache-Control') === 'public, max-age=31536000, immutable', 'Immutable board objects must carry cache metadata');
  assert(read.headers.get('Access-Control-Allow-Origin') === '*', 'Fixture object CORS');
  console.log('S3 HTTP FIXTURE VERIFY OK: SDK upload/read, concurrent dedupe, losing-object cleanup, cache metadata');
} finally {
  clearTimeout(raceTimeout);
  releaseWrites();
  for (const key of [...objects.keys()]) await deleteAsset(key.replace('/board-files-test/', ''));
  await db.delete(boardFiles).where(eq(boardFiles.ownerId, ownerId));
  await pool.end();
  await fixture.stop(true);
}
