import type { Context } from 'hono';
import { hasPremiumPlan } from '../billing';
import { billingService, aiUsageRefund } from './services';
import { getAuthScope } from './auth';

export async function enforceAiUsageLimit(context: Context, userId: string) {
  const auth = await getAuthScope(context.req.header('authorization'));
  const claims = auth.ok ? auth.scope.claims : {};
  const isPremium = hasPremiumPlan(claims);
  const usage = await billingService.checkAndIncrementAiUsage(userId, isPremium);
  if (usage.charged) aiUsageRefund.markCharged(context, userId);
  if (usage.allowed) return undefined;

  return context.json({ error: 'usage_limit_exceeded' }, 403);
}

// Calls the model provider and flags the request as refundable when the
// provider itself fails, so the user is not charged for a generation that
// never happened.
export async function fetchOpenRouter(context: Context, init: RequestInit) {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', init);
    if (!response.ok) aiUsageRefund.markUpstreamFailed(context);
    return response;
  } catch (error) {
    aiUsageRefund.markUpstreamFailed(context);
    throw error;
  }
}
