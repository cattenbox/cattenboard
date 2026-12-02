import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import {
  createApiTokenService,
  createInMemoryApiTokenRepository,
  generateRawApiToken,
  hashApiToken,
  isApiTokenActive,
  isApiTokenFormat,
  resolveApiTokenScope,
  setApiTokenVerifierForTests,
} from '../server/lib/apiTokens';
import { getAuthScope } from '../server/lib/auth';
import { createApiTokensRoutes } from '../server/routes/apiTokens';

afterEach(() => {
  setApiTokenVerifierForTests(null);
});

describe('API token pure helpers', () => {
  test('generates cbx_<32-hex> tokens and hashes deterministically with SHA-256', () => {
    const raw = generateRawApiToken();
    expect(raw).toMatch(/^cbx_[a-f0-9]{32}$/);
    expect(isApiTokenFormat(raw)).toBe(true);
    expect(isApiTokenFormat('cbx_short')).toBe(false);
    expect(isApiTokenFormat('clerk_jwt_token')).toBe(false);

    const hash1 = hashApiToken(raw);
    const hash2 = hashApiToken(raw);
    expect(hash1).toHaveLength(64);
    expect(hash1).toBe(hash2);
  });

  test('checks active/revoked/expired state and resolves personal vs org scopes', () => {
    const now = new Date('2026-11-25T00:00:00.000Z');
    expect(isApiTokenActive({ revokedAt: null, expiresAt: null }, now)).toBe(true);
    expect(isApiTokenActive({ revokedAt: now, expiresAt: null }, now)).toBe(false);
    expect(
      isApiTokenActive({ revokedAt: null, expiresAt: new Date('2026-11-24T23:59:59.000Z') }, now),
    ).toBe(false);

    expect(
      resolveApiTokenScope({
        tokenId: 'tok_1',
        userId: 'user_123',
        actorUserId: 'user_123',
        workspaceId: 'default',
      }),
    ).toEqual({
      actorUserId: 'user_123',
      dataOwnerId: 'user_123',
      workspaceId: 'default',
      orgId: undefined,
      authType: 'api_token',
      apiTokenId: 'tok_1',
      apiTokenAllowDirectWrite: false,
      claims: { sub: 'user_123', token_id: 'tok_1' },
    });

    expect(
      resolveApiTokenScope({
        tokenId: 'tok_2',
        userId: 'org_abc',
        actorUserId: 'user_123',
        workspaceId: 'org_abc',
        name: 'CI Agent',
        allowDirectWrite: true,
      }),
    ).toEqual({
      actorUserId: 'user_123',
      dataOwnerId: 'org_abc',
      workspaceId: 'org_abc',
      orgId: 'org_abc',
      authType: 'api_token',
      apiTokenId: 'tok_2',
      apiTokenName: 'CI Agent',
      apiTokenAllowDirectWrite: true,
      claims: { sub: 'user_123', token_id: 'tok_2' },
    });
  });
});

describe('getAuthScope + API token routes integration', () => {
  test('creates, lists, authenticates via getAuthScope(Bearer cbx_...), enforces workspace match, and revokes', async () => {
    let currentNow = new Date('2026-11-25T01:00:00.000Z');
    const repo = createInMemoryApiTokenRepository();
    const service = createApiTokenService(repo, { now: () => currentNow });
    setApiTokenVerifierForTests(service.verifyToken);

    const app = new Hono();
    app.route(
      '/',
      createApiTokensRoutes({
        service,
        authenticate: async (authHeader, requestedWorkspace) => {
          if (authHeader === 'Bearer clerk-org-session') {
            const ws = requestedWorkspace || 'org_team1';
            if (ws !== 'org_team1') {
              return { ok: false, status: 403, error: 'Workspace mismatch' };
            }
            return {
              ok: true,
              scope: {
                actorUserId: 'user_alice',
                dataOwnerId: 'org_team1',
                workspaceId: 'org_team1',
                orgId: 'org_team1',
                claims: { sub: 'user_alice' },
              },
            };
          }
          return getAuthScope(authHeader, requestedWorkspace);
        },
      }),
    );

    // Create token
    const createRes = await app.request('/api-tokens', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer clerk-org-session',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Claude Desktop MCP', expiresInDays: 30 }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      rawToken: string;
      token: { tokenId: string; name: string; workspaceId: string; expiresAt: string };
    };
    expect(created.rawToken).toMatch(/^cbx_[a-f0-9]{32}$/);
    expect(created.token.name).toBe('Claude Desktop MCP');
    expect(created.token.workspaceId).toBe('org_team1');

    // Authenticate via getAuthScope using Bearer cbx_...
    currentNow = new Date('2026-11-25T02:00:00.000Z');
    const verified = await getAuthScope(`Bearer ${created.rawToken}`);
    expect(verified).toEqual({
      ok: true,
      scope: {
        actorUserId: 'user_alice',
        dataOwnerId: 'org_team1',
        workspaceId: 'org_team1',
        orgId: 'org_team1',
        authType: 'api_token',
        apiTokenId: created.token.tokenId,
        apiTokenName: 'Claude Desktop MCP',
        apiTokenAllowDirectWrite: false,
        claims: { sub: 'user_alice', token_id: created.token.tokenId },
      },
    });

    // Respects requestedWorkspaceId mismatch with 403
    const mismatch = await getAuthScope(`Bearer ${created.rawToken}`, 'org_other');
    expect(mismatch).toEqual({
      ok: false,
      status: 403,
      error: 'Workspace does not match API token scope',
    });

    // List tokens shows updated lastUsedAt
    const listRes = await app.request('/api-tokens?workspaceId=org_team1', {
      headers: { Authorization: 'Bearer clerk-org-session' },
    });
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { tokens: Array<{ tokenId: string; lastUsedAt: string | null }> };
    expect(listed.tokens).toHaveLength(1);
    expect(listed.tokens[0].lastUsedAt).toBe('2026-11-25T02:00:00.000Z');

    // Revoke token
    const deleteRes = await app.request(`/api-tokens/${created.token.tokenId}?workspaceId=org_team1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer clerk-org-session' },
    });
    expect(deleteRes.status).toBe(200);

    // Revoked token is rejected with 401
    const afterRevoke = await getAuthScope(`Bearer ${created.rawToken}`);
    expect(afterRevoke).toEqual({ ok: false, status: 401, error: 'Unauthorized' });
  });
});
