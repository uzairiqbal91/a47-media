/**
 * ENG-1143 — what the Billing tab shows about the signed-in person's plan and extra usage.
 * Server-only (service client); the browser reads it through GET /api/billing.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { AUTO_RELOAD_DEFAULT_CAP_CENTS, canBuyExtraUsage, isPaidPlan } from '@/lib/billing/plans'
import type { BillingStatus } from '@/lib/billing/status-types'
import { usageSnapshotFromSummaryRow } from '@/lib/usage/usage-snapshot'
import { loadWallOffer } from '@/lib/billing/wall-offer'

/**
 * ENG-2257: yearly or monthly, from the length of the paid period (a year is far over 40 days),
 * so no column is needed for it. Null without a period.
 */
export function billingIntervalOf(start: unknown, end: unknown): 'month' | 'year' | null {
  if (typeof start !== 'string' || typeof end !== 'string') return null
  const days = (new Date(end).getTime() - new Date(start).getTime()) / 86_400_000
  if (!Number.isFinite(days) || days <= 0) return null
  return days > 40 ? 'year' : 'month'
}

function monthStartUtc(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
}

export async function loadBillingStatus(service: SupabaseClient, publisherId: string): Promise<BillingStatus> {
  const [summary, billing, lots, attempts, wallOffer] = await Promise.all([
    service.rpc('usage_summary', { p_publisher_id: publisherId }),
    service
      .from('billing_subscriptions')
      .select('stripe_customer_id, plan, plan_state, current_period_start, current_period_end, cancel_at_period_end, auto_reload_enabled, auto_reload_monthly_cap_cents, auto_reload_disabled_reason')
      .eq('publisher_id', publisherId)
      .maybeSingle(),
    service
      .from('extra_usage_lots')
      .select('remaining_cents, expires_at')
      .eq('publisher_id', publisherId)
      .gt('remaining_cents', 0)
      .gt('expires_at', new Date().toISOString())
      .order('expires_at', { ascending: true })
      .limit(1),
    service
      .from('auto_reload_attempts')
      .select('amount_cents')
      .eq('publisher_id', publisherId)
      .in('status', ['pending', 'submitted', 'succeeded'])
      .gte('created_at', monthStartUtc()),
    // A failed offer read must not break the Billing tab: no offer shown is the safe answer.
    loadWallOffer(service, publisherId, { open: true }).catch(() => null),
  ])
  for (const result of [summary, billing, lots, attempts]) {
    if (result.error) throw new Error(`billing status read failed: ${result.error.message}`)
  }
  const usage = usageSnapshotFromSummaryRow(Array.isArray(summary.data) ? summary.data[0] : summary.data)
  const row = billing.data as Record<string, unknown> | null
  const lot = (lots.data ?? [])[0] as { remaining_cents: number; expires_at: string } | undefined
  const plan = usage?.plan ?? 'none'
  const planState = (row?.plan_state as BillingStatus['planState'] | undefined) ?? 'none'
  const capCents = row?.auto_reload_monthly_cap_cents
  return {
    plan,
    subscribedPlan: isPaidPlan(row?.plan) ? row.plan : null,
    planState,
    currentPeriodEnd: (row?.current_period_end as string | null) ?? null,
    billingInterval: billingIntervalOf(row?.current_period_start, row?.current_period_end),
    cancelAtPeriodEnd: row?.cancel_at_period_end === true,
    hasCustomer: Boolean(row?.stripe_customer_id),
    isStaff: usage?.isStaff === true,
    canBuyExtraUsage: canBuyExtraUsage(plan),
    extraCents: usage?.extraCents ?? 0,
    nextExpiry: lot ? { at: lot.expires_at, cents: lot.remaining_cents } : null,
    wallOffer,
    autoReload: {
      enabled: row?.auto_reload_enabled === true,
      monthlyCapCents: typeof capCents === 'number' ? capCents : AUTO_RELOAD_DEFAULT_CAP_CENTS,
      spentThisMonthCents: ((attempts.data ?? []) as Array<{ amount_cents: number }>).reduce((sum, a) => sum + (a.amount_cents ?? 0), 0),
      disabledReason: (row?.auto_reload_disabled_reason as string | null) ?? null,
    },
  }
}
