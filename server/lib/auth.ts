import { AuthUpstreamError, verifyClerkToken } from '../clerkAuth';
import { logger } from '../logger';
import { API_TOKEN_PREFIX, verifyApiToken } from './apiTokens';
import { normalizeWorkspaceId } from './validation';

export type AuthScope = {
  actorUserId: string;
  dataOwnerId: string;
  workspaceId: string;
  orgId?: string;
  orgSlug?: string;
  claims: Record<string, unknown>;
};

export type AuthResult =
  | {
      ok: true;
      scope: AuthScope;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      error: string;
    };

export function readActiveOrgClaim(payload: Record<string, unknown>) {
  const v1OrgId = typeof payload.org_id === 'string' ? payload.org_id : undefined;
  const v1OrgSlug = typeof payload.org_slug === 'string' ? payload.org_slug : undefined;
  const v2Org = payload.o && typeof payload.o === 'object' ? (payload.o as Record<string, unknown>) : undefined;
  const v2OrgId = typeof v2Org?.id === 'string' ? v2Org.id : undefined;
  const v2OrgSlug = typeof v2Org?.slg === 'string' ? v2Org.slg : undefined;

  return {
    orgId: v1OrgId || v2OrgId,
    orgSlug: v1OrgSlug || v2OrgSlug,
  };
}

export async function getAuthScope(authorization?: string, requestedWorkspaceId?: string | null): Promise<AuthResult> {
  const token = authorization?.replace(/^Bearer\s+/i, '').trim();

  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  if (token.startsWith(API_TOKEN_PREFIX)) {
    return verifyApiToken(token, requestedWorkspaceId);
  }

  try {
    const claims = await verifyClerkToken(token);
    const actorUserId = typeof claims.sub === 'string' ? claims.sub : '';
    const { orgId, orgSlug } = readActiveOrgClaim(claims);

    if (!actorUserId) {
      return { ok: false, status: 401, error: 'Unauthorized' };
    }

    if (orgId) {
      const workspaceId = normalizeWorkspaceId(orgId);
      const requested = requestedWorkspaceId ? normalizeWorkspaceId(requestedWorkspaceId) : workspaceId;

      if (requested !== workspaceId) {
        return { ok: false, status: 403, error: 'Workspace must match the active Clerk organization' };
      }

      return {
        ok: true,
        scope: {
          actorUserId,
          dataOwnerId: orgId,
          workspaceId,
          orgId,
          orgSlug,
          claims,
        },
      };
    }

    const requested = requestedWorkspaceId ? normalizeWorkspaceId(requestedWorkspaceId) : 'default';
    if (requested !== 'default') {
      return { ok: false, status: 403, error: 'Select a Clerk organization workspace' };
    }

    return {
      ok: true,
      scope: {
        actorUserId,
        dataOwnerId: actorUserId,
        workspaceId: 'default',
        claims,
      },
    };
  } catch (error) {
    if (error instanceof AuthUpstreamError) {
      logger.error({ err: error }, 'Clerk token verification failed upstream');
      return { ok: false, status: 503, error: 'Authentication service unavailable' };
    }
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
}

// Callers below treat "no user" as 401. An unreachable Clerk is not a bad
// token, so it throws instead and surfaces through the error handler as 503.
export function assertAuthReachable(auth: AuthResult) {
  if (!auth.ok && auth.status === 503) {
    throw new AuthUpstreamError(auth.error);
  }
}

export async function getUserId(authorization?: string) {
  const auth = await getAuthScope(authorization);
  assertAuthReachable(auth);
  return auth.ok ? auth.scope.dataOwnerId : undefined;
}

export async function getUserAuth(authorization?: string): Promise<{ userId: string; claims: Record<string, unknown> } | undefined> {
  const auth = await getAuthScope(authorization);
  assertAuthReachable(auth);
  if (!auth.ok) return undefined;
  return { userId: auth.scope.dataOwnerId, claims: auth.scope.claims };
}
