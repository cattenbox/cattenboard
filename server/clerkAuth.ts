import { verifyToken } from '@clerk/backend';
import {
  mapOrgRoleToBoardRole,
  normalizeClerkOrgRole,
  type BoardRole,
} from '../shared/collaboration';

export type ClerkOrgClaim = {
  orgId?: string;
  orgSlug?: string;
  orgRole?: string;
};

export type ClerkActorProfile = {
  email?: string;
  name?: string;
};

/**
 * Extracts active Clerk organization claims from both JWT v1 (`org_id`, `org_slug`, `org_role`)
 * and JWT v2 (`o.id`, `o.slg`, `o.rol`), normalizing `orgRole` to `org:<role>`.
 */
export function extractClerkOrgClaim(payload: Record<string, unknown>): ClerkOrgClaim {
  const v1OrgId = typeof payload.org_id === 'string' && payload.org_id.trim() ? payload.org_id : undefined;
  const v1OrgSlug = typeof payload.org_slug === 'string' && payload.org_slug.trim() ? payload.org_slug : undefined;
  const v1OrgRole = normalizeClerkOrgRole(payload.org_role);

  const v2Org = payload.o && typeof payload.o === 'object' ? (payload.o as Record<string, unknown>) : undefined;
  const v2OrgId = typeof v2Org?.id === 'string' && v2Org.id.trim() ? v2Org.id : undefined;
  const v2OrgSlug = typeof v2Org?.slg === 'string' && v2Org.slg.trim() ? v2Org.slg : undefined;
  const v2OrgRole = normalizeClerkOrgRole(v2Org?.rol);

  return {
    orgId: v1OrgId || v2OrgId,
    orgSlug: v1OrgSlug || v2OrgSlug,
    orgRole: v1OrgRole || v2OrgRole,
  };
}

/**
 * Extracts optional actor display profile fields from Clerk JWT custom/default claims.
 */
export function extractClerkActorProfile(payload: Record<string, unknown>): ClerkActorProfile {
  const rawEmail =
    typeof payload.email === 'string'
      ? payload.email
      : typeof payload.primary_email_address === 'string'
        ? payload.primary_email_address
        : undefined;
  const email = rawEmail?.trim() ? rawEmail.trim().toLowerCase() : undefined;

  const directName =
    typeof payload.name === 'string'
      ? payload.name
      : typeof payload.full_name === 'string'
        ? payload.full_name
        : undefined;
  const combinedName = [payload.first_name, payload.last_name]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim())
    .join(' ');
  const fallbackName = typeof payload.username === 'string' ? payload.username : undefined;

  const name = (directName?.trim() || combinedName || fallbackName?.trim() || undefined);
  return { email, name };
}

/**
 * Resolves the default `BoardRole` from a verified Clerk JWT payload.
 * Personal mode (no active org) always resolves to `'owner'`.
 */
export function resolveClerkBoardRole(
  payload: Record<string, unknown>,
  options: { defaultMemberRole?: BoardRole } = {},
): BoardRole {
  const { orgId, orgRole } = extractClerkOrgClaim(payload);
  return mapOrgRoleToBoardRole(orgRole, {
    hasOrg: Boolean(orgId),
    defaultMemberRole: options.defaultMemberRole,
  });
}

/**
 * Raised when Clerk itself could not be reached or answered too slowly.
 *
 * A degraded Railway instance once made every JWKS fetch hang for ~11 minutes;
 * because the auth path swallowed the failure as "invalid token", the outage
 * looked like a wall of 401s. Keeping the two cases distinct means an outage
 * reads as an outage.
 */
export class AuthUpstreamError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AuthUpstreamError';
  }
}

// Clerk reasons that mean "we could not load/resolve the signing keys",
// as opposed to "this token is not valid".
const UPSTREAM_REASONS = new Set([
  'jwk-remote-failed-to-load',
  'jwk-remote-invalid',
  'jwk-remote-missing',
  'jwk-failed-to-resolve',
]);

const DEFAULT_TIMEOUT_MS = Number(process.env.CLERK_VERIFY_TIMEOUT_MS ?? 5_000);

type VerifyFn = (token: string) => Promise<unknown>;

function isUpstreamFailure(error: unknown) {
  if (error instanceof AuthUpstreamError) return true;

  const reason = (error as { reason?: unknown })?.reason;
  if (typeof reason === 'string' && UPSTREAM_REASONS.has(reason)) return true;

  // Bun/undici surface connection problems as `TypeError: fetch failed`.
  return error instanceof TypeError && /fetch failed/i.test(error.message);
}

export async function verifyClerkToken(
  token: string,
  options: { verify?: VerifyFn; timeoutMs?: number } = {},
): Promise<Record<string, unknown>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const verify =
    options.verify ??
    ((value: string) =>
      verifyToken(value, {
        secretKey: process.env.CLERK_SECRET_KEY,
        // When set, Clerk verifies the signature locally and never hits the
        // network — the auth path stops depending on outbound connectivity.
        ...(process.env.CLERK_JWT_KEY ? { jwtKey: process.env.CLERK_JWT_KEY } : {}),
      }));

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const payload = await Promise.race([
      verify(token),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new AuthUpstreamError(`Clerk token verification timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);

    return payload as Record<string, unknown>;
  } catch (error) {
    if (isUpstreamFailure(error)) {
      if (error instanceof AuthUpstreamError) throw error;
      throw new AuthUpstreamError('Clerk token verification could not reach Clerk', { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
