/**
 * ENG-1142 / ENG-1143 — the old credit packs. They are no longer sold (plans and extra usage
 * replaced them), but a pack checkout started before the switch may still complete: the Stripe
 * webhook credits it as EXTRA usage, `credits × CENTS_PER_OLD_CREDIT` cents — the same rate the
 * one-off balance conversion uses — and those cents never expire.
 */
import { CENTS_PER_OLD_CREDIT } from '@/lib/usage/prices'

export function packUsageCents(credits: number): number {
  if (!Number.isFinite(credits) || credits <= 0) return 0
  return Math.round(credits) * CENTS_PER_OLD_CREDIT
}
