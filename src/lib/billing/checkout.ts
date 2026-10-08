/**
 * ENG-1143 — building our Stripe Checkout sessions and enforcing the promo-code rules.
 *
 * Rules (Andre, 7 Oct):
 *   - Promo codes NEVER apply to Publisher or to extra usage.
 *   - On Creator / Editor / Producer a code may discount only down to $1 per $1 of weekly usage
 *     (`promoFloorCents`). We look the code up ourselves, compute the monthly price it gives, and
 *     refuse below the floor. `allow_promotion_codes` is never set, so Stripe's page offers no
 *     code box; the portal has none either (see stripe-catalog.ts).
 *   - Extra usage is for people on an active paid plan.
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  EXTRA_USAGE_CENTS_PER_DOLLAR,
  paidPlanInfo,
  promoFloorCents,
  type ExtraUsageAmountUsd,
  type PaidPlan,
} from '@/lib/billing/plans'
import { formatUsageDollars } from '@/lib/usage/prices'

// ── Discounts ───────────────────────────────────────────────────────────────────────────
type CouponLike = Pick<Stripe.Coupon, 'percent_off' | 'amount_off' | 'currency' | 'valid'> & {
  applies_to?: Stripe.Coupon.AppliesTo | null
}

/** The monthly price after one coupon, in cents (never below 0). */
export function discountedMonthlyCents(priceCents: number, coupon: CouponLike): number {
  if (coupon.percent_off) return Math.max(0, Math.round(priceCents * (1 - coupon.percent_off / 100)))
  if (coupon.amount_off) return Math.max(0, priceCents - coupon.amount_off)
  return priceCents
}

export type CouponCheck = { ok: true; discountedCents: number } | { ok: false; reason: string }

/** May this coupon discount this plan? Pure: the route and the subscription sync both ask it. */
export function checkCouponForPlan(planId: PaidPlan, coupon: CouponLike): CouponCheck {
  const info = paidPlanInfo(planId)
  if (!info.promoAllowed) return { ok: false, reason: `Promo codes don't apply to the ${info.label} plan.` }
  if (!coupon.valid) return { ok: false, reason: 'That promo code is no longer valid.' }
  if (coupon.amount_off && coupon.currency && coupon.currency.toLowerCase() !== 'usd') {
    return { ok: false, reason: 'That promo code is not valid for this plan.' }
  }
  const products = coupon.applies_to?.products
  if (products && products.length > 0 && !products.includes(info.productId)) {
    return { ok: false, reason: `That promo code doesn't apply to the ${info.label} plan.` }
  }
  const discountedCents = discountedMonthlyCents(info.monthlyCents, coupon)
  const floor = promoFloorCents(planId)
  if (discountedCents < floor) {
    return {
      ok: false,
      reason: `That promo code takes ${info.label} below ${formatUsageDollars(floor)} a month, the lowest price a code can give this plan.`,
    }
  }
  return { ok: true, discountedCents }
}

export type PromotionLookup =
  | { ok: true; promotionCodeId: string; discountedCents: number }
  | { ok: false; reason: string }

function couponOf(promo: Stripe.PromotionCode): Stripe.Coupon | null {
  const coupon = promo.promotion?.coupon
  return coupon && typeof coupon === 'object' ? coupon : null
}

/** Look up a customer-typed promo code in Stripe and check it against the plan. */
export async function lookupPromotionCode(stripe: Stripe, code: string, planId: PaidPlan): Promise<PromotionLookup> {
  const info = paidPlanInfo(planId)
  if (!info.promoAllowed) return { ok: false, reason: `Promo codes don't apply to the ${info.label} plan.` }
  const trimmed = code.trim()
  if (!/^[A-Za-z0-9-]{1,64}$/.test(trimmed)) return { ok: false, reason: 'That promo code is not valid.' }
  const list = await stripe.promotionCodes.list({
    code: trimmed,
    active: true,
    limit: 1,
    expand: ['data.promotion.coupon.applies_to'],
  })
  const promo = list.data[0]
  const coupon = promo ? couponOf(promo) : null
  if (!promo || !coupon) return { ok: false, reason: 'That promo code is not valid.' }
  const check = checkCouponForPlan(planId, coupon)
  if (!check.ok) return check
  return { ok: true, promotionCodeId: promo.id, discountedCents: check.discountedCents }
}

// ── Session params (pure) ───────────────────────────────────────────────────────────────
/** Checkout sessions close after ~30 minutes (Stripe's minimum), so a forgotten tab can't pay later. */
export const CHECKOUT_SESSION_TTL_SECONDS = 31 * 60

function sessionExpiresAt(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 1000) + CHECKOUT_SESSION_TTL_SECONDS
}

