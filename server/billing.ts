import { and, eq, lt, sql } from 'drizzle-orm';
import {
  FREE_ACTIVE_DRAFT_LIMIT,
  FREE_CONCURRENT_EDITOR_LIMIT,
  FREE_VERSION_HISTORY_LIMIT,
} from '../shared/collaboration';
import { extractClerkOrgClaim } from './clerkAuth';
import { billingCheckouts, userBilling } from './db/schema';
import type { db as appDb } from './db/client';

export const FREE_AI_GENERATION_LIMIT = 10;
export const CREDITS_PER_PACK = 20;
export const PREMIUM_VERSION_HISTORY_LIMIT = 50;

export type BillingTier = 'free' | 'premium';

export type CollaborationEntitlements = {
  tier: BillingTier;
  isPremium: boolean;
  /** `null` represents unlimited concurrent editors (Premium). Free tier is capped at 3. */
  maxConcurrentEditors: number | null;
  /** `null` represents unlimited active AI drafts (Premium). Free tier is capped at 1. */
  maxActiveDrafts: number | null;
  /** Maximum visible & restorable board version checkpoints: 10 (Free) vs 50 (Premium). */
  maxVisibleVersions: number;
  /** Whether owners can invite external collaborators by email. */
  canInviteExternalCollaborators: boolean;
  /** Whether owners can create commenter/editor share links or set expiration on share links. */
  canCreatePrivilegedShareLinks: boolean;
};

export function buildCollaborationEntitlements(isPremium: boolean): CollaborationEntitlements {
  if (isPremium) {
    return {
      tier: 'premium',
      isPremium: true,
      maxConcurrentEditors: null,
      maxActiveDrafts: null,
      maxVisibleVersions: PREMIUM_VERSION_HISTORY_LIMIT,
      canInviteExternalCollaborators: true,
      canCreatePrivilegedShareLinks: true,
    };
  }
  return {
    tier: 'free',
    isPremium: false,
    maxConcurrentEditors: FREE_CONCURRENT_EDITOR_LIMIT,
    maxActiveDrafts: FREE_ACTIVE_DRAFT_LIMIT,
    maxVisibleVersions: FREE_VERSION_HISTORY_LIMIT,
    canInviteExternalCollaborators: false,
    canCreatePrivilegedShareLinks: false,
  };
}

export type BillingStatus = {
  userId: string;
  isPremium: boolean;
  aiCount: number;
  aiLimit: number;
  extraCredits: number;
  hasCreemSubscription: boolean;
  updatedAt: Date;
};

type BillingDb = typeof appDb;

const PREMIUM_PLAN_SLUGS = new Set(['premium', 'pro', 'unlimited']);

// Short-lived cache of Clerk Billing `o:premium` / `u:premium` workspace entitlements
// observed from verified owner/member JWTs, so external Free collaborators joining a
// Premium org's room do not downgrade `maxConcurrentEditors` back to 3.
const CLERK_PREMIUM_CACHE_TTL_MS = 15 * 60_000;
const clerkWorkspacePremiumCache = new Map<string, number>();

export function recordClerkWorkspacePremium(
  boardOwnerId: string,
  ttlMs = CLERK_PREMIUM_CACHE_TTL_MS,
  nowMs = Date.now(),
): void {
  if (!boardOwnerId) return;
  if (clerkWorkspacePremiumCache.size >= 5_000) {
    for (const [key, exp] of clerkWorkspacePremiumCache.entries()) {
      if (exp <= nowMs) clerkWorkspacePremiumCache.delete(key);
    }
  }
  clerkWorkspacePremiumCache.set(boardOwnerId, nowMs + Math.max(1_000, ttlMs));
}

export function hasCachedClerkWorkspacePremium(boardOwnerId: string, nowMs = Date.now()): boolean {
  const exp = clerkWorkspacePremiumCache.get(boardOwnerId);
  if (exp === undefined) return false;
  if (exp <= nowMs) {
    clerkWorkspacePremiumCache.delete(boardOwnerId);
    return false;
  }
  return true;
}

export function clearClerkWorkspacePremiumCacheForTests(): void {
  clerkWorkspacePremiumCache.clear();
}

export type HasPremiumPlanOptions = {
  /** Active org ID or target board owner ID to disambiguate `o:` (org) vs `u:` (user) plans. */
  orgId?: string | null;
  boardOwnerId?: string | null;
};

/**
 * Check if the user/org has an active premium plan from Clerk Billing session claims.
 * Supports comma-separated multi-plan `pla` strings (e.g. `u:free,o:premium`) and
 * strictly isolates organization (`o:...`) vs personal (`u:...`) scopes so a personal
 * user's `u:premium` cannot unlock Premium for a Free organization.
 */
