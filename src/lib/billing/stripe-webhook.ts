/**
 * ENG-1143 — what each Stripe webhook event does. The route verifies the signature; this module
 * does the work, idempotently:
 *
 *   - Each processed event id is recorded in `stripe_events`; a redelivery is acknowledged unread.
 *     The handlers are idempotent on their own too (two concurrent deliveries are safe).
 *   - Subscription and invoice events never trust the payload's order: they retrieve the
 *     subscription and apply its current state (`syncSubscription`).
 *   - Extra usage is credited by `add_extra_usage`, keyed on the PaymentIntent id, from either
 *     `checkout.session.completed` or `payment_intent.succeeded` — whichever arrives first.
 *
 * Throwing makes the route answer 500 so Stripe retries; the event id is recorded only on success.
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creditExtraUsage, disableAutoReload, extraUsageCentsFor, markAutoReloadAttempt, type ExtraUsageSource } from '@/lib/billing/extra-usage'
import { subscriptionIdOfInvoice, syncSubscription } from '@/lib/billing/subscription-sync'
import { packUsageCents } from '@/lib/usage/pack-usage'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { USAGE_CONVERSION_ID } from '@/lib/usage/prices'

export interface WebhookDeps {
  stripe: Stripe
  service: SupabaseClient
}

export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored'

export const HANDLED_EVENTS = [
  'checkout.session.completed',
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
async function creditFromPaymentIntent(service: SupabaseClient, pi: Stripe.PaymentIntent): Promise<void> {
  const kind = pi.metadata?.kind
  if (kind !== 'extra_usage' && kind !== 'auto_reload') return
  const source: ExtraUsageSource = kind === 'auto_reload' ? 'auto_reload' : 'checkout'
  const publisherId = pi.metadata?.publisher_id
  const cents = extraUsageCentsFor(source, pi.metadata?.extra_usage_cents, pi.amount_received)
  if (!publisherId || cents === null) {
    console.error('[Stripe Webhook] extra-usage payment with unusable metadata', { paymentIntent: pi.id })
    return
  }
  const result = await creditExtraUsage(service, {
    publisherId,
    cents,
    paymentId: pi.id,
    source,
    purchasedAt: new Date(pi.created * 1000),
  })
  if (source === 'auto_reload' && pi.metadata?.attempt_id) {
    await markAutoReloadAttempt(service, pi.metadata.attempt_id, { status: 'succeeded', paymentIntentId: pi.id, failureReason: null })
  }
  console.log('[Stripe Webhook] extra usage', result.alreadyCredited ? 'already credited' : 'credited', { publisherId, cents, paymentIntent: pi.id })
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
// A refund or dispute of an extra-usage payment removes the unspent part of its lot (and of the
// balance); the part already used is reported. Every dispute is reported, whatever it was for.
async function reverseExtraUsage(
  service: SupabaseClient,
  input: { paymentIntentId: string | null; totalCents: number; reason: string; kind: 'refund' | 'dispute'; objectId: string },
): Promise<void> {
  let result: { found?: boolean; publisher_id?: string; removed?: number; short?: number } = { found: false }
  if (input.paymentIntentId) {
    const { data, error } = await service.rpc('reverse_extra_usage', {
      p_stripe_payment_id: input.paymentIntentId,
      p_total_cents: input.totalCents,
      p_reason: input.reason,
    })
    if (error) throw new Error(`reverse_extra_usage failed: ${error.message}`)
    result = (data ?? { found: false }) as typeof result
  }
  if (input.kind === 'dispute' || (result.found && (result.short ?? 0) > 0)) {
    await reportOpsAlert(service, {
      kind: input.kind === 'dispute' ? 'billing_dispute' : 'billing_extra_usage_refund_after_use',
      dedupeKey: input.objectId,
      message: input.kind === 'dispute'
        ? 'A Stripe payment was disputed. Respond in Stripe; any unspent extra usage it bought was removed.'
        : 'An extra-usage payment was refunded after part of it was already used.',
      context: { paymentIntentId: input.paymentIntentId, totalCents: input.totalCents, ...result },
    })
  }
  if (result.found) console.log('[Stripe Webhook] extra usage reversed', { paymentIntentId: input.paymentIntentId, ...result })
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

async function handleCheckoutCompleted({ stripe, service }: WebhookDeps, session: Stripe.Checkout.Session): Promise<WebhookOutcome> {
  const kind = session.metadata?.kind
  if (kind === 'plan') {
    const subscriptionId = idOf(session.subscription as string | { id: string } | null)
    if (!subscriptionId) return 'ignored'
    await syncSubscription(stripe, service, subscriptionId, { publisherId: session.metadata?.publisher_id })
    return 'processed'
  }
  if (session.payment_status !== 'paid') return 'ignored'
  if (kind === 'extra_usage') {
    const paymentIntentId = idOf(session.payment_intent as string | { id: string } | null)
    if (!paymentIntentId) return 'ignored'
    await creditFromPaymentIntent(service, await stripe.paymentIntents.retrieve(paymentIntentId))
    return 'processed'
  }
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
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await syncSubscription(deps.stripe, deps.service, event.data.object.id)
      break
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const subscriptionId = subscriptionIdOfInvoice(event.data.object)
      if (subscriptionId) await syncSubscription(deps.stripe, deps.service, subscriptionId)
      else outcome = 'ignored'
      break
    }
    case 'payment_intent.succeeded':
      await creditFromPaymentIntent(deps.service, event.data.object)
      break
    case 'payment_intent.payment_failed':
      await handleAutoReloadFailure(deps.service, event.data.object)
      break
    case 'charge.refunded': {
      const charge = event.data.object
      await reverseExtraUsage(deps.service, {
        paymentIntentId: idOf(charge.payment_intent as string | { id: string } | null),
        totalCents: charge.amount_refunded,
        reason: 'Extra usage refunded',
        kind: 'refund',
        objectId: charge.id,
      })
      break
    }
    case 'charge.dispute.created': {
      const dispute = event.data.object
      // The reversed total is cumulative: what was already refunded on this charge plus the dispute.
      const chargeId = idOf(dispute.charge as string | { id: string } | null)
      const refunded = chargeId ? (await deps.stripe.charges.retrieve(chargeId)).amount_refunded ?? 0 : 0
      await reverseExtraUsage(deps.service, {
        paymentIntentId: idOf(dispute.payment_intent as string | { id: string } | null),
        totalCents: refunded + dispute.amount,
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
