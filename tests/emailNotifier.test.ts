import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  clearBoardPermissionListenersForTests,
  createBoardAccessService,
  createInMemoryBoardAccessRepository,
  type BoardAccessBoardRecord,
  type BoardMemberRecord,
} from '../server/boardAccess';
import {
  createBoardCommentService,
  createInMemoryBoardCommentRepository,
} from '../server/boardComments';
import type { AuthResult, AuthScope } from '../server/lib/auth';
import {
  buildBoardDeepLink,
  DEFAULT_PUBLIC_APP_URL,
  DEFAULT_RESEND_FROM_EMAIL,
  dispatchNotificationSafely,
  escapeHtml,
  isResendConfigured,
  MAX_COMMENT_EMAIL_RECIPIENTS,
  MAX_COMMENT_SNIPPET_LENGTH,
  RESEND_API_ENDPOINT,
  resolveSafeAppBaseUrl,
  sanitizeBaseUrl,
  sendBoardCommentEmail,
  sendBoardInviteEmail,
} from '../server/lib/emailNotifier';
import { createBoardCommentsRoutes } from '../server/routes/boardComments';
import { createCollaborationRoutes } from '../server/routes/collaboration';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_RESEND_KEY = process.env.RESEND_API_KEY;
const ORIGINAL_RESEND_FROM = process.env.RESEND_FROM_EMAIL;
const ORIGINAL_PUBLIC_APP_URL = process.env.PUBLIC_APP_URL;

type CapturedResendRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: {
    from: string;
    to: string[];
    subject: string;
    html: string;
    text: string;
  };
  hasSignal: boolean;
};

function createMockResendFetch(options: {
  status?: number;
  responseBody?: unknown;
  throwError?: Error;
} = {}) {
  const requests: CapturedResendRequest[] = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rawHeaders = init?.headers;
    const headers: Record<string, string> = {};
    if (rawHeaders instanceof Headers) {
      rawHeaders.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
    } else if (rawHeaders && typeof rawHeaders === 'object' && !Array.isArray(rawHeaders)) {
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (typeof value === 'string') headers[key.toLowerCase()] = value;
      }
    }
    const parsedBody =
      typeof init?.body === 'string' ? JSON.parse(init.body) : {};

    requests.push({
      url,
      method: init?.method ?? 'GET',
      headers,
      body: parsedBody,
      hasSignal: Boolean(init?.signal),
    });

    if (options.throwError) {
      throw options.throwError;
    }

    const status = options.status ?? 200;
    const payload =
      options.responseBody !== undefined
        ? options.responseBody
        : status >= 200 && status < 300
          ? { id: `re_msg_${requests.length}` }
          : { message: 'Upstream Resend error' };

    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  return { mockFetch, requests };
}

async function flushAsyncWork(ms = 25): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  if (ORIGINAL_RESEND_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = ORIGINAL_RESEND_KEY;
  if (ORIGINAL_RESEND_FROM === undefined) delete process.env.RESEND_FROM_EMAIL;
  else process.env.RESEND_FROM_EMAIL = ORIGINAL_RESEND_FROM;
  if (ORIGINAL_PUBLIC_APP_URL === undefined) delete process.env.PUBLIC_APP_URL;
  else process.env.PUBLIC_APP_URL = ORIGINAL_PUBLIC_APP_URL;
  clearBoardPermissionListenersForTests();
});

