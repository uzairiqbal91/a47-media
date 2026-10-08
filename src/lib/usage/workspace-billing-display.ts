/**
 * ENG-1144 — load what staff see about a workspace's client usage. Read-only selects: no
 * `usage_summary` (it locks and may write), so a page render never takes a row lock. Server-only.
 */
import { cache } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildClientUsage, type ClientUsageDisplay } from '@/lib/usage/client-usage-display'
import { currentWindowStart, decideWorkspaceBilling, loadStaffIds, loadWorkspaceBillingRow } from '@/lib/usage/workspace-billing'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** A publisher's usage this week, read without locking. Null when the rows cannot be read. */
export async function readUsageReadOnly(
  service: SupabaseClient,
  publisherId: string,
  now: number = Date.now(),
): Promise<{ weeklyLimitCents: number; usedCents: number; extraCents: number; resetsAt: string | null } | null> {
  const [{ data: credits, error: creditsError }, { data: allowance }] = await Promise.all([
    service.from('credits').select('balance').eq('publisher_id', publisherId).maybeSingle(),
    service
      .from('usage_allowances')
      .select('weekly_limit_cents, used_cents, period_start, anchor_at')
      .eq('publisher_id', publisherId)
      .maybeSingle(),
  ])
  if (creditsError) return null
  const extraCents = Math.max(0, (credits as { balance?: number } | null)?.balance ?? 0)
  if (!allowance) return { weeklyLimitCents: 0, usedCents: 0, extraCents, resetsAt: null }
  const a = allowance as { weekly_limit_cents: number; used_cents: number; period_start: string; anchor_at: string }
  const windowStart = currentWindowStart(a.anchor_at, a.period_start, now)
  const rolled = windowStart !== new Date(Date.parse(a.period_start)).toISOString()
  return {
    weeklyLimitCents: Math.max(0, a.weekly_limit_cents),
    usedCents: rolled ? 0 : Math.max(0, a.used_cents),
    extraCents,
    resetsAt: new Date(Date.parse(windowStart) + WEEK_MS).toISOString(),
  }
}

export interface BillingAccountSummary {
  publisherId: string
  email: string | null
  displayName: string | null
  isStaff: boolean
  setAt: string | null
}

export async function loadBillingAccountSummary(
  service: SupabaseClient,
  workspaceId: string,
): Promise<BillingAccountSummary | null> {
  const { data } = await service
    .from('client_workspaces')
    .select('billing_publisher_id, billing_set_at')
    .eq('id', workspaceId)
    .maybeSingle()
  const row = data as { billing_publisher_id: string | null; billing_set_at: string | null } | null
  if (!row?.billing_publisher_id) return null
  const [{ data: publisher }, user] = await Promise.all([
    service.from('publishers').select('display_name, is_staff').eq('id', row.billing_publisher_id).maybeSingle(),
    service.auth.admin.getUserById(row.billing_publisher_id).catch(() => null),
  ])
  const p = publisher as { display_name: string | null; is_staff: boolean | null } | null
  return {
    publisherId: row.billing_publisher_id,
    email: user?.data?.user?.email ?? null,
    displayName: p?.display_name ?? null,
    isStaff: p?.is_staff === true,
    setAt: row.billing_set_at,
  }
}

/** The header bar's data for staff. Null when it cannot be read (the bar is then hidden). */
export async function loadClientUsageDisplay(
  service: SupabaseClient,
  workspaceId: string,
  /** The account's email and name need an auth admin call: only the billing panel asks for them. */
  options: { withAccount?: boolean } = {},
): Promise<ClientUsageDisplay | null> {
  try {
    const row = await loadWorkspaceBillingRow(service, workspaceId)
    const staffIds = await loadStaffIds(service, [row.created_by, row.billing_publisher_id])
    const billing = decideWorkspaceBilling(row, staffIds, null)
    const account = options.withAccount && row.billing_publisher_id ? await loadBillingAccountSummary(service, workspaceId) : null
    if (billing.paidBy === 'a47') {
      const reason = billing.a47Reason
      return {
        state: 'a47',
        reason: reason === 'test_workspace' || reason === 'staff_account' || reason === 'preview_workspace'
          ? reason
          : 'no_billing_account',
        accountEmail: account?.email ?? null,
      }
    }
    if (!billing.billingPublisherId) return null
    const usage = await readUsageReadOnly(service, billing.billingPublisherId)
    if (!usage) return null
    return buildClientUsage({
      accountEmail: account?.email ?? null,
      accountName: account?.displayName ?? null,
      ...usage,
    })
  } catch (error) {
    console.error('[workspace-billing-display] could not load client usage:', error)
    return null
  }
}

/**
 * Per-request cache: one read however many server components ask (React `cache`). The header needs
 * no email, so no auth admin call happens on a page render.
 */
export const getClientUsageDisplay = cache(async (workspaceId: string): Promise<ClientUsageDisplay | null> => {
  const { createServiceClient } = await import('@/lib/supabase/service')
  return loadClientUsageDisplay(await createServiceClient(), workspaceId)
})
