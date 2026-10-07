import { describe, expect, it } from 'vitest'
import { priceSeedreamLayerBundle, SEEDREAM_LAYER_MAX_RESERVED_CREDITS } from './seedream-layer-pricing'

describe('priceSeedreamLayerBundle', () => {
  it('uses BytePlus layer-decomposition pricing per returned asset', () => {
    const price = priceSeedreamLayerBundle(['1024x1024', '2048x2048'])
    expect(price.itemCosts).toEqual([
      { pixels: 1_048_576, costUsd: 0.0225 },
      { pixels: 4_194_304, costUsd: 0.045 },
    ])
    expect(price.providerCostUsd).toBe(0.0675)
    // ENG-1142: each layer at its own size tier incl. ~8% tax × 2.25 — 6¢ small + 11¢ large.
    expect(price.creditsToCharge).toBe(17)
  })

  it('charges 6 cents a small layer, 11 a large one, and never more than the 55-cent hold', () => {
    expect(SEEDREAM_LAYER_MAX_RESERVED_CREDITS).toBe(55)
    expect(priceSeedreamLayerBundle(Array.from({ length: 4 }, () => '1024x1024')).creditsToCharge).toBe(24)
    expect(priceSeedreamLayerBundle(Array.from({ length: 5 }, () => '2048x2048')).creditsToCharge).toBe(55)
    expect(priceSeedreamLayerBundle(Array.from({ length: 10 }, () => '1024x1024')).creditsToCharge).toBe(55)
  })

  it('caps the documented maximum bundle at the 55-cent reservation', () => {
    const price = priceSeedreamLayerBundle(Array.from({ length: 17 }, () => '2048x2048'))
    expect(price.providerCostUsd).toBe(0.765)
    expect(price.creditsToCharge).toBe(SEEDREAM_LAYER_MAX_RESERVED_CREDITS)
  })

  it('rejects impossible bundle counts and malformed sizes', () => {
    expect(() => priceSeedreamLayerBundle(['1024x1024'])).toThrow(/2-17/)
    expect(() => priceSeedreamLayerBundle(['1024x1024', 'bad'])).toThrow(/Invalid/)
  })
})