export function hasPremiumPlan(
  claims: Record<string, unknown>,
  options: HasPremiumPlanOptions = {},
): boolean {
  const pla = claims.pla;
  if (typeof pla !== 'string') return false;

  const entries = pla
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (entries.length === 0) return false;

  const inferredOrgId =
    options.orgId !== undefined
      ? options.orgId
      : options.boardOwnerId !== undefined
        ? options.boardOwnerId?.startsWith('org_')
          ? options.boardOwnerId
          : null
        : (extractClerkOrgClaim(claims).orgId ?? null);

  const requireOrgScope = Boolean(inferredOrgId);

  return entries.some((entry) => {
    const colonIdx = entry.indexOf(':');
    if (colonIdx >= 0) {
      const scopePrefix = entry.slice(0, colonIdx);
      const slug = entry.slice(colonIdx + 1);
      if (requireOrgScope) {
        return scopePrefix === 'o' && PREMIUM_PLAN_SLUGS.has(slug);
      }
      return scopePrefix === 'u' && PREMIUM_PLAN_SLUGS.has(slug);
    }
    // Unprefixed legacy slug only applies to personal scope.
    return !requireOrgScope && PREMIUM_PLAN_SLUGS.has(entry);
  });
}

/**
 * Check if the user has a specific feature from Clerk Billing session claims.
 * The `fea` claim is a comma-separated list of "scope:feature" entries.
 */
export function hasFeature(claims: Record<string, unknown>, feature: string): boolean {
  const fea = claims.fea;
  if (typeof fea === 'string') {
    return fea.split(',').some((entry) => {
      const slug = entry.includes(':') ? entry.split(':')[1] : entry;
      return slug === feature;
    });
  }
  return false;
}

export function normalizeBillingStatus(status: Partial<BillingStatus> & { userId: string; creemSubscriptionId?: string | null }): BillingStatus {
  return {
    userId: status.userId,
    isPremium: status.isPremium ?? false,
    aiCount: status.aiCount ?? 0,
    aiLimit: status.aiLimit ?? FREE_AI_GENERATION_LIMIT,
    extraCredits: status.extraCredits ?? 0,
    hasCreemSubscription: Boolean(status.creemSubscriptionId),
    updatedAt: status.updatedAt ?? new Date(0),
  };
}

export function applyMockCheckout(status: BillingStatus, plan: 'premium' | 'credits'): BillingStatus {
  if (plan === 'premium') {
    return { ...status, isPremium: true };
  }
  return { ...status, extraCredits: status.extraCredits + 20 };
}

export function canUseAi(status: BillingStatus): boolean {
  return status.isPremium || status.aiCount < status.aiLimit + status.extraCredits;
}

export function serializeBillingStatus(status: BillingStatus) {
  return {
    ...status,
    updatedAt: status.updatedAt.toISOString(),
  };
}

