/**
 * ENG-1142 — ledger rows written before the switch to usage cents are OLD CREDITS.
 *
 * The switch time is `usage_conversions('eng-1142-credits-x15').ran_at` (the ×15 conversion in
 * migration 20261007_03). A row created before it holds credits; at or after it, cents (the
 * conversion's own audit rows share its timestamp and are cents). A database that has not been
 * switched has no time: every row is old credits. Browser-safe.
 */
import { formatUsageDollars } from '@/lib/usage/prices'

export function isBeforeUsageSwitch(createdAt: string | null | undefined, switchedAt: string | null | undefined): boolean {
  if (!switchedAt) return true
  const at = typeof createdAt === 'string' ? Date.parse(createdAt) : Number.NaN
  const switched = Date.parse(switchedAt)
  if (!Number.isFinite(switched)) return true
  if (!Number.isFinite(at)) return false
  return at < switched
}

/** "$1.84" for a row in cents; "12 credits (before weekly limits)" for an old row. Unsigned. */
export function formatLedgerAmount(
  amount: number,
  createdAt: string | null | undefined,
  switchedAt: string | null | undefined,
): string {
  const value = Math.abs(Number.isFinite(amount) ? amount : 0)
  if (isBeforeUsageSwitch(createdAt, switchedAt)) {
    return `${value} ${value === 1 ? 'credit' : 'credits'} (before weekly limits)`
  }
  return formatUsageDollars(value)
}
