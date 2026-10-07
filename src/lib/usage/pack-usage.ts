/**
 * ENG-1142 — the old credit packs, until pricing step 4 replaces them with plans.
 *
 * A pack is still sold by its credit count (`PRICING_TIERS`), but what it adds is EXTRA usage:
 * `credits × CENTS_PER_OLD_CREDIT` cents — the same rate the one-off balance conversion uses.
 * Browser-safe; the Stripe webhook and the billing UI read the same function.
 */
import { CENTS_PER_OLD_CREDIT } from '@/lib/usage/prices'

export function packUsageCents(credits: number): number {
  if (!Number.isFinite(credits) || credits <= 0) return 0
  return Math.round(credits) * CENTS_PER_OLD_CREDIT
}
