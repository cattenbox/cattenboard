import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  createApiTokenService,
  createInMemoryApiTokenRepository,
  setApiTokenVerifierForTests,
} from '../server/lib/apiTokens';
import { serializeBoardToMermaid, validateAndNormalizeAppendedShapes } from '../server/lib/mermaidBoard';
import { createInMemoryMcpWorkspaceBackend, createMcpRoutes } from '../server/routes/mcp';

afterEach(() => {
  setApiTokenVerifierForTests(null);
});

describe('Mermaid board serializer & shape validator', () => {
  test('serializes frames, bounded shapes, and bound connectors into Mermaid flowchart TD', () => {
    const { summary, mermaid } = serializeBoardToMermaid({
      shapes: [
        { id: 'frame-1', type: 'frame', title: 'Backend Layer', x: 0, y: 0, width: 600, height: 400 },
        { id: 'node-api', type: 'rectangle', text: '**API Gateway**', frameId: 'frame-1', x: 20, y: 40, width: 200, height: 100 },
        { id: 'node-db', type: 'ellipse', text: 'Postgres DB', x: 300, y: 40, width: 200, height: 100 },
        {
          id: 'edge-1',
          type: 'connector',
          points: [220, 90, 300, 90],
          startBindingId: 'node-api',
          endBindingId: 'node-db',
          label: 'SQL query',
        },
      ],
    });

    expect(summary.totalShapes).toBe(4);
    expect(summary.nodes).toHaveLength(3);
    expect(summary.connectors).toHaveLength(1);
    expect(mermaid).toContain('flowchart TD');
    expect(mermaid).toContain('subgraph f_0["Backend Layer"]');
    expect(mermaid).toContain('["API Gateway"]');
    expect(mermaid).toContain('(["Postgres DB"])');
    expect(mermaid).toContain('-->|"SQL query"|');
  });

  test('validates appended shapes and rejects unsupported types or non-http bookmark URLs', () => {
    const badType = validateAndNormalizeAppendedShapes([{ type: 'pen', points: [0, 0, 10, 10] }], []);
    expect(badType.ok).toBe(false);

    const badBookmark = validateAndNormalizeAppendedShapes(
      [{ type: 'bookmark', url: 'javascript:alert(1)' }],
      [],
    );
    expect(badBookmark.ok).toBe(false);

    const good = validateAndNormalizeAppendedShapes(
      [
        { type: 'sticky', text: 'Todo item' },
        { type: 'bookmark', url: 'https://cattenbox.com', title: 'Cattenbox' },
      ],
      [],
    );
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.shapes).toHaveLength(2);
      expect(good.shapes[0].type).toBe('sticky');
      expect(good.shapes[1].type).toBe('bookmark');
    }
  });
});

