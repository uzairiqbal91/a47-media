/**
 * ENG-2255 — is the wall offer open for this person right now? Server-only (service client).
 *
 * Open when: the person is on Free, their week ran out less than WALL_OFFER_HOURS ago
 * (`usage_allowances.limit_reached_at`, cleared when the week resets), and they have never had a
 * paid plan (no `billing_subscriptions.started_at`), so each person gets it once.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { wallOfferEndsAt } from '@/lib/billing/plans'

export interface WallOffer {
  endsAt: string
}

export async function loadWallOffer(
  service: SupabaseClient,
  publisherId: string,
  nowMs: number = Date.now(),
): Promise<WallOffer | null> {
  const [allowance, billing] = await Promise.all([
    service.from('usage_allowances').select('plan, limit_reached_at').eq('publisher_id', publisherId).maybeSingle(),
    service.from('billing_subscriptions').select('started_at, plan_state').eq('publisher_id', publisherId).maybeSingle(),
  ])
  if (allowance.error) throw new Error(`wall offer allowance read failed: ${allowance.error.message}`)
  if (billing.error) throw new Error(`wall offer billing read failed: ${billing.error.message}`)
  const row = allowance.data as { plan?: string; limit_reached_at?: string | null } | null
  const bill = billing.data as { started_at?: string | null; plan_state?: string | null } | null
  if (row?.plan !== 'free') return null
  if (bill && (bill.started_at || (bill.plan_state && bill.plan_state !== 'none'))) return null
  const endsAt = wallOfferEndsAt(row.limit_reached_at)
  if (!endsAt || endsAt.getTime() <= nowMs) return null
  return { endsAt: endsAt.toISOString() }
}