export function createBillingService(database: BillingDb) {
  /**
   * `hasClerkPremium` is the live Clerk Billing claim for this request. It is
   * never written to the database: the stored flag belongs to Creem (set by
   * verified checkouts and webhooks, cleared by webhooks), so a lapsed Clerk
   * plan cannot leave a permanent entitlement behind.
   */
  const getOrCreateStatus = async (userId: string, hasClerkPremium = false): Promise<BillingStatus> => {
    const now = new Date();

    await database
      .insert(userBilling)
      .values({ userId, updatedAt: now })
      .onConflictDoNothing();

    const [status] = await database.select().from(userBilling).where(eq(userBilling.userId, userId)).limit(1);

    const hasCreemPremium = status?.isPremium ?? false;
    return normalizeBillingStatus({
      ...(status ?? { userId, updatedAt: now }),
      isPremium: hasClerkPremium || hasCreemPremium,
    });
  };

  const checkAndIncrementAiUsage = async (
    userId: string,
    isPremium: boolean,
  ): Promise<{ allowed: boolean; charged: boolean; status: BillingStatus }> => {
    const currentStatus = await getOrCreateStatus(userId, isPremium);

    // Premium users have unlimited access. currentStatus merges Clerk Billing
    // claims with the premium flag stored by Creem checkouts/webhooks.
    if (currentStatus.isPremium) {
      return { allowed: true, charged: false, status: currentStatus };
    }

    const now = new Date();
    const [updatedStatus] = await database
      .update(userBilling)
      .set({
        aiCount: sql`${userBilling.aiCount} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(userBilling.userId, userId),
          lt(userBilling.aiCount, sql`${userBilling.aiLimit} + ${userBilling.extraCredits}`),
        ),
      )
      .returning();

    if (!updatedStatus) {
      return {
        allowed: false,
        charged: false,
        status: currentStatus,
      };
    }

    return {
      allowed: true,
      charged: true,
      status: normalizeBillingStatus(updatedStatus),
    };
  };

  /** Gives back one generation charged by checkAndIncrementAiUsage. */
  const refundAiUsage = async (userId: string): Promise<void> => {
    await database
      .update(userBilling)
      .set({
        aiCount: sql`GREATEST(${userBilling.aiCount} - 1, 0)`,
        updatedAt: new Date(),
      })
      .where(eq(userBilling.userId, userId));
  };

  /**
   * Records that a Creem checkout has been applied. Returns false when it was
   * already recorded, so each checkout can grant something at most once no
   * matter how often it is replayed or which path (webhook, redirect) sees it.
   */
  const claimCheckout = async (
    executor: Pick<BillingDb, 'insert'>,
    userId: string,
    checkoutId: string,
    plan: 'premium' | 'credits',
  ): Promise<boolean> => {
    const [claimed] = await executor
      .insert(billingCheckouts)
      .values({ checkoutId, userId, plan })
      .onConflictDoNothing()
      .returning({ checkoutId: billingCheckouts.checkoutId });
    return Boolean(claimed);
  };

  /** Adds one credit pack for a Creem checkout, at most once per checkout id. */
  const grantCreditsOnce = async (userId: string, checkoutId: string): Promise<boolean> => {
    return database.transaction(async (tx) => {
      if (!(await claimCheckout(tx, userId, checkoutId, 'credits'))) return false;

      await tx
        .update(userBilling)
        .set({
          extraCredits: sql`${userBilling.extraCredits} + ${CREDITS_PER_PACK}`,
          updatedAt: new Date(),
        })
        .where(eq(userBilling.userId, userId));
      return true;
    });
  };

  /**
   * Activates premium from the post-redirect verification, at most once per
   * checkout. A checkout that was already applied (here or by the webhook)
   * cannot switch premium back on after a later refund or cancellation
   * revoked it; from then on only Creem's webhooks grant access.
   */
  const grantPremiumOnce = async (
    userId: string,
    checkoutId: string,
    ids: { customerId?: string; subscriptionId: string },
  ): Promise<boolean> => {
    return database.transaction(async (tx) => {
      if (!(await claimCheckout(tx, userId, checkoutId, 'premium'))) return false;

      await tx
        .update(userBilling)
        .set({
          isPremium: true,
          creemSubscriptionId: ids.subscriptionId,
          ...(ids.customerId ? { creemCustomerId: ids.customerId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(userBilling.userId, userId));
      return true;
    });
  };

  /** Webhook side of the same record, so a later replay of the checkout is a no-op. */
  const recordCheckoutSeen = async (userId: string, checkoutId: string, plan: 'premium' | 'credits') => {
    await claimCheckout(database, userId, checkoutId, plan);
  };

  /**
   * Read-only lookup of whether a board's owning workspace (`boardOwnerId`) has
   * an active Premium subscription (Creem DB flag OR live Clerk Billing claim).
   */
  const isWorkspacePremium = async (boardOwnerId: string, hasClerkPremium = false): Promise<boolean> => {
    if (hasClerkPremium) {
      recordClerkWorkspacePremium(boardOwnerId);
      return true;
    }
    if (hasCachedClerkWorkspacePremium(boardOwnerId)) {
      return true;
    }
    const [row] = await database
      .select({ isPremium: userBilling.isPremium })
      .from(userBilling)
      .where(eq(userBilling.userId, boardOwnerId))
      .limit(1);
    return Boolean(row?.isPremium);
  };

  /**
   * Computes collaboration entitlements (concurrent editor seats, active draft cap,
   * visible version history cap, external invite & privileged share link gates)
   * based on the board owner workspace's subscription tier.
   */
  const getCollaborationEntitlements = async (
    boardOwnerId: string,
    hasClerkPremium = false,
  ): Promise<CollaborationEntitlements> => {
    const premium = await isWorkspacePremium(boardOwnerId, hasClerkPremium);
    return buildCollaborationEntitlements(premium);
  };

  return {
    getOrCreateStatus,
    checkAndIncrementAiUsage,
    refundAiUsage,
    grantCreditsOnce,
    grantPremiumOnce,
    recordCheckoutSeen,
    isWorkspacePremium,
    getCollaborationEntitlements,
  };
}

export async function getWorkspaceCollaborationEntitlements(
  database: BillingDb,
  boardOwnerId: string,
  options: { hasClerkPremium?: boolean } = {},
): Promise<CollaborationEntitlements> {
  return createBillingService(database).getCollaborationEntitlements(
    boardOwnerId,
    Boolean(options.hasClerkPremium),
  );
}
