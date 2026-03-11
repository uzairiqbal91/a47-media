export const DEFAULT_CREDIT_BALANCE = 240

export const PRICING_TIERS = [
  { name: 'Starter', credits: 60, price: 15, perCredit: 0.25 },
  { name: 'Basic', credits: 300, price: 60, perCredit: 0.20 },
  { name: 'Standard', credits: 600, price: 110, perCredit: 0.183, isPopular: true },
  { name: 'Pro', credits: 1800, price: 310, perCredit: 0.172 },
  { name: 'Enterprise', credits: 3600, price: 600, perCredit: 0.167 },
] as const
