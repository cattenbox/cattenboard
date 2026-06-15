# Creem Live Account Checklist

## Account Info

| Item | Value |
|---|---|
| Business Type | SaaS / Digital Product |
| Product Name | Infinite Whiteboard |
| Product Description | Collaborative canvas app with AI-powered content generation |
| Website URL | _your production domain_ |
| Pricing Model | Subscription (Premium) + One-time (Credits) |

## Environment Variables (Production)

Update these in your production environment when switching from test to live:

```env
CREEM_API_KEY=          # Live API key (ensure Customers/Portal scope)
CREEM_WEBHOOK_SECRET=   # Live webhook secret
CREEM_PRODUCT_PREMIUM=  # Live product ID for premium plan
CREEM_PRODUCT_CREDITS=  # Live product ID for credits pack
CREEM_TEST_MODE=false
```

## Webhook Configuration (Live)

| Item | Value |
|---|---|
| Endpoint URL | `https://<backend-domain>/billing/webhook` |
| Events | `checkout.completed`, `subscription.active`, `subscription.trialing`, `subscription.paid`, `subscription.canceled`, `subscription.paused`, `subscription.expired`, `refund.created` |

## Products to Create in Live Dashboard

### Premium Plan

| Field | Value |
|---|---|
| Name | Premium |
| Description | Unlimited AI generations for active members |
| Type | Subscription (Monthly) |
| Price | _your monthly price in cents_ |
| Return URL | `https://<frontend-domain>/app` |

### Extra Credits Pack

| Field | Value |
|---|---|
| Name | Extra Credits Pack |
| Description | 20 additional AI generations |
| Type | One-time |
| Price | _your price in cents_ |
| Return URL | `https://<frontend-domain>/app` |

## Go-Live Checklist

- [ ] Complete business verification in Creem dashboard (if required)
- [ ] Create live API key with Customers/Portal scope
- [ ] Create live webhook endpoint and secret
- [ ] Create both products in live environment
- [ ] Update all 5 environment variables in production
- [ ] Deploy code
- [ ] Test a small real payment end-to-end
- [ ] Verify webhook receives events and grants access
- [ ] Verify "Manage billing" opens customer portal
- [ ] Test cancellation flow
- [ ] Test refund flow (revokes premium)