describe('emailNotifier unit tests', () => {
  test('formats Resend board invite request with Authorization, bilingual role, and encoded deep link', async () => {
    const { mockFetch, requests } = createMockResendFetch();

    const result = await sendBoardInviteEmail(
      {
        toEmail: '  Bob@Example.COM  ',
        inviterName: 'Alice Admin',
        boardTitle: 'Q4 System Architecture',
        boardId: 'board/alpha 1',
        boardOwnerId: 'org_team+1',
        role: 'editor',
        baseUrl: 'https://whiteboard.cattenbox.com/',
      },
      {
        apiKey: 're_test_secret_123',
        fetchImpl: mockFetch,
      },
    );

    expect(result).toEqual({ sent: true, id: 're_msg_1' });
    expect(requests).toHaveLength(1);

    const req = requests[0];
    expect(req.url).toBe(RESEND_API_ENDPOINT);
    expect(req.method).toBe('POST');
    expect(req.headers.authorization).toBe('Bearer re_test_secret_123');
    expect(req.headers['content-type']).toBe('application/json');
    expect(req.hasSignal).toBe(true);
    expect(req.body.from).toBe(DEFAULT_RESEND_FROM_EMAIL);
    expect(req.body.to).toEqual(['bob@example.com']);
    expect(req.body.subject).toContain('Alice Admin');
    expect(req.body.subject).toContain('Q4 System Architecture');

    const expectedUrl =
      'https://whiteboard.cattenbox.com/boards/board%2Falpha%201?owner=org_team%2B1';
    expect(req.body.html).toContain(expectedUrl);
    expect(req.body.html).toContain('Editor · 可编辑');
    expect(req.body.text).toContain(expectedUrl);
    expect(req.body.text).toContain('Editor · 可编辑');
  });

  test('supports custom RESEND_FROM_EMAIL and formats comment & reply emails with snippet truncation', async () => {
    const { mockFetch, requests } = createMockResendFetch();
    const longBody = `${'A'.repeat(MAX_COMMENT_SNIPPET_LENGTH + 45)} tail`;

    const result = await sendBoardCommentEmail(
      {
        toEmail: 'owner@cattenbox.com',
        recipientName: 'Lin',
        commenterName: 'Carol',
        boardTitle: 'Design Critique',
        boardId: 'board-42',
        boardOwnerId: 'user_owner_1',
        commentBody: longBody,
        isReply: true,
        baseUrl: 'https://whiteboard.cattenbox.com',
      },
      {
        apiKey: 're_test_key',
        fromEmail: 'Whiteboard Alerts <alerts@cattenbox.com>',
        fetchImpl: mockFetch,
      },
    );

    expect(result.sent).toBe(true);
    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req.body.from).toBe('Whiteboard Alerts <alerts@cattenbox.com>');
    expect(req.body.subject).toContain('replied');
    expect(req.body.html).toContain('Hi Lin,');
    expect(req.body.html).toContain('New reply on Design Critique');
    expect(req.body.html).toContain('…');
    expect(req.body.html).not.toContain('tail');
    expect(req.body.text).toContain('https://whiteboard.cattenbox.com/boards/board-42?owner=user_owner_1');
    expect(req.body.text).not.toContain('tail');
  });

  test('strictly escapes XSS/HTML payloads in boardTitle, commentBody, names, and URLs', async () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'quoted'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;',
    );

    const { mockFetch, requests } = createMockResendFetch();
    const evilTitle = `<script>alert(1)</script><a href="https://evil.test">Phish</a>`;
    const evilComment = `<img src=x onerror="alert('xss')"> & <a href="https://evil.test">Click</a>`;

    await sendBoardInviteEmail(
      {
        toEmail: 'target@example.com',
        inviterName: `<b>Attacker</b>`,
        boardTitle: evilTitle,
        boardId: 'b1',
        boardOwnerId: 'user_1',
        role: 'viewer',
        baseUrl: 'https://whiteboard.cattenbox.com',
      },
      { apiKey: 're_test_key', fetchImpl: mockFetch },
    );

    await sendBoardCommentEmail(
      {
        toEmail: 'target@example.com',
        recipientName: `<svg onload=alert(1)>`,
        commenterName: `<i>Evil</i>`,
        boardTitle: evilTitle,
        boardId: 'b1',
        boardOwnerId: 'user_1',
        commentBody: evilComment,
        isReply: false,
        baseUrl: 'https://whiteboard.cattenbox.com',
      },
      { apiKey: 're_test_key', fetchImpl: mockFetch },
    );

    expect(requests).toHaveLength(2);
    for (const req of requests) {
      expect(req.body.html).not.toContain('<script>');
      expect(req.body.html).not.toContain('<a href="https://evil.test">');
      expect(req.body.html).not.toContain('<img ');
      expect(req.body.html).not.toContain('<svg ');
      expect(req.body.html).not.toContain('<b>Attacker</b>');
      expect(req.body.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(req.body.html).toContain('&lt;a href=&quot;https://evil.test&quot;&gt;');
    }
    expect(requests[1].body.html).toContain('&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;');
  });

  test('validates baseUrl strictly and rejects untrusted Host / Origin / X-Forwarded-Host injection', () => {
    expect(sanitizeBaseUrl('https://whiteboard.cattenbox.com///')).toBe('https://whiteboard.cattenbox.com');
    expect(sanitizeBaseUrl('http://localhost:5173/')).toBe('http://localhost:5173');
    expect(sanitizeBaseUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeBaseUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeBaseUrl('ftp://whiteboard.cattenbox.com')).toBeNull();
    expect(sanitizeBaseUrl('https://user:pass@whiteboard.cattenbox.com')).toBeNull();
    expect(sanitizeBaseUrl('https://whiteboard.cattenbox.com\r\nBcc:evil@x.com')).toBeNull();

    // Invalid baseUrl passed to buildBoardDeepLink falls back to DEFAULT_PUBLIC_APP_URL
    expect(buildBoardDeepLink('javascript:alert(1)', 'b1', 'user_1', {})).toBe(
      `${DEFAULT_PUBLIC_APP_URL}/boards/b1?owner=user_1`,
    );

    // Untrusted Host / Origin / X-Forwarded-Host MUST be rejected
    expect(
      resolveSafeAppBaseUrl({
        headers: {
          host: 'evil.attacker.com',
          origin: 'https://phish.attacker.com',
          'x-forwarded-host': 'spoofed.attacker.com',
          'x-forwarded-proto': 'https',
        },
        env: { TRUSTED_PROXY_HOPS: '1' },
      }),
    ).toBe(DEFAULT_PUBLIC_APP_URL);

    // Allowed CORS origin is accepted when PUBLIC_APP_URL is unset
    expect(
      resolveSafeAppBaseUrl({
        headers: { origin: 'http://localhost:5173' },
        env: { CORS_ORIGINS: 'http://localhost:5173,https://staging.cattenbox.com' },
      }),
    ).toBe('http://localhost:5173');

    // Trusted X-Forwarded-Host is accepted ONLY when in allowed origins AND TRUSTED_PROXY_HOPS > 0
    expect(
      resolveSafeAppBaseUrl({
        headers: {
          'x-forwarded-host': 'staging.cattenbox.com',
          'x-forwarded-proto': 'https',
        },
        env: {
          CORS_ORIGINS: 'https://staging.cattenbox.com',
          TRUSTED_PROXY_HOPS: '1',
        },
      }),
    ).toBe('https://staging.cattenbox.com');

    expect(
      resolveSafeAppBaseUrl({
        headers: {
          'x-forwarded-host': 'staging.cattenbox.com',
          'x-forwarded-proto': 'https',
        },
        env: {
          CORS_ORIGINS: 'https://staging.cattenbox.com',
          TRUSTED_PROXY_HOPS: '0',
        },
      }),
    ).toBe(DEFAULT_PUBLIC_APP_URL);

    // PUBLIC_APP_URL always takes precedence over request headers
    expect(
      resolveSafeAppBaseUrl({
        headers: { origin: 'http://localhost:5173', host: 'evil.test' },
        env: {
          PUBLIC_APP_URL: 'https://app.cattenbox.com/',
          CORS_ORIGINS: 'http://localhost:5173',
        },
      }),
    ).toBe('https://app.cattenbox.com');
  });

  test('no-ops cleanly without calling fetch when RESEND_API_KEY is unset', async () => {
    delete process.env.RESEND_API_KEY;
    expect(isResendConfigured()).toBe(false);

    const { mockFetch, requests } = createMockResendFetch();

    const inviteRes = await sendBoardInviteEmail(
      {
        toEmail: 'bob@example.com',
        inviterName: 'Alice',
        boardTitle: 'Roadmap',
        boardId: 'b1',
        boardOwnerId: 'user_1',
        role: 'editor',
      },
      { fetchImpl: mockFetch, env: {} },
    );
    expect(inviteRes).toEqual({ sent: false, reason: 'disabled' });

    const commentRes = await sendBoardCommentEmail(
      {
        toEmail: 'bob@example.com',
        commenterName: 'Alice',
        boardTitle: 'Roadmap',
        boardId: 'b1',
        boardOwnerId: 'user_1',
        commentBody: 'Hello',
        isReply: false,
      },
      { fetchImpl: mockFetch, env: {} },
    );
    expect(commentRes).toEqual({ sent: false, reason: 'disabled' });
    expect(requests).toHaveLength(0);
  });

  test('handles Resend 500, network errors, and dispatchNotificationSafely rejections without throwing', async () => {
    const serverError = createMockResendFetch({ status: 500, responseBody: { message: 'boom' } });
    const res500 = await sendBoardInviteEmail(
      {
        toEmail: 'bob@example.com',
        inviterName: 'Alice',
        boardTitle: 'Roadmap',
        boardId: 'b1',
        boardOwnerId: 'user_1',
        role: 'commenter',
      },
      { apiKey: 're_test_key', fetchImpl: serverError.mockFetch },
    );
    expect(res500.sent).toBe(false);
    if (!res500.sent) {
      expect(res500.reason).toBe('api_error');
      expect(res500.status).toBe(500);
    }

    const netError = createMockResendFetch({ throwError: new Error('ECONNRESET') });
    const resNet = await sendBoardCommentEmail(
      {
        toEmail: 'bob@example.com',
        commenterName: 'Alice',
        boardTitle: 'Roadmap',
        boardId: 'b1',
        boardOwnerId: 'user_1',
        commentBody: 'Hello',
        isReply: false,
      },
      { apiKey: 're_test_key', fetchImpl: netError.mockFetch },
    );
    expect(resNet.sent).toBe(false);
    if (!resNet.sent) {
      expect(resNet.reason).toBe('network_error');
    }

    // dispatchNotificationSafely MUST absorb rejections with zero unhandledRejection events
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      dispatchNotificationSafely(Promise.reject(new Error('Simulated Resend crash')), {
        event: 'unit_test',
      });
      await flushAsyncWork();
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('Route integration: POST /api/boards/:boardId/collaborators email notifications', () => {
  const ACTORS: Record<string, AuthScope> = {
    'owner-token': {
      actorUserId: 'user_alice',
      actorEmail: 'alice@cattenbox.com',
      actorEmailVerified: true,
      actorName: 'Alice Owner',
      dataOwnerId: 'user_alice',
      workspaceId: 'default',
      authType: 'clerk',
      claims: {
        sub: 'user_alice',
        email: 'alice@cattenbox.com',
        email_verified: true,
        name: 'Alice Owner',
      },
    },
  };

  function setupCollaborationApp(boardName = 'Product <script>alert(1)</script> Board') {
    const now = new Date('2026-12-03T08:00:00.000Z');
    const board: BoardAccessBoardRecord = {
      userId: 'user_alice',
      workspaceId: 'default',
      projectId: 'default',
      boardId: 'board-invite-1',
      name: boardName,
      revision: 1,
      snapshot: {},
      publicShareId: null,
      sharedAt: null,
      shareIncludesArticles: false,
      allowPublicComments: false,
      createdAt: now,
      updatedAt: now,
    };

    const repo = createInMemoryBoardAccessRepository({
      boards: [board],
      premiumOwners: ['user_alice'],
    });
    const accessService = createBoardAccessService(repo, { now: () => now });

    const app = new Hono();
    app.route(
      '/api',
      createCollaborationRoutes({
        accessService,
        authenticate: async (authHeader): Promise<AuthResult> => {
          const token = authHeader?.replace(/^Bearer\s+/i, '').trim() ?? '';
          const scope = ACTORS[token];
          return scope ? { ok: true, scope } : { ok: false, status: 401, error: 'Unauthorized' };
        },
        verifyOrgMembership: async () => false,
        now: () => now,
      }),
    );

    return { app, repo };
  }

  test('sends escaped invite email via Resend on invite & re-invite, rejects forged Host header, and skips self-invite', async () => {
    process.env.RESEND_API_KEY = 're_live_route_test';
    delete process.env.PUBLIC_APP_URL;

    const { mockFetch, requests } = createMockResendFetch();
    globalThis.fetch = mockFetch;

    const { app } = setupCollaborationApp();

    // 1. Invite external collaborator with spoofed Host/X-Forwarded-Host headers
    const inviteRes = await app.request('/api/boards/board-invite-1/collaborators', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
        Host: 'evil.phishing.test',
        'X-Forwarded-Host': 'evil.phishing.test',
        Origin: 'https://evil.phishing.test',
      },
      body: JSON.stringify({ email: 'Bob@Partner.io', role: 'editor' }),
    });
    expect(inviteRes.status).toBe(201);
    const inviteData = (await inviteRes.json()) as {
      collaborator: { memberId: string; invitedEmail: string; role: string };
      emailNotificationQueued: boolean;
    };
    expect(inviteData.collaborator.invitedEmail).toBe('bob@partner.io');
    expect(inviteData.emailNotificationQueued).toBe(true);

    await flushAsyncWork();
    expect(requests).toHaveLength(1);
    expect(requests[0].headers.authorization).toBe('Bearer re_live_route_test');
    expect(requests[0].body.to).toEqual(['bob@partner.io']);
    expect(requests[0].body.html).toContain(
      'https://whiteboard.cattenbox.com/boards/board-invite-1?owner=user_alice',
    );
    expect(requests[0].body.html).not.toContain('evil.phishing.test');
    expect(requests[0].body.html).not.toContain('<script>');
    expect(requests[0].body.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(requests[0].body.html).toContain('Editor · 可编辑');

    // 2. Self-invite MUST be suppressed (no email sent)
    const selfInviteRes = await app.request('/api/boards/board-invite-1/collaborators', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: 'ALICE@cattenbox.com', role: 'owner' }),
    });
    expect(selfInviteRes.status).toBe(201);
    const selfInviteData = (await selfInviteRes.json()) as { emailNotificationQueued: boolean };
    expect(selfInviteData.emailNotificationQueued).toBe(false);

    await flushAsyncWork();
    expect(requests).toHaveLength(1);

    // 3. Revoke & re-invite collaborator sends updated role notification
    const revokeRes = await app.request(
      `/api/boards/board-invite-1/collaborators/${inviteData.collaborator.memberId}`,
      {
        method: 'DELETE',
        headers: { Authorization: 'Bearer owner-token' },
      },
    );
    expect(revokeRes.status).toBe(200);

    const reinviteRes = await app.request('/api/boards/board-invite-1/collaborators', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: 'bob@partner.io', role: 'commenter' }),
    });
    expect(reinviteRes.status).toBe(201);

    await flushAsyncWork();
    expect(requests).toHaveLength(2);
    expect(requests[1].body.to).toEqual(['bob@partner.io']);
    expect(requests[1].body.html).toContain('Commenter · 可评论');
  });

  test('returns 201 and zero unhandled rejections when Resend returns 500 or network throws', async () => {
    process.env.RESEND_API_KEY = 're_live_route_test';
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const { app } = setupCollaborationApp('Resilience Board');

      // Resend 500
      const fail500 = createMockResendFetch({ status: 500 });
      globalThis.fetch = fail500.mockFetch;

      const res1 = await app.request('/api/boards/board-invite-1/collaborators', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer owner-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: 'carol@partner.io', role: 'viewer' }),
      });
      expect(res1.status).toBe(201);
      await flushAsyncWork();
      expect(fail500.requests).toHaveLength(1);

      // Network error
      const failNet = createMockResendFetch({ throwError: new Error('Network unreachable') });
      globalThis.fetch = failNet.mockFetch;

      const res2 = await app.request('/api/boards/board-invite-1/collaborators', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer owner-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: 'dave@partner.io', role: 'editor' }),
      });
      expect(res2.status).toBe(201);
      await flushAsyncWork();
      expect(failNet.requests).toHaveLength(1);
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('Route integration: POST /api/boards/:boardId/comments email notifications', () => {
  const ACTORS: Record<string, AuthScope> = {
    'owner-token': {
      actorUserId: 'user_owner',
      actorEmail: 'owner@cattenbox.com',
      actorEmailVerified: true,
      actorName: 'Alice Owner',
      dataOwnerId: 'user_owner',
      workspaceId: 'default',
      authType: 'clerk',
      claims: {
        sub: 'user_owner',
        email: 'owner@cattenbox.com',
        email_verified: true,
        name: 'Alice Owner',
      },
    },
    'bob-token': {
      actorUserId: 'user_bob',
      actorEmail: 'bob@team.io',
      actorEmailVerified: true,
      actorName: 'Bob Editor',
      dataOwnerId: 'user_bob',
      workspaceId: 'default',
      authType: 'clerk',
      claims: {
        sub: 'user_bob',
        email: 'bob@team.io',
        email_verified: true,
        name: 'Bob Editor',
      },
    },
    'carol-token': {
      actorUserId: 'user_carol',
      actorEmail: 'carol@team.io',
      actorEmailVerified: true,
      actorName: 'Carol Commenter',
      dataOwnerId: 'user_carol',
      workspaceId: 'default',
      authType: 'clerk',
      claims: {
        sub: 'user_carol',
        email: 'carol@team.io',
        email_verified: true,
        name: 'Carol Commenter',
      },
    },
  };

  function setupCommentsApp(extraMembers: BoardMemberRecord[] = []) {
    const now = new Date('2026-12-03T08:00:00.000Z');
    const board: BoardAccessBoardRecord = {
      userId: 'user_owner',
      workspaceId: 'default',
      projectId: 'default',
      boardId: 'board-cmt-1',
      name: 'Canvas Feedback Board',
      revision: 1,
      snapshot: {},
      publicShareId: null,
      sharedAt: null,
      shareIncludesArticles: false,
      allowPublicComments: false,
      createdAt: now,
      updatedAt: now,
    };

    const baseMembers: BoardMemberRecord[] = [
      {
        memberId: 'mbr_bob',
        boardOwnerId: 'user_owner',
        boardId: 'board-cmt-1',
        memberUserId: 'user_bob',
        invitedEmail: 'bob@team.io',
        role: 'editor',
        status: 'active',
        inviteTokenHash: null,
        invitedBy: 'user_owner',
        acceptedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        memberId: 'mbr_carol',
        boardOwnerId: 'user_owner',
        boardId: 'board-cmt-1',
        memberUserId: 'user_carol',
        invitedEmail: 'carol@team.io',
        role: 'commenter',
        status: 'active',
        inviteTokenHash: null,
        invitedBy: 'user_owner',
        acceptedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        memberId: 'mbr_pending',
        boardOwnerId: 'user_owner',
        boardId: 'board-cmt-1',
        memberUserId: null,
        invitedEmail: 'pending@team.io',
        role: 'viewer',
        status: 'pending',
        inviteTokenHash: null,
        invitedBy: 'user_owner',
        acceptedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      ...extraMembers,
    ];

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [board],
      members: baseMembers,
      premiumOwners: ['user_owner'],
    });
    const accessService = createBoardAccessService(accessRepo, { now: () => now });

    const commentRepo = createInMemoryBoardCommentRepository([
      {
        userId: 'user_owner',
        boardId: 'board-cmt-1',
        publicShareId: null,
        sharedAt: null,
        shareIncludesArticles: false,
        allowPublicComments: false,
      },
    ]);
    const commentService = createBoardCommentService(commentRepo, { now: () => now });

    const clerkProfiles: Record<string, { email: string; emailVerified: boolean; name: string }> = {
      user_owner: { email: 'owner@cattenbox.com', emailVerified: true, name: 'Alice Owner' },
      user_bob: { email: 'bob@team.io', emailVerified: true, name: 'Bob Editor' },
    };

    const app = new Hono();
    app.route(
      '/api',
      createBoardCommentsRoutes({
        service: commentService,
        authenticate: async (authHeader): Promise<AuthResult> => {
          const token = authHeader?.replace(/^Bearer\s+/i, '').trim() ?? '';
          const scope = ACTORS[token];
          return scope ? { ok: true, scope } : { ok: false, status: 401, error: 'Unauthorized' };
        },
        resolveAccess: accessService.resolveBoardAccess,
        listBoardMembers: (ownerId, bId) => accessRepo.listMembersByBoard(ownerId, bId),
        resolveUserProfile: async (userId) => clerkProfiles[userId] ?? null,
        onCommentEvent: () => {},
      }),
    );

    return { app };
  }

  test('notifies board owner on collaborator comment, notifies parent author on reply, and suppresses self-notifications', async () => {
    process.env.RESEND_API_KEY = 're_comment_test';
    const { mockFetch, requests } = createMockResendFetch();
    globalThis.fetch = mockFetch;

    const { app } = setupCommentsApp();

    // 1. Owner comments on own board -> NO self-notification
    const selfPost = await app.request('/api/boards/board-cmt-1/comments', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        x: 10,
        y: 20,
        body: 'Note to self @owner@cattenbox.com',
      }),
    });
    expect(selfPost.status).toBe(200);
    await flushAsyncWork();
    expect(requests).toHaveLength(0);

    // 2. Bob comments on Alice's personal board -> notifies Alice (board owner)
    const bobPost = await app.request('/api/boards/board-cmt-1/comments?owner=user_owner', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer bob-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        x: 100,
        y: 200,
        body: 'Can we align this <script>alert(1)</script> node?',
      }),
    });
    expect(bobPost.status).toBe(200);
    const { comment: bobComment } = (await bobPost.json()) as {
      comment: { commentId: string };
    };
    await flushAsyncWork();
    expect(requests).toHaveLength(1);
    expect(requests[0].body.to).toEqual(['owner@cattenbox.com']);
    expect(requests[0].body.subject).toContain('Bob Editor commented');
    expect(requests[0].body.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(requests[0].body.html).not.toContain('<script>');

    // 3. Carol replies to Bob's comment -> notifies Bob (parent author) AND Alice (board owner), NOT Carol
    const carolReply = await app.request('/api/boards/board-cmt-1/comments?owner=user_owner', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer carol-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parentCommentId: bobComment.commentId,
        body: 'Agreed! Also ping @carol@team.io @pending@team.io @outsider@evil.test',
      }),
    });
    expect(carolReply.status).toBe(200);
    await flushAsyncWork();

    const replyRecipients = requests.slice(1).flatMap((r) => r.body.to).sort();
    expect(replyRecipients).toEqual(['bob@team.io', 'owner@cattenbox.com']);
    for (const req of requests.slice(1)) {
      expect(req.body.subject).toContain('replied');
    }

    // 4. Bob replies to his OWN comment -> only notifies owner Alice (NOT Bob himself)
    const bobSelfReply = await app.request('/api/boards/board-cmt-1/comments?owner=user_owner', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer bob-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parentCommentId: bobComment.commentId,
        body: 'Updating my own thread',
      }),
    });
    expect(bobSelfReply.status).toBe(200);
    await flushAsyncWork();
    const bobSelfReplyRecipients = requests.slice(3).flatMap((r) => r.body.to);
    expect(bobSelfReplyRecipients).toEqual(['owner@cattenbox.com']);
  });

  test('caps comment email recipients at 5 active mentioned members and stays resilient on Resend failures', async () => {
    process.env.RESEND_API_KEY = 're_comment_cap_test';
    const now = new Date('2026-12-03T08:00:00.000Z');
    const extraMembers: BoardMemberRecord[] = Array.from({ length: 8 }, (_, idx) => ({
      memberId: `mbr_extra_${idx + 1}`,
      boardOwnerId: 'user_owner',
      boardId: 'board-cmt-1',
      memberUserId: `user_extra_${idx + 1}`,
      invitedEmail: `member${idx + 1}@team.io`,
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
    }));

    const { mockFetch, requests } = createMockResendFetch();
    globalThis.fetch = mockFetch;

    const { app } = setupCommentsApp(extraMembers);
    const mentionList = extraMembers.map((m) => `@${m.invitedEmail}`).join(' ');

    const res = await app.request('/api/boards/board-cmt-1/comments', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer owner-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        x: 50,
        y: 60,
        body: `Please review everyone: ${mentionList}`,
      }),
    });
    expect(res.status).toBe(200);
    await flushAsyncWork();

    expect(requests).toHaveLength(MAX_COMMENT_EMAIL_RECIPIENTS);
    const uniqueTo = new Set(requests.flatMap((r) => r.body.to));
    expect(uniqueTo.size).toBe(MAX_COMMENT_EMAIL_RECIPIENTS);

    // Resilience when Resend fails with 500 or network throw
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const failFetch = createMockResendFetch({ throwError: new Error('Resend timeout') });
      globalThis.fetch = failFetch.mockFetch;

      const failRes = await app.request('/api/boards/board-cmt-1/comments?owner=user_owner', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer bob-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ x: 1, y: 2, body: 'Still succeeds when Resend is down' }),
      });
      expect(failRes.status).toBe(200);
      await flushAsyncWork();
      expect(failFetch.requests).toHaveLength(1);
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
