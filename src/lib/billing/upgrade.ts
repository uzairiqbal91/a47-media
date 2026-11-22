/**
 * ENG-2251 — where "you're out of usage" sends someone. Browser-safe.
 *
 * Free users (and accounts with no plan) are sent to the plans with Editor already picked
 * (Andre, 22 Nov 2026). People on a plan can buy extra usage, so they keep that link. Before this,
 * every out-of-usage message said "Add extra usage" or "Buy a pack", which a free user can't buy,
 * and none of the 24 free users who used up their week opened checkout (ENG-2248).
 */
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

export const PLANS_HREF = '/dashboard/settings?tab=billing&plan=editor'
export const EXTRA_USAGE_HREF = '/dashboard/settings?tab=billing'

/** `SubmitResult.code` for a submit refused because the usage ran out (a 402). */
export const OUT_OF_USAGE_CODE = 'out_of_usage'

/** True for someone who can't buy extra usage: not staff, and on Free or no plan. */
export function wantsPlans(usage: UsageSnapshot | null): boolean {
  return Boolean(usage && !usage.isStaff && (usage.plan === 'free' || usage.plan === 'none'))
}

export interface MoreUsageLink {
  label: 'See plans' | 'Add extra usage'
  href: string
}

export function moreUsageLink(usage: UsageSnapshot | null): MoreUsageLink {
  return wantsPlans(usage)
    ? { label: 'See plans', href: PLANS_HREF }
    : { label: 'Add extra usage', href: EXTRA_USAGE_HREF }
}
