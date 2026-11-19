/**
 * ENG-1143 — what each Stripe webhook event does. The route verifies the signature; this module
 * does the work, idempotently:
 *
 *   - Each processed event id is recorded in `stripe_events`; a redelivery is acknowledged unread.
 *     The handlers are idempotent on their own too (two concurrent deliveries are safe).
 *   - Subscription and invoice events never trust the payload's order: they retrieve the
 *     subscription and apply its current state (`syncSubscription`).
 *   - Extra usage bought at checkout is credited by `add_extra_usage` from the Checkout Session,
 *     read fresh from the API (USD amounts whatever version the event was sent in), from either
 *     `checkout.session.completed` or `payment_intent.succeeded` — whichever arrives first. What
 *     was paid is keyed on the PaymentIntent id; a promo code's discounted part on `promo:<id>`,
 *     only on the person's first use of that coupon (promo-redemptions.ts).
 *   - A refund or dispute removes the same share of each lot as of the payment.
 *
 * Throwing makes the route answer 500 so Stripe retries; the event id is recorded only on success.
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creditExtraUsage, disableAutoReload, extraUsageCentsFor, extraUsagePackCents, markAutoReloadAttempt } from '@/lib/billing/extra-usage'
import { recordSessionRedemption, reportRepeatPlanRedemption } from '@/lib/billing/promo-redemptions'
import { subscriptionIdOfInvoice, syncSubscription } from '@/lib/billing/subscription-sync'
import { packUsageCents } from '@/lib/usage/pack-usage'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { recordAdFirstPayment } from '@/lib/analytics/openai-ads-server'
import { USAGE_CONVERSION_ID } from '@/lib/usage/prices'

export interface WebhookDeps {
  stripe: Stripe
  service: SupabaseClient
}

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored'

export const HANDLED_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'charge.refunded',
  'charge.dispute.created',
] as const

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

async function alreadyProcessed(service: SupabaseClient, eventId: string): Promise<boolean> {
  const { data, error } = await service.from('stripe_events').select('id').eq('id', eventId).maybeSingle()
  if (error) throw new Error(`stripe_events lookup failed: ${error.message}`)
  return Boolean(data)
}

async function recordProcessed(service: SupabaseClient, event: Stripe.Event): Promise<void> {
  const { error } = await service.from('stripe_events').upsert(
    {
      id: event.id,
      type: event.type,
      livemode: Boolean(event.livemode),
      stripe_created_at: new Date(event.created * 1000).toISOString(),
    },
    { onConflict: 'id', ignoreDuplicates: true },
  )
  if (error) throw new Error(`stripe_events insert failed: ${error.message}`)
}

// ── Extra usage ─────────────────────────────────────────────────────────────────────────
/** The lot id of a promo code's discounted part of a pack. */
export function promoLotPaymentId(paymentOrSessionId: string): string {
  return `promo:${paymentOrSessionId}`
}

/**
 * Credit an extra-usage checkout: what was paid (keyed on the PaymentIntent), plus, on the person's
 * first use of a coupon, the discounted rest of the pack (`promo:<PaymentIntent or session id>`;
 * a 100%-off checkout has no PaymentIntent). A repeat use credits only what was paid.
 */
