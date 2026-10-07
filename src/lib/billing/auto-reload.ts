/**
 * ENG-1143 — auto-reload: an optional $20 top-up of extra usage on the saved card.
 *
 * When it fires: auto-reload is on, the plan is active, this week's allowance is used up, extra
 * usage is below $2 and this calendar month's (UTC) top-ups + $20 stay within the person's cap.
 * `auto_reload_maybe_enqueue` (SQL) decides and queues at most one open attempt per person.
 *
 * The billing cron (every minute) asks that question for everyone with auto-reload on, then sends
 * each pending attempt as an off-session PaymentIntent with idempotency key = the attempt id, so a
 * retry after a network error returns the same PaymentIntent (no double charge). Crediting is
 * idempotent on the PaymentIntent id and happens inline when Stripe answers `succeeded`, and again
 * (as a no-op) from the `payment_intent.succeeded` webhook. Any failure — a decline, a bank asking
 * to confirm (an off-session payment cannot), no saved card — fails the attempt and turns
 * auto-reload off with the reason, which the Billing tab shows.
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creditExtraUsage, disableAutoReload, markAutoReloadAttempt } from '@/lib/billing/extra-usage'

/** Stripe keeps an idempotency key 24 hours; an attempt not sent well within that is given up. */
const PENDING_GIVE_UP_MS = 12 * 60 * 60 * 1000
/** A submitted attempt with no webhook after this long is checked against Stripe directly. */
const SUBMITTED_RECHECK_MS = 30 * 60 * 1000

interface AttemptRow {
  id: string
  publisher_id: string
  amount_cents: number
  status: string
  payment_intent_id: string | null
  created_at: string
  updated_at: string
}

interface BillingRow {
  stripe_customer_id: string | null
  subscription_id: string | null
  auto_reload_enabled: boolean
  plan_state: string
}

const PAGE = 1000

