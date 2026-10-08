import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { getSiteUrl, stripeSandboxRefusal } from '@/lib/billing/route-helpers'
import {
  EXTRA_USAGE_CEILING_CENTS,
  EXTRA_USAGE_CENTS_PER_DOLLAR,
  canBuyExtraUsage,
  extraUsageLookupKey,
  isExtraUsageAmount,
  isPaidPlan,
  paidPlanInfo,
} from '@/lib/billing/plans'
import {
  buildExtraUsageCheckoutParams,
  buildPlanCheckoutParams,
  getOrCreateStripeCustomer,
  lookupPromotionCode,
  planCheckoutIdempotency,
} from '@/lib/billing/checkout'
import { priceIdFor } from '@/lib/billing/stripe-catalog'
import { liveA47Subscriptions } from '@/lib/billing/subscription-sync'
import { usageSnapshotFromSummaryRow } from '@/lib/usage/usage-snapshot'

/**
 * POST /api/checkout/session (ENG-1143)
 *
 *   { kind: 'plan', plan: 'creator' | 'editor' | 'producer' | 'publisher', promoCode?: string }
 *   { kind: 'extra_usage', amountUsd: 20 | 50 | 100 | 500 }
 *
 * Plans are monthly subscriptions, one per person (someone with a plan switches or cancels in the
 * customer portal). A plan session is refused while the person's Stripe customer holds any live
 * A47 subscription (active, trialing, past_due, unpaid, incomplete, paused), and opening one
 * expires their other open plan sessions, so two tabs cannot both start a subscription. Extra usage is a one-off payment for people on a paid plan. Promo codes are
 * checked here against the $1-per-$1 floor and never apply to Publisher or extra usage; Stripe's
 * own code box is never shown. The old credit packs are no longer sold.
 */
export async function POST(req: Request) {
  try { // rpc-trycatch-ok: every .rpc() here destructures { error } and throws; the catch maps to a response
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const body = await req.json().catch(() => ({})) as {
      kind?: string
      plan?: string
      promoCode?: string
      amountUsd?: number
      tierName?: string
    }
    if (body.tierName !== undefined && body.kind === undefined) {
      return NextResponse.json({ error: 'Credit packs are no longer sold. Choose a plan or extra usage.' }, { status: 410 })
    }
    if (body.kind !== 'plan' && body.kind !== 'extra_usage') {
      return NextResponse.json({ error: 'Choose a plan or an extra-usage amount.' }, { status: 400 })
    }
    const promoCode = typeof body.promoCode === 'string' ? body.promoCode.trim() : ''

    const sandboxRefusal = stripeSandboxRefusal()
    if (sandboxRefusal) return sandboxRefusal

    const service = await createServiceClient()
    const stripe = getStripe()
    const siteUrl = getSiteUrl(req)

    if (body.kind === 'plan') {
      if (!isPaidPlan(body.plan)) {
        return NextResponse.json({ error: 'Unknown plan.' }, { status: 400 })
      }
      const plan = body.plan
      const { data: billing, error: billingError } = await service
        .from('billing_subscriptions')
        .select('plan_state')
        .eq('publisher_id', user.id)
        .maybeSingle()
      if (billingError) throw new Error(`billing lookup failed: ${billingError.message}`)
      if (billing?.plan_state === 'active' || billing?.plan_state === 'paused') {
        return NextResponse.json(
          { error: 'You already have a plan. Use Manage plan to switch plans, update your card or cancel.' },
          { status: 409 },
        )
      }

      let promotionCodeId: string | null = null
      if (promoCode) {
        const promo = await lookupPromotionCode(stripe, promoCode, plan)
        if (!promo.ok) return NextResponse.json({ error: promo.reason }, { status: 400 })
        promotionCodeId = promo.promotionCodeId
      }

      const priceId = await priceIdFor(stripe, paidPlanInfo(plan).lookupKey)
      const customerId = await getOrCreateStripeCustomer(stripe, service, { id: user.id, email: user.email })
      if ((await liveA47Subscriptions(stripe, customerId)).length > 0) {
        return NextResponse.json(
          { error: 'You already have a plan (or one is waiting for payment). Use Manage plan to switch plans, update your card or cancel.' },
          { status: 409 },
        )
      }
      // Same person + plan + code in the same minute → the same session (two tabs, double clicks).
      const idempotency = planCheckoutIdempotency(user.id, plan, promotionCodeId)
      const session = await stripe.checkout.sessions.create(buildPlanCheckoutParams({
        publisherId: user.id,
        customerId,
        plan,
        priceId,
        siteUrl,
        promotionCodeId,
        nowMs: idempotency.bucketStartMs,
      }), { idempotencyKey: idempotency.key })
      // Then close every OTHER open plan session, so an older tab can no longer be paid.
      const open = await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 20 })
      for (const stale of open.data.filter((s) => s.mode === 'subscription' && s.id !== session.id)) {
        try {
          await stripe.checkout.sessions.expire(stale.id)
        } catch (err) {
          // Already completed or expired in the meantime: the webhook decides what it became.
          console.warn('[Checkout] could not expire an older plan session', { session: stale.id, error: err instanceof Error ? err.message : err })
        }
      }
      console.log('[Checkout] plan session', { plan, promo: Boolean(promotionCodeId), userId: user.id })
      return NextResponse.json({ url: session.url })
    }

    // Extra usage
    if (promoCode) {
      return NextResponse.json({ error: 'Promo codes never apply to extra usage.' }, { status: 400 })
    }
    if (!isExtraUsageAmount(body.amountUsd)) {
      return NextResponse.json({ error: 'Choose $20, $50, $100 or $500 of extra usage.' }, { status: 400 })
    }
    const amountUsd = body.amountUsd
    const { data: summaryRows, error: summaryError } = await service.rpc('usage_summary', { p_publisher_id: user.id })
    if (summaryError) throw new Error(`usage_summary failed: ${summaryError.message}`)
    const usage = usageSnapshotFromSummaryRow(Array.isArray(summaryRows) ? summaryRows[0] : summaryRows)
    if (!usage || !canBuyExtraUsage(usage.plan)) {
      return NextResponse.json(
        { error: 'Extra usage is for people on a plan. Choose a plan first.' },
        { status: 403 },
      )
    }
    if (usage.extraCents + amountUsd * EXTRA_USAGE_CENTS_PER_DOLLAR > EXTRA_USAGE_CEILING_CENTS) {
      return NextResponse.json({ error: 'Purchase would exceed the extra usage limit ($100,000)' }, { status: 400 })
    }

    const priceId = await priceIdFor(stripe, extraUsageLookupKey(amountUsd))
    const customerId = await getOrCreateStripeCustomer(stripe, service, { id: user.id, email: user.email })
    const session = await stripe.checkout.sessions.create(buildExtraUsageCheckoutParams({
      publisherId: user.id,
      customerId,
      amountUsd,
      priceId,
      siteUrl,
    }))
    console.log('[Checkout] extra-usage session', { amountUsd, userId: user.id })
    return NextResponse.json({ url: session.url })
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) {
      console.error('[Checkout] Stripe error:', {
        type: error.type,
        code: error.code,
        message: error.message,
        statusCode: error.statusCode,
      })
      return NextResponse.json(
        { error: `Stripe error: ${error.message}` },
        { status: error.statusCode && error.statusCode < 500 ? 400 : 502 },
      )
    }
    console.error('[Checkout] Unexpected error:', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Failed to create checkout session' }, { status: 500 })
  }
}
