import { describe, expect, test, afterEach } from 'bun:test';
import { Hono } from 'hono';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import {
  CollabFrameType,
  decodeControlFrame,
  encodeArticleSyncFrame,
  type CollabControlEvent,
} from '../shared/collaboration';
import { buildCollaborationEntitlements } from '../server/billing';
import {
  createBoardAccessService,
  createInMemoryBoardAccessRepository,
  type BoardAccessBoardRecord,
} from '../server/boardAccess';
import {
  createInMemoryYjsPersistenceRepository,
  createYjsPersistenceService,
} from '../server/collaboration/yjsPersistence';
import {
  CollaborationRoomManager,
  type CollabSocket,
  type WsPeerData,
} from '../server/collaboration/roomManager';
import { createCollaborationRoutes } from '../server/routes/collaboration';
import { createBoardsRoutes, type BoardsRoutesDeps } from '../server/routes/boards';
import { createArticlesRoutes, type ArticlesRoutesDeps } from '../server/routes/articles';
import { createApiTokensRoutes } from '../server/routes/apiTokens';
import { createBillingRoutes } from '../server/routes/billing';
import { createWorkspacesRoutes } from '../server/routes/workspaces';
import { createAssetsRoutes } from '../server/routes/assets';
import { createAgentsRoutes } from '../server/routes/agents';
import { createMcpRoutes, createInMemoryMcpWorkspaceBackend } from '../server/routes/mcp';
import {
  createApiTokenService,
  createInMemoryApiTokenRepository,
  setApiTokenVerifierForTests,
} from '../server/lib/apiTokens';
import type { AuthResult, AuthScope } from '../server/lib/auth';
import {
  extractClerkActorProfile,
  fetchClerkUserProfile,
  setClerkUserProfileFetcherForTests,
} from '../server/clerkAuth';
import { createWsTicketStore } from '../server/wsTicket';

afterEach(() => {
  setClerkUserProfileFetcherForTests(null);
  setApiTokenVerifierForTests(null);
});

class MockSocket implements CollabSocket {
  readyState = 1;
  sent: Uint8Array[] = [];
  closed: { code?: number; reason?: string } | null = null;

  send(data: string | ArrayBuffer | Uint8Array): number {
    if (typeof data === 'string') {
      this.sent.push(new TextEncoder().encode(data));
    } else if (data instanceof Uint8Array) {
      this.sent.push(new Uint8Array(data));
    } else {
      this.sent.push(new Uint8Array(data));
    }
    return 1;
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closed = { code, reason };
  }

  controlEvents(): CollabControlEvent[] {
    const out: CollabControlEvent[] = [];
    for (const frame of this.sent) {
      if (frame.byteLength > 1 && frame[0] === CollabFrameType.CONTROL) {
        const parsed = decodeControlFrame(frame);
        if (parsed) out.push(parsed);
      }
    }
    return out;
  }
}

const OWNER_ACTOR: AuthScope = {
  actorUserId: 'user_owner',
  actorEmail: 'owner@org-a.com',
  actorEmailVerified: true,
  actorName: 'Owner Alice',
  dataOwnerId: 'org_a',
  workspaceId: 'org_a',
  orgId: 'org_a',
  orgRole: 'org:admin',
  authType: 'clerk',
  claims: {
    sub: 'user_owner',
    email: 'owner@org-a.com',
    email_verified: true,
    org_id: 'org_a',
    org_role: 'org:admin',
  },
};

const ORG_MEMBER_ACTOR: AuthScope = {
  actorUserId: 'user_member',
  actorEmail: 'member@org-a.com',
  actorEmailVerified: true,
  actorName: 'Org Member',
  dataOwnerId: 'org_a',
  workspaceId: 'org_a',
  orgId: 'org_a',
  orgRole: 'org:member',
  authType: 'clerk',
  claims: {
    sub: 'user_member',
    email: 'member@org-a.com',
    email_verified: true,
    org_id: 'org_a',
    org_role: 'org:member',
  },
};

const EXT_EDITOR_ACTOR: AuthScope = {
  actorUserId: 'user_bob',
  actorEmail: 'bob@external.io',
  actorEmailVerified: true,
  actorName: 'Bob External',
  dataOwnerId: 'org_b',
  workspaceId: 'org_b',
  orgId: 'org_b',
  orgRole: 'org:admin',
  authType: 'clerk',
  claims: {
    sub: 'user_bob',
    email: 'bob@external.io',
    email_verified: true,
    org_id: 'org_b',
    org_role: 'org:admin',
  },
};

