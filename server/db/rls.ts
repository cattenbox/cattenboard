import { sql } from 'drizzle-orm';
import { db } from './client';

export const RLS_SESSION_SETTINGS = {
  ownerId: 'app.user_id',
  actorUserId: 'app.actor_user_id',
  actorOrgId: 'app.actor_org_id',
  shareToken: 'app.share_token',
} as const;

export type DbRlsContext = {
  /** Target tenant ownerId (usually `auth.scope.dataOwnerId` or RBAC-resolved `boardOwnerId`). */
  ownerId: string;
  /** Authenticated Clerk actor userId (matches `board_members.member_user_id`). */
  actorUserId?: string;
  /** Active Clerk organization ID when acting in an org workspace. */
  actorOrgId?: string;
  /** Verified share token when accessing via `board_share_links`. */
  shareToken?: string;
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
 */
export async function applyRlsContext(tx: SqlExecutor, ctx: DbRlsContext): Promise<void> {
  const ownerId = ctx.ownerId ?? '';
  const actorUserId = ctx.actorUserId ?? '';
  const actorOrgId = ctx.actorOrgId ?? '';
  const shareToken = ctx.shareToken ?? '';

  await tx.execute(sql`
    SELECT
      set_config('app.user_id', ${ownerId}, true),
      set_config('app.actor_user_id', ${actorUserId}, true),
      set_config('app.actor_org_id', ${actorOrgId}, true),
      set_config('app.share_token', ${shareToken}, true)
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

export function buildRlsContextFromAuth(
  scope: { dataOwnerId: string; actorUserId: string; orgId?: string } | null | undefined,
  overrides: Partial<DbRlsContext> = {},
): DbRlsContext {
  return {
    ownerId: overrides.ownerId ?? scope?.dataOwnerId ?? '',
    actorUserId: overrides.actorUserId ?? scope?.actorUserId ?? '',
    actorOrgId: overrides.actorOrgId ?? scope?.orgId ?? '',
    shareToken: overrides.shareToken ?? '',
  };
}
