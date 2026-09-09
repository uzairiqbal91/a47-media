import { PRICING_TIERS } from '@/lib/credits/constants'

const LOW_TIER_MAX_PIXELS = 2_610_000
const LOW_TIER_USD = 0.0225
const HIGH_TIER_USD = 0.045
const LOWEST_CREDIT_VALUE_USD = Math.min(...PRICING_TIERS.map(tier => tier.price / tier.credits))

export const SEEDREAM_LAYER_MAX_RESERVED_CREDITS = 5

export type SeedreamLayerPrice = {
  providerCostUsd: number
  creditsToCharge: number
  itemCosts: Array<{ pixels: number; costUsd: number }>
}

export function priceSeedreamLayerBundle(sizes: string[]): SeedreamLayerPrice {
  if (sizes.length < 2 || sizes.length > 17) throw new Error('A layer bundle must contain 2-17 assets')
  const itemCosts = sizes.map(size => {
    const match = /^(\d+)x(\d+)$/.exec(size)
    if (!match) throw new Error(`Invalid layer asset size: ${size}`)
    const pixels = Number(match[1]) * Number(match[2])
    if (!Number.isSafeInteger(pixels) || pixels <= 0) throw new Error(`Invalid layer asset size: ${size}`)
    return { pixels, costUsd: pixels <= LOW_TIER_MAX_PIXELS ? LOW_TIER_USD : HIGH_TIER_USD }
  })
  const providerCostUsd = Number(itemCosts.reduce((sum, item) => sum + item.costUsd, 0).toFixed(4))
  const creditsToCharge = Math.min(
    SEEDREAM_LAYER_MAX_RESERVED_CREDITS,
    Math.max(1, Math.ceil(providerCostUsd / LOWEST_CREDIT_VALUE_USD)),
  )
  return { providerCostUsd, creditsToCharge, itemCosts }
}
