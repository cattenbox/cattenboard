import Stripe from 'stripe';

let stripeInstance: Stripe | null = null;

export function getStripe(): Stripe | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  if (!stripeInstance) {
    stripeInstance = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripeInstance;
}

export function isStripeEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

/** Price IDs configured via environment variables. */
export function getStripePrices() {
  return {
    premium: process.env.STRIPE_PRICE_PREMIUM || '',
    credits: process.env.STRIPE_PRICE_CREDITS || '',
  };
}