export interface AutoReloadSummary {
  queued: number
  sent: number
  succeeded: number
  failed: number
  rechecked: number
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

/** The card to charge: the subscription's, else the customer's invoice default, else any saved card. */
export async function resolvePaymentMethod(stripe: Stripe, customerId: string, subscriptionId: string | null): Promise<string | null> {
  if (subscriptionId) {
    const sub = await stripe.subscriptions.retrieve(subscriptionId)
    const pm = idOf(sub.default_payment_method as string | { id: string } | null)
    if (pm) return pm
  }
  const customer = await stripe.customers.retrieve(customerId)
  if (!('deleted' in customer && customer.deleted)) {
    const pm = idOf((customer as Stripe.Customer).invoice_settings?.default_payment_method as string | { id: string } | null)
    if (pm) return pm
  }
  const cards = await stripe.paymentMethods.list({ customer: customerId, type: 'card', limit: 1 })
  return cards.data[0]?.id ?? null
}

async function failAttempt(service: SupabaseClient, attempt: AttemptRow, reason: string, paymentIntentId?: string | null): Promise<void> {
  await markAutoReloadAttempt(service, attempt.id, { status: 'failed', paymentIntentId: paymentIntentId ?? null, failureReason: reason })
  await disableAutoReload(service, attempt.publisher_id, reason)
}

async function settleIntent(service: SupabaseClient, stripe: Stripe, attempt: AttemptRow, pi: Stripe.PaymentIntent): Promise<'succeeded' | 'failed' | 'waiting'> {
  if (pi.status === 'succeeded') {
    await creditExtraUsage(service, {
      publisherId: attempt.publisher_id,
      cents: Math.min(attempt.amount_cents, pi.amount_received),
      paymentId: pi.id,
      source: 'auto_reload',
      purchasedAt: new Date(pi.created * 1000),
    })
    await markAutoReloadAttempt(service, attempt.id, { status: 'succeeded', paymentIntentId: pi.id, failureReason: null })
    return 'succeeded'
  }
  if (pi.status === 'requires_action' || pi.status === 'requires_confirmation') {
    try { await stripe.paymentIntents.cancel(pi.id) } catch { /* already cancelled or not cancellable */ }
    await failAttempt(service, attempt, 'Auto-reload stopped: your bank asked to confirm the payment. Buy extra usage once to confirm your card, then turn auto-reload back on.', pi.id)
    return 'failed'
  }
  if (pi.status === 'requires_payment_method' || pi.status === 'canceled') {
    await failAttempt(service, attempt, `Auto-reload payment failed: ${pi.last_payment_error?.message ?? 'the card was declined'}`, pi.id)
    return 'failed'
  }
  return 'waiting' // processing: the webhook finishes it
}

async function sendAttempt(stripe: Stripe, service: SupabaseClient, attempt: AttemptRow): Promise<'succeeded' | 'failed' | 'waiting'> {
  const { data: billing, error } = await service
    .from('billing_subscriptions')
    .select('stripe_customer_id, subscription_id, auto_reload_enabled, plan_state')
    .eq('publisher_id', attempt.publisher_id)
    .maybeSingle<BillingRow>()
  if (error) throw new Error(`billing lookup failed: ${error.message}`)
  if (!billing?.auto_reload_enabled) {
    await markAutoReloadAttempt(service, attempt.id, { status: 'failed', failureReason: 'Auto-reload was turned off before the payment was sent.' })
    return 'failed'
  }
  if (billing.plan_state !== 'active') {
    // Paused or cancelled since it was queued: never charge for extra usage they could not buy.
    await markAutoReloadAttempt(service, attempt.id, { status: 'failed', failureReason: 'The plan was not active when the payment was due.' })
    return 'failed'
  }
  if (Date.now() - Date.parse(attempt.created_at) > PENDING_GIVE_UP_MS) {
    await failAttempt(service, attempt, 'Auto-reload stopped: the payment could not be sent in time.')
    return 'failed'
  }
  const customerId = billing.stripe_customer_id
  const paymentMethod = customerId ? await resolvePaymentMethod(stripe, customerId, billing.subscription_id) : null
  if (!customerId || !paymentMethod) {
    await failAttempt(service, attempt, 'Auto-reload stopped: there is no saved card. Add one in Manage plan.')
    return 'failed'
  }

  let pi: Stripe.PaymentIntent
  try {
    pi = await stripe.paymentIntents.create(
      {
        amount: attempt.amount_cents,
        currency: 'usd',
        customer: customerId,
        payment_method: paymentMethod,
        off_session: true,
        confirm: true,
        description: `A47 extra usage auto-reload ($${(attempt.amount_cents / 100).toFixed(0)})`,
        metadata: {
          kind: 'auto_reload',
          publisher_id: attempt.publisher_id,
          attempt_id: attempt.id,
          extra_usage_cents: String(attempt.amount_cents),
        },
      },
      { idempotencyKey: `a47-auto-reload-${attempt.id}` },
    )
  } catch (err) {
    const stripeErr = err as { type?: string; message?: string; raw?: { payment_intent?: Stripe.PaymentIntent } }
    if (stripeErr.type === 'StripeCardError') {
      await failAttempt(service, attempt, `Auto-reload payment failed: ${stripeErr.message ?? 'the card was declined'}`, stripeErr.raw?.payment_intent?.id ?? null)
      return 'failed'
    }
    // Unknown outcome (network, Stripe 5xx): leave it pending. The next run re-sends with the same
    // idempotency key, which returns the same PaymentIntent instead of charging twice.
    throw err
  }
  await markAutoReloadAttempt(service, attempt.id, { status: 'submitted', paymentIntentId: pi.id })
  return settleIntent(service, stripe, attempt, pi)
}

/** One billing-cron pass: queue what is due, send what is pending, re-check what went quiet. */
export async function runAutoReloads(stripe: Stripe, service: SupabaseClient): Promise<AutoReloadSummary> {
  const summary: AutoReloadSummary = { queued: 0, sent: 0, succeeded: 0, failed: 0, rechecked: 0 }

  for (let from = 0; ; from += PAGE) {
    const { data: enabled, error: enabledError } = await service
      .from('billing_subscriptions')
      .select('publisher_id')
      .eq('auto_reload_enabled', true)
      .eq('plan_state', 'active')
      .order('publisher_id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (enabledError) throw new Error(`auto-reload scan failed: ${enabledError.message}`)
    for (const row of enabled ?? []) {
      const { data: attemptId, error } = await service.rpc('auto_reload_maybe_enqueue', { p_publisher_id: row.publisher_id })
      if (error) console.error('[auto-reload] enqueue failed', { publisherId: row.publisher_id, error: error.message })
      else if (attemptId) summary.queued += 1
    }
    if ((enabled ?? []).length < PAGE) break
  }

  const { data: pending, error: pendingError } = await service
    .from('auto_reload_attempts')
    .select('id, publisher_id, amount_cents, status, payment_intent_id, created_at, updated_at')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(50)
  if (pendingError) throw new Error(`auto-reload pending read failed: ${pendingError.message}`)
  for (const attempt of (pending ?? []) as AttemptRow[]) {
    try {
      const outcome = await sendAttempt(stripe, service, attempt)
      summary.sent += 1
      if (outcome === 'succeeded') summary.succeeded += 1
      if (outcome === 'failed') summary.failed += 1
    } catch (err) {
      console.error('[auto-reload] send failed; will retry with the same idempotency key', {
        attempt: attempt.id,
        error: err instanceof Error ? err.message : err,
      })
    }
  }

  const quietSince = new Date(Date.now() - SUBMITTED_RECHECK_MS).toISOString()
  const { data: submitted, error: submittedError } = await service
    .from('auto_reload_attempts')
    .select('id, publisher_id, amount_cents, status, payment_intent_id, created_at, updated_at')
    .eq('status', 'submitted')
    .lt('updated_at', quietSince)
    .limit(50)
  if (submittedError) throw new Error(`auto-reload submitted read failed: ${submittedError.message}`)
  for (const attempt of (submitted ?? []) as AttemptRow[]) {
    if (!attempt.payment_intent_id) continue
    try {
      const outcome = await settleIntent(service, stripe, attempt, await stripe.paymentIntents.retrieve(attempt.payment_intent_id))
      summary.rechecked += 1
      if (outcome === 'succeeded') summary.succeeded += 1
      if (outcome === 'failed') summary.failed += 1
    } catch (err) {
      console.error('[auto-reload] re-check failed', { attempt: attempt.id, error: err instanceof Error ? err.message : err })
    }
  }
  return summary
}
