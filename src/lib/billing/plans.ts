/**
 * ENG-1143 — the paid plans and extra-usage amounts, browser-safe (no Stripe, no env).
 *
 * The Stripe catalog (`stripe-catalog.ts`), the checkout route, the webhook and the Billing tab all
 * read these. Weekly limits come from the one price module (`PLAN_WEEKLY_LIMIT_CENTS`), which the
 * SQL `usage_plan_limit_cents()` mirrors.
 */
import { PLAN_WEEKLY_LIMIT_CENTS, type UsagePlan } from '@/lib/usage/prices'

export type PaidPlan = 'creator' | 'editor' | 'producer' | 'publisher'

export interface PaidPlanInfo {
  plan: PaidPlan
  label: string
  /** Monthly price in US cents. */
  monthlyCents: number
  weeklyLimitCents: number
  /** Stable Stripe price lookup key; the catalog creates the price under it. */
  lookupKey: string
  /** Stable Stripe product id. */
  productId: string
  /** Promo codes may never apply (Publisher is already $1 of usage per $1). */
  promoAllowed: boolean
}

function plan(planId: PaidPlan, label: string, monthlyDollars: number, promoAllowed: boolean): PaidPlanInfo {
  return {
    plan: planId,
    label,
    monthlyCents: monthlyDollars * 100,
    weeklyLimitCents: PLAN_WEEKLY_LIMIT_CENTS[planId],
    lookupKey: `a47_plan_${planId}_monthly`,
    productId: `a47_plan_${planId}`,
    promoAllowed,
  }
}

export const PAID_PLANS: readonly PaidPlanInfo[] = [
  plan('creator', 'Creator', 19, true),
  plan('editor', 'Editor', 49, true),
  plan('producer', 'Producer', 99, true),
  plan('publisher', 'Publisher', 300, false),
]

export function isPaidPlan(value: unknown): value is PaidPlan {
  return PAID_PLANS.some((p) => p.plan === value)
}

export function paidPlanInfo(planId: PaidPlan): PaidPlanInfo {
  const info = PAID_PLANS.find((p) => p.plan === planId)
  if (!info) throw new Error(`Unknown plan ${planId}`)
  return info
}

export function planFromLookupKey(lookupKey: string | null | undefined): PaidPlan | null {
  return PAID_PLANS.find((p) => p.lookupKey === lookupKey)?.plan ?? null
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

/**
 * The lowest monthly price a promo code may bring a plan to: $1 per $1 of weekly usage, i.e. the
 * weekly limit × 52 weeks / 12 months, rounded UP to a cent (Creator $16.25, Editor $44.42,
 * Producer $93.17). Publisher allows no promo at all.
 */
export function promoFloorCents(planId: PaidPlan): number {
  return Math.ceil((PLAN_WEEKLY_LIMIT_CENTS[planId] * 52) / 12)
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
