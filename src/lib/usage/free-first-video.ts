/**
 * ENG-2249 — the video a free user's Create button makes, so their first result always fits.
 *
 * The default video model (Seedance 2.5) holds about $1.82, and a free week is $1.00 ($3.00 in
 * the first week, ENG-2254), so 10 of 14 free users whose first try was a video were refused
 * (ENG-2248). Free users get MiniMax H3 instead: a 5-second clip at the best resolution that
 * still fits what they have left. Paid plans and staff keep the normal default.
 *
 * Browser-safe: prices come from the one price module.
 */
import { calculateVideoCreditCost, getDefaultOptions, type ModelId } from '@/lib/ai/ai-video-models'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

export const FREE_VIDEO_MODEL = 'minimax-h3-max' satisfies ModelId

/** Best first: the first one that fits what is left is used. */
const FREE_VIDEO_SIZES = [
  { resolution: '768p', duration: 5 },
  { resolution: '480p', duration: 5 },
  { resolution: '480p', duration: 3 },
] as const

export interface FreeVideoChoice {
  model: typeof FREE_VIDEO_MODEL
  options: Record<string, unknown>
  /** The usage hold, in cents. */
  cents: number
  /** False when even the smallest clip needs more than is left this week. */
  fits: boolean
}

/** Usage left: this week's allowance plus extra usage, in cents. */
export function usageLeftCents(usage: UsageSnapshot): number {
  return Math.max(0, usage.weeklyLimitCents - usage.usedCents) + Math.max(0, usage.extraCents)
}

/** A free user's video, or null for staff, paid plans and unknown usage (they keep the default). */
export function freeVideoChoice(usage: UsageSnapshot | null): FreeVideoChoice | null {
  if (!usage || usage.isStaff || usage.plan !== 'free') return null
  const left = usageLeftCents(usage)
  const priced = FREE_VIDEO_SIZES.map((size) => ({
    ...size,
    cents: calculateVideoCreditCost(FREE_VIDEO_MODEL, size.duration, size.resolution),
  }))
  const pick = priced.find((size) => size.cents <= left) ?? priced[priced.length - 1]
  return {
    model: FREE_VIDEO_MODEL,
    options: { ...getDefaultOptions(FREE_VIDEO_MODEL), resolution: pick.resolution, duration: pick.duration },
    cents: pick.cents,
    fits: pick.cents <= left,
  }
}

/**
 * "Uses about 33% of your free week": the share of this week's allowance, never dollars
 * (ENG-1637). Null without a weekly allowance.
 */
export function shareOfWeekLabel(cents: number, usage: UsageSnapshot): string | null {
  if (usage.weeklyLimitCents <= 0) return null
  const percent = Math.max(1, Math.round((cents / usage.weeklyLimitCents) * 100))
  return `Uses about ${percent}% of your free week`
}
