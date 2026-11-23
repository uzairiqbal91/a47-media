/**
 * ENG-1142 (b) — how the browser talks about the week: the % bar, the cost preview and the
 * 75% / 100% banners. Browser-safe, pure functions over a {@link UsageSnapshot}.
 *
 * Every "% of your week" is measured against THIS person's weekly limit. Staff and a limit of
 * 0 (an unverified free user) never get a percentage — nothing here divides by zero. The week is
 * never shown as a dollar amount (Andre, 24 Oct 2026, ENG-1637): $3.75 a week reads as $15 of a $19 plan.
 */
import { FREE_WALL_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import type { FreeUsageBlock, UsageSnapshot } from '@/lib/usage/usage-snapshot'

/** Actions using this share of the week or less just run — no preview. */
export const COST_PREVIEW_MIN_PERCENT = 2
/** The "most of your week is used" banner shows from here. */
export const USAGE_WARNING_PERCENT = 75

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

function meteredLimit(usage: UsageSnapshot | null | undefined): number | null {
  if (!usage || usage.isStaff) return null
  return usage.weeklyLimitCents > 0 ? usage.weeklyLimitCents : null
}

/**
 * ENG-2275: Free with less left than the smallest video. Out of usage, though under 100%, the same
 * rule the database uses for `limit_reached_at` (the wall offer and the limit email).
 */
export function freeWeekAtWall(usage: UsageSnapshot | null | undefined): boolean {
  const limit = meteredLimit(usage)
  if (limit === null || !usage || usage.plan !== 'free') return false
  return limit - Math.max(0, usage.usedCents) < FREE_WALL_CENTS
}

/**
 * Share of this week used, as a whole percent for the bar, or null (staff, no limit, loading).
 * Rounded DOWN so the bar only reads 100% when the week really is used up, and never 0% once
 * something has been used. Clamped to 0–100.
 */
export function weekUsedPercent(usage: UsageSnapshot | null | undefined): number | null {
  const limit = meteredLimit(usage)
  if (limit === null || !usage) return null
  const used = Math.max(0, usage.usedCents)
  if (used >= limit) return 100
  if (used === 0) return 0
  return Math.min(99, Math.max(1, Math.floor((used / limit) * 100)))
}

/** "Resets in 3 days" / "Resets in 5 hours" / "Resets in under an hour". Null without a date. */
export function formatResetsIn(resetsAt: string | null | undefined, now: number = Date.now()): string | null {
  if (!resetsAt) return null
  const at = Date.parse(resetsAt)
  if (!Number.isFinite(at)) return null
  const ms = at - now
  if (ms <= HOUR_MS) return 'Resets in under an hour'
  if (ms < DAY_MS) {
    const hours = Math.round(ms / HOUR_MS)
    return hours >= 24 ? 'Resets in 1 day' : `Resets in ${hours} hour${hours === 1 ? '' : 's'}`
  }
  const days = Math.round(ms / DAY_MS)
  return `Resets in ${days} day${days === 1 ? '' : 's'}`
}

/** "Tue 14 Oct, 3:00 pm" in the viewer's time zone (banner copy). */
export function formatResetMoment(resetsAt: string | null | undefined, timeZone?: string): string | null {
  if (!resetsAt) return null
  const at = new Date(resetsAt)
  if (!Number.isFinite(at.getTime())) return null
  return at.toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...(timeZone ? { timeZone } : {}),
  })
}

/** "$12.40 extra usage left", or null when there is none. */
export function formatExtraUsageLeft(usage: UsageSnapshot | null | undefined): string | null {
  if (!usage || usage.isStaff || usage.extraCents <= 0) return null
  return `${formatUsageDollars(usage.extraCents)} extra usage left`
}

/** Plan 'none' for an account whose email is confirmed: a paid plan paused (failed payment) or ended. */
export const NO_ACTIVE_PLAN_LABEL = 'No active plan — your plan is paused or ended'

/** ENG-1417 (wording signed off 19 Oct 2026): why the free-plan gate gives this account nothing. */
export const FREE_USAGE_BLOCK_LABELS: Record<FreeUsageBlock, string> = {
  email_domain: 'Free usage needs Google sign-in. Sign in with Google, or choose a plan.',
  inbox_taken: 'This email already has free usage on another account. Sign in to that account, or choose a plan.',
}

