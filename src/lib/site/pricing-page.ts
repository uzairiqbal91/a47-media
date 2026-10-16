/**
 * /pricing (ENG-1301) must not reach production before Andre's weekly-limits switch (ENG-1139):
 * the page shows plans that only exist once that switch is live.
 *
 * Unset: on in `next dev` (`NODE_ENV=development`), off in production builds (staging and prod
 * both run `NODE_ENV=production`). `PRICING_PAGE_ENABLED=true|false` always wins, so staging can
 * turn it on for review while production stays off.
 */
export interface PricingPageEnv {
  NODE_ENV?: string
  PRICING_PAGE_ENABLED?: string
}

export function isPricingPageEnabled(env: PricingPageEnv = process.env as PricingPageEnv): boolean {
  if (env.PRICING_PAGE_ENABLED === 'true') return true
  if (env.PRICING_PAGE_ENABLED === 'false') return false
  return env.NODE_ENV === 'development'
}
