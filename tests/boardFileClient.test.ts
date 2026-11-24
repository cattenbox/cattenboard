import { describe, expect, test } from 'bun:test';
import { BoardFileUploadError, createBoardFileClient, resolveBoardFileUrl } from '../src/features/board/boardFileClient';

const URL_A = 'data:image/png;base64,AAAA';
const URL_B = 'data:image/png;base64,BBBB';

function fakeServer(handler: (url: string, body: { dataUrl: string; workspaceId?: string }, call: number) => Response | Promise<Response>) {
  const requests: Array<{ url: string; body: { dataUrl: string; workspaceId?: string }; headers: Record<string, string> }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { dataUrl: string; workspaceId?: string };
    requests.push({ url, body, headers: init.headers as Record<string, string> });
    return handler(url, body, requests.length - 1);
  }) as unknown as typeof fetch;
  return { requests, fetchImpl };
}

const response = (fileId = 'file-1', url = '/board-files/user/file-1') => Response.json({ fileId, url, mimeType: 'image/png', byteSize: 3 });
const options = { endpoint: 'https://api.test', dataUrl: URL_A, workspaceId: 'default', ownerId: 'user-a', getToken: async () => 'token-1' };

describe('resolveBoardFileUrl', () => {
  test('makes database-mode paths absolute without using new URL origin replacement', () => {
    expect(resolveBoardFileUrl('/board-files/u/file.webp', 'https://api.test/')).toBe('https://api.test/board-files/u/file.webp');
    expect(resolveBoardFileUrl('/board-files/u/file.webp', 'https://host.test/api')).toBe('https://host.test/api/board-files/u/file.webp');
    expect(resolveBoardFileUrl('board-files/u/file.webp', 'https://api.test')).toBe('https://api.test/board-files/u/file.webp');
  });

  test('keeps public S3 URLs unchanged', () => {
    expect(resolveBoardFileUrl('https://cdn.test/f.webp', 'https://api.test')).toBe('https://cdn.test/f.webp');
  });
});

describe('createBoardFileClient', () => {
  test('POSTs the data URL with bearer token and workspace scope', async () => {
    const server = fakeServer(() => response());
    const client = createBoardFileClient(server.fetchImpl);
    const uploaded = await client.upload({ ...options, endpoint: 'https://api.test/' });

    expect(server.requests[0]).toMatchObject({ url: 'https://api.test/board-files', body: { dataUrl: URL_A, workspaceId: 'default' } });
    expect(server.requests[0].headers.Authorization).toBe('Bearer token-1');
    expect(server.requests[0].headers['Content-Type']).toBe('application/json');
    expect(uploaded).toEqual({ fileId: 'file-1', url: 'https://api.test/board-files/user/file-1', mimeType: 'image/png', byteSize: 3 });
  });

  test('dedupes identical content within the workspace, including in-flight uploads', async () => {
    const server = fakeServer(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return response();
    });
    const client = createBoardFileClient(server.fetchImpl);
    const results = await Promise.all([client.upload(options), client.upload(options), client.upload(options)]);
    expect(server.requests).toHaveLength(1);
    expect(results.every((result) => result.fileId === 'file-1')).toBe(true);
    await client.upload(options);
    expect(server.requests).toHaveLength(1);
  });

  test('does not dedupe different bodies or workspace scopes', async () => {
    const server = fakeServer((_url, body) => Response.json({ fileId: body.workspaceId, url: `/board-files/${body.workspaceId}/id`, mimeType: 'image/png', byteSize: 3 }));
    const client = createBoardFileClient(server.fetchImpl);
    const personal = await client.upload(options);
    const differentContent = await client.upload({ ...options, dataUrl: URL_B });
    const org = await client.upload({ ...options, workspaceId: 'org_1' });

    expect(server.requests).toHaveLength(3);
    expect(personal.url).not.toBe(org.url);
    expect(differentContent.url).not.toBe(org.url);
    expect(org.url).toBe('https://api.test/board-files/org_1/id');
  });

  test('non-200 responses reject with status and can be retried', async () => {
    const server = fakeServer((_url, _body, call) => call === 0 ? Response.json({ error: 'Too many requests' }, { status: 429 }) : response());
    const client = createBoardFileClient(server.fetchImpl);
    expect(client.upload(options)).rejects.toBeInstanceOf(BoardFileUploadError);
    await client.upload(options).catch(() => undefined);
    await client.upload(options);
    expect(server.requests).toHaveLength(2);
  });

  test('malformed server responses reject rather than placing an undefined URL', async () => {
    const server = fakeServer(() => Response.json({ url: '/board-files/u/missing-id' }));
    const client = createBoardFileClient(server.fetchImpl);
    expect(client.upload(options)).rejects.toThrow('Invalid board file response');
    await client.upload(options).catch(() => undefined);
  });
});

test('personal owners never reuse another account file', async () => {
  const server = fakeServer((_url, _body, call) => response('file-' + call));
  const client = createBoardFileClient(server.fetchImpl);
  const a = await client.upload(options);
  const b = await client.upload({ ...options, ownerId: 'user-b', getToken: async () => 'token-b' });
  expect(server.requests).toHaveLength(2);
  expect(server.requests[1].headers.Authorization).toBe('Bearer token-b');
  expect(a.fileId).not.toBe(b.fileId);
});