async function creditCheckoutExtraUsage({ stripe, service }: WebhookDeps, sessionId: string): Promise<WebhookOutcome> {
  const session = await stripe.checkout.sessions.retrieve(sessionId)
  if (session.metadata?.kind !== 'extra_usage') return 'ignored'
  if (session.status !== 'complete') return 'ignored'
  if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') return 'ignored'
  const publisherId = session.metadata?.publisher_id
  const packCents = extraUsagePackCents('checkout', session.metadata?.extra_usage_cents)
  if (!publisherId || packCents === null || (session.currency ?? 'usd').toLowerCase() !== 'usd') {
    console.error('[Stripe Webhook] extra-usage session with unusable metadata or currency', { session: session.id, currency: session.currency })
    return 'ignored'
  }
  const paymentIntentId = idOf(session.payment_intent as string | { id: string } | null)
  const purchasedAt = new Date(session.created * 1000)

  // What was paid for the pack itself: subtotal less the discount (never tax, if tax is ever added).
  const discountCents = Math.max(0, session.total_details?.amount_discount ?? 0)
  const paidForPack = Math.max(0, (session.amount_subtotal ?? session.amount_total ?? 0) - discountCents)
  const paidCents = extraUsageCentsFor('checkout', session.metadata?.extra_usage_cents, paidForPack) ?? 0
  if (paidCents > 0) {
    if (!paymentIntentId) {
      console.error('[Stripe Webhook] paid extra-usage session without a PaymentIntent', { session: session.id })
      return 'ignored'
    }
    const result = await creditExtraUsage(service, { publisherId, cents: paidCents, paymentId: paymentIntentId, source: 'checkout', purchasedAt })
    console.log('[Stripe Webhook] extra usage', result.alreadyCredited ? 'already credited' : 'credited', { publisherId, cents: paidCents, paymentIntent: paymentIntentId })
  }

  const redemption = await recordSessionRedemption(stripe, service, { session, publisherId, kind: 'extra_usage' })
  if (redemption) {
    const promoCents = redemption.isFirst ? Math.min(redemption.discountCents, packCents - paidCents) : 0
    if (promoCents > 0) {
      const result = await creditExtraUsage(service, {
        publisherId,
        cents: promoCents,
        paymentId: promoLotPaymentId(paymentIntentId ?? session.id),
        source: 'checkout',
        purchasedAt,
        label: `Extra usage (promo code${redemption.code ? ` ${redemption.code}` : ''})`,
        discounted: true,
      })
      console.log('[Stripe Webhook] promo extra usage', result.alreadyCredited ? 'already credited' : 'credited', { publisherId, cents: promoCents, session: session.id })
    } else if (!redemption.isFirst) {
      console.warn('[Stripe Webhook] repeat promo use on extra usage: only the paid part credited', { publisherId, coupon: redemption.couponId, session: session.id })
    }
  }
  // A refund processed before a lot existed reversed nothing: apply it now (cumulative, idempotent).
  if (paymentIntentId) {
    const charges = await stripe.charges.list({ payment_intent: paymentIntentId, limit: 10 })
    for (const charge of charges.data.filter((c) => (c.amount_refunded ?? 0) > 0)) {
      await reverseExtraUsage({ stripe, service }, {
        chargeId: charge.id,
        paymentIntentId,
        disputedCents: 0,
        reason: 'Extra usage refunded',
        kind: 'refund',
        objectId: charge.id,
      })
    }
  }
  return 'processed'
}

async function creditFromPaymentIntent(deps: WebhookDeps, pi: Stripe.PaymentIntent): Promise<WebhookOutcome> {
  const kind = pi.metadata?.kind
  if (kind === 'extra_usage') {
    const sessions = await deps.stripe.checkout.sessions.list({ payment_intent: pi.id, limit: 1 })
    const session = sessions.data[0]
    if (!session) {
      console.warn('[Stripe Webhook] extra-usage payment without a Checkout Session yet; the session event credits it', { paymentIntent: pi.id })
      return 'ignored'
    }
    // The money arrived but the session does not show it yet (a payment that settles later, such as
    // a bank debit): throw so Stripe retries this event rather than recording it as done.
    if (session.status !== 'complete' || session.payment_status !== 'paid') {
      throw new Error(`extra-usage payment ${pi.id} succeeded but its Checkout Session is not paid yet`)
    }
    return creditCheckoutExtraUsage(deps, session.id)
  }
  if (kind !== 'auto_reload') return 'ignored'
  const { service } = deps
  const publisherId = pi.metadata?.publisher_id
  const cents = extraUsageCentsFor('auto_reload', pi.metadata?.extra_usage_cents, pi.amount_received)
  if (!publisherId || cents === null) {
    console.error('[Stripe Webhook] auto-reload payment with unusable metadata', { paymentIntent: pi.id })
    return 'ignored'
  }
  const result = await creditExtraUsage(service, {
    publisherId,
    cents,
    paymentId: pi.id,
    source: 'auto_reload',
    purchasedAt: new Date(pi.created * 1000),
  })
  if (pi.metadata?.attempt_id) {
    await markAutoReloadAttempt(service, pi.metadata.attempt_id, { status: 'succeeded', paymentIntentId: pi.id, failureReason: null })
  }
  console.log('[Stripe Webhook] auto-reload', result.alreadyCredited ? 'already credited' : 'credited', { publisherId, cents, paymentIntent: pi.id })
  return 'processed'
}

async function handleAutoReloadFailure(service: SupabaseClient, pi: Stripe.PaymentIntent): Promise<void> {
  if (pi.metadata?.kind !== 'auto_reload') return
  const publisherId = pi.metadata?.publisher_id
  const reason = `Auto-reload payment failed: ${pi.last_payment_error?.message ?? 'the card was declined'}`
  if (pi.metadata?.attempt_id) {
    await markAutoReloadAttempt(service, pi.metadata.attempt_id, { status: 'failed', paymentIntentId: pi.id, failureReason: reason })
  }
  if (publisherId) await disableAutoReload(service, publisherId, reason)
}

