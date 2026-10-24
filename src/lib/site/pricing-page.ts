/**
 * /pricing (ENG-1301). Fish, 19 Oct: switched on everywhere. It first waited for Andre's weekly-limits
 * switch (ENG-1139); that wait is lifted.
 *
 * Unset: on. `PRICING_PAGE_ENABLED=false` turns the page, its footer links and its sitemap entry off
 * again without a code change (a kill switch); `true` is accepted too.
 */
export interface PricingPageEnv {
  NODE_ENV?: string
  PRICING_PAGE_ENABLED?: string
}

export function isPricingPageEnabled(env: PricingPageEnv = process.env as PricingPageEnv): boolean {
  return env.PRICING_PAGE_ENABLED !== 'false'
}
