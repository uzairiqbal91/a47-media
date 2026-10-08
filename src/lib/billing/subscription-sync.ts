/**
 * ENG-1143 — make our records match a Stripe subscription's CURRENT state.
 *
 * Every subscription / invoice event only names the subscription; we retrieve it from Stripe and
 * apply what it says now, so retries and out-of-order deliveries converge on the same answer.
 * `billing_apply_subscription` (SQL) turns the state into the weekly allowance:
 *   active/trialing → plan; past_due/unpaid/paused → paused (weekly 0, extra usage still usable);
 *   canceled → free (confirmed email) or none; incomplete → nothing yet.
 *
 * One plan per person: if a customer ever holds more than one live A47 subscription (two checkout
 * tabs, a retried payment), an ops alert is raised and only the NEWEST live one is applied, so an
 * older one's events can never overwrite it. The checkout route refuses a second plan up front.
 *
 * Discounts are left as Stripe applied them: the coupon's own settings decide (Andre, 8 Oct).
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { planFromPrice, type PaidPlan } from '@/lib/billing/plans'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

export type SyncResult =
  | { outcome: 'applied'; publisherId: string; granted: string; plan: PaidPlan | null; status: string }
  | { outcome: 'ignored'; publisherId: string; status: string }
  | { outcome: 'unknown_person'; subscriptionId: string }

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

function iso(seconds: number | null | undefined): string | null {
  return typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null
}

/** Stripe statuses that still hold (or are about to hold) a plan. */
export const LIVE_SUBSCRIPTION_STATUSES: ReadonlySet<string> = new Set([
  'active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused',
])

/** The customer's live subscriptions on an A47 plan price, newest first. */
export async function liveA47Subscriptions(stripe: Stripe, customerId: string): Promise<Stripe.Subscription[]> {
  const list = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })
  return list.data
    .filter((s) => LIVE_SUBSCRIPTION_STATUSES.has(s.status) && planFromPrice(s.items?.data?.[0]?.price) !== null)
    .sort((a, b) => b.created - a.created || b.id.localeCompare(a.id))
}

async function publisherForCustomer(service: SupabaseClient, customerId: string | null): Promise<string | null> {
  if (!customerId) return null
  const { data, error } = await service
    .from('billing_subscriptions')
    .select('publisher_id')
    .eq('stripe_customer_id', customerId)
    .maybeSingle()
  if (error) throw new Error(`billing lookup failed: ${error.message}`)
  return (data?.publisher_id as string | undefined) ?? null
}

/** Retrieve the subscription from Stripe and apply its current state. */
export async function syncSubscription(
  stripe: Stripe,
  service: SupabaseClient,
  subscriptionId: string,
  hint: { publisherId?: string | null } = {},
): Promise<SyncResult> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['items.data.price'] })
  const customerId = idOf(sub.customer as string | { id: string })
  const publisherId = sub.metadata?.publisher_id
    || (await publisherForCustomer(service, customerId))
    || hint.publisherId
    || null
  if (!publisherId) {
    console.error('[billing] subscription for an unknown person', { subscriptionId, customerId })
    return { outcome: 'unknown_person', subscriptionId }
  }

  const item = sub.items?.data?.[0]
  const plan = planFromPrice(item?.price)
  if (!plan && (sub.status === 'active' || sub.status === 'trialing')) {
    console.error('[billing] active subscription on a price that is not an A47 plan', { subscriptionId, price: item?.price?.id })
  }
  if (customerId && LIVE_SUBSCRIPTION_STATUSES.has(sub.status)) {
    const live = await liveA47Subscriptions(stripe, customerId)
    if (live.length > 1) {
      await reportOpsAlert(service, {
        kind: 'billing_duplicate_subscriptions',
        dedupeKey: customerId,
        message: `A customer has ${live.length} live A47 plan subscriptions; only the newest is applied. Cancel and refund the others in Stripe.`,
        context: { publisherId, customerId, subscriptions: live.map((s) => ({ id: s.id, status: s.status, created: s.created })) },
      })
      if (live[0]!.id !== sub.id) {
        console.warn('[billing] not applying an older duplicate subscription', { subscriptionId: sub.id, newest: live[0]!.id })
        return { outcome: 'ignored', publisherId, status: sub.status }
      }
    }
  } else if (customerId) {
    // This one ended (or never started) but another A47 plan is still live (e.g. the newer of two
    // duplicates was cancelled): apply the live one instead, so a paying person never drops to free.
    const live = await liveA47Subscriptions(stripe, customerId)
    const other = live.find((s) => s.id !== sub.id)
    if (other) {
      console.warn('[billing] a non-live subscription event while another plan is live; syncing that one', { subscriptionId: sub.id, live: other.id })
      return syncSubscription(stripe, service, other.id, { publisherId })
    }
  }
  const { data, error } = await service.rpc('billing_apply_subscription', {
    p_publisher_id: publisherId,
    p_customer_id: customerId,
    p_subscription_id: sub.id,
    p_status: sub.status,
    p_plan: plan,
    p_price_id: item?.price?.id ?? null,
    p_period_start: iso(item?.current_period_start),
    p_period_end: iso(item?.current_period_end),
    // The customer portal schedules a cancel with `cancel_at` (newer API versions) rather than the flag.
    p_cancel_at_period_end: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    p_started_at: iso(sub.start_date),
  })
  if (error) throw new Error(`billing_apply_subscription failed: ${error.message}`)
  if (data === 'ignored') return { outcome: 'ignored', publisherId, status: sub.status }
  return { outcome: 'applied', publisherId, granted: String(data), plan, status: sub.status }
}

/** The subscription an invoice belongs to (API 2025+: invoice.parent.subscription_details). */
export function subscriptionIdOfInvoice(invoice: Stripe.Invoice): string | null {
  const fromParent = invoice.parent?.subscription_details?.subscription
  if (fromParent) return idOf(fromParent as string | { id: string })
  const legacy = (invoice as unknown as { subscription?: string | { id: string } | null }).subscription
  return idOf(legacy ?? null)
}
