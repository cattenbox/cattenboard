import * as Sentry from '@sentry/bun';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { BoardRole } from '../../shared/collaboration';
import { defaultBoardAccessService } from '../boardAccess';
import { db } from '../db/client';
import { userBilling } from '../db/schema';
import { hasPremiumPlan, serializeBillingStatus } from '../billing';
import { getCreem, getCreemProducts, getCreemApiBase } from '../creem';
import { logger } from '../logger';
import { billingService } from '../lib/services';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';

export type BillingRoutesDeps = {
  authenticate?: typeof getAuthScope;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
};

export function createBillingRoutes(deps: BillingRoutesDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const findDefaultRole =
    deps.findWorkspaceDefaultMemberRole ??
    defaultBoardAccessService.repo.findWorkspaceDefaultMemberRole;
  const router = new Hono();

  const requireBillingOwner = async (
    authHeader?: string,
  ): Promise<{ ok: true; scope: AuthScope } | { ok: false; status: 401 | 403 | 503; error: string }> => {
    const auth = await authenticate(authHeader);
    if (!auth.ok) return auth;
    if (auth.scope.authType === 'api_token') {
      return { ok: false, status: 403, error: 'Forbidden' };
    }
    const defaultRole = auth.scope.orgId
      ? await findDefaultRole(auth.scope.dataOwnerId, auth.scope.workspaceId)
      : ('owner' as BoardRole);
    const effectiveRole = resolveScopeDefaultBoardRole(auth.scope, defaultRole);
    if (effectiveRole !== 'owner') {
      return { ok: false, status: 403, error: 'Forbidden' };
    }
    return { ok: true, scope: auth.scope };
  };

  router.get('/billing/status', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const isPremium = hasPremiumPlan(auth.scope.claims, {
        orgId: auth.scope.orgId ?? null,
        boardOwnerId: auth.scope.dataOwnerId,
      });
      const status = await billingService.getOrCreateStatus(auth.scope.dataOwnerId, isPremium);
      return context.json({ status: serializeBillingStatus(status) });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load billing status' }, 500);
    }
  });

  // ── Creem Checkout ──

  router.post('/billing/create-checkout-session', async (context) => {
    try {
      const ownerAuth = await requireBillingOwner(context.req.header('authorization'));
      if (!ownerAuth.ok) return context.json({ error: ownerAuth.error }, ownerAuth.status);

      const creem = getCreem();
      if (!creem) return context.json({ error: 'Creem not configured' }, 503);

      const body = (await context.req.json()) as { plan?: string };
      const plan = body.plan;
      if (plan !== 'premium' && plan !== 'credits') {
        return context.json({ error: 'Invalid plan' }, 400);
      }

      const products = getCreemProducts();
      const productId = plan === 'premium' ? products.premium : products.credits;
      if (!productId) return context.json({ error: 'Product not configured' }, 503);

      const origin = context.req.header('origin') || 'http://localhost:5173';

      const checkout = await creem.checkouts.create({
        productId,
        successUrl: `${origin}/app?checkout=success&plan=${plan}`,
        metadata: { userId: ownerAuth.scope.dataOwnerId, plan },
      });

      return context.json({ url: checkout.checkoutUrl });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to create checkout session' }, 500);
    }
  });

  // Apply plan after successful checkout redirect.
  // Creem redirects to success_url with ?checkout_id=...&product_id=...
  router.post('/billing/verify-checkout', async (context) => {
    try {
      const ownerAuth = await requireBillingOwner(context.req.header('authorization'));
      if (!ownerAuth.ok) return context.json({ error: ownerAuth.error }, ownerAuth.status);

      const creem = getCreem();
      if (!creem) return context.json({ error: 'Creem not configured' }, 503);

      const userId = ownerAuth.scope.dataOwnerId;
      const body = (await context.req.json()) as { checkoutId?: unknown };
      const checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId.trim() : '';
      // Strict format: the id goes into a Creem API path and is the dedupe key.
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(checkoutId)) {
        return context.json({ error: 'Invalid checkout id' }, 400);
      }

      // Nothing the client says about the purchase is trusted: the plan, the
      // buyer and the payment status all come from Creem.
      let checkout: Awaited<ReturnType<typeof creem.checkouts.get>>;
      try {
        checkout = await creem.checkouts.get({ checkoutId });
      } catch (error) {
        logger.warn({ err: error, userId }, 'Creem verify: checkout lookup failed');
        return context.json({ error: 'Checkout not found' }, 404);
      }

      const plan = checkout.metadata?.plan;
      if (checkout.metadata?.userId !== userId || (plan !== 'premium' && plan !== 'credits')) {
        logger.warn({ userId, checkoutId }, 'Creem verify: checkout does not belong to this user');
        return context.json({ error: 'Checkout not found' }, 404);
      }
      // Dedupe on the id Creem reports, and refuse lookups that resolved to a
      // differently spelled id, so one purchase cannot be claimed under variants.
      if (checkout.id !== checkoutId) {
        logger.warn({ userId, checkoutId }, 'Creem verify: checkout id mismatch');
        return context.json({ error: 'Checkout not found' }, 404);
      }
      if (checkout.status !== 'completed') {
        return context.json({ error: 'Checkout not completed', status: checkout.status }, 409);
      }

      await billingService.getOrCreateStatus(userId);
      const customerId = typeof checkout.customer === 'string' ? checkout.customer : checkout.customer?.id;
      const subscriptionId = typeof checkout.subscription === 'string' ? checkout.subscription : checkout.subscription?.id;

      if (plan === 'premium') {
        if (!subscriptionId) {
          return context.json({ error: 'Checkout has no subscription' }, 409);
        }
        const subscription = await creem.subscriptions.get({ subscriptionId });
        if (!['active', 'trialing', 'scheduled_cancel'].includes(subscription.status)) {
          logger.info({ userId, subscriptionId, status: subscription.status }, 'Creem verify: subscription not active');
          return context.json({ error: 'Subscription not active', status: subscription.status }, 409);
        }

        const granted = await billingService.grantPremiumOnce(userId, checkoutId, { customerId, subscriptionId });
        logger.info({ userId, plan, customerId, subscriptionId, granted }, 'Creem verify: premium checkout processed');
      } else {
        const granted = await billingService.grantCreditsOnce(userId, checkoutId);
        if (customerId) {
          await db
            .update(userBilling)
            .set({ creemCustomerId: customerId, updatedAt: new Date() })
            .where(eq(userBilling.userId, userId));
        }
        logger.info({ userId, plan, granted }, 'Creem verify: credits checkout processed');
      }

      const status = await billingService.getOrCreateStatus(userId);
      return context.json({ ok: true, plan, status: serializeBillingStatus(status) });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to verify checkout' }, 500);
    }
  });

  // Creem webhook — handles subscription lifecycle (grant/revoke access)
  // and one-time payment completion as backup fulfillment.
  router.post('/billing/webhook', async (context) => {
    try {
      const creem = getCreem();
      if (!creem) return context.json({ error: 'Creem not configured' }, 503);

      const signature = context.req.header('creem-signature');
      if (!signature) return context.json({ error: 'Missing signature' }, 400);

      const rawBody = await context.req.text();

      // Verify HMAC signature
      const webhookSecret = process.env.CREEM_WEBHOOK_SECRET;
      if (!webhookSecret) return context.json({ error: 'Webhook secret not configured' }, 503);
      const crypto = await import('node:crypto');
      const expectedSignature = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      if (signature !== expectedSignature) {
        return context.json({ error: 'Invalid signature' }, 400);
      }

      const event = JSON.parse(rawBody) as {
        eventType?: string;
        type?: string;
        object?: {
          id?: string;
          metadata?: Record<string, string>;
          customer?: { id?: string; email?: string };
          product?: { name?: string };
          subscription?: { id?: string };
        };
        data?: { metadata?: Record<string, string> };
      };
      const eventType = event.eventType || event.type || '';
      const metadata = event.object?.metadata || event.data?.metadata;
      const userId = metadata?.userId;

      if (!userId) {
        logger.warn({ eventType }, 'Creem webhook: missing userId in metadata');
        return context.json({ received: true });
      }

      const now = new Date();
      await billingService.getOrCreateStatus(userId);

      // Grant access: subscription active, trialing, paid, or checkout completed
      if (['subscription.active', 'subscription.trialing', 'subscription.paid', 'checkout.completed'].includes(eventType)) {
        const plan = metadata?.plan;

        if (plan === 'premium') {
          await db
            .update(userBilling)
            .set({ isPremium: true, updatedAt: now })
            .where(eq(userBilling.userId, userId));
          logger.info({ userId, eventType }, 'Creem webhook: premium granted');
          if (eventType === 'checkout.completed' && event.object?.id) {
            await billingService.recordCheckoutSeen(userId, event.object.id, 'premium');
          }
        } else if (plan === 'credits') {
          const checkoutId = eventType === 'checkout.completed' ? event.object?.id : undefined;
          if (checkoutId) {
            const granted = await billingService.grantCreditsOnce(userId, checkoutId);
            logger.info({ userId, eventType, granted }, 'Creem webhook: credits checkout processed');
          } else {
            logger.warn({ userId, eventType }, 'Creem webhook: credits event without a checkout id, ignored');
          }
        }

        // Persist Creem customer and subscription IDs for subscription management
        const creemCustomerId = event.object?.customer?.id;
        const subscriptionId = event.object?.subscription?.id || (eventType.startsWith('subscription.') ? event.object?.id : undefined);

        const creemUpdates: Record<string, unknown> = { updatedAt: now };
        if (creemCustomerId) creemUpdates.creemCustomerId = creemCustomerId;
        if (subscriptionId) creemUpdates.creemSubscriptionId = subscriptionId;

        if (creemCustomerId || subscriptionId) {
          await db
            .update(userBilling)
            .set(creemUpdates)
            .where(eq(userBilling.userId, userId));
          logger.info({ userId, creemCustomerId, subscriptionId }, 'Creem webhook: persisted Creem IDs');
        }
      }

      // Revoke access: subscription paused, expired, canceled, or refunded
      if (['subscription.paused', 'subscription.expired', 'subscription.canceled', 'refund.created'].includes(eventType)) {
        await db
          .update(userBilling)
          .set({ isPremium: false, updatedAt: now })
          .where(eq(userBilling.userId, userId));
        logger.info({ userId, eventType }, 'Creem webhook: premium revoked');
      }

      return context.json({ received: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Webhook handler failed' }, 500);
    }
  });

  router.post('/billing/customer-portal', async (context) => {
    try {
      const ownerAuth = await requireBillingOwner(context.req.header('authorization'));
      if (!ownerAuth.ok) return context.json({ error: ownerAuth.error }, ownerAuth.status);

      const userId = ownerAuth.scope.dataOwnerId;
      const [billing] = await db
        .select({ creemCustomerId: userBilling.creemCustomerId })
        .from(userBilling)
        .where(eq(userBilling.userId, userId))
        .limit(1);

      if (!billing?.creemCustomerId) {
        return context.json({ error: 'No Creem customer found' }, 404);
      }

      const response = await fetch(`${getCreemApiBase()}/v1/customers/billing`, {
        method: 'POST',
        headers: {
          'x-api-key': process.env.CREEM_API_KEY!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ customer_id: billing.creemCustomerId }),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        logger.error({ status: response.status, body: errorBody }, 'Creem customer portal request failed');
        return context.json({ error: 'Failed to generate portal link' }, 502);
      }

      const data = (await response.json()) as { customer_portal_link?: string };
      return context.json({ url: data.customer_portal_link });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to get customer portal' }, 500);
    }
  });

  router.post('/billing/cancel-subscription', async (context) => {
    try {
      const ownerAuth = await requireBillingOwner(context.req.header('authorization'));
      if (!ownerAuth.ok) return context.json({ error: ownerAuth.error }, ownerAuth.status);

      const userId = ownerAuth.scope.dataOwnerId;
      const [billing] = await db
        .select({ creemSubscriptionId: userBilling.creemSubscriptionId })
        .from(userBilling)
        .where(eq(userBilling.userId, userId))
        .limit(1);

      if (!billing?.creemSubscriptionId) {
        return context.json({ error: 'No active subscription found' }, 404);
      }

      const response = await fetch(
        `${getCreemApiBase()}/v1/subscriptions/${billing.creemSubscriptionId}/cancel`,
        {
          method: 'POST',
          headers: {
            'x-api-key': process.env.CREEM_API_KEY!,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ mode: 'scheduled' }),
        },
      );

      if (!response.ok) {
        logger.error({ status: response.status }, 'Creem cancel subscription failed');
        return context.json({ error: 'Failed to cancel subscription' }, 502);
      }

      logger.info({ userId }, 'Subscription cancel scheduled');
      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to cancel subscription' }, 500);
    }
  });

  router.post('/billing/pause-subscription', async (context) => {
    try {
      const ownerAuth = await requireBillingOwner(context.req.header('authorization'));
      if (!ownerAuth.ok) return context.json({ error: ownerAuth.error }, ownerAuth.status);

      const userId = ownerAuth.scope.dataOwnerId;
      const [billing] = await db
        .select({ creemSubscriptionId: userBilling.creemSubscriptionId })
        .from(userBilling)
        .where(eq(userBilling.userId, userId))
        .limit(1);

      if (!billing?.creemSubscriptionId) {
        return context.json({ error: 'No active subscription found' }, 404);
      }

      const response = await fetch(
        `${getCreemApiBase()}/v1/subscriptions/${billing.creemSubscriptionId}/pause`,
        {
          method: 'POST',
          headers: {
            'x-api-key': process.env.CREEM_API_KEY!,
            'Content-Type': 'application/json',
          },
        },
      );

      if (!response.ok) {
        logger.error({ status: response.status }, 'Creem pause subscription failed');
        return context.json({ error: 'Failed to pause subscription' }, 502);
      }

      logger.info({ userId }, 'Subscription paused');
      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to pause subscription' }, 500);
    }
  });

  return router;
}

export const billingRoutes = createBillingRoutes();
