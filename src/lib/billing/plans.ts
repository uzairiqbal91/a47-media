/**
 * ENG-1143 — the paid plans and extra-usage amounts, browser-safe (no Stripe, no env).
 *
 * The Stripe catalog (`stripe-catalog.ts`), the checkout route, the webhook and the Billing tab all
 * read these. Weekly limits come from the one price module (`PLAN_WEEKLY_LIMIT_CENTS`), which the
 * SQL `usage_plan_limit_cents()` mirrors.
 */
import { PLAN_WEEKLY_LIMIT_CENTS, type UsagePlan } from '@/lib/usage/prices'

export type PaidPlan = 'creator' | 'editor' | 'producer' | 'publisher'

/** ENG-2257: plans bill monthly, or yearly at 2 months free. */
export type BillingInterval = 'month' | 'year'
export const YEARLY_MONTHS_PAID = 10

export interface PaidPlanInfo {
  plan: PaidPlan
  label: string
  /** Monthly price in US cents. */
  monthlyCents: number
  /** Yearly price in US cents (10 months: 2 months free), or null where there is no yearly price. */
  yearlyCents: number | null
  /** Stable Stripe lookup key of the yearly price, or null. */
  yearlyLookupKey: string | null
  weeklyLimitCents: number
  /** Stable Stripe price lookup key; the catalog creates the price under it. */
  lookupKey: string
  /** Stable Stripe product id. */
  productId: string
}

function plan(planId: PaidPlan, label: string, monthlyDollars: number, { yearly = true }: { yearly?: boolean } = {}): PaidPlanInfo {
  return {
    plan: planId,
    label,
    monthlyCents: monthlyDollars * 100,
    yearlyCents: yearly ? monthlyDollars * 100 * YEARLY_MONTHS_PAID : null,
    yearlyLookupKey: yearly ? `a47_plan_${planId}_yearly` : null,
    weeklyLimitCents: PLAN_WEEKLY_LIMIT_CENTS[planId],
    lookupKey: `a47_plan_${planId}_monthly`,
    productId: `a47_plan_${planId}`,
  }
}

/**
 * Every plan a subscription can be on. Keep Creator here: people who bought it before ENG-2258 keep it at
 * $19, so the webhook, sync and usage limits must still recognise it.
 */
export const PAID_PLANS: readonly PaidPlanInfo[] = [
  // No yearly price: Creator is no longer sold (ENG-2258).
  plan('creator', 'Creator', 19, { yearly: false }),
  plan('editor', 'Editor', 49),
  plan('producer', 'Producer', 99),
  plan('publisher', 'Publisher', 300),
]

/** Plans nobody new can buy (ENG-2258, Andre 22 Nov 2026: paid plans start at Editor). */
const RETIRED_PLANS: readonly PaidPlan[] = ['creator']

/** The plans we sell: the Billing tab, checkout and the portal's plan switcher. */
export const OFFERED_PLANS: readonly PaidPlanInfo[] = PAID_PLANS.filter((p) => !RETIRED_PLANS.includes(p.plan))

export function isOfferedPlan(value: unknown): value is PaidPlan {
  return OFFERED_PLANS.some((p) => p.plan === value)
}

/**
 * "About 4× the usage of Free" — a plan's weekly usage next to Free's, rounded. Never the weekly
 * dollar amount (Andre, 24 Oct 2026, ENG-1637): "$3.75 of usage a week" reads as $15 of a $19 plan.
 */
export function usageTimesFree(planId: PaidPlan): number {
  return Math.round(PLAN_WEEKLY_LIMIT_CENTS[planId] / PLAN_WEEKLY_LIMIT_CENTS.free)
}

export function usageVsFreeLabel(planId: PaidPlan): string {
  return `About ${usageTimesFree(planId)}× the usage of Free`
}

export function isPaidPlan(value: unknown): value is PaidPlan {
  return PAID_PLANS.some((p) => p.plan === value)
}

export function paidPlanInfo(planId: PaidPlan): PaidPlanInfo {
  const info = PAID_PLANS.find((p) => p.plan === planId)
  if (!info) throw new Error(`Unknown plan ${planId}`)
  return info
}

export function planFromLookupKey(lookupKey: string | null | undefined): PaidPlan | null {
  if (!lookupKey) return null
  return PAID_PLANS.find((p) => p.lookupKey === lookupKey || p.yearlyLookupKey === lookupKey)?.plan ?? null
}

/** The Stripe lookup key for a plan at an interval, or null when the plan has no such price. */
export function planLookupKey(planId: PaidPlan, interval: BillingInterval): string | null {
  const info = paidPlanInfo(planId)
  return interval === 'year' ? info.yearlyLookupKey : info.lookupKey
}

