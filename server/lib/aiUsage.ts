import type { Context } from 'hono';
import {
  hasCachedClerkWorkspacePremium,
  hasPremiumPlan,
  recordClerkWorkspacePremium,
} from '../billing';
import { logger } from '../logger';
import { billingService, aiUsageRefund } from './services';
import { getAuthScope, type AuthScope } from './auth';
import { trackAttributionMilestoneSafely } from './attribution';
import {
  buildNeonAiChatCompletionsUrl,
  getNeonAiGatewayBaseUrl,
  parseGatewayErrorText,
  resolveGatewayErrorHttpStatus,
} from './neonAiGateway';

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
  if (usage.allowed) {
    trackAttributionMilestoneSafely(scope?.actorUserId || userId, 'first_ai');
    return undefined;
  }

  return context.json({ error: 'usage_limit_exceeded' }, 403);
}

// Calls the Neon AI Gateway and flags the request as refundable when the
// gateway itself fails, so the user is not charged for a generation that
// never happened.
export async function fetchAiGateway(context: Context, url: string, init: RequestInit) {
  try {
    const response = await fetch(url, init);
    if (!response.ok) aiUsageRefund.markUpstreamFailed(context);
    return response;
  } catch (error) {
    aiUsageRefund.markUpstreamFailed(context);
    throw error;
  }
}

export async function fetchAiGatewayChat(
  context: Context,
  init: RequestInit,
  baseUrlOverride?: string,
) {
  const baseUrl = getNeonAiGatewayBaseUrl(baseUrlOverride);
  if (!baseUrl) {
    aiUsageRefund.markUpstreamFailed(context);
    throw new Error('NEON_AI_GATEWAY_BASE_URL is not configured');
  }
  return fetchAiGateway(context, buildNeonAiChatCompletionsUrl(baseUrl), init);
}

export async function respondWithGatewayUpstreamError(
  context: Context,
  response: Response,
  fallbackMessage: string,
) {
  const rawText = await response.text().catch(() => '');
  const parsed = parseGatewayErrorText(rawText, response.status);
  logger.error({ status: response.status, errorCode: parsed.errorCode, detail: parsed.message }, fallbackMessage);

  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    context.header('Retry-After', retryAfter);
  }

  const status = resolveGatewayErrorHttpStatus(response.status);
  return context.json(
    {
      error: fallbackMessage,
      ...(parsed.errorCode ? { code: parsed.errorCode } : {}),
      ...(parsed.message ? { detail: parsed.message } : {}),
    },
    status,
  );
}
