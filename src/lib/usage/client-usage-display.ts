/**
 * ENG-1144 — what staff see about a Mission Control client's usage (the workspace header bar and
 * the billing-account picker). Browser-safe: plain data and pure copy, no imports beyond prices.
 */
import { formatUsageDollars } from '@/lib/usage/prices'

/** At or above this share of the week, staff see a warning. */
export const CLIENT_USAGE_WARNING_PERCENT = 75

export type ClientUsageDisplay =
  | {
    state: 'client'
    accountEmail: string | null
    accountName: string | null
    weeklyLimitCents: number
    usedCents: number
    extraCents: number
    resetsAt: string | null
    /** Share of this week's limit used, 0–100. */
    percentUsed: number
    outOfUsage: boolean
    warning: boolean
  }
  | {
    state: 'a47'
    /** Why A47 pays: no account picked, a test client, or a staff account picked. */
    reason: 'no_billing_account' | 'test_workspace' | 'staff_account' | 'preview_workspace'
    accountEmail: string | null
  }

export function buildClientUsage(input: {
  accountEmail: string | null
  accountName: string | null
  weeklyLimitCents: number
  usedCents: number
  extraCents: number
  resetsAt: string | null
}): ClientUsageDisplay {
  const limit = Math.max(0, input.weeklyLimitCents)
  const used = Math.min(Math.max(0, input.usedCents), limit)
  const extra = Math.max(0, input.extraCents)
  const left = limit - used + extra
  const percentUsed = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100
  const outOfUsage = left <= 0
  return {
    state: 'client',
    accountEmail: input.accountEmail,
    accountName: input.accountName,
    weeklyLimitCents: limit,
    usedCents: used,
    extraCents: extra,
    resetsAt: input.resetsAt,
    percentUsed,
    outOfUsage,
    warning: !outOfUsage && percentUsed >= CLIENT_USAGE_WARNING_PERCENT,
  }
}

/** "in 3 days" / "in 5 hours" / "soon". */
export function resetsInText(resetsAt: string | null, now: number = Date.now()): string {
  const at = resetsAt ? Date.parse(resetsAt) : NaN
  if (!Number.isFinite(at)) return 'soon'
  const hours = Math.round((at - now) / 3_600_000)
  if (hours <= 1) return 'within the hour'
  if (hours < 48) return `in ${hours} hours`
  return `in ${Math.round(hours / 24)} days`
}

/** One short line for the header. */
export function clientUsageHeadline(usage: ClientUsageDisplay, now: number = Date.now()): string {
  if (usage.state === 'a47') {
    switch (usage.reason) {
      case 'test_workspace': return 'Test client — A47 pays'
      case 'staff_account': return 'Billed to a staff account — A47 pays'
      case 'preview_workspace': return 'Preview — A47 pays'
      default: return 'No client account picked — A47 pays'
    }
  }
  if (usage.outOfUsage) return `Client is out of usage · Resets ${resetsInText(usage.resetsAt, now)}`
  const extra = usage.extraCents > 0 ? ` · ${formatUsageDollars(usage.extraCents)} extra` : ''
  return `Client has used ${usage.percentUsed}% of this week · Resets ${resetsInText(usage.resetsAt, now)}${extra}`
}

/** The warning line under the bar, or null. */
export function clientUsageWarning(usage: ClientUsageDisplay): string | null {
  if (usage.state !== 'client') return null
  if (usage.outOfUsage) return 'Morning runs, reels and automations are paused. Anything you start will ask before running on A47.'
  if (usage.warning) return 'The client is close to their weekly limit. Background work pauses when it runs out.'
  return null
}
