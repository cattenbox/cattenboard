import type { Context } from 'hono';
import {
  hasCachedClerkWorkspacePremium,
  hasPremiumPlan,
  recordClerkWorkspacePremium,
} from '../billing';
import { billingService, aiUsageRefund } from './services';
import { getAuthScope, type AuthScope } from './auth';

/**
 * Resolves whether `billingOwnerId` currently has Clerk Billing Premium status
 * based on the workspace cache and the authenticated caller's session claims.
 * Strictly isolates org (`o:*`) vs personal (`u:*`) scopes and never allows a
 * caller's claims from one tenant to unlock a different billing owner.
 */
export function resolveCallerPremiumStatus(
  scope: AuthScope | null,
  billingOwnerId: string,
): boolean {
  if (!scope) return false;
  if (billingOwnerId && hasCachedClerkWorkspacePremium(billingOwnerId)) {
    return true;
  }

  if (billingOwnerId && scope.dataOwnerId && scope.dataOwnerId !== billingOwnerId) {
    return false;
  }

  const effectiveOrgId =
    scope.orgId !== undefined
      ? scope.orgId
      : billingOwnerId.startsWith('org_')
        ? billingOwnerId
        : null;

  const isPremium = hasPremiumPlan(scope.claims, {
    orgId: effectiveOrgId,
    boardOwnerId: billingOwnerId,
  });

  if (isPremium && billingOwnerId) {
    recordClerkWorkspacePremium(billingOwnerId);
  }

  return isPremium;
}

export async function enforceAiUsageLimit(
  context: Context,
  userId: string,
  preResolvedScope?: AuthScope | null,
) {
  let scope: AuthScope | null;
  if (preResolvedScope !== undefined) {
    scope = preResolvedScope;
  } else {
    const auth = await getAuthScope(context.req.header('authorization'));
    scope = auth.ok ? auth.scope : null;
  }
  const isPremium = resolveCallerPremiumStatus(scope, userId);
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
