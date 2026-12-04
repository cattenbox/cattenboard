import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  CollabFrameType,
  decodeControlFrame,
  type CollabControlEvent,
} from '../shared/collaboration';
import type { BoardLayoutCheckReport } from '../shared/boardLayout';
import {
  createBoardAccessService,
  createInMemoryBoardAccessRepository,
  type BoardAccessBoardRecord,
} from '../server/boardAccess';
import {
  createBoardDraftService,
  createInMemoryBoardDraftRepository,
} from '../server/boardDrafts';
import {
  createBoardVersionService,
  createInMemoryBoardVersionRepository,
} from '../server/boardVersions';
import {
  createCollaborationRoomManager,
  type CollabSocket,
} from '../server/collaboration/roomManager';
import {
  createInMemoryYjsPersistenceRepository,
  createYjsPersistenceService,
} from '../server/collaboration/yjsPersistence';
import {
  createApiTokenService,
  createInMemoryApiTokenRepository,
  isApiTokenFormat,
  setApiTokenVerifierForTests,
} from '../server/lib/apiTokens';
import type { AuthResult, AuthScope } from '../server/lib/auth';
import { createBoardDraftsRoutes } from '../server/routes/boardDrafts';
import { createInMemoryMcpWorkspaceBackend, createMcpRoutes } from '../server/routes/mcp';

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  setApiTokenVerifierForTests(null);
  globalThis.fetch = ORIGINAL_FETCH;
});

function createMockSocket() {
  const controlEvents: CollabControlEvent[] = [];
  const ws: CollabSocket = {
    send(data) {
      const bytes =
        data instanceof Uint8Array
          ? data
          : data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new TextEncoder().encode(data);
      if (bytes[0] === CollabFrameType.CONTROL) {
        const parsed = decodeControlFrame(bytes);
        if (parsed) controlEvents.push(parsed);
      }
    },
    close() {},
  };
  return { ws, controlEvents };
}

function makeInitialBoard(): BoardAccessBoardRecord {
  const now = new Date('2026-12-03T00:00:00.000Z');
  return {
    userId: 'org_alpha',
    workspaceId: 'org_alpha',
    projectId: 'default',
    boardId: 'board_p3_loop',
    name: 'Phase 3 Harness Architecture',
    revision: 2,
    snapshot: {
      version: 1,
      boardId: 'board_p3_loop',
      workspaceId: 'org_alpha',
      projectId: 'default',
      name: 'Phase 3 Harness Architecture',
      savedAt: now.toISOString(),
      language: 'en',
      shapes: [
        {
          id: 'live-seed-node',
          type: 'rectangle',
          x: 48,
          y: 48,
          width: 220,
          height: 96,
          fill: '#ffffff',
          stroke: '#334155',
          strokeWidth: 2,
          opacity: 1,
          text: 'Existing Live Service',
          textColor: '#0f172a',
          fontSize: 14,
        },
      ],
      viewport: { scale: 1, position: { x: 0, y: 0 } },
    },
    publicShareId: null,
    sharedAt: null,
    shareIncludesArticles: false,
    allowPublicComments: false,
    createdAt: now,
    updatedAt: now,
  };
}