/** The minimal Stripe price shape `planFromPrice` reads (browser-safe; no Stripe import). */
export interface PriceLike {
  lookup_key?: string | null
  metadata?: Record<string, string> | null
  product?: string | { id: string } | null
}

/**
 * Which A47 plan a Stripe price is for. A lookup key moves to a new price when an amount changes
 * (`transfer_lookup_key`), leaving existing subscribers on a price without it, so the key is the
 * LAST resort: the price's own `a47_plan` metadata first, then its fixed product id
 * (`a47_plan_<plan>`), then the lookup key.
 */
export function planFromPrice(price: PriceLike | null | undefined): PaidPlan | null {
  if (!price) return null
  const fromMetadata = price.metadata?.a47_plan
  if (isPaidPlan(fromMetadata)) return fromMetadata
  const productId = typeof price.product === 'string' ? price.product : price.product?.id
  const fromProduct = PAID_PLANS.find((p) => p.productId === productId)?.plan
  if (fromProduct) return fromProduct
  return planFromLookupKey(price.lookup_key)
}

// ── Extra usage ──────────────────────────────────────────────────────────────────────────
/** $1 buys $1 of usage: 100 cents of usage per dollar paid. */
export const EXTRA_USAGE_CENTS_PER_DOLLAR = 100
export const EXTRA_USAGE_VALID_MONTHS = 12
export const EXTRA_USAGE_AMOUNTS_USD = [20, 50, 100, 500] as const
export type ExtraUsageAmountUsd = (typeof EXTRA_USAGE_AMOUNTS_USD)[number]

export function isExtraUsageAmount(value: unknown): value is ExtraUsageAmountUsd {
  return EXTRA_USAGE_AMOUNTS_USD.includes(value as ExtraUsageAmountUsd)
}

export function extraUsageLookupKey(amountUsd: ExtraUsageAmountUsd): string {
  return `a47_extra_usage_${amountUsd}`
}

export function extraUsageProductId(amountUsd: ExtraUsageAmountUsd): string {
  return `a47_extra_usage_${amountUsd}`
}

/** `credits.balance` ceiling (cents): $100,000 of extra usage. */
export const EXTRA_USAGE_CEILING_CENTS = 10_000_000

// ── Auto-reload (mirrors auto_reload_maybe_enqueue in SQL) ───────────────────────────────
/** Each top-up buys $20 of extra usage. */
export const AUTO_RELOAD_AMOUNT_CENTS = 2000
/** A top-up is queued once the week is used up and extra usage is below $2. */
export const AUTO_RELOAD_THRESHOLD_CENTS = 200
export const AUTO_RELOAD_CAP_MIN_CENTS = 2000
export const AUTO_RELOAD_CAP_MAX_CENTS = 1_000_000
export const AUTO_RELOAD_DEFAULT_CAP_CENTS = 10_000

/** Who may buy extra usage: people on an active paid plan. */
export function canBuyExtraUsage(planId: UsagePlan | null | undefined): boolean {
  return isPaidPlan(planId)
}

// ── ENG-2255: the offer at the wall ──────────────────────────────────────────────────────
/**
 * When a free user's week runs out, Editor's first month is half price for 48 hours (Andre,
 * 22 Nov 2026). The server decides (`loadWallOffer`): it opens once per person, the first time
 * they reach the wall on Free with no paid plan behind them, and runs 48 hours from then
 * (`wall_offers.started_at`). The Stripe coupon is created by the catalog (`ensureWallOfferCoupon`).
 */
export const WALL_OFFER_PLAN: PaidPlan = 'editor'
export const WALL_OFFER_PERCENT_OFF = 50
export const WALL_OFFER_HOURS = 48
export const WALL_OFFER_COUPON_ID = 'a47_wall_editor_half_first_month'

/** $24.50: Editor's first month with the offer. */
export function wallOfferFirstMonthCents(): number {
  return Math.round(paidPlanInfo(WALL_OFFER_PLAN).monthlyCents * (100 - WALL_OFFER_PERCENT_OFF) / 100)
}

/** When an offer that started at `startedAt` (`wall_offers.started_at`) ends, or null without one. */
export function wallOfferEndsAt(startedAt: string | null | undefined): Date | null {
  if (!startedAt) return null
  const start = new Date(startedAt).getTime()
  return Number.isFinite(start) ? new Date(start + WALL_OFFER_HOURS * 3_600_000) : null
}

/** "10 hours" / "1 hour": time left until `endsAt`, rounded up, at least one hour while open. */
export function wallOfferTimeLeft(endsAt: string, nowMs: number = Date.now()): string {
  const hours = Math.max(1, Math.ceil((new Date(endsAt).getTime() - nowMs) / 3_600_000))
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
}
