import { describe, expect, test } from 'bun:test';
import {
  FREE_AI_GENERATION_LIMIT,
  applyMockCheckout,
  canUseAi,
  normalizeBillingStatus,
} from '../server/billing';

describe('AI billing usage rules', () => {
  test('new users default to 10 free AI generations', () => {
    const status = normalizeBillingStatus({ userId: 'user-1' });

    expect(status).toMatchObject({
      userId: 'user-1',
      isPremium: false,
      aiCount: 0,
      aiLimit: FREE_AI_GENERATION_LIMIT,
      extraCredits: 0,
    });
    expect(canUseAi(status)).toBe(true);
  });

  test('free users cannot generate after reaching the free limit', () => {
    const status = normalizeBillingStatus({
      userId: 'user-1',
      aiCount: FREE_AI_GENERATION_LIMIT,
    });

    expect(canUseAi(status)).toBe(false);
  });

  test('premium users bypass the free usage limit', () => {
    const status = applyMockCheckout(
      normalizeBillingStatus({
        userId: 'user-1',
        aiCount: FREE_AI_GENERATION_LIMIT + 40,
      }),
      'premium',
    );

    expect(status.isPremium).toBe(true);
    expect(canUseAi(status)).toBe(true);
  });

  test('extra credit purchases extend the free usage boundary', () => {
    const status = applyMockCheckout(
      normalizeBillingStatus({
        userId: 'user-1',
        aiCount: FREE_AI_GENERATION_LIMIT,
      }),
      'credits',
    );

    expect(status.extraCredits).toBe(20);
    expect(canUseAi(status)).toBe(true);

    expect(
      canUseAi({
        ...status,
        aiCount: FREE_AI_GENERATION_LIMIT + status.extraCredits,
      }),
    ).toBe(false);
  });

  test('billing status includes hasCreemSubscription flag', () => {
    const withSub = normalizeBillingStatus({
      userId: 'user-1',
      creemSubscriptionId: 'sub_123',
    });
    expect(withSub.hasCreemSubscription).toBe(true);

    const withoutSub = normalizeBillingStatus({ userId: 'user-2' });
    expect(withoutSub.hasCreemSubscription).toBe(false);
  });
});
