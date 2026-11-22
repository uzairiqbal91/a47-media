/**
 * ENG-1143 — building our Stripe Checkout sessions.
 *
 * Promo codes (Andre, 8 Oct): the customer types a code on Stripe's own checkout page
 * (`allow_promotion_codes`), for any plan and any extra-usage amount. The coupon's own Stripe
 * settings decide what it discounts; A47 adds only "once per customer" after payment (see
 * promo-redemptions.ts). A subscription always takes a card, even when month one is $0. The
 * customer portal has no code box (see stripe-catalog.ts).
 *
 * Extra usage is for people on an active paid plan.
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  EXTRA_USAGE_CENTS_PER_DOLLAR,
  type ExtraUsageAmountUsd,
  type PaidPlan,
} from '@/lib/billing/plans'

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
  nowMs: number = Date.now(),
  offer?: 'wall',
  interval: 'month' | 'year' = 'month',
): { key: string; bucketStartMs: number } {
  const minute = Math.floor(nowMs / 60_000)
  return {
    key: `a47-plan-checkout-${publisherId}-${plan}${interval === 'year' ? '-year' : ''}${offer ? `-${offer}` : ''}-${minute}`,
    bucketStartMs: minute * 60_000,
  }
}

export interface PlanCheckoutInput {
  publisherId: string
  customerId: string
  plan: PaidPlan
  priceId: string
  siteUrl: string
  /** The clock the session's expiry counts from (the idempotency bucket's start). */
  nowMs?: number
  /** ENG-2255: the wall-offer coupon, already checked on the server. */
  couponId?: string
  /** ENG-2257: the billing interval of `priceId` (recorded in the metadata). */
  interval?: 'month' | 'year'
}

export function buildPlanCheckoutParams(input: PlanCheckoutInput): Stripe.Checkout.SessionCreateParams {
  const metadata = {
    kind: 'plan',
    publisher_id: input.publisherId,
    plan: input.plan,
    ...(input.couponId ? { offer: 'wall' } : {}),
    ...(input.interval === 'year' ? { interval: 'year' } : {}),
  }
  return {
    mode: 'subscription',
    customer: input.customerId,
    client_reference_id: input.publisherId,
    line_items: [{ price: input.priceId, quantity: 1 }],
    // Stripe takes a fixed discount or typed promo codes, not both.
    ...(input.couponId ? { discounts: [{ coupon: input.couponId }] } : { allow_promotion_codes: true }),
    // A code can make month one $0; the card is still taken so month two renews.
    payment_method_collection: 'always',
    metadata,
    subscription_data: { metadata },
    expires_at: sessionExpiresAt(input.nowMs),
    success_url: `${input.siteUrl}/dashboard/settings?tab=billing&success=plan&plan=${input.plan}&session_id={CHECKOUT_SESSION_ID}`,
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
    allow_promotion_codes: true,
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