export type UsageMeterView =
  | { kind: 'loading'; label: string }
  | { kind: 'staff'; label: string }
  | { kind: 'verify'; label: string; extraLabel: string | null }
  | { kind: 'free-blocked'; label: string; extraLabel: string | null }
  | { kind: 'no-plan'; label: string; extraLabel: string | null }
  | { kind: 'metered'; percent: number; label: string; resetsLabel: string | null; extraLabel: string | null }

/**
 * Everything a usage bar shows, in one place so every chip says the same thing.
 * `now` null = the clock is not known yet (server render / first client render): the
 * time-dependent "Resets in …" is left out so server and browser render the same text.
 */
export function usageMeterView(usage: UsageSnapshot | null | undefined, now: number | null = Date.now()): UsageMeterView {
  if (!usage) return { kind: 'loading', label: 'Usage loading' }
  if (usage.isStaff) return { kind: 'staff', label: 'Staff — unlimited' }
  const percent = weekUsedPercent(usage)
  if (percent === null) {
    // The free-plan gate's reason wins over "verify": confirming the email would not unlock it.
    if (usage.freeUsageBlock) {
      return {
        kind: 'free-blocked',
        label: FREE_USAGE_BLOCK_LABELS[usage.freeUsageBlock],
        extraLabel: formatExtraUsageLeft(usage),
      }
    }
    // Only an account we KNOW is unverified is asked to verify; a confirmed email on plan 'none'
    // (a paused or ended plan) — or an unknown one — gets the neutral wording.
    if (usage.emailVerified === false) {
      return {
        kind: 'verify',
        label: 'Verify your email to get free usage every week',
        extraLabel: formatExtraUsageLeft(usage),
      }
    }
    return { kind: 'no-plan', label: NO_ACTIVE_PLAN_LABEL, extraLabel: formatExtraUsageLeft(usage) }
  }
  return {
    kind: 'metered',
    percent,
    label: `${percent}% of this week used`,
    resetsLabel: now === null ? null : formatResetsIn(usage.resetsAt, now),
    extraLabel: formatExtraUsageLeft(usage),
  }
}

/** One sentence for screen readers and tooltips. */
export function usageMeterSentence(view: UsageMeterView): string {
  if (view.kind !== 'metered') {
    return 'extraLabel' in view && view.extraLabel ? `${view.label}. ${view.extraLabel}.` : view.label
  }
  return [view.label, view.resetsLabel, view.extraLabel].filter(Boolean).join(' · ')
}

export type UsageBannerLevel = 'warning' | 'used-up'

/** null under 75%, for staff, without a weekly limit, or while loading. */
export function usageBannerLevel(usage: UsageSnapshot | null | undefined): UsageBannerLevel | null {
  const limit = meteredLimit(usage)
  if (limit === null || !usage) return null
  const used = Math.max(0, usage.usedCents)
  if (used >= limit || freeWeekAtWall(usage)) return 'used-up'
  return used * 100 >= limit * USAGE_WARNING_PERCENT ? 'warning' : null
}

/** Exact share of the week an amount would use (percent), or null when there is no week to measure. */
export function weekSharePercent(cents: number, usage: UsageSnapshot | null | undefined): number | null {
  const limit = meteredLimit(usage)
  if (limit === null || !Number.isFinite(cents) || cents <= 0) return null
  return (cents / limit) * 100
}

/**
 * The cost preview: "about 12% of your week" for an action above {@link COST_PREVIEW_MIN_PERCENT},
 * else null (cheap actions just run). `upTo` for a ceiling ("up to about 12% of your week").
 * Staff and people without a weekly limit get null — the button already shows the dollars.
 */
export function costPreviewLabel(
  cents: number,
  usage: UsageSnapshot | null | undefined,
  options: { upTo?: boolean } = {},
): string | null {
  const share = weekSharePercent(cents, usage)
  if (share === null || share <= COST_PREVIEW_MIN_PERCENT) return null
  // Under 10%, one decimal ("about 2.1%"), so a share just over the 2% line never reads "2%".
  let tenths = Math.round(share * 10) / 10
  if (tenths <= COST_PREVIEW_MIN_PERCENT) tenths = Math.ceil(share * 10) / 10
  const shown = share < 10 ? tenths.toString() : Math.round(share).toString()
  const lead = options.upTo ? 'up to about' : 'about'
  if (share > 100) return `${lead} ${shown}% of your week — more than a whole week`
  return `${lead} ${shown}% of your week`
}
