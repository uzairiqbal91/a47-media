import { CATALOG as ALL_ITEMS, ensureStripeCatalog, resetCatalogCache, STRIPE_LOOKUP_KEYS_PER_CALL } from '@/lib/billing/stripe-catalog'
import { billingIntervalOf } from '@/lib/billing/status'
import { describe, expect, it, vi } from 'vitest'
import { OFFERED_PLANS, paidPlanInfo, planFromLookupKey, planFromPrice, planLookupKey } from '@/lib/billing/plans'
import { CATALOG, portalFeatures } from '@/lib/billing/stripe-catalog'
import { PLANS, yearlyLabel } from '@/components/pricing/pricing-content'

describe('ENG-2257 yearly prices (2 months free)', () => {
  it('prices every plan on sale at 10 months a year; Creator has none', () => {
    expect(OFFERED_PLANS.map((p) => [p.plan, p.yearlyCents])).toEqual([['editor', 49_000], ['producer', 99_000], ['publisher', 300_000]])
    expect(paidPlanInfo('creator').yearlyCents).toBeNull()
    expect(planLookupKey('creator', 'year')).toBeNull()
    expect(planLookupKey('editor', 'year')).toBe('a47_plan_editor_yearly')
  })

  it('puts each yearly price on the plan product with the same a47_plan, so a yearly subscriber is the same plan', () => {
    const yearly = CATALOG.find((i) => i.lookupKey === 'a47_plan_editor_yearly')!
    expect(yearly).toMatchObject({ productId: 'a47_plan_editor', unitAmountCents: 49_000, recurring: 'year' })
    expect(yearly.metadata.a47_plan).toBe('editor')
    expect(planFromPrice({ metadata: { a47_plan: 'editor', a47_interval: 'year' } })).toBe('editor')
    expect(planFromLookupKey('a47_plan_producer_yearly')).toBe('producer')
  })

  it('lets the portal switch between monthly and yearly', () => {
    const prices = Object.fromEntries(CATALOG.map((i) => [i.lookupKey, `price_${i.lookupKey}`]))
    const products = portalFeatures(prices).subscription_update?.products
    const editor = Array.isArray(products) ? products.find((p) => p.product === 'a47_plan_editor') : null
    expect(editor?.prices).toEqual(['price_a47_plan_editor_monthly', 'price_a47_plan_editor_yearly'])
  })

  it('shows the yearly price on the /pricing cards', () => {
    expect(yearlyLabel(PLANS.find((p) => p.name === 'Editor')!)).toBe('or $490 a year (2 months free)')
    expect(yearlyLabel(PLANS.find((p) => p.name === 'Publisher')!)).toBe('or $3,000 a year (2 months free)')
    expect(yearlyLabel(PLANS.find((p) => p.name === 'Free')!)).toBeNull()
  })
})


describe('ENG-2257 billing interval from the paid period', () => {
  it('reads a year from a long period and a month from a short one', () => {
    expect(billingIntervalOf('2026-11-22T00:00:00Z', '2027-11-22T00:00:00Z')).toBe('year')
    expect(billingIntervalOf('2026-11-22T00:00:00Z', '2026-12-22T00:00:00Z')).toBe('month')
    expect(billingIntervalOf(null, '2026-12-22T00:00:00Z')).toBeNull()
  })
})


describe('ENG-2257 catalog reads stay within Stripe limits', () => {
  it('asks Stripe for at most 10 lookup keys per call and still finds every price', async () => {
    resetCatalogCache()
    expect(ALL_ITEMS.length).toBeGreaterThan(STRIPE_LOOKUP_KEYS_PER_CALL)
    const list = vi.fn(async ({ lookup_keys }: { lookup_keys: string[] }) => {
      expect(lookup_keys.length).toBeLessThanOrEqual(STRIPE_LOOKUP_KEYS_PER_CALL)
      return {
        data: lookup_keys.map((key) => {
          const item = ALL_ITEMS.find((i) => i.lookupKey === key)!
          return {
            id: `price_${key}`, lookup_key: key, active: true, currency: 'usd', unit_amount: item.unitAmountCents,
            product: item.productId, type: item.recurring ? 'recurring' : 'one_time',
            recurring: item.recurring ? { interval: item.recurring, interval_count: 1 } : null,
          }
        }),
      }
    })
    const prices = await ensureStripeCatalog({ prices: { list, create: vi.fn() } } as never)
    expect(list.mock.calls.length).toBe(Math.ceil(ALL_ITEMS.length / STRIPE_LOOKUP_KEYS_PER_CALL))
    expect(Object.keys(prices).sort()).toEqual(ALL_ITEMS.map((i) => i.lookupKey).sort())
  })
})
