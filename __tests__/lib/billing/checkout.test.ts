/**
 * ENG-1143 — the promo-code floor and the checkout-session builders.
 */
import { describe, expect, it } from 'vitest'
import {
  buildExtraUsageCheckoutParams,
  buildPlanCheckoutParams,
  checkCouponForPlan,
  discountedMonthlyCents,
  planCheckoutIdempotency,
} from '@/lib/billing/checkout'
import { PAID_PLANS, promoFloorCents, planFromLookupKey, planFromPrice } from '@/lib/billing/plans'

const coupon = (over: Partial<{ percent_off: number | null; amount_off: number | null; currency: string | null; valid: boolean; applies_to: { products: string[] } | null }>) => ({
  percent_off: null,
  amount_off: null,
  currency: null,
  valid: true,
  applies_to: null,
  ...over,
})

describe('plans', () => {
  it('are the four decided plans at $19 / $49 / $99 / $300 with their weekly usage', () => {
    expect(PAID_PLANS.map((p) => [p.plan, p.monthlyCents, p.weeklyLimitCents, p.lookupKey])).toEqual([
      ['creator', 1900, 375, 'a47_plan_creator_monthly'],
      ['editor', 4900, 1025, 'a47_plan_editor_monthly'],
      ['producer', 9900, 2150, 'a47_plan_producer_monthly'],
      ['publisher', 30000, 6900, 'a47_plan_publisher_monthly'],
    ])
    expect(planFromLookupKey('a47_plan_editor_monthly')).toBe('editor')
    expect(planFromLookupKey('price_old_pack')).toBeNull()
  })

  it('reads a price’s plan from its metadata or fixed product id, not only the lookup key', () => {
    // After a price change the lookup key moves to the new price; old subscribers keep the old one.
    expect(planFromPrice({ lookup_key: null, metadata: { a47_plan: 'producer' }, product: 'a47_plan_producer' })).toBe('producer')
    expect(planFromPrice({ lookup_key: null, metadata: {}, product: 'a47_plan_editor' })).toBe('editor')
    expect(planFromPrice({ lookup_key: null, metadata: {}, product: { id: 'a47_plan_publisher' } })).toBe('publisher')
    expect(planFromPrice({ lookup_key: 'a47_plan_creator_monthly', metadata: {}, product: 'prod_x' })).toBe('creator')
    expect(planFromPrice({ lookup_key: null, metadata: { a47_plan: 'enterprise' }, product: 'prod_x' })).toBeNull()
  })

  it('floors a promo at $1 per $1 of weekly usage: weekly × 52 / 12, rounded up', () => {
    expect(promoFloorCents('creator')).toBe(1625)
    expect(promoFloorCents('editor')).toBe(4442)
    expect(promoFloorCents('producer')).toBe(9317)
  })
})

