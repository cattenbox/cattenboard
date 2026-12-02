import {
  AuthUpstreamError,
  extractClerkActorProfile,
  extractClerkOrgClaim,
  fetchClerkUserProfile,
  verifyClerkToken,
} from '../clerkAuth';
import { mapOrgRoleToBoardRole, type BoardRole } from '../../shared/collaboration';
import { logger } from '../logger';
import { API_TOKEN_PREFIX, verifyApiToken } from './apiTokens';
import { normalizeWorkspaceId } from './validation';

export type AuthScope = {
  actorUserId: string;
  actorEmail?: string;
  actorEmailVerified?: boolean;
  actorName?: string;
  actorAvatarUrl?: string | null;
  dataOwnerId: string;
  workspaceId: string;
  orgId?: string;
  orgSlug?: string;
  orgRole?: string;
  authType?: 'clerk' | 'api_token';
  apiTokenId?: string;
  apiTokenName?: string;
  apiTokenAllowDirectWrite?: boolean;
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
  return extractClerkOrgClaim(payload);
}

/**
 * Resolves the default workspace/board role for an authenticated `AuthScope`.
 * - API tokens never resolve to `'owner'`, and in an org workspace respect `defaultMemberRole`
 *   (so an org token cannot escalate above a restricted `viewer`/`commenter` workspace default).
 * - Personal mode (no orgId) resolves to `'owner'`.
 * - Organization mode maps `org:admin` -> `'owner'` and members -> `defaultMemberRole` (default `'editor'`).
 */
export function resolveScopeDefaultBoardRole(
  scope: Pick<AuthScope, 'orgId' | 'orgRole' | 'authType'>,
  defaultMemberRole: BoardRole = 'editor',
): BoardRole {
  if (scope.authType === 'api_token') {
    if (scope.orgId) {
      return defaultMemberRole === 'owner' ? 'editor' : defaultMemberRole;
    }
    return 'editor';
  }
  return mapOrgRoleToBoardRole(scope.orgRole, {
    hasOrg: Boolean(scope.orgId),
    defaultMemberRole,
  });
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
    const { orgId, orgSlug, orgRole } = readActiveOrgClaim(claims);
    const jwtProfile = extractClerkActorProfile(claims);
    let actorEmail = jwtProfile.email;
    let actorEmailVerified = jwtProfile.emailVerified === true;
    let actorName = jwtProfile.name;
    let actorAvatarUrl = jwtProfile.avatarUrl;

    if (!actorUserId) {
      return { ok: false, status: 401, error: 'Unauthorized' };
    }

    // Default Clerk session JWTs often omit `email` / `email_verified`.
    // Fall back to a cached Clerk Backend API user lookup when needed.
    if (!actorEmail || !actorEmailVerified) {
      const fetched = await fetchClerkUserProfile(actorUserId);
      if (fetched) {
        if (!actorEmail && fetched.email) {
          actorEmail = fetched.email;
          actorEmailVerified = fetched.emailVerified === true;
        } else if (actorEmail && fetched.email === actorEmail && fetched.emailVerified === true) {
          actorEmailVerified = true;
        }
        if (!actorName && fetched.name) actorName = fetched.name;
        if (!actorAvatarUrl && fetched.avatarUrl) actorAvatarUrl = fetched.avatarUrl;
      }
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
          ...(actorEmail ? { actorEmail, actorEmailVerified } : {}),
          ...(actorName ? { actorName } : {}),
          ...(actorAvatarUrl ? { actorAvatarUrl } : {}),
          dataOwnerId: orgId,
          workspaceId,
          orgId,
          orgSlug,
          orgRole,
          authType: 'clerk',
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
        ...(actorEmail ? { actorEmail, actorEmailVerified } : {}),
        ...(actorName ? { actorName } : {}),
        ...(actorAvatarUrl ? { actorAvatarUrl } : {}),
        dataOwnerId: actorUserId,
        workspaceId: 'default',
        authType: 'clerk',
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
