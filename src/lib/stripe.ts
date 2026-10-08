import Stripe from 'stripe'

let _stripe: Stripe | null = null

/**
 * The server's Stripe client (STRIPE_SECRET_KEY: a restricted `rk_test_…` key on staging and
 * previews, the live key in production). Prices are not configured by env any more: ENG-1143's
 * catalog (`src/lib/billing/stripe-catalog.ts`) finds them by lookup key.
 */
export function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
  }
  return _stripe
}
