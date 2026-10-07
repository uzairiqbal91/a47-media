/**
 * ENG-1142: new accounts start with NO extra usage. The free plan is the weekly allowance
 * ($1 a week, confirmed email only) in `usage_allowances`, not a balance grant.
 */
export const DEFAULT_CREDIT_BALANCE = 0

/**
 * The old credit packs, still sold until pricing step 4 replaces them with plans. A pack credits
 * `credits × CENTS_PER_OLD_CREDIT` cents of extra usage (the old-balance rate).
 */
export const PRICING_TIERS = [
  { name: 'Starter', credits: 60, price: 15, perCredit: 0.25 },
  { name: 'Basic', credits: 300, price: 60, perCredit: 0.20 },
  { name: 'Standard', credits: 600, price: 110, perCredit: 0.183 },
  { name: 'Pro', credits: 1800, price: 310, perCredit: 0.172, isPopular: true },
  { name: 'Enterprise', credits: 3600, price: 600, perCredit: 0.167 },
] as const
