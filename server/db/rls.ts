import { sql } from 'drizzle-orm';
import type { BoardRole } from '../../shared/collaboration';
import { db } from './client';

export const RLS_SESSION_SETTINGS = {
  ownerId: 'app.user_id',
  actorUserId: 'app.actor_user_id',
  orgId: 'app.org_id',
  actorOrgId: 'app.actor_org_id',
  orgRole: 'app.org_role',
  userEmail: 'app.user_email',
  emailVerified: 'app.email_verified',
  shareToken: 'app.share_token',
  systemBypass: 'app.system_bypass',
} as const;

export type DbRlsContext = {
  /** Target tenant ownerId (usually `auth.scope.dataOwnerId` or RBAC-resolved `boardOwnerId`). */
  ownerId: string;
  /** Authenticated Clerk actor userId (matches `board_members.member_user_id`). */
  actorUserId?: string;
  /** Active Clerk organization ID when acting in an org workspace. */
  actorOrgId?: string;
  /** Verified effective role inside the active organization (`owner` | `editor` | `commenter` | `viewer`). */
  orgRole?: BoardRole | string;
  /** Lowercased email of the authenticated actor (for pending invite activation). */
  userEmail?: string;
  /** True ONLY when the actor's email has been verified by the identity provider. */
  emailVerified?: boolean;
  /** Verified share token when accessing via `board_share_links`. */
  shareToken?: string;
  /** Explicit system bypass flag ONLY for trusted background/pre-auth server operations. */
  systemBypass?: boolean;
};

export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface SqlExecutor {
  execute: DbTransaction['execute'];
}

export interface TransactionRunner<TTx extends SqlExecutor = DbTransaction> {
  transaction<T>(callback: (tx: TTx) => Promise<T>): Promise<T>;
}

/**
 * Applies transaction-local (`SET LOCAL` via `set_config(..., true)`) RLS settings
 * in a single round-trip. Safe for Neon `-pooler` (PgBouncer transaction pooling)
 * because settings automatically clear on transaction commit or rollback.
 *
 * Security invariant: `app.user_id` is NEVER set to an organization ID (`org_*`) when
 * `actorOrgId` is present; organization access is gated strictly by `(app.org_id, app.org_role)`.
 */
export async function applyRlsContext(tx: SqlExecutor, ctx: DbRlsContext): Promise<void> {
  const actorUserId = ctx.actorUserId ?? '';
  const actorOrgId = ctx.actorOrgId ?? '';
  // Never pass an orgId as `app.user_id` (prevents tenant-wide org super-bypass).
  const userId = actorOrgId
    ? actorUserId
    : (actorUserId || (ctx.ownerId && !ctx.ownerId.startsWith('org_') ? ctx.ownerId : ''));
  const orgRole = ctx.orgRole ?? '';
  const userEmail = ctx.userEmail ? ctx.userEmail.trim().toLowerCase() : '';
  const emailVerified = ctx.emailVerified === true ? 'true' : 'false';
  const shareToken = ctx.shareToken ?? '';
  const systemBypass = ctx.systemBypass === true ? 'true' : 'false';

  await tx.execute(sql`
    SELECT
      set_config('app.user_id', ${userId}, true),
      set_config('app.actor_user_id', ${actorUserId}, true),
      set_config('app.org_id', ${actorOrgId}, true),
      set_config('app.actor_org_id', ${actorOrgId}, true),
      set_config('app.org_role', ${orgRole}, true),
      set_config('app.user_email', ${userEmail}, true),
      set_config('app.email_verified', ${emailVerified}, true),
      set_config('app.share_token', ${shareToken}, true),
      set_config('app.system_bypass', ${systemBypass}, true)
  `);
}

/**
 * Executes `fn` inside a database transaction with transaction-local RLS context.
 * Never sets session-level variables, preventing cross-tenant pool contamination.
 */
export async function withRlsContext<T, TTx extends SqlExecutor = DbTransaction>(
  ctx: DbRlsContext,
  fn: (tx: TTx) => Promise<T>,
  database: TransactionRunner<TTx> = db as unknown as TransactionRunner<TTx>,
): Promise<T> {
  return database.transaction(async (tx) => {
    await applyRlsContext(tx, ctx);
    return fn(tx);
  });
}

/**
 * Executes a trusted server-side background/system operation (such as Yjs room
 * projection, compaction, or pre-auth RBAC lookup) with `app.system_bypass = 'true'`
 * scoped strictly to a single transaction.
 */
export async function withSystemRlsContext<T, TTx extends SqlExecutor = DbTransaction>(
  fn: (tx: TTx) => Promise<T>,
  database: TransactionRunner<TTx> = db as unknown as TransactionRunner<TTx>,
): Promise<T> {
  return withRlsContext(
    {
      ownerId: '',
      systemBypass: true,
    },
    fn,
    database,
  );
}

export function buildRlsContextFromAuth(
  scope:
    | {
        dataOwnerId: string;
        actorUserId: string;
        orgId?: string;
        actorEmail?: string;
        actorEmailVerified?: boolean;
      }
    | null
    | undefined,
  overrides: Partial<DbRlsContext> = {},
): DbRlsContext {
  const base: DbRlsContext = {
    ownerId: overrides.ownerId ?? scope?.dataOwnerId ?? '',
    actorUserId: overrides.actorUserId ?? scope?.actorUserId ?? '',
    actorOrgId: overrides.actorOrgId ?? scope?.orgId ?? '',
    shareToken: overrides.shareToken ?? '',
  };
  if (overrides.orgRole !== undefined) base.orgRole = overrides.orgRole;
  if (overrides.userEmail !== undefined) {
    base.userEmail = overrides.userEmail;
  } else if (scope?.actorEmail) {
    base.userEmail = scope.actorEmail;
  }
  if (overrides.emailVerified !== undefined) {
    base.emailVerified = overrides.emailVerified;
  } else if (scope?.actorEmailVerified !== undefined) {
    base.emailVerified = scope.actorEmailVerified;
  }
  if (overrides.systemBypass !== undefined) {
    base.systemBypass = overrides.systemBypass;
  }
  return base;
}
