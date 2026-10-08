/**
 * ENG-1143 — crediting bought extra usage, and switching auto-reload off.
 *
 * `add_extra_usage` adds the cents, a 12-month lot and a 'purchase' ledger row, idempotently on the
 * Stripe payment id (-1 = already credited). The webhook, the checkout completion and the
 * auto-reload processor may all credit the same payment; only the first one counts.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isExtraUsageAmount, EXTRA_USAGE_CENTS_PER_DOLLAR, AUTO_RELOAD_AMOUNT_CENTS } from '@/lib/billing/plans'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

export type ExtraUsageSource = 'checkout' | 'auto_reload'

/** The pack our metadata names, in cents, or null when it is not one of our amounts. */
export function extraUsagePackCents(source: ExtraUsageSource, metadataCents: unknown): number | null {
  const cents = typeof metadataCents === 'string' ? Number.parseInt(metadataCents, 10) : Number.NaN
  if (!Number.isInteger(cents) || cents <= 0) return null
  const allowed = source === 'auto_reload'
    ? cents === AUTO_RELOAD_AMOUNT_CENTS
    : isExtraUsageAmount(cents / EXTRA_USAGE_CENTS_PER_DOLLAR)
  return allowed ? cents : null
}

/**
 * How many cents a payment buys: the amount our metadata names, never more than was paid. Null when
 * the metadata is not one of our amounts (nothing is credited; the error is logged by the caller).
 * A promo code's discounted part is credited separately (stripe-webhook.ts).
 */
export function extraUsageCentsFor(source: ExtraUsageSource, metadataCents: unknown, amountPaidCents: number | null | undefined): number | null {
  const cents = extraUsagePackCents(source, metadataCents)
  if (cents === null) return null
  const paid = typeof amountPaidCents === 'number' && Number.isFinite(amountPaidCents) ? amountPaidCents : 0
  const credited = Math.min(cents, paid)
  return credited > 0 ? credited : null
}

export async function creditExtraUsage(
  service: SupabaseClient,
  input: {
    publisherId: string
    cents: number
    paymentId: string
    source: ExtraUsageSource
    purchasedAt?: Date
    /** Ledger wording before the amount; default "Extra usage" / "Extra usage auto-reload". */
    label?: string
    /** A promo code's part of a pack: nothing was paid for it, so nothing is refunded. */
    discounted?: boolean
  },
): Promise<{ total: number; alreadyCredited: boolean; capped: boolean }> {
  const dollars = (input.cents / 100).toFixed(2)
  const label = input.label ?? (input.source === 'auto_reload' ? 'Extra usage auto-reload' : 'Extra usage')
  const { data, error } = await service.rpc('add_extra_usage', {
    p_publisher_id: input.publisherId,
    p_cents: input.cents,
    p_description: `${label}: $${dollars}`,
    p_stripe_payment_id: input.paymentId,
    p_source: input.source,
    p_purchased_at: (input.purchasedAt ?? new Date()).toISOString(),
  })
  if (error) throw new Error(`add_extra_usage failed: ${error.message}`)
  if (data === -3) {
    // The $100k ceiling let only part of a PAID purchase in. It is recorded (so Stripe does not
    // retry forever); a person must refund the rest.
    const { data: lot } = await service
      .from('extra_usage_lots')
      .select('cents')
      .eq('stripe_payment_id', input.paymentId)
      .maybeSingle()
    const creditedCents = (lot?.cents as number | undefined) ?? 0
    await reportOpsAlert(service, {
      kind: 'billing_extra_usage_over_ceiling',
      dedupeKey: input.paymentId,
      message: input.discounted
        ? `A promo code's extra usage did not fully fit under the $100,000 limit: ${creditedCents} of ${input.cents} cents credited. It was not paid for: nothing to refund.`
        : `A paid extra-usage purchase did not fully fit under the $100,000 limit: ${creditedCents} of ${input.cents} cents credited. Refund the rest.`,
      context: {
        publisherId: input.publisherId,
        paymentId: input.paymentId,
        paidCents: input.cents,
        creditedCents,
        uncreditedCents: input.cents - creditedCents,
        source: input.source,
        discounted: Boolean(input.discounted),
      },
    })
    return { total: data, alreadyCredited: false, capped: true }
  }
  return { total: data as number, alreadyCredited: data === -1, capped: false }
}

/** Turn auto-reload off and record why (shown on the Billing tab). */
export async function disableAutoReload(service: SupabaseClient, publisherId: string, reason: string): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await service
    .from('billing_subscriptions')
    .update({ auto_reload_enabled: false, auto_reload_disabled_reason: reason.slice(0, 500), auto_reload_disabled_at: now, updated_at: now })
    .eq('publisher_id', publisherId)
  if (error) throw new Error(`disable auto-reload failed: ${error.message}`)
}

export async function markAutoReloadAttempt(
  service: SupabaseClient,
  attemptId: string,
  patch: { status: 'submitted' | 'succeeded' | 'failed'; paymentIntentId?: string | null; failureReason?: string | null },
): Promise<void> {
  const update: Record<string, unknown> = { status: patch.status, updated_at: new Date().toISOString() }
  if (patch.paymentIntentId) update.payment_intent_id = patch.paymentIntentId
  if (patch.failureReason !== undefined) update.failure_reason = patch.failureReason?.slice(0, 500) ?? null
  let query = service.from('auto_reload_attempts').update(update).eq('id', attemptId)
  // A succeeded attempt never moves back; a failed one may still turn out to have succeeded.
  if (patch.status !== 'succeeded') query = query.neq('status', 'succeeded')
  const { error } = await query
  if (error) throw new Error(`auto-reload attempt update failed: ${error.message}`)
}
