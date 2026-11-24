import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  ASSET_BODY_LIMIT,
  DEFAULT_BODY_LIMIT,
  DOCUMENT_BODY_LIMIT,
  maxBodyBytesFor,
  requestBodyLimit,
} from '../server/bodyLimits';

describe('maxBodyBytesFor', () => {
  test('small JSON endpoints get the default limit', () => {
    expect(maxBodyBytesFor('POST', '/boards/generate-content')).toBe(DEFAULT_BODY_LIMIT);
    expect(maxBodyBytesFor('POST', '/billing/webhook')).toBe(DEFAULT_BODY_LIMIT);
    expect(maxBodyBytesFor('PUT', '/agents/agent-1')).toBe(DEFAULT_BODY_LIMIT);
    expect(maxBodyBytesFor('PUT', '/boards/board-1/share')).toBe(DEFAULT_BODY_LIMIT);
    expect(maxBodyBytesFor('POST', '/assets/generate-image')).toBe(DEFAULT_BODY_LIMIT);
  });

  test('asset uploads fit a 10MB file encoded as base64', () => {
    expect(maxBodyBytesFor('POST', '/assets')).toBe(ASSET_BODY_LIMIT);
    expect(maxBodyBytesFor('POST', '/board-files')).toBe(ASSET_BODY_LIMIT);
    expect(maxBodyBytesFor('GET', '/board-files/user_1/' + 'a'.repeat(32))).toBe(DEFAULT_BODY_LIMIT);
    expect(ASSET_BODY_LIMIT).toBeGreaterThan(Math.ceil((10 * 1024 * 1024 * 4) / 3));
  });

  test('board and article saves get the document limit', () => {
    expect(maxBodyBytesFor('PUT', '/boards/board-1')).toBe(DOCUMENT_BODY_LIMIT);
    expect(maxBodyBytesFor('put', '/articles/article-1')).toBe(DOCUMENT_BODY_LIMIT);
  });
});

describe('requestBodyLimit middleware', () => {
  function createApp() {
    const app = new Hono();
    app.use('*', requestBodyLimit);
    const echoSize = async (c: { req: { text: () => Promise<string> }; json: (body: unknown) => Response }) =>
      c.json({ size: (await c.req.text()).length });
    app.post('/agents/optimize-prompt', echoSize);
    app.post('/assets', echoSize);
    app.put('/boards/:boardId', echoSize);
    return app;
  }

  const send = (app: Hono, method: string, path: string, bytes: number) =>
    app.request(path, { method, body: 'x'.repeat(bytes), headers: { 'Content-Type': 'application/json' } });

  test('accepts bodies within the default limit', async () => {
    const response = await send(createApp(), 'POST', '/agents/optimize-prompt', 1024);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ size: 1024 });
  });

  test('rejects bodies over the default limit with 413', async () => {
    const response = await send(createApp(), 'POST', '/agents/optimize-prompt', DEFAULT_BODY_LIMIT + 1);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'payload_too_large', maxBytes: DEFAULT_BODY_LIMIT });
  });

  test('rejects oversized bodies sent without a Content-Length', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > DEFAULT_BODY_LIMIT + chunk.length) return controller.close();
        sent += chunk.length;
        controller.enqueue(chunk);
      },
    });

    const response = await createApp().request('/agents/optimize-prompt', {
      method: 'POST',
      body,
      // @ts-expect-error duplex is required for streaming request bodies
      duplex: 'half',
    });
    expect(response.status).toBe(413);
  });

  test('lets uploads and board saves exceed the default limit', async () => {
    const app = createApp();
    expect((await send(app, 'POST', '/assets', DEFAULT_BODY_LIMIT * 2)).status).toBe(200);
    expect((await send(app, 'PUT', '/boards/board-1', DEFAULT_BODY_LIMIT * 2)).status).toBe(200);
  });

  test('still caps uploads', async () => {
    const response = await send(createApp(), 'POST', '/assets', ASSET_BODY_LIMIT + 1);
    expect(response.status).toBe(413);
  });
});
