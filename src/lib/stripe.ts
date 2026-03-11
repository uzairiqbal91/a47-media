import Stripe from 'stripe'

let _stripe: Stripe | null = null

export function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
  }
  return _stripe
}

/**
 * Server-only mapping from tier names to Stripe Price IDs.
 * Kept separate from PRICING_TIERS in constants.ts because that file
 * is imported by client components where process.env is unavailable.
 */
const STRIPE_PRICE_MAP: Record<string, string> = {
  Starter: process.env.STRIPE_PRICE_STARTER || '',
  Basic: process.env.STRIPE_PRICE_BASIC || '',
  Standard: process.env.STRIPE_PRICE_STANDARD || '',
  Pro: process.env.STRIPE_PRICE_PRO || '',
  Enterprise: process.env.STRIPE_PRICE_ENTERPRISE || '',
}

export function getStripePriceId(tierName: string): string | undefined {
  const priceId = STRIPE_PRICE_MAP[tierName]
  return priceId || undefined
}
