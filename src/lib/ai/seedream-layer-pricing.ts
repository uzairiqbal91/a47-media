import { SEEDREAM_LAYER_COST_USD, SEEDREAM_LAYER_RESERVE_CENTS, seedreamLayerCentsForCosts } from '@/lib/usage/prices'

const LOW_TIER_MAX_PIXELS = 2_610_000
const LOW_TIER_USD = SEEDREAM_LAYER_COST_USD.small
const HIGH_TIER_USD = SEEDREAM_LAYER_COST_USD.large

/** ENG-1142: usage cents held for a split (five large layers at 11 cents). Pinned in SQL. */
export const SEEDREAM_LAYER_MAX_RESERVED_CREDITS = SEEDREAM_LAYER_RESERVE_CENTS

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
  // ENG-1142: each layer at its own size tier (6¢ small / 11¢ large), never above the hold.
  const creditsToCharge = seedreamLayerCentsForCosts(itemCosts.map(item => item.costUsd))
  return { providerCostUsd, creditsToCharge, itemCosts }
}