describe('checkCouponForPlan', () => {
  it('computes percent and amount discounts', () => {
    expect(discountedMonthlyCents(1900, coupon({ percent_off: 10 }))).toBe(1710)
    expect(discountedMonthlyCents(4900, coupon({ amount_off: 400, currency: 'usd' }))).toBe(4500)
    expect(discountedMonthlyCents(1900, coupon({ amount_off: 5000, currency: 'usd' }))).toBe(0)
  })

  it('accepts a discount down to the floor and refuses one below it', () => {
    // Creator $19 → floor $16.25: 14% off = $16.34 OK; 15% off = $16.15 refused.
    expect(checkCouponForPlan('creator', coupon({ percent_off: 14 }))).toEqual({ ok: true, discountedCents: 1634 })
    expect(checkCouponForPlan('creator', coupon({ percent_off: 15 })).ok).toBe(false)
    // Editor $49 → floor $44.42: $4.58 off = $44.42 exactly OK; $4.59 off refused.
    expect(checkCouponForPlan('editor', coupon({ amount_off: 458, currency: 'usd' }))).toEqual({ ok: true, discountedCents: 4442 })
    expect(checkCouponForPlan('editor', coupon({ amount_off: 459, currency: 'usd' })).ok).toBe(false)
    // Producer $99 → floor $93.17: 5% = $94.05 OK, 6% = $93.06 refused.
    expect(checkCouponForPlan('producer', coupon({ percent_off: 5 })).ok).toBe(true)
    expect(checkCouponForPlan('producer', coupon({ percent_off: 6 })).ok).toBe(false)
  })

  it('never allows any promo on Publisher, even 1% off', () => {
    const result = checkCouponForPlan('publisher', coupon({ percent_off: 1 }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toMatch(/Publisher/)
  })

  it('refuses a coupon restricted to other products, a non-USD amount, or an invalid coupon', () => {
    expect(checkCouponForPlan('creator', coupon({ percent_off: 5, applies_to: { products: ['a47_plan_editor'] } })).ok).toBe(false)
    expect(checkCouponForPlan('creator', coupon({ percent_off: 5, applies_to: { products: ['a47_plan_creator'] } })).ok).toBe(true)
    expect(checkCouponForPlan('creator', coupon({ amount_off: 100, currency: 'eur' })).ok).toBe(false)
    expect(checkCouponForPlan('creator', coupon({ percent_off: 5, valid: false })).ok).toBe(false)
  })
})

describe('session builders', () => {
  const base = { publisherId: 'user-1', customerId: 'cus_1', siteUrl: 'https://stg.a47media.com' }

  it('builds a monthly subscription with our metadata and NO promotion-code box', () => {
    const params = buildPlanCheckoutParams({ ...base, plan: 'editor', priceId: 'price_editor' })
    expect(params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_1',
      line_items: [{ price: 'price_editor', quantity: 1 }],
      metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'editor' },
      subscription_data: { metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'editor' } },
    })
    expect(params).not.toHaveProperty('allow_promotion_codes')
    expect(params).not.toHaveProperty('discounts')
    expect(params.expires_at).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000) + 30 * 60)
  })

  it('keys plan sessions per person, plan, code and minute, with the expiry taken from that minute', () => {
    const t = Date.UTC(2026, 9, 8, 12, 0, 10)
    const a = planCheckoutIdempotency('user-1', 'editor', null, t)
    const b = planCheckoutIdempotency('user-1', 'editor', null, t + 40_000)
    expect(a).toEqual(b)
    expect(planCheckoutIdempotency('user-1', 'editor', 'promo_1', t).key).not.toBe(a.key)
    expect(planCheckoutIdempotency('user-1', 'creator', null, t).key).not.toBe(a.key)
    const params = buildPlanCheckoutParams({ ...base, plan: 'editor', priceId: 'p', nowMs: a.bucketStartMs })
    // Created up to 59 s into the minute, the session still lives at least 30 minutes.
    expect(params.expires_at! - Math.floor((a.bucketStartMs + 59_000) / 1000)).toBeGreaterThanOrEqual(30 * 60)
  })

  it('applies a checked promotion code as a discount', () => {
    const params = buildPlanCheckoutParams({ ...base, plan: 'creator', priceId: 'price_creator', promotionCodeId: 'promo_1' })
    expect(params.discounts).toEqual([{ promotion_code: 'promo_1' }])
    expect(params).not.toHaveProperty('allow_promotion_codes')
  })

  it('refuses to build a Publisher session with a promotion code', () => {
    expect(() => buildPlanCheckoutParams({ ...base, plan: 'publisher', priceId: 'price_pub', promotionCodeId: 'promo_1' })).toThrow()
  })

  it('builds a one-off extra-usage payment that saves the card for auto-reload and takes no promo', () => {
    const params = buildExtraUsageCheckoutParams({ ...base, amountUsd: 50, priceId: 'price_extra_50' })
    expect(params).toMatchObject({
      mode: 'payment',
      customer: 'cus_1',
      line_items: [{ price: 'price_extra_50', quantity: 1 }],
      metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '5000' },
      payment_intent_data: {
        setup_future_usage: 'off_session',
        metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '5000' },
      },
    })
    expect(params).not.toHaveProperty('allow_promotion_codes')
    expect(params).not.toHaveProperty('discounts')
  })
})