// ── Refunds and disputes ────────────────────────────────────────────────────────────────
// A refund or dispute of an extra-usage payment removes the same SHARE of each of its lots (what
// was paid, and a promo code's part) that was refunded or disputed of the charge, unspent part
// first; the part already used is reported. Every dispute is reported, whatever it was for.
// The charge is read fresh from the API (its refunded total is cumulative).

type ReverseResult = { found?: boolean; publisher_id?: string; removed?: number; short?: number }

async function reverseExtraUsage(
  { stripe, service }: WebhookDeps,
  input: { chargeId: string | null; paymentIntentId: string | null; disputedCents: number; reason: string; kind: 'refund' | 'dispute'; objectId: string },
): Promise<void> {
  const result: { found: boolean; publisher_id?: string; removed: number; short: number } = { found: false, removed: 0, short: 0 }
  let share = 0
  const lotIds = input.paymentIntentId ? [input.paymentIntentId, promoLotPaymentId(input.paymentIntentId)] : []
  const { data: lots, error: lotsError } = lotIds.length > 0
    ? await service.from('extra_usage_lots').select('stripe_payment_id, cents').in('stripe_payment_id', lotIds)
    : { data: [], error: null }
  if (lotsError) throw new Error(`extra_usage_lots read failed: ${lotsError.message}`)
  if ((lots ?? []).length > 0 && input.chargeId) {
    const charge = await stripe.charges.retrieve(input.chargeId)
    if (charge.amount > 0) share = Math.min(1, ((charge.amount_refunded ?? 0) + input.disputedCents) / charge.amount)
  }
  for (const lot of share > 0 ? lots ?? [] : []) {
    const { data, error } = await service.rpc('reverse_extra_usage', {
      p_stripe_payment_id: lot.stripe_payment_id as string,
      p_total_cents: Math.ceil((lot.cents as number) * share),
      p_reason: input.reason,
    })
    if (error) throw new Error(`reverse_extra_usage failed: ${error.message}`)
    const one = (data ?? { found: false }) as ReverseResult
    if (!one.found) continue
    result.found = true
    result.publisher_id = one.publisher_id
    result.removed += one.removed ?? 0
    result.short += one.short ?? 0
  }
  if (input.kind === 'dispute' || (result.found && result.short > 0)) {
    await reportOpsAlert(service, {
      kind: input.kind === 'dispute' ? 'billing_dispute' : 'billing_extra_usage_refund_after_use',
      dedupeKey: input.objectId,
      message: input.kind === 'dispute'
        ? 'A Stripe payment was disputed. Respond in Stripe; any unspent extra usage it bought was removed.'
        : 'An extra-usage payment was refunded after part of it was already used.',
      context: { paymentIntentId: input.paymentIntentId, share, ...result },
    })
  }
  if (result.found) console.log('[Stripe Webhook] extra usage reversed', { paymentIntentId: input.paymentIntentId, share, ...result })
}

// ── Legacy credit packs (sold before ENG-1143) ──────────────────────────────────────────
// A pack checkout started before the switch may still complete. It is credited exactly as ENG-1142
// left it: once the database is in cents (the ×15 conversion marker exists) pack credits × 15 cents
// of extra usage; before that, raw credits (the conversion will multiply them with everything else).
// Idempotent on the payment id; never expiring.
async function creditLegacyPack(service: SupabaseClient, session: Stripe.Checkout.Session): Promise<void> {
  const publisherId = session.metadata?.publisher_id
  const creditsStr = session.metadata?.credits
  const tierName = session.metadata?.tier_name ?? 'Credit purchase'
  const credits = Number.parseInt(creditsStr ?? '', 10)
  if (!publisherId || !Number.isFinite(credits) || credits <= 0) {
    console.error('[Stripe Webhook] legacy pack session with unusable metadata:', session.id)
    return
  }
  // payment_intent is null on a $0 (100%-off) checkout: fall back to the session id.
  const stripePaymentId = idOf(session.payment_intent as string | { id: string } | null) ?? `cs_${session.id}`
  const { data: conversion, error: conversionError } = await service
    .from('usage_conversions')
    .select('id')
    .eq('id', USAGE_CONVERSION_ID)
    .maybeSingle()
  if (conversionError) throw new Error(`usage_conversions read failed: ${conversionError.message}`)
  const { data, error } = await service.rpc('add_credits', {
    p_publisher_id: publisherId,
    p_amount: conversion ? packUsageCents(credits) : credits,
    p_description: `Credit purchase: ${tierName}`,
    p_stripe_payment_id: stripePaymentId,
  })
  if (error) throw new Error(`add_credits failed: ${error.message}`)
  console.log('[Stripe Webhook] legacy pack', data === -1 ? 'already processed' : 'credited', { publisherId, credits, paymentId: stripePaymentId })
}