const EXT_VIEWER_ACTOR: AuthScope = {
  actorUserId: 'user_dave',
  actorEmail: 'dave@external.io',
  actorEmailVerified: true,
  actorName: 'Dave Viewer',
  dataOwnerId: 'user_dave',
  workspaceId: 'default',
  authType: 'clerk',
  claims: {
    sub: 'user_dave',
    email: 'dave@external.io',
    email_verified: true,
  },
};

function makeAuth(actors: Record<string, AuthScope>) {
  return async (authHeader?: string): Promise<AuthResult> => {
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim() ?? '';
    const scope = actors[token];
    if (!scope) return { ok: false, status: 401, error: 'Unauthorized' };
    return { ok: true, scope };
  };
}

describe('PR #70 P0 Security Fixes — Cross-board Article IDOR & Share Link Article Isolation', () => {
  test('forged article card in board snapshot does NOT allow external editor or share-link user to read/edit victim article via REST or WS', async () => {
    const victimArticleId = 'art_secret_board_b';
    const legitArticleId = 'art_legit_board_a';

    // Board A's snapshot contains a FORGED article card referencing Board B's private article!
    const boardASnapshot = {
      boardId: 'board-a',
      name: 'Board A',
      shapes: [
        { id: 's1', type: 'article', x: 0, y: 0, width: 320, height: 220, articleId: legitArticleId, title: 'Legit' },
        { id: 's2', type: 'article', x: 400, y: 0, width: 320, height: 220, articleId: victimArticleId, title: 'Forged' },
      ],
      viewport: { scale: 1, position: { x: 0, y: 0 } },
    };

    const boardRows: BoardAccessBoardRecord[] = [
      {
        userId: 'org_a',
        workspaceId: 'org_a',
        projectId: 'default',
        boardId: 'board-a',
        name: 'Board A',
        snapshot: boardASnapshot,
        revision: 1,
        publicShareId: null,
        sharedAt: null,
        shareIncludeArticles: false,
        updatedAt: new Date(),
      },
      {
        userId: 'org_a',
        workspaceId: 'org_a',
        projectId: 'default',
        boardId: 'board-b',
        name: 'Board B (Private)',
        snapshot: { boardId: 'board-b', shapes: [] },
        revision: 1,
        publicShareId: null,
        sharedAt: null,
        shareIncludeArticles: false,
        updatedAt: new Date(),
      },
    ];

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: boardRows,
      premiumOwners: ['org_a'],
      articles: [
        { userId: 'org_a', articleId: legitArticleId, boardId: 'board-a' },
        { userId: 'org_a', articleId: victimArticleId, boardId: 'board-b' },
      ],
    });
    const accessService = createBoardAccessService(accessRepo);

    // Invite Bob as external editor on Board A ONLY
    await accessRepo.insertMember({
      memberId: 'mem_bob',
      boardOwnerId: 'org_a',
      boardId: 'board-a',
      memberUserId: 'user_bob',
      invitedEmail: 'bob@external.io',
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Share link on Board A with includeArticles = false, and another with includeArticles = true
    await accessRepo.insertShareLink({
      linkId: 'link_no_articles',
      boardOwnerId: 'org_a',
      boardId: 'board-a',
      shareToken: 'tok_no_articles',
      role: 'viewer',
      requireAuth: false,
      includeArticles: false,
      expiresAt: null,
      revokedAt: null,
      createdBy: 'user_owner',
      createdAt: new Date(),
    });
    await accessRepo.insertShareLink({
      linkId: 'link_with_articles',
      boardOwnerId: 'org_a',
      boardId: 'board-a',
      shareToken: 'tok_with_articles',
      role: 'editor',
      requireAuth: true,
      includeArticles: true,
      expiresAt: null,
      revokedAt: null,
      createdBy: 'user_owner',
      createdAt: new Date(),
    });

    // 1. REST resolveArticleBoardAccess: external editor on Board A CAN access legitArticleId, CANNOT access victimArticleId
    const bobLegit = await accessService.resolveArticleBoardAccess({
      articleId: legitArticleId,
      boardId: 'board-a',
      requestedOwnerId: 'org_a',
      actor: EXT_EDITOR_ACTOR,
    });
    expect(bobLegit.ok).toBe(true);

    const bobVictim = await accessService.resolveArticleBoardAccess({
      articleId: victimArticleId,
      boardId: 'board-a',
      requestedOwnerId: 'org_a',
      actor: EXT_EDITOR_ACTOR,
    });
    expect(bobVictim.ok).toBe(false);
    if (!bobVictim.ok) expect(bobVictim.status).toBe(403);

    // 2. Share link with includeArticles: false CANNOT read EVEN legitArticleId
    const shareNoArt = await accessService.resolveArticleBoardAccess({
      articleId: legitArticleId,
      boardId: 'board-a',
      requestedOwnerId: 'org_a',
      shareToken: 'tok_no_articles',
      actor: null,
    });
    expect(shareNoArt.ok).toBe(false);
    if (!shareNoArt.ok) expect(shareNoArt.status).toBe(403);

    // 3. Share link with includeArticles: true CAN read legitArticleId, CANNOT read victimArticleId
    const shareWithArtLegit = await accessService.resolveArticleBoardAccess({
      articleId: legitArticleId,
      boardId: 'board-a',
      requestedOwnerId: 'org_a',
      shareToken: 'tok_with_articles',
      actor: EXT_VIEWER_ACTOR,
    });
    expect(shareWithArtLegit.ok).toBe(true);

    const shareWithArtVictim = await accessService.resolveArticleBoardAccess({
      articleId: victimArticleId,
      boardId: 'board-a',
      requestedOwnerId: 'org_a',
      shareToken: 'tok_with_articles',
      actor: EXT_VIEWER_ACTOR,
    });
    expect(shareWithArtVictim.ok).toBe(false);
    if (!shareWithArtVictim.ok) expect(shareWithArtVictim.status).toBe(403);

    // 4. WebSocket 0x02 frame enforcement via CollaborationRoomManager
    const persistenceRepo = createInMemoryYjsPersistenceRepository({
      boards: [
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'board-a',
          name: 'Board A',
          snapshot: boardASnapshot,
          revision: 1,
          updatedAt: new Date(),
        },
      ],
      articles: [
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          articleId: legitArticleId,
          title: 'Legit',
          excerpt: '',
          content: { type: 'doc', content: [] },
          html: '<p>Legit</p>',
          revision: 1,
          boardId: 'board-a',
          updatedAt: new Date(),
        },
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          articleId: victimArticleId,
          title: 'Top Secret',
          excerpt: 'Secret',
          content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'TOP_SECRET' }] }] },
          html: '<p>TOP_SECRET</p>',
          revision: 1,
          boardId: 'board-b',
          updatedAt: new Date(),
        },
      ],
    });
    const persistence = createYjsPersistenceService({ repo: persistenceRepo });
    const roomManager = new CollaborationRoomManager({
      persistence,
      getEntitlements: async () => buildCollaborationEntitlements(true),
      subscribePermissionChanges: false,
    });

    const bobWs = new MockSocket();
    const bobData: WsPeerData = {
      connId: 'conn_bob',
      boardOwnerId: 'org_a',
      boardId: 'board-a',
      userId: 'user_bob',
      displayName: 'Bob',
      avatarUrl: null,
      role: 'editor',
      shareLinkId: null,
      isAuthenticated: true,
      via: 'board_member',
      isOwnerWorkspacePremium: true,
      connectedAt: Date.now(),
    };
    const shareNoArtWs = new MockSocket();
    const shareNoArtData: WsPeerData = {
      connId: 'conn_share_no_art',
      boardOwnerId: 'org_a',
      boardId: 'board-a',
      userId: 'anon_1',
      displayName: 'Viewer',
      avatarUrl: null,
      role: 'viewer',
      shareLinkId: 'link_no_articles',
      shareIncludeArticles: false,
      isAuthenticated: false,
      via: 'share_link',
      isOwnerWorkspacePremium: true,
      connectedAt: Date.now(),
    };
    const viewerWs = new MockSocket();
    const viewerData: WsPeerData = {
      connId: 'conn_viewer',
      boardOwnerId: 'org_a',
      boardId: 'board-a',
      userId: 'user_dave',
      displayName: 'Dave',
      avatarUrl: null,
      role: 'viewer',
      shareLinkId: null,
      isAuthenticated: true,
      via: 'board_member',
      isOwnerWorkspacePremium: true,
      connectedAt: Date.now(),
    };

    await roomManager.handlePeerOpen(bobWs, bobData);
    await roomManager.handlePeerOpen(shareNoArtWs, shareNoArtData);
    await roomManager.handlePeerOpen(viewerWs, viewerData);

    const makeSyncStep1 = (articleId: string) => {
      const enc = encoding.createEncoder();
      syncProtocol.writeSyncStep1(enc, new Y.Doc());
      return encodeArticleSyncFrame(articleId, encoding.toUint8Array(enc));
    };

    // Bob tries to subscribe to victimArticleId (belongs to board-b) -> MUST get article_forbidden
    await roomManager.handlePeerMessage('conn_bob', makeSyncStep1(victimArticleId));
    expect(bobWs.controlEvents().some((e) => e.type === 'error' && e.code === 'article_forbidden')).toBe(true);

    // Share link with includeArticles: false tries to subscribe to legitArticleId -> MUST get article_forbidden
    await roomManager.handlePeerMessage('conn_share_no_art', makeSyncStep1(legitArticleId));
    expect(shareNoArtWs.controlEvents().some((e) => e.type === 'error' && e.code === 'article_forbidden')).toBe(true);

    // Viewer tries to subscribe to non-existent articleId -> MUST get article_forbidden AND NOT create board_yjs_docs row!
    await roomManager.handlePeerMessage('conn_viewer', makeSyncStep1('art_dos_fake_999'));
    expect(viewerWs.controlEvents().some((e) => e.type === 'error' && e.code === 'article_forbidden')).toBe(true);
    expect(persistenceRepo.getDocRow('org_a', 'article', 'art_dos_fake_999')).toBeNull();

    await roomManager.shutdown();
  });

  test('downgraded member cannot bypass board-level downgrade on PUT/DELETE /articles/:id by omitting ?boardId=', async () => {
    const articlesStore = new Map<
      string,
      {
        userId: string;
        workspaceId: string;
        projectId: string;
        articleId: string;
        title: string;
        excerpt: string;
        content: unknown;
        html: string;
        revision: number;
        boardId: string | null;
        publicShareId: string | null;
        sharedAt: Date | null;
        updatedAt: Date;
      }
    >();
    articlesStore.set('org_a:art_1', {
      userId: 'org_a',
      workspaceId: 'org_a',
      projectId: 'default',
      articleId: 'art_1',
      title: 'Board A Spec',
      excerpt: '',
      content: { type: 'doc', content: [] },
      html: '<p>Hello</p>',
      revision: 1,
      boardId: 'board-a',
      publicShareId: null,
      sharedAt: null,
      updatedAt: new Date(),
    });

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'board-a',
          name: 'Board A',
          snapshot: { boardId: 'board-a', shapes: [] },
          revision: 1,
          publicShareId: null,
          sharedAt: null,
          shareIncludeArticles: false,
          updatedAt: new Date(),
        },
      ],
      articles: [{ userId: 'org_a', articleId: 'art_1', boardId: 'board-a' }],
    });
    // Org member downgraded to viewer on board-a!
    await accessRepo.insertMember({
      memberId: 'mem_downgraded',
      boardOwnerId: 'org_a',
      boardId: 'board-a',
      memberUserId: 'user_member',
      invitedEmail: 'member@org-a.com',
      role: 'viewer',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const accessService = createBoardAccessService(accessRepo);
    const app = new Hono();
    app.route(
      '/api',
      createArticlesRoutes({
        authenticate: makeAuth({ 'member-token': ORG_MEMBER_ACTOR, 'owner-token': OWNER_ACTOR }),
        accessService,
        loadArticle: async (ownerId, articleId) => articlesStore.get(`${ownerId}:${articleId}`) ?? null,
        upsertArticle: async (row) => {
          articlesStore.set(`${row.userId}:${row.articleId}`, {
            ...row,
            revision: (articlesStore.get(`${row.userId}:${row.articleId}`)?.revision ?? 0) + 1,
            publicShareId: row.publicShareId ?? null,
            sharedAt: row.sharedAt ?? null,
            updatedAt: row.updatedAt ?? new Date(),
          });
        },
        deleteArticle: async (ownerId, articleId) => {
          articlesStore.delete(`${ownerId}:${articleId}`);
        },
      }),
    );

    // PUT /api/articles/art_1 WITHOUT ?boardId= MUST STILL detect existing.boardId === 'board-a' and block viewer!
    const putRes = await app.request('/api/articles/art_1', {
      method: 'PUT',
      headers: { Authorization: 'Bearer member-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        article: {
          id: 'art_1',
          workspaceId: 'org_a',
          projectId: 'default',
          title: 'Hacked',
          html: '<p>Hacked</p>',
          content: { type: 'doc', content: [] },
        },
      }),
    });
    expect(putRes.status).toBe(403);

    // DELETE /api/articles/art_1 WITHOUT ?boardId= MUST ALSO be blocked!
    const delRes = await app.request('/api/articles/art_1', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer member-token' },
    });
    expect(delRes.status).toBe(403);

    // API token bound to user_member MUST ALSO honor the board_members downgrade!
    const memberApiToken: AuthScope = {
      actorUserId: 'user_member',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      authType: 'api_token',
      apiTokenId: 'tok_m1',
      apiTokenName: 'Member Token',
      apiTokenAllowDirectWrite: true,
      claims: { sub: 'user_member', token_id: 'tok_m1' },
    };
    const tokenAccess = await accessService.resolveBoardAccess({
      boardId: 'board-a',
      actor: memberApiToken,
    });
    expect(tokenAccess.ok).toBe(true);
    if (tokenAccess.ok) {
      expect(tokenAccess.role).toBe('viewer');
    }
  });
});

