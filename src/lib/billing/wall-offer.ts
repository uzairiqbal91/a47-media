/**
 * ENG-2255 — the wall offer for this person, if it is open. Server-only (service client).
 *
 * The offer opens the first time a person reaches the wall while eligible: on Free, the week used
 * up (`usage_allowances.limit_reached_at`), and never on a paid plan (no
 * `billing_subscriptions.started_at`). Opening writes one `wall_offers` row; the offer then runs
 * WALL_OFFER_HOURS from its `started_at`. The row is never written again, so it is once per
 * person, and a refund that clears `limit_reached_at` neither ends nor restarts the window.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { wallOfferEndsAt } from '@/lib/billing/plans'

export interface WallOffer {
  endsAt: string
}

export async function loadWallOffer(
  service: SupabaseClient,
  publisherId: string,
  options: { open?: boolean; nowMs?: number } = {},
): Promise<WallOffer | null> {
  const nowMs = options.nowMs ?? Date.now()
  const [allowance, billing, offer] = await Promise.all([
    service.from('usage_allowances').select('plan, limit_reached_at').eq('publisher_id', publisherId).maybeSingle(),
    service.from('billing_subscriptions').select('started_at, plan_state').eq('publisher_id', publisherId).maybeSingle(),
    service.from('wall_offers').select('started_at').eq('publisher_id', publisherId).maybeSingle(),
  ])
  for (const result of [allowance, billing, offer]) {
    if (result.error) throw new Error(`wall offer read failed: ${result.error.message}`)
  }
  const row = allowance.data as { plan?: string; limit_reached_at?: string | null } | null
  const bill = billing.data as { started_at?: string | null; plan_state?: string | null } | null
  if (row?.plan !== 'free') return null
  if (bill && (bill.started_at || (bill.plan_state && bill.plan_state !== 'none'))) return null

  let startedAt = (offer.data as { started_at?: string } | null)?.started_at ?? null
  if (!startedAt) {
    // Not offered yet: open it now if they are at the wall and the caller may open it.
    if (!options.open || !row.limit_reached_at) return null
    const { error } = await service.from('wall_offers').upsert(
      { publisher_id: publisherId, started_at: new Date(nowMs).toISOString() },
      { onConflict: 'publisher_id', ignoreDuplicates: true },
    )
    if (error) throw new Error(`wall offer open failed: ${error.message}`)
    // Another request may have opened it a moment earlier: read back the one row that won.
    const { data, error: readError } = await service.from('wall_offers').select('started_at').eq('publisher_id', publisherId).maybeSingle()
    if (readError) throw new Error(`wall offer read failed: ${readError.message}`)
    startedAt = (data as { started_at?: string } | null)?.started_at ?? null
  }
  const endsAt = wallOfferEndsAt(startedAt)
  if (!endsAt || endsAt.getTime() <= nowMs) return null
  return { endsAt: endsAt.toISOString() }
}
