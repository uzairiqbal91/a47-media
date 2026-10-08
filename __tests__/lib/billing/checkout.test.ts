/**
 * ENG-1143 — the plans and the checkout-session builders (promo codes on Stripe's own page).
 */
import { describe, expect, it } from 'vitest'
import {
  buildExtraUsageCheckoutParams,
  buildPlanCheckoutParams,
  planCheckoutIdempotency,
} from '@/lib/billing/checkout'
import { PAID_PLANS, planFromLookupKey, planFromPrice } from '@/lib/billing/plans'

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
})

describe('session builders', () => {
  const base = { publisherId: 'user-1', customerId: 'cus_1', siteUrl: 'https://stg.a47media.com' }

  it('builds a monthly subscription with the Stripe promo-code box that always takes a card', () => {
    const params = buildPlanCheckoutParams({ ...base, plan: 'editor', priceId: 'price_editor' })
    expect(params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_1',
      line_items: [{ price: 'price_editor', quantity: 1 }],
      metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'editor' },
      subscription_data: { metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'editor' } },
      allow_promotion_codes: true,
      payment_method_collection: 'always',
    })
    expect(params).not.toHaveProperty('discounts')
    expect(params.expires_at).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000) + 30 * 60)
  })

  it('keys plan sessions per person, plan and minute, with the expiry taken from that minute', () => {
    const t = Date.UTC(2026, 9, 8, 12, 0, 10)
    const a = planCheckoutIdempotency('user-1', 'editor', t)
    const b = planCheckoutIdempotency('user-1', 'editor', t + 40_000)
    expect(a).toEqual(b)
    expect(planCheckoutIdempotency('user-1', 'creator', t).key).not.toBe(a.key)
    expect(planCheckoutIdempotency('user-2', 'editor', t).key).not.toBe(a.key)
    const params = buildPlanCheckoutParams({ ...base, plan: 'editor', priceId: 'p', nowMs: a.bucketStartMs })
    // Created up to 59 s into the minute, the session still lives at least 30 minutes.
    expect(params.expires_at! - Math.floor((a.bucketStartMs + 59_000) / 1000)).toBeGreaterThanOrEqual(30 * 60)
  })

  it('offers the promo-code box on Publisher too', () => {
    expect(buildPlanCheckoutParams({ ...base, plan: 'publisher', priceId: 'price_pub' }).allow_promotion_codes).toBe(true)
  })

  it('builds a one-off extra-usage payment that saves the card for auto-reload and offers the promo box', () => {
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
      allow_promotion_codes: true,
    })
    expect(params).not.toHaveProperty('discounts')
  })
})