describe('PR #70 P0 Security Fixes — Collaborator Email Takeover, Revoked Re-Invite & Clerk Fallback', () => {
  test('unverified email cannot claim pending invite, active row cannot be hijacked by email, and revoked member can be re-invited', async () => {
    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'board-1',
          name: 'Board 1',
          snapshot: { boardId: 'board-1', shapes: [] },
          revision: 1,
          publicShareId: null,
          sharedAt: null,
          shareIncludeArticles: false,
          updatedAt: new Date(),
        },
      ],
      premiumOwners: ['org_a'],
    });
    const accessService = createBoardAccessService(accessRepo);

    const unverifiedAttacker: AuthScope = {
      actorUserId: 'user_attacker',
      actorEmail: 'victim@company.com',
      actorEmailVerified: false,
      dataOwnerId: 'user_attacker',
      workspaceId: 'default',
      authType: 'clerk',
      claims: { sub: 'user_attacker', email: 'victim@company.com', email_verified: false },
    };
    const verifiedVictim: AuthScope = {
      actorUserId: 'user_victim',
      actorEmail: 'victim@company.com',
      actorEmailVerified: true,
      dataOwnerId: 'user_victim',
      workspaceId: 'default',
      authType: 'clerk',
      claims: { sub: 'user_victim', email: 'victim@company.com', email_verified: true },
    };
    const secondVerifiedSameEmail: AuthScope = {
      actorUserId: 'user_hijacker',
      actorEmail: 'victim@company.com',
      actorEmailVerified: true,
      dataOwnerId: 'user_hijacker',
      workspaceId: 'default',
      authType: 'clerk',
      claims: { sub: 'user_hijacker', email: 'victim@company.com', email_verified: true },
    };

    const app = new Hono();
    app.route(
      '/api',
      createCollaborationRoutes({
        accessService,
        authenticate: makeAuth({
          'owner-token': OWNER_ACTOR,
          'attacker-token': unverifiedAttacker,
          'victim-token': verifiedVictim,
          'hijacker-token': secondVerifiedSameEmail,
        }),
        ticketStore: createWsTicketStore({ secret: 'test-secret-0123456789' }),
      }),
    );

    // Owner invites victim@company.com
    const inviteRes = await app.request('/api/boards/board-1/collaborators', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'victim@company.com', role: 'editor' }),
    });
    expect(inviteRes.status).toBe(201);
    const { collaborator } = (await inviteRes.json()) as { collaborator: { memberId: string } };

    // 1. Unverified attacker CANNOT claim or access the pending invite
    const attackerAccess = await accessService.resolveBoardAccess({
      boardId: 'board-1',
      requestedOwnerId: 'org_a',
      actor: unverifiedAttacker,
    });
    expect(attackerAccess.ok).toBe(false);
    if (!attackerAccess.ok) expect(attackerAccess.status).toBe(403);

    // 2. Verified victim CAN claim and activate the pending invite
    const victimAccess = await accessService.resolveBoardAccess({
      boardId: 'board-1',
      requestedOwnerId: 'org_a',
      actor: verifiedVictim,
    });
    expect(victimAccess.ok).toBe(true);
    if (victimAccess.ok) expect(victimAccess.role).toBe('editor');

    // 3. Once bound to user_victim (status='active'), another user with same verified email CANNOT hijack!
    const hijackAccess = await accessService.resolveBoardAccess({
      boardId: 'board-1',
      requestedOwnerId: 'org_a',
      actor: secondVerifiedSameEmail,
    });
    expect(hijackAccess.ok).toBe(false);
    if (!hijackAccess.ok) expect(hijackAccess.status).toBe(403);

    // 4. Direct activateMember call on already-active row returns null
    const doubleActivate = await accessRepo.activateMember(collaborator.memberId, 'user_hijacker', new Date());
    expect(doubleActivate).toBeNull();

    // 5. Revoke victim, then RE-INVITE by email -> succeeds cleanly (reactivating row)!
    const revokeRes = await app.request(`/api/boards/board-1/collaborators/${collaborator.memberId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(revokeRes.status).toBe(200);

    const reinviteEmailRes = await app.request('/api/boards/board-1/collaborators', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'victim@company.com', role: 'commenter' }),
    });
    expect(reinviteEmailRes.status).toBe(201);
    const reinviteBody = (await reinviteEmailRes.json()) as {
      collaborator: { role: string; status: string };
    };
    expect(reinviteBody.collaborator.role).toBe('commenter');
    expect(reinviteBody.collaborator.status).toBe('active');
  });

  test('extractClerkActorProfile strictly enforces email_verified === true and fetchClerkUserProfile resolves verified email when JWT omits it', async () => {
    expect(extractClerkActorProfile({ email: 'a@b.com' }).emailVerified).toBeUndefined();
    expect(extractClerkActorProfile({ email: 'a@b.com', email_verified: false }).emailVerified).toBe(false);
    expect(extractClerkActorProfile({ email: 'a@b.com', email_verified: true }).emailVerified).toBe(true);

    setClerkUserProfileFetcherForTests(async (userId) => {
      if (userId === 'user_jwt_no_email') {
        return {
          email: 'fetched@verified.io',
          emailVerified: true,
          name: 'Fetched User',
          avatarUrl: 'https://img.example.com/u.png',
        };
      }
      return null;
    });

    const profile = await fetchClerkUserProfile('user_jwt_no_email');
    expect(profile).toEqual({
      email: 'fetched@verified.io',
      emailVerified: true,
      name: 'Fetched User',
      avatarUrl: 'https://img.example.com/u.png',
    });
  });
});

describe('PR #70 P0/P1 Security Fixes — Legacy Routes RBAC, API Token Controls & Untrusted Flags', () => {
  test('org viewer/commenter is blocked on API tokens, billing, workspaces/projects, assets, agents, and MCP writes; apiTokenAllowDirectWrite enforced', async () => {
    const viewerDefaultRole = async () => 'viewer' as const;
    const tokenRepo = createInMemoryApiTokenRepository();
    const tokenService = createApiTokenService(tokenRepo);
    setApiTokenVerifierForTests(tokenService.verifyToken);

    const readOnlyApiTokenScope: AuthScope = {
      actorUserId: 'user_owner',
      dataOwnerId: 'org_a',
      workspaceId: 'org_a',
      orgId: 'org_a',
      authType: 'api_token',
      apiTokenId: 'tok_ro',
      apiTokenName: 'RO Token',
      apiTokenAllowDirectWrite: false,
      claims: { sub: 'user_owner', token_id: 'tok_ro' },
    };

    const auth = makeAuth({
      'owner-token': OWNER_ACTOR,
      'org-viewer-token': ORG_MEMBER_ACTOR,
      'ro-api-token': readOnlyApiTokenScope,
    });

    const app = new Hono();
    app.route('/api', createApiTokensRoutes({ service: tokenService, authenticate: auth, findWorkspaceDefaultMemberRole: viewerDefaultRole }));
    app.route('/api', createBillingRoutes({ authenticate: auth, findWorkspaceDefaultMemberRole: viewerDefaultRole }));
    app.route('/api', createWorkspacesRoutes({ authenticate: auth, findWorkspaceDefaultMemberRole: viewerDefaultRole }));
    app.route('/api', createAssetsRoutes({ authenticate: auth, findWorkspaceDefaultMemberRole: viewerDefaultRole }));
    app.route('/api', createAgentsRoutes({ authenticate: auth, findWorkspaceDefaultMemberRole: viewerDefaultRole }));

    // 1. API tokens: org viewer blocked on GET/POST/DELETE; API token itself blocked on POST/DELETE
    expect((await app.request('/api/api-tokens', { headers: { Authorization: 'Bearer org-viewer-token' } })).status).toBe(403);
    expect(
      (await app.request('/api/api-tokens', {
        method: 'POST',
        headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Escalated' }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/api-tokens', {
        method: 'POST',
        headers: { Authorization: 'Bearer ro-api-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Self Mint' }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/api-tokens/tok_ro', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ro-api-token' },
      })).status,
    ).toBe(403);

    // Owner CAN create token with allowDirectWrite: true
    const createTok = await app.request('/api/api-tokens', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'CI Token', allowDirectWrite: true }),
    });
    expect(createTok.status).toBe(200);
    const createTokBody = (await createTok.json()) as { token: { allowDirectWrite: boolean } };
    expect(createTokBody.token.allowDirectWrite).toBe(true);

    // 2. Billing mutations: org viewer & api_token blocked with 403
    for (const path of [
      '/api/billing/create-checkout-session',
      '/api/billing/verify-checkout',
      '/api/billing/customer-portal',
      '/api/billing/cancel-subscription',
      '/api/billing/pause-subscription',
    ]) {
      expect(
        (await app.request(path, {
          method: 'POST',
          headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })).status,
      ).toBe(403);
      expect(
        (await app.request(path, {
          method: 'POST',
          headers: { Authorization: 'Bearer ro-api-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })).status,
      ).toBe(403);
    }

    // 3. Workspaces: POST /projects & PATCH /workspaces/settings blocked for org viewer and ro-api-token
    expect(
      (await app.request('/api/projects', {
        method: 'POST',
        headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'New Proj' }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/projects', {
        method: 'POST',
        headers: { Authorization: 'Bearer ro-api-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'New Proj' }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/workspaces/settings', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultMemberRole: 'editor' }),
      })).status,
    ).toBe(403);

    // 4. Assets: POST, DELETE, optimize-prompt, generate-image blocked for org viewer; POST/DELETE blocked for ro-api-token
    expect(
      (await app.request('/api/assets', {
        method: 'POST',
        headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'a1', title: 'img', dataUrl: 'data:image/png;base64,AA==' }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/assets/a1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer org-viewer-token' },
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/assets/generate-image', {
        method: 'POST',
        headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'a cat' }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/assets/a1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ro-api-token' },
      })).status,
    ).toBe(403);

    // 5. Agents: PUT, DELETE, optimize-prompt blocked for org viewer; PUT/DELETE blocked for ro-api-token
    expect(
      (await app.request('/api/agents/ag1', {
        method: 'PUT',
        headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent: { id: 'ag1', name: 'Agent', prompt: 'hi' } }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/agents/ag1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer org-viewer-token' },
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/agents/optimize-prompt', {
        method: 'POST',
        headers: { Authorization: 'Bearer org-viewer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'test' }),
      })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/agents/ag1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ro-api-token' },
      })).status,
    ).toBe(403);

    // 6. MCP write tools blocked when allowDirectWrite === false
    const { rawToken: roMcpToken } = await tokenService.createToken({
      userId: 'user_owner',
      actorUserId: 'user_owner',
      workspaceId: 'default',
      name: 'RO MCP',
      allowDirectWrite: false,
    });
    const mcpApp = new Hono();
    mcpApp.route('/', createMcpRoutes({ backend: createInMemoryMcpWorkspaceBackend() }));
    const mcpWriteRes = await mcpApp.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${roMcpToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'create_diagram_board', arguments: { name: 'Blocked', nodes: [], edges: [] } },
      }),
    });
    expect(mcpWriteRes.status).toBe(200);
    const mcpBody = (await mcpWriteRes.json()) as { result: { isError?: boolean } };
    expect(mcpBody.result.isError).toBe(true);
  });

  test('blocks forged workspaceMember: true on Free tier, enforces GET /boards/:id/share owner-only, and rejects ambiguous boardId without owner', async () => {
    const boardsMap = new Map<string, BoardAccessBoardRecord>([
      [
        'org_a:default',
        {
          userId: 'org_a',
          workspaceId: 'org_a',
          projectId: 'default',
          boardId: 'default',
          name: 'Org A Default',
          snapshot: { boardId: 'default', shapes: [] },
          revision: 1,
          publicShareId: 'pub_secret_12345678901234',
          sharedAt: new Date(),
          shareIncludeArticles: false,
          updatedAt: new Date(),
        },
      ],
      [
        'org_c:default',
        {
          userId: 'org_c',
          workspaceId: 'org_c',
          projectId: 'default',
          boardId: 'default',
          name: 'Org C Default',
          snapshot: { boardId: 'default', shapes: [] },
          revision: 1,
          publicShareId: null,
          sharedAt: null,
          shareIncludeArticles: false,
          updatedAt: new Date(),
        },
      ],
    ]);

    const accessRepo = createInMemoryBoardAccessRepository({
      boards: [...boardsMap.values()],
      premiumOwners: [], // Free tier!
    });
    // Bob is invited to BOTH org_a:default AND org_c:default!
    await accessRepo.insertMember({
      memberId: 'm_a',
      boardOwnerId: 'org_a',
      boardId: 'default',
      memberUserId: 'user_bob',
      invitedEmail: 'bob@external.io',
      role: 'editor',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_owner',
      acceptedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await accessRepo.insertMember({
      memberId: 'm_c',
      boardOwnerId: 'org_c',
      boardId: 'default',
      memberUserId: 'user_bob',
      invitedEmail: 'bob@external.io',
      role: 'viewer',
      status: 'active',
      inviteTokenHash: null,
      invitedBy: 'user_c_owner',
      acceptedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const accessService = createBoardAccessService(accessRepo);

    // 1. Free-tier invite with spoofed `workspaceMember: true` MUST fail with 402 (verifyOrgMembership returns false!)
    const collabApp = new Hono();
    collabApp.route(
      '/api',
      createCollaborationRoutes({
        accessService,
        authenticate: makeAuth({ 'owner-token': OWNER_ACTOR, 'bob-token': EXT_EDITOR_ACTOR }),
        verifyOrgMembership: async () => false,
        ticketStore: createWsTicketStore({ secret: 'test-secret-0123456789' }),
      }),
    );

    const forgedInvite = await collabApp.request('/api/boards/default/collaborators', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'outsider@evil.com',
        role: 'editor',
        workspaceMember: true,
      }),
    });
    expect(forgedInvite.status).toBe(402);

    // 2. Ambiguous boardId ('default') without boardOwnerId returns 400 ambiguous_board_owner (never picks random tenant!)
    const ambiguous = await accessService.resolveBoardAccess({
      boardId: 'default',
      actor: EXT_EDITOR_ACTOR,
    });
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) {
      expect(ambiguous.status).toBe(400);
      expect(ambiguous.code).toBe('ambiguous_board_owner');
    }

    // With explicit requestedOwnerId ('org_a'), resolves cleanly!
    const disambiguated = await accessService.resolveBoardAccess({
      boardId: 'default',
      requestedOwnerId: 'org_a',
      actor: EXT_EDITOR_ACTOR,
    });
    expect(disambiguated.ok).toBe(true);
    if (disambiguated.ok) {
      expect(disambiguated.boardOwnerId).toBe('org_a');
      expect(disambiguated.role).toBe('editor');
    }

    // 3. GET /api/boards/:id/share requires manage_sharing (owner-only) — editor gets 403, owner gets 200
    const boardsApp = new Hono();
    const boardsRepo: NonNullable<BoardsRoutesDeps['repo']> = {
      async listByWorkspace(ownerId) {
        return [...boardsMap.values()].filter((b) => b.userId === ownerId);
      },
      async findById(ownerId, boardId) {
        return boardsMap.get(`${ownerId}:${boardId}`) ?? null;
      },
      async updateShare(ownerId, boardId, patch) {
        const cur = boardsMap.get(`${ownerId}:${boardId}`);
        if (!cur) return null;
        const next = { ...cur, ...patch };
        boardsMap.set(`${ownerId}:${boardId}`, next);
        return next;
      },
      async deleteById(ownerId, boardId) {
        return boardsMap.delete(`${ownerId}:${boardId}`);
      },
    };
    boardsApp.route(
      '/api',
      createBoardsRoutes({
        authenticate: makeAuth({ 'owner-token': OWNER_ACTOR, 'bob-token': EXT_EDITOR_ACTOR }),
        resolveAccess: accessService.resolveBoardAccess,
        repo: boardsRepo,
      }),
    );

    const bobShareRes = await boardsApp.request('/api/boards/default/share', {
      headers: { Authorization: 'Bearer bob-token', 'X-Board-Owner-Id': 'org_a' },
    });
    expect(bobShareRes.status).toBe(403);

    const ownerShareRes = await boardsApp.request('/api/boards/default/share', {
      headers: { Authorization: 'Bearer owner-token' },
    });
    expect(ownerShareRes.status).toBe(200);
  });
});