/**
 * Two tabs (or a double click) asking for the same plan in the same minute must get the SAME
 * Checkout session, so only one subscription can be paid for. Stripe returns the first session for
 * a repeated idempotency key only when the parameters match, so the session's clock (`expires_at`)
 * is taken from the start of the minute too (still ≥ 30 minutes after creation).
 */
export function planCheckoutIdempotency(
  publisherId: string,
  plan: PaidPlan,
  promotionCodeId: string | null | undefined,
  nowMs: number = Date.now(),
): { key: string; bucketStartMs: number } {
  const minute = Math.floor(nowMs / 60_000)
  return {
    key: `a47-plan-checkout-${publisherId}-${plan}-${promotionCodeId ?? 'none'}-${minute}`,
    bucketStartMs: minute * 60_000,
  }
}

export interface PlanCheckoutInput {
  publisherId: string
  customerId: string
  plan: PaidPlan
  priceId: string
  siteUrl: string
  promotionCodeId?: string | null
  /** The clock the session's expiry counts from (the idempotency bucket's start). */
  nowMs?: number
}

export function buildPlanCheckoutParams(input: PlanCheckoutInput): Stripe.Checkout.SessionCreateParams {
  const info = paidPlanInfo(input.plan)
  if (input.promotionCodeId && !info.promoAllowed) {
    throw new Error(`Promo codes never apply to ${info.label}`)
  }
  const metadata = { kind: 'plan', publisher_id: input.publisherId, plan: input.plan }
  return {
    mode: 'subscription',
    customer: input.customerId,
    client_reference_id: input.publisherId,
    line_items: [{ price: input.priceId, quantity: 1 }],
    ...(input.promotionCodeId ? { discounts: [{ promotion_code: input.promotionCodeId }] } : {}),
    metadata,
    subscription_data: { metadata },
    expires_at: sessionExpiresAt(input.nowMs),
    success_url: `${input.siteUrl}/dashboard/settings?tab=billing&success=plan`,
    cancel_url: `${input.siteUrl}/dashboard/settings?tab=billing&cancelled=true`,
  }
}

export interface ExtraUsageCheckoutInput {
  publisherId: string
  customerId: string
  amountUsd: ExtraUsageAmountUsd
  priceId: string
  siteUrl: string
}

export function buildExtraUsageCheckoutParams(input: ExtraUsageCheckoutInput): Stripe.Checkout.SessionCreateParams {
  const cents = input.amountUsd * EXTRA_USAGE_CENTS_PER_DOLLAR
  const metadata = { kind: 'extra_usage', publisher_id: input.publisherId, extra_usage_cents: String(cents) }
  return {
    mode: 'payment',
    customer: input.customerId,
    client_reference_id: input.publisherId,
    line_items: [{ price: input.priceId, quantity: 1 }],
    metadata,
    // The card is saved for auto-reload (an off-session $20 top-up the person switches on).
    payment_intent_data: { metadata, setup_future_usage: 'off_session' },
    expires_at: sessionExpiresAt(),
    success_url: `${input.siteUrl}/dashboard/settings?tab=billing&success=extra`,
    cancel_url: `${input.siteUrl}/dashboard/settings?tab=billing&cancelled=true`,
  }
}

// ── Customer ────────────────────────────────────────────────────────────────────────────
/** One Stripe customer per person, created once and reused (idempotency key = person id). */
export async function getOrCreateStripeCustomer(
  stripe: Stripe,
  service: SupabaseClient,
  person: { id: string; email?: string | null },
): Promise<string> {
  const { data: row, error } = await service
    .from('billing_subscriptions')
    .select('stripe_customer_id')
    .eq('publisher_id', person.id)
    .maybeSingle()
  if (error) throw new Error(`billing lookup failed: ${error.message}`)
  if (row?.stripe_customer_id) return row.stripe_customer_id as string

  const customer = await stripe.customers.create(
    { email: person.email ?? undefined, metadata: { publisher_id: person.id } },
    { idempotencyKey: `a47-customer-${person.id}` },
  )
  const { error: writeError } = row
    ? await service
      .from('billing_subscriptions')
      .update({ stripe_customer_id: customer.id, updated_at: new Date().toISOString() })
      .eq('publisher_id', person.id)
      .is('stripe_customer_id', null)
    : await service
      .from('billing_subscriptions')
      .upsert({ publisher_id: person.id, stripe_customer_id: customer.id }, { onConflict: 'publisher_id', ignoreDuplicates: true })
  // Not stored means the next checkout would make the person a second customer: stop here.
  if (writeError) throw new Error(`billing customer write failed: ${writeError.message}`)
  // A concurrent request may have stored its customer first: the stored one wins.
  const { data: stored, error: readError } = await service
    .from('billing_subscriptions')
    .select('stripe_customer_id')
    .eq('publisher_id', person.id)
    .maybeSingle()
  if (readError) throw new Error(`billing lookup failed: ${readError.message}`)
  return (stored?.stripe_customer_id as string | null) ?? customer.id
}
