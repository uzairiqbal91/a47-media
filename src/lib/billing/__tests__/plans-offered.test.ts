import { describe, expect, it } from 'vitest'
import { OFFERED_PLANS, isOfferedPlan, isPaidPlan, planFromPrice } from '@/lib/billing/plans'
import { portalFeatures } from '@/lib/billing/stripe-catalog'
import { PLANS } from '@/components/pricing/pricing-content'

describe('ENG-2258: Creator is no longer sold, but still recognised', () => {
  it('sells Editor, Producer and Publisher only', () => {
    expect(OFFERED_PLANS.map((p) => p.plan)).toEqual(['editor', 'producer', 'publisher'])
    expect(isOfferedPlan('creator')).toBe(false)
    expect(isOfferedPlan('editor')).toBe(true)
  })

  it('still recognises a Creator subscription, so existing subscribers keep their plan', () => {
    expect(isPaidPlan('creator')).toBe(true)
    expect(planFromPrice({ metadata: { a47_plan: 'creator' } })).toBe('creator')
    expect(planFromPrice({ product: 'a47_plan_creator' })).toBe('creator')
  })

  it('leaves Creator out of the portal plan switcher', () => {
    const prices = {
      a47_plan_creator_monthly: 'price_c',
      a47_plan_editor_monthly: 'price_e',
      a47_plan_producer_monthly: 'price_p',
      a47_plan_publisher_monthly: 'price_u',
    }
    const products = portalFeatures(prices).subscription_update?.products
    expect(Array.isArray(products) ? products.map((p) => p.product) : []).toEqual(['a47_plan_editor', 'a47_plan_producer', 'a47_plan_publisher'])
  })

  it('keeps Creator in the switcher for someone already on it, so Stripe still lets them change plan', () => {
    const prices = {
      a47_plan_creator_monthly: 'price_c',
      a47_plan_editor_monthly: 'price_e',
      a47_plan_producer_monthly: 'price_p',
      a47_plan_publisher_monthly: 'price_u',
    }
    const products = portalFeatures(prices, { keepCreator: true }).subscription_update?.products
    expect(Array.isArray(products) ? products.map((p) => p.product) : []).toEqual(['a47_plan_creator', 'a47_plan_editor', 'a47_plan_producer', 'a47_plan_publisher'])
  })

  it('shows no $19 card on the pricing page', () => {
    expect(PLANS.map((p) => p.name)).toEqual(['Free', 'Editor', 'Producer', 'Publisher'])
  })
})