async function handleCheckoutCompleted(deps: WebhookDeps, session: Stripe.Checkout.Session): Promise<WebhookOutcome> {
  const { stripe, service } = deps
  const kind = session.metadata?.kind
  if (kind === 'plan') {
    const subscriptionId = idOf(session.subscription as string | { id: string } | null)
    if (!subscriptionId) return 'ignored'
    const publisherId = session.metadata?.publisher_id
    await syncSubscription(stripe, service, subscriptionId, { publisherId })
    if (publisherId) {
      const fresh = await stripe.checkout.sessions.retrieve(session.id)
      const redemption = await recordSessionRedemption(stripe, service, { session: fresh, publisherId, kind: 'plan' })
      if (redemption) {
        await reportRepeatPlanRedemption(service, {
          redemption,
          publisherId,
          customerEmail: fresh.customer_details?.email ?? null,
          plan: fresh.metadata?.plan ?? null,
          sessionId: fresh.id,
        })
      }
    }
    return 'processed'
  }
  if (kind === 'extra_usage') return creditCheckoutExtraUsage(deps, session.id)
  if (session.payment_status !== 'paid') return 'ignored'
  if (!kind && session.metadata?.credits) {
    await creditLegacyPack(service, session)
    return 'processed'
  }
  return 'ignored'
}

/** Do what one verified event asks. */
export async function handleStripeEvent(event: Stripe.Event, deps: WebhookDeps): Promise<WebhookOutcome> {
  if (!(HANDLED_EVENTS as readonly string[]).includes(event.type)) return 'ignored'
  if (await alreadyProcessed(deps.service, event.id)) return 'duplicate'

  let outcome: WebhookOutcome = 'processed'
  switch (event.type) {
    case 'checkout.session.completed':
      outcome = await handleCheckoutCompleted(deps, event.data.object)
      break
    case 'checkout.session.async_payment_succeeded':
      outcome = event.data.object.metadata?.kind === 'extra_usage'
        ? await creditCheckoutExtraUsage(deps, event.data.object.id)
        : 'ignored'
      break
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await syncSubscription(deps.stripe, deps.service, event.data.object.id)
      break
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const invoice = event.data.object
      const subscriptionId = subscriptionIdOfInvoice(invoice)
      if (subscriptionId) {
        const synced = await syncSubscription(deps.stripe, deps.service, subscriptionId)
        // ENG-2212: report an ad-attributed account's first paid plan invoice to ChatGPT Ads.
        // Read-only for billing, and it never throws.
        if (event.type === 'invoice.paid' && synced.outcome !== 'unknown_person') {
          await recordAdFirstPayment(deps.service, {
            publisherId: synced.publisherId,
            invoiceId: invoice.id ?? event.id,
            amountCents: invoice.amount_paid,
            currency: invoice.currency,
            paidAtMs: (invoice.status_transitions?.paid_at ?? event.created) * 1000,
            planId: synced.outcome === 'applied' ? synced.plan : null,
          })
        }
      } else outcome = 'ignored'
      break
    }
    case 'payment_intent.succeeded':
      outcome = await creditFromPaymentIntent(deps, event.data.object)
      break
    case 'payment_intent.payment_failed':
      await handleAutoReloadFailure(deps.service, event.data.object)
      break
    case 'charge.refunded': {
      const charge = event.data.object
      await reverseExtraUsage(deps, {
        chargeId: charge.id,
        paymentIntentId: idOf(charge.payment_intent as string | { id: string } | null),
        disputedCents: 0,
        reason: 'Extra usage refunded',
        kind: 'refund',
        objectId: charge.id,
      })
      break
    }
    case 'charge.dispute.created': {
      // The reversed share is cumulative: what was already refunded on this charge plus the dispute.
      const dispute = event.data.object
      await reverseExtraUsage(deps, {
        chargeId: idOf(dispute.charge as string | { id: string } | null),
        paymentIntentId: idOf(dispute.payment_intent as string | { id: string } | null),
        disputedCents: dispute.amount,
        reason: 'Extra usage disputed',
        kind: 'dispute',
        objectId: dispute.id,
      })
      break
    }
  }
  await recordProcessed(deps.service, event)
  return outcome
}