describe('Phase 3 Closed-Loop MCP Harness Flow (AC-18 & AC-19)', () => {
  test('runs full 14-tool MCP Draft -> Layout Check -> Fix -> Headless PNG Preview (zero SSRF) -> Submit -> Human Merge with board_versions provenance and cross-tenant isolation', async () => {
    const initialBoard = makeInitialBoard();
    const boardStore = new Map<string, BoardAccessBoardRecord>([
      [`${initialBoard.userId}:${initialBoard.boardId}`, { ...initialBoard }],
    ]);

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [initialBoard],
      premiumOwners: ['org_alpha'],
    });
    accessRepo.findBoard = async (ownerId, boardId) => boardStore.get(`${ownerId}:${boardId}`) ?? null;
    const accessService = createBoardAccessService(accessRepo);

    const yjsRepo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: initialBoard.userId,
          workspaceId: initialBoard.workspaceId,
          projectId: initialBoard.projectId,
          boardId: initialBoard.boardId,
          name: initialBoard.name,
          revision: initialBoard.revision,
          snapshot: initialBoard.snapshot,
          updatedAt: initialBoard.updatedAt,
        },
      ],
    });
    const persistence = createYjsPersistenceService({
      repo: yjsRepo,
      updateFlushMs: 5000,
      projectionDelayMs: 5000,
    });
    const roomManager = createCollaborationRoomManager({
      persistence,
      getEntitlements: async () => ({
        tier: 'premium',
        isPremium: true,
        maxConcurrentEditors: null,
        maxActiveDrafts: null,
        maxVisibleVersions: 50,
        canInviteExternalCollaborators: true,
        canCreatePrivilegedShareLinks: true,
      }),
      subscribePermissionChanges: false,
    });

    const draftService = createBoardDraftService(createInMemoryBoardDraftRepository());
    const versionService = createBoardVersionService(
      createInMemoryBoardVersionRepository([
        {
          userId: initialBoard.userId,
          workspaceId: initialBoard.workspaceId,
          projectId: initialBoard.projectId,
          boardId: initialBoard.boardId,
          name: initialBoard.name,
          revision: initialBoard.revision,
          snapshot: initialBoard.snapshot,
        },
      ]),
    );

    const tokenRepo = createInMemoryApiTokenRepository();
    const tokenService = createApiTokenService(tokenRepo);
    setApiTokenVerifierForTests(tokenService.verifyToken);

    const alphaAgentToken = await tokenService.createToken({
      userId: 'org_alpha',
      actorUserId: 'user_alice',
      workspaceId: 'org_alpha',
      name: 'Claude Harness Agent',
      allowDirectWrite: false,
    });
    const intruderToken = await tokenService.createToken({
      userId: 'org_beta',
      actorUserId: 'user_mallory',
      workspaceId: 'org_beta',
      name: 'Other Org Agent',
      allowDirectWrite: false,
    });
    // Same actorUserId (`user_alice`) who is an editor collaborator on `org_alpha`,
    // holding a workspace-scoped API token issued for `ws_beta`!
    const aliceBetaWorkspaceToken = await tokenService.createToken({
      userId: 'ws_beta',
      actorUserId: 'user_alice',
      workspaceId: 'ws_beta',
      name: 'Alice Beta Workspace Token',
      allowDirectWrite: true,
    });
    await accessRepo.insertMember({
      memberId: 'mbr_alice_p3',
      boardOwnerId: 'org_alpha',
      boardId: initialBoard.boardId,
      memberUserId: 'user_alice',
      invitedEmail: 'alice@cattenbox.test',
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const humanScope: AuthScope = {
      actorUserId: 'user_alice',
      actorName: 'Alice Reviewer',
      dataOwnerId: 'org_alpha',
      workspaceId: 'org_alpha',
      orgId: 'org_alpha',
      orgRole: 'org:admin',
      authType: 'clerk',
      claims: {
        sub: 'user_alice',
        org_id: 'org_alpha',
        org_role: 'org:admin',
      },
    };

    const authenticate = async (
      authHeader?: string | null,
      workspaceId?: string | null,
    ): Promise<AuthResult> => {
      const token = authHeader?.replace(/^Bearer\s+/i, '').trim() ?? '';
      if (!token) return { ok: false, status: 401, error: 'Missing bearer token' };
      if (token === 'clerk-human-alice') {
        return { ok: true, scope: humanScope };
      }
      if (isApiTokenFormat(token)) {
        return tokenService.verifyToken(token, workspaceId);
      }
      return { ok: false, status: 401, error: 'Unauthorized' };
    };

    const mcpBackend = createInMemoryMcpWorkspaceBackend();
    await mcpBackend.saveBoard(humanScope, {
      boardId: initialBoard.boardId,
      projectId: initialBoard.projectId,
      name: initialBoard.name,
      snapshot: initialBoard.snapshot as Record<string, unknown>,
      baseRevision: 0,
    });

    const app = new Hono();
    app.route(
      '/',
      createMcpRoutes({
        backend: mcpBackend,
        authenticate,
        accessService,
        draftService,
        roomManager,
      }),
    );
    app.route(
      '/api',
      createBoardDraftsRoutes({
        service: draftService,
        versionService,
        authenticate,
        resolveAccess: accessService.resolveBoardAccess,
        saveBoard: async (input) => {
          const key = `${input.userId}:${input.boardId}`;
          const cur = boardStore.get(key);
          const nextRev = (cur?.revision ?? 0) + 1;
          const now = new Date();
          boardStore.set(key, {
            userId: input.userId,
            workspaceId: input.workspaceId,
            projectId: input.projectId,
            boardId: input.boardId,
            name: input.name,
            revision: nextRev,
            snapshot: input.snapshot,
            publicShareId: cur?.publicShareId ?? null,
            sharedAt: cur?.sharedAt ?? null,
            shareIncludesArticles: cur?.shareIncludesArticles ?? false,
            allowPublicComments: cur?.allowPublicComments ?? false,
            createdAt: cur?.createdAt ?? now,
            updatedAt: now,
          });
          return { ok: true, revision: nextRev };
        },
        roomManager,
      }),
    );

    const callRpc = async (
      body: Record<string, unknown>,
      token = alphaAgentToken.rawToken,
      origin = 'https://whiteboard.cattenbox.test',
    ) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        jsonrpc: '2.0';
        id: string | number;
        result: {
          isError?: boolean;
          content: Array<
            | { type: 'text'; text: string }
            | { type: 'image'; data: string; mimeType: string }
          >;
        };
      };
    };

    const callJsonTool = async (
      name: string,
      args: Record<string, unknown>,
      token = alphaAgentToken.rawToken,
    ) => {
      const rpc = await callRpc(
        {
          jsonrpc: '2.0',
          id: `call-${name}`,
          method: 'tools/call',
          params: { name, arguments: args },
        },
        token,
      );
      const textBlock = rpc.result.content.find(
        (block): block is { type: 'text'; text: string } => block.type === 'text',
      );
      expect(textBlock).toBeDefined();
      return {
        isError: rpc.result.isError ?? false,
        data: JSON.parse(textBlock!.text) as Record<string, unknown>,
      };
    };

    // Connect a live human collaborator socket to capture 0x03 draft_event broadcasts.
    const humanSocket = createMockSocket();
    await roomManager.handlePeerOpen(humanSocket.ws, {
      connId: 'peer-human-p3',
      boardId: initialBoard.boardId,
      boardOwnerId: 'org_alpha',
      userId: 'user_alice',
      displayName: 'Alice Reviewer',
      avatarUrl: null,
      role: 'owner',
      shareLinkId: null,
      isAuthenticated: true,
      connectedAt: Date.now(),
    });

    try {
      // 1. tools/list returns all 14 MCP tools
      const listRpc = await callRpc({ jsonrpc: '2.0', id: 'list-1', method: 'tools/list' });
      const listedTools = (
        listRpc.result as unknown as { tools: Array<{ name: string }> }
      ).tools.map((t) => t.name);
      expect(listedTools).toHaveLength(14);
      expect(listedTools).toContain('create_draft');
      expect(listedTools).toContain('update_draft');
      expect(listedTools).toContain('list_drafts');
      expect(listedTools).toContain('submit_draft');
      expect(listedTools).toContain('check_board_layout');
      expect(listedTools).toContain('render_board_preview');

      // 2. read_board reads existing board
      const readRes = await callJsonTool('read_board', { boardId: initialBoard.boardId });
      expect(readRes.isError).toBe(false);
      expect(readRes.data.boardId).toBe(initialBoard.boardId);
      expect(readRes.data.revision).toBe(2);

      // 3. create_draft creates isolated editing draft without mutating live board
      const createRes = await callJsonTool('create_draft', {
        boardId: initialBoard.boardId,
        title: 'Phase 3 Microservices Architecture',
        summary: 'Add API Gateway, Worker, and SSRF-safe preview diagram.',
      });
      expect(createRes.isError).toBe(false);
      expect(createRes.data.status).toBe('editing');
      const draftId = String(createRes.data.draftId);
      expect(draftId).toBeTruthy();

      const liveAfterCreate = boardStore.get(`org_alpha:${initialBoard.boardId}`)!;
      expect((liveAfterCreate.snapshot as { shapes: unknown[] }).shapes).toHaveLength(1);

      // 4. update_draft populates intentional layout issues + SSRF metadata image URL
      const flawedShapes = [
        {
          id: 'frame-backend',
          type: 'frame',
          x: 96,
          y: 96,
          width: 420,
          height: 220,
          title: '后端服务集群 / Backend Cluster',
          fill: '#fafaf9',
          stroke: '#cbd5e1',
          opacity: 1,
        },
        {
          id: 'node-gateway',
          type: 'rectangle',
          frameId: 'frame-backend',
          x: 120,
          y: 160,
          width: 200,
          height: 96,
          fill: '#eff6ff',
          stroke: '#2563eb',
          strokeWidth: 2,
          opacity: 1,
          text: 'API Gateway',
          textColor: '#0f172a',
          fontSize: 14,
        },
        {
          // Overlaps node-gateway AND protrudes past frame-backend right edge
          id: 'node-worker',
          type: 'rectangle',
          frameId: 'frame-backend',
          x: 190,
          y: 170,
          width: 360,
          height: 96,
          fill: '#ffffff',
          stroke: '#334155',
          strokeWidth: 2,
          opacity: 1,
          text: 'Async Worker',
          textColor: '#0f172a',
          fontSize: 14,
        },
        {
          // Severe text_overflow
          id: 'node-tiny-text',
          type: 'rectangle',
          x: 96,
          y: 420,
          width: 90,
          height: 36,
          fill: '#fffbeb',
          stroke: '#d97706',
          strokeWidth: 2,
          opacity: 1,
          text: 'Distributed Event Queue & Telemetry Pipeline Orchestrator 服务监控节点',
          textColor: '#0f172a',
          fontSize: 14,
        },
        {
          // Dangling connector pointing to missing shape id
          id: 'edge-broken',
          type: 'connector',
          points: [320, 208, 560, 208],
          stroke: '#475569',
          strokeWidth: 2,
          routing: 'elbow',
          arrowHead: 'end',
          startBindingId: 'node-gateway',
          endBindingId: 'node-nonexistent',
          label: 'gRPC',
        },
        {
          // Image shape with SSRF metadata endpoint URL (must NEVER be fetched!)
          id: 'img-ssrf-probe',
          type: 'image',
          x: 640,
          y: 420,
          width: 240,
          height: 140,
          src: 'http://169.254.169.254/latest/meta-data/',
          name: 'Architecture Screenshot',
          opacity: 1,
        },
      ];

      const flawedUpdate = await callJsonTool('update_draft', {
        boardId: initialBoard.boardId,
        draftId,
        shapes: flawedShapes,
      });
      expect(flawedUpdate.isError).toBe(false);
      expect(flawedUpdate.data.shapeCount).toBe(6);

      // 5. check_board_layout detects all 4 issue categories and persists layoutReport on draft
      const check1 = await callJsonTool('check_board_layout', {
        boardId: initialBoard.boardId,
        draftId,
      });
      expect(check1.isError).toBe(false);
      const report1 = check1.data as unknown as BoardLayoutCheckReport;
      expect(report1.ok).toBe(false);
      expect(report1.countsByCode.node_overlap).toBeGreaterThanOrEqual(1);
      expect(report1.countsByCode.text_overflow).toBeGreaterThanOrEqual(1);
      expect(report1.countsByCode.frame_out_of_bounds).toBeGreaterThanOrEqual(1);
      expect(report1.countsByCode.dangling_connector).toBeGreaterThanOrEqual(1);

      const persistedDraft1 = await draftService.getDraft('org_alpha', initialBoard.boardId, draftId);
      expect(persistedDraft1?.layoutReport).toBeTruthy();
      expect(
        (persistedDraft1?.layoutReport as { issueCount?: number } | null)?.issueCount,
      ).toBe(report1.issueCount);

      // 6. Apply suggested fixes via update_draft ops -> re-run check_board_layout => ok: true, issueCount: 0
      const overlapIssue = report1.issues.find((i) => i.code === 'node_overlap');
      const overflowIssue = report1.issues.find((i) => i.code === 'text_overflow');
      expect(overlapIssue?.suggestion.translate).toBeDefined();
      expect(overflowIssue?.suggestion.minSize).toBeDefined();

      const minW = Math.max(360, Math.ceil((overflowIssue!.suggestion.minSize!.minWidth + 24) / 24) * 24);
      const minH = Math.max(96, Math.ceil((overflowIssue!.suggestion.minSize!.minHeight + 24) / 24) * 24);

      const fixUpdate = await callJsonTool('update_draft', {
        boardId: initialBoard.boardId,
        draftId,
        ops: {
          updateShapes: [
            {
              id: 'frame-backend',
              x: 96,
              y: 96,
              width: 720,
              height: 240,
            },
            {
              id: 'node-gateway',
              x: 128,
              y: 168,
              width: 216,
              height: 96,
            },
            {
              id: 'node-worker',
              x: 432,
              y: 168,
              width: 240,
              height: 96,
            },
            {
              id: 'node-tiny-text',
              x: 96,
              y: 420,
              width: minW,
              height: minH,
            },
            {
              id: 'edge-broken',
              endBindingId: 'node-worker',
              points: [344, 216, 432, 216],
            },
          ],
        },
      });
      expect(fixUpdate.isError).toBe(false);

      const check2 = await callJsonTool('check_board_layout', {
        boardId: initialBoard.boardId,
        draftId,
      });
      expect(check2.isError).toBe(false);
      expect(check2.data.ok).toBe(true);
      expect(check2.data.issueCount).toBe(0);

      // 7. render_board_preview (full draft + frameId crop + dark theme) with zero outbound fetch
      const outboundUrls: string[] = [];
      globalThis.fetch = ((input: RequestInfo | URL) => {
        outboundUrls.push(String(input));
        throw new Error(`SSRF violation: unexpected outbound fetch to ${String(input)}`);
      }) as typeof fetch;

      const fullPreviewRpc = await callRpc({
        jsonrpc: '2.0',
        id: 'preview-full',
        method: 'tools/call',
        params: {
          name: 'render_board_preview',
          arguments: {
            boardId: initialBoard.boardId,
            draftId,
          },
        },
      });
      expect(fullPreviewRpc.result.isError).toBeUndefined();
      const imageBlock = fullPreviewRpc.result.content.find(
        (b): b is { type: 'image'; data: string; mimeType: string } => b.type === 'image',
      );
      const metaBlock = fullPreviewRpc.result.content.find(
        (b): b is { type: 'text'; text: string } => b.type === 'text',
      );
      expect(imageBlock).toBeDefined();
      expect(imageBlock!.mimeType).toBe('image/png');
      const pngBytes = Buffer.from(imageBlock!.data, 'base64');
      expect(pngBytes[0]).toBe(0x89);
      expect(pngBytes[1]).toBe(0x50);
      expect(pngBytes[2]).toBe(0x4e);
      expect(pngBytes[3]).toBe(0x47);
      const fullMeta = JSON.parse(metaBlock!.text) as {
        boardId: string;
        draftId: string | null;
        width: number;
        height: number;
        shapeCount: number;
        croppedBy: string;
        theme: string;
      };
      expect(fullMeta.boardId).toBe(initialBoard.boardId);
      expect(fullMeta.draftId).toBe(draftId);
      expect(fullMeta.width).toBeLessThanOrEqual(1280);
      expect(fullMeta.height).toBeLessThanOrEqual(800);
      expect(fullMeta.shapeCount).toBe(6);
      expect(fullMeta.croppedBy).toBe('full');
      expect(fullMeta.theme).toBe('light');

      // Frame focus crop + dark theme
      const framePreviewRpc = await callRpc({
        jsonrpc: '2.0',
        id: 'preview-frame',
        method: 'tools/call',
        params: {
          name: 'render_board_preview',
          arguments: {
            boardId: initialBoard.boardId,
            draftId,
            frameId: 'frame-backend',
            theme: 'dark',
          },
        },
      });
      expect(framePreviewRpc.result.isError).toBeUndefined();
      const frameMetaBlock = framePreviewRpc.result.content.find(
        (b): b is { type: 'text'; text: string } => b.type === 'text',
      );
      const frameMeta = JSON.parse(frameMetaBlock!.text) as {
        croppedBy: string;
        theme: string;
        width: number;
        height: number;
      };
      expect(frameMeta.croppedBy).toBe('frame');
      expect(frameMeta.theme).toBe('dark');
      expect(frameMeta.width).toBeLessThanOrEqual(1280);
      expect(frameMeta.height).toBeLessThanOrEqual(800);

      // Unknown frameId returns clean MCP error
      const missingFrame = await callJsonTool('render_board_preview', {
        boardId: initialBoard.boardId,
        draftId,
        frameId: 'frame-does-not-exist',
      });
      expect(missingFrame.isError).toBe(true);
      expect(String(missingFrame.data.error)).toContain('frame-does-not-exist');

      // Invalid bbox returns clean MCP error
      const badBbox = await callJsonTool('render_board_preview', {
        boardId: initialBoard.boardId,
        draftId,
        bbox: { x: 0, y: 0, width: -50, height: 100 },
      });
      expect(badBbox.isError).toBe(true);

      // Zero outbound fetch calls during rendering!
      expect(outboundUrls).toEqual([]);
      globalThis.fetch = ORIGINAL_FETCH;

      // AC-18 Cross-tenant RBAC isolation: other-workspace api_token MUST be rejected
      const intruderPreview = await callJsonTool(
        'render_board_preview',
        {
          boardId: initialBoard.boardId,
          draftId,
          boardOwnerId: 'org_alpha',
        },
        intruderToken.rawToken,
      );
      expect(intruderPreview.isError).toBe(true);
      expect(String(intruderPreview.data.error)).toMatch(/Forbidden|not found/i);

      const intruderLayout = await callJsonTool(
        'check_board_layout',
        {
          boardId: initialBoard.boardId,
          draftId,
          boardOwnerId: 'org_alpha',
        },
        intruderToken.rawToken,
      );
      expect(intruderLayout.isError).toBe(true);
      expect(String(intruderLayout.data.error)).toMatch(/Forbidden|not found/i);

      // Same-actor cross-workspace API token isolation: user_alice's ws_beta token MUST be blocked
      // from reading/mutating org_alpha's board_p3_loop with OR without boardOwnerId, even though
      // user_alice is an editor in board_members!
      for (const toolCheck of [
        { name: 'read_board', args: { boardId: initialBoard.boardId } },
        { name: 'list_drafts', args: { boardId: initialBoard.boardId } },
        { name: 'check_board_layout', args: { boardId: initialBoard.boardId, draftId } },
        { name: 'render_board_preview', args: { boardId: initialBoard.boardId, draftId } },
        { name: 'create_draft', args: { boardId: initialBoard.boardId, title: 'Bypass Attempt' } },
        {
          name: 'update_draft',
          args: { boardId: initialBoard.boardId, draftId, title: 'Bypass Attempt' },
        },
        { name: 'submit_draft', args: { boardId: initialBoard.boardId, draftId } },
        {
          name: 'append_shapes_to_board',
          args: {
            boardId: initialBoard.boardId,
            shapes: [{ id: 'bypass-1', type: 'sticky', text: 'Bypass' }],
          },
        },
        {
          name: 'upsert_article',
          args: {
            boardId: initialBoard.boardId,
            title: 'Bypass Article',
            markdown: '# Bypass',
          },
        },
      ]) {
        const withOwner = await callJsonTool(
          toolCheck.name,
          { ...toolCheck.args, boardOwnerId: 'org_alpha' },
          aliceBetaWorkspaceToken.rawToken,
        );
        expect(withOwner.isError).toBe(true);
        expect(String(withOwner.data.error)).toMatch(/Forbidden/i);

        const withoutOwner = await callJsonTool(
          toolCheck.name,
          toolCheck.args,
          aliceBetaWorkspaceToken.rawToken,
        );
        expect(withoutOwner.isError).toBe(true);
        expect(String(withoutOwner.data.error)).toMatch(/Forbidden|not found/i);
      }

      // Meanwhile, user_alice's interactive Clerk session STILL succeeds on org_alpha!
      const clerkCheck = await callJsonTool(
        'check_board_layout',
        { boardId: initialBoard.boardId, draftId, boardOwnerId: 'org_alpha' },
        'clerk-human-alice',
      );
      expect(clerkCheck.isError).toBe(false);

      // 8. submit_draft transitions to ready_for_review, broadcasts 0x03 draft_event, returns reviewUrl
      const submitRes = await callJsonTool('submit_draft', {
        boardId: initialBoard.boardId,
        draftId,
        title: 'Phase 3 Microservices Architecture (Verified)',
        summary: 'Layout verified with 0 issues and PNG preview inspected.',
      });
      expect(submitRes.isError).toBe(false);
      expect(submitRes.data.status).toBe('ready_for_review');
      expect(submitRes.data.reviewUrl).toContain(
        `/boards/${initialBoard.boardId}?draft=${draftId}`,
      );
      expect((submitRes.data.layoutReport as BoardLayoutCheckReport).ok).toBe(true);
      expect((submitRes.data.layoutReport as BoardLayoutCheckReport).issueCount).toBe(0);

      const readyEvent = humanSocket.controlEvents.find(
        (ev) => ev.type === 'draft_event' && ev.action === 'ready_for_review',
      );
      expect(readyEvent).toBeDefined();

      // 9. Human collaborator merges the submitted draft via REST -> live shapes updated + board_versions provenance
      const mergeRes = await app.request(
        `/api/boards/${initialBoard.boardId}/drafts/${draftId}/merge`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer clerk-human-alice',
          },
          body: JSON.stringify({}),
        },
      );
      expect(mergeRes.status).toBe(200);
      const mergeJson = (await mergeRes.json()) as {
        ok: boolean;
        draft: { status: string };
      };
      expect(mergeJson.ok).toBe(true);
      expect(mergeJson.draft.status).toBe('merged');

      // Verify live board shapes match fixed draft
      const liveBoard = boardStore.get(`org_alpha:${initialBoard.boardId}`)!;
      const liveShapes = (liveBoard.snapshot as { shapes: Array<{ id: string }> }).shapes;
      expect(liveShapes.map((s) => s.id).sort()).toEqual([
        'edge-broken',
        'frame-backend',
        'img-ssrf-probe',
        'node-gateway',
        'node-tiny-text',
        'node-worker',
      ]);

      // Verify board_versions recorded mcp_agent provenance, actorName, and changeSummary
      const versions = await versionService.listVersions('org_alpha', initialBoard.boardId, {
        limit: 10,
      });
      const agentVersion = versions.find((v) => v.actorType === 'mcp_agent');
      expect(agentVersion).toBeDefined();
      expect(agentVersion!.actorName).toBe('Claude Harness Agent');
      expect(agentVersion!.sourceDraftId).toBe(draftId);
      expect(agentVersion!.changeSummary).toBeDefined();
      expect(agentVersion!.changeSummary!.added).toBe(6);
      expect(agentVersion!.changeSummary!.deleted).toBe(1);
    } finally {
      await roomManager.shutdown();
    }
  });
});
