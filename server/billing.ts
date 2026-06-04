import { and, eq, lt, or, sql } from 'drizzle-orm';
import { userBilling } from './db/schema';
import type { db as appDb } from './db/client';

export const FREE_AI_GENERATION_LIMIT = 10;
export const EXTRA_AI_CREDITS_PACK = 20;

export type BillingStatus = {
  userId: string;
  isPremium: boolean;
  aiCount: number;
  aiLimit: number;
  extraCredits: number;
  updatedAt: Date;
};

export type MockCheckoutPlan = 'premium' | 'credits';

type BillingDb = typeof appDb;

export function normalizeBillingStatus(status: Partial<BillingStatus> & { userId: string }): BillingStatus {
  return {
    userId: status.userId,
    isPremium: status.isPremium ?? false,
    aiCount: status.aiCount ?? 0,
    aiLimit: status.aiLimit ?? FREE_AI_GENERATION_LIMIT,
    extraCredits: status.extraCredits ?? 0,
    updatedAt: status.updatedAt ?? new Date(0),
  };
}

export function canUseAi(status: BillingStatus) {
  return status.isPremium || status.aiCount < status.aiLimit + status.extraCredits;
}

export function applyMockCheckout(status: BillingStatus, plan: MockCheckoutPlan): BillingStatus {
  const updatedAt = new Date();

  if (plan === 'premium') {
    return {
      ...status,
      isPremium: true,
      updatedAt,
    };
  }

  return {
    ...status,
    extraCredits: status.extraCredits + EXTRA_AI_CREDITS_PACK,
    updatedAt,
  };
}

export function serializeBillingStatus(status: BillingStatus) {
  return {
    ...status,
    updatedAt: status.updatedAt.toISOString(),
  };
}

export function isMockCheckoutPlan(value: unknown): value is MockCheckoutPlan {
  return value === 'premium' || value === 'credits';
}

export function createBillingService(database: BillingDb) {
  const getOrCreateStatus = async (userId: string): Promise<BillingStatus> => {
    const now = new Date();

    await database
      .insert(userBilling)
      .values({
        userId,
        updatedAt: now,
      })
      .onConflictDoNothing();

    const [status] = await database.select().from(userBilling).where(eq(userBilling.userId, userId)).limit(1);

    return normalizeBillingStatus(status ?? { userId, updatedAt: now });
  };

  const checkAndIncrementAiUsage = async (userId: string): Promise<{ allowed: boolean; status: BillingStatus }> => {
    const currentStatus = await getOrCreateStatus(userId);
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
          or(eq(userBilling.isPremium, true), lt(userBilling.aiCount, sql`${userBilling.aiLimit} + ${userBilling.extraCredits}`)),
        ),
      )
      .returning();

    if (!updatedStatus) {
      return {
        allowed: false,
        status: currentStatus,
      };
    }

    return {
      allowed: true,
      status: normalizeBillingStatus(updatedStatus),
    };
  };

  const applyCheckout = async (userId: string, plan: MockCheckoutPlan): Promise<BillingStatus> => {
    await getOrCreateStatus(userId);
    const now = new Date();
    const [updatedStatus] = await database
      .update(userBilling)
      .set(
        plan === 'premium'
          ? {
              isPremium: true,
              updatedAt: now,
            }
          : {
              extraCredits: sql`${userBilling.extraCredits} + ${EXTRA_AI_CREDITS_PACK}`,
              updatedAt: now,
            },
      )
      .where(eq(userBilling.userId, userId))
      .returning();

    return normalizeBillingStatus(updatedStatus ?? { userId, updatedAt: now });
  };

  return {
    getOrCreateStatus,
    checkAndIncrementAiUsage,
    applyCheckout,
  };
}
