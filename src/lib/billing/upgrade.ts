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

/** `SubmitResult.code` for a submit refused because the usage ran out (a 402). Shared with chat. */
export { OUT_OF_USAGE_CODE } from '@/lib/agent/client/chat-send-errors'

/**
 * True for someone who can't buy extra usage and should see the plans: on Free, or on no plan
 * because the free-plan gate blocked them. A paused or ended paid plan ('none' with no block) and
 * an unconfirmed email go to Plan & usage without a plan picked, where Manage plan or the email
 * step is what they need.
 */
export function wantsPlans(usage: UsageSnapshot | null): boolean {
  if (!usage || usage.isStaff) return false
  return usage.plan === 'free' || (usage.plan === 'none' && Boolean(usage.freeUsageBlock))
}

export interface MoreUsageLink {
  label: 'See plans' | 'Add extra usage' | 'Get more usage'
  href: string
}

export function moreUsageLink(usage: UsageSnapshot | null): MoreUsageLink {
  if (wantsPlans(usage)) return { label: 'See plans', href: PLANS_HREF }
  // Unknown usage (no provider) or a 'none' account: a neutral link, never "buy extra usage".
  if (!usage || usage.plan === 'none') return { label: 'Get more usage', href: EXTRA_USAGE_HREF }
  return { label: 'Add extra usage', href: EXTRA_USAGE_HREF }
}