describe('POST /mcp Streamable HTTP JSON-RPC 2.0 server', () => {
  async function createTestMcpClient() {
    const tokenRepo = createInMemoryApiTokenRepository();
    const tokenService = createApiTokenService(tokenRepo);
    setApiTokenVerifierForTests(tokenService.verifyToken);

    const { rawToken } = await tokenService.createToken({
      userId: 'user_mcp',
      actorUserId: 'user_mcp',
      workspaceId: 'default',
      name: 'Cursor MCP',
      allowDirectWrite: true,
    });

    const backend = createInMemoryMcpWorkspaceBackend();
    const app = new Hono();
    app.route('/', createMcpRoutes({ backend }));

    const callRpc = (body: unknown, token: string | null = rawToken) =>
      app.request('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });

    return { callRpc, rawToken };
  }

  test('rejects unauthenticated requests with 401 and supports initialize, notifications/initialized, ping, and batch', async () => {
    const { callRpc } = await createTestMcpClient();

    const unauth = await callRpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, null);
    expect(unauth.status).toBe(401);

    const initRes = await callRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(initRes.status).toBe(200);
    expect(await initRes.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'cattenbox-mcp', version: '0.1.0' },
      },
    });

    const notifRes = await callRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notifRes.status).toBe(202);

    const batchRes = await callRpc([
      { jsonrpc: '2.0', id: 'p1', method: 'ping' },
      { jsonrpc: '2.0', id: 't1', method: 'tools/list' },
    ]);
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as Array<{ id: string; result: { tools?: Array<{ name: string }> } }>;
    expect(batchJson).toHaveLength(2);
    expect(batchJson[1].result.tools?.map((t) => t.name)).toEqual([
      'search_workspace',
      'list_boards',
      'read_board',
      'create_diagram_board',
      'append_shapes_to_board',
      'list_articles',
      'read_article',
      'upsert_article',
      'create_draft',
      'update_draft',
      'list_drafts',
      'submit_draft',
      'check_board_layout',
      'render_board_preview',
    ]);
  });

  test('invalid arguments never dispatch a tool, while an omitted object permits a listing', async () => {
    const { callRpc } = await createTestMcpClient();
    const call = (name: string, args?: unknown) => ({
      jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args },
    });
    const batch = await callRpc([
      call('list_boards', []), call('list_articles', 'all'), call('search_workspace', null),
      call('constructor'), call('__proto__'), call('list_boards'),
    ]);
    const replies = (await batch.json()) as Array<{ id: string; error?: { code: number }; result?: unknown }>;
    expect(replies.slice(0, 5).map(r => r.error?.code)).toEqual([-32602, -32602, -32602, -32602, -32602]);
    expect(replies[5].result).toMatchObject({ structuredContent: { boards: [] } });
  });

  test('every advertised tool enforces the same token scope before accessing a different workspace', async () => {
    const { callRpc } = await createTestMcpClient();
    const res = await callRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const { result } = (await res.json()) as {
      result: { tools: Array<{ name: string; inputSchema: { properties: object; required?: string[] } }> };
    };
    const names = result.tools.map(tool => tool.name);
    expect(new Set(names).size).toBe(14);
    for (const tool of result.tools) {
      for (const required of tool.inputSchema.required ?? []) {
        expect(Object.hasOwn(tool.inputSchema.properties, required)).toBe(true);
      }
    }
    const batch = await callRpc(names.map(name => ({
      jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: { boardOwnerId: 'foreign' } },
    })));
    const replies = (await batch.json()) as Array<{
      id: string; result: { isError: boolean; content: Array<{ text: string }> };
    }>;
    expect(replies.map(reply => reply.id)).toEqual(names);
    for (const { result } of replies) {
      expect(result.isError).toBe(true);
      expect(JSON.parse(result.content[0].text).error).toContain('Forbidden');
    }
  });

  test('executes all 8 workspace, board, and article MCP tools end-to-end', async () => {
    const { callRpc } = await createTestMcpClient();

    const callTool = async (name: string, args: Record<string, unknown>) => {
      const res = await callRpc({
        jsonrpc: '2.0',
        id: `call-${name}`,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      expect(res.status).toBe(200);
      const rpcBody = (await res.json()) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      return {
        isError: rpcBody.result.isError ?? false,
        data: JSON.parse(rpcBody.result.content[0].text),
      };
    };

    // 1. create_diagram_board
    const createdBoard = await callTool('create_diagram_board', {
      name: 'Auth Architecture',
      diagramType: 'flowchart',
      nodes: [
        { id: 'client', title: 'Web App', kind: 'client' },
        { id: 'api', title: 'Hono API', kind: 'service' },
      ],
      edges: [{ from: 'client', to: 'api', label: 'HTTPS' }],
    });
    expect(createdBoard.isError).toBe(false);
    expect(createdBoard.data.revision).toBe(1);
    const boardId = createdBoard.data.boardId as string;

    // 2. append_shapes_to_board
    const appended = await callTool('append_shapes_to_board', {
      boardId,
      baseRevision: 1,
      shapes: [
        { id: 'note-1', type: 'sticky', text: 'Verify rate limits' },
        { id: 'doc-link', type: 'bookmark', url: 'https://docs.example.com', title: 'API Spec' },
      ],
    });
    expect(appended.isError).toBe(false);
    expect(appended.data.appendedCount).toBe(2);
    expect(appended.data.revision).toBe(2);

    // 3. list_boards & read_board
    const listedBoards = await callTool('list_boards', {});
    expect(listedBoards.data.boards).toHaveLength(1);

    const readBoard = await callTool('read_board', { boardId });
    expect(readBoard.data.revision).toBe(2);
    expect(readBoard.data.mermaid).toContain('flowchart TD');
    expect(readBoard.data.mermaid).toContain('HTTPS');

    // 4. upsert_article, list_articles, read_article
    const upsertedArticle = await callTool('upsert_article', {
      title: 'Auth Design Spec',
      markdown: '# Overview\n\nToken authentication uses **SHA-256** hashes.',
      boardId,
    });
    expect(upsertedArticle.isError).toBe(false);
    const articleId = upsertedArticle.data.articleId as string;

    const listedArticles = await callTool('list_articles', {});
    expect(listedArticles.data.articles).toHaveLength(1);

    const readArticle = await callTool('read_article', { articleId });
    expect(readArticle.data.title).toBe('Auth Design Spec');
    expect(readArticle.data.html).toContain('<strong>SHA-256</strong>');

    // 5. search_workspace
    const search = await callTool('search_workspace', { query: 'Auth' });
    expect(search.data.results.length).toBeGreaterThanOrEqual(2);
  });
});
