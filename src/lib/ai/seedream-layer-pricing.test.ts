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
    expect(price.creditsToCharge).toBe(1)
  })

  it('caps the documented maximum bundle at the five-credit reservation', () => {
    const price = priceSeedreamLayerBundle(Array.from({ length: 17 }, () => '2048x2048'))
    expect(price.providerCostUsd).toBe(0.765)
    expect(price.creditsToCharge).toBe(SEEDREAM_LAYER_MAX_RESERVED_CREDITS)
  })

  it('rejects impossible bundle counts and malformed sizes', () => {
    expect(() => priceSeedreamLayerBundle(['1024x1024'])).toThrow(/2-17/)
    expect(() => priceSeedreamLayerBundle(['1024x1024', 'bad'])).toThrow(/Invalid/)
  })
})
