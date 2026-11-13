import { and, eq, lt, sql } from 'drizzle-orm';
import { billingCheckouts, userBilling } from './db/schema';
import type { db as appDb } from './db/client';

export const FREE_AI_GENERATION_LIMIT = 10;
export const CREDITS_PER_PACK = 20;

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

/**
 * Check if the user has an active premium plan from Clerk Billing session claims.
 * The `pla` claim format is `scope:planslug` (e.g. `u:premium`, `o:premium`).
 */
export function hasPremiumPlan(claims: Record<string, unknown>): boolean {
  const pla = claims.pla;
  if (typeof pla === 'string') {
    // pla format: "u:planslug" or "o:planslug"
    const slug = pla.includes(':') ? pla.split(':')[1] : pla;
    return slug === 'premium' || slug === 'pro' || slug === 'unlimited';
  }
  return false;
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

  return {
    getOrCreateStatus,
    checkAndIncrementAiUsage,
    refundAiUsage,
    grantCreditsOnce,
    grantPremiumOnce,
    recordCheckoutSeen,
  };
}
