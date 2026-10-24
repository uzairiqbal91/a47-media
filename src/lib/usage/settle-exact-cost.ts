/**
 * ENG-1142 — settle an exact-cost item down from its hold.
 *
 * The caller held `holdCents` with `deduct_credits` before the model call, measured the call with
 * `measureAiCost`, and now gives back `hold − usageCents(cost)` once, through the idempotent
 * `refund_usage_difference` RPC (dedupe key = the item's own id). Never charges more than the hold;
 * an unpriced call keeps the whole hold. A failed settle raises a staff alert, never an exception.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { usageCents } from '@/lib/usage/prices'
import { exactCostRefundCents } from '@/lib/usage/cost-scope'

export interface ExactCostSettlement {
  publisherId: string
  /** Unique per charged item (an image id, a hold's dedupe id). Settles at most once. */
  dedupeKey: string
  holdCents: number
  costUsd: number
  /** False when a call inside the scope reported no cost: the hold is kept. */
  complete: boolean
  description: string
  mediaRequestId?: string | null
  /** The hold's charge ref when it is not 'mr:<mediaRequestId>' or 'dd:<dedupeKey>'. */
  usageRef?: string | null
}

export interface ExactCostSettled {
  chargedCents: number
  refundedCents: number
  /** True when the settle RPC failed: the whole hold stands and the settle may be replayed (it is deduplicated). */
  failed?: boolean
}

export async function settleExactCost(
  serviceClient: SupabaseClient,
  settlement: ExactCostSettlement,
): Promise<ExactCostSettled> {
  const exact = usageCents(settlement.costUsd)
  const refund = exactCostRefundCents(settlement.holdCents, exact, settlement.complete)
  if (refund <= 0) return { chargedCents: settlement.holdCents, refundedCents: 0 }
  try { // rpc-trycatch-ok: best-effort settle — { error } checked below; try guards a network throw
    const { error } = await serviceClient.rpc('refund_usage_difference', {
      p_publisher_id: settlement.publisherId,
      p_dedupe_id: settlement.dedupeKey,
      p_amount: refund,
      p_description: settlement.description,
      p_media_request_id: settlement.mediaRequestId ?? null,
      p_usage_ref: settlement.usageRef ?? null,
    })
    if (error) throw new Error(error.message)
    return { chargedCents: settlement.holdCents - refund, refundedCents: refund }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[usage] exact-cost settle of ${refund} cents FAILED:`, message)
    try {
      await reportRefundFailure(serviceClient, {
        dedupeKey: settlement.dedupeKey,
        message: `Exact-cost settle of ${refund} cents FAILED (${settlement.description})`,
        context: {
          rpc: 'refund_usage_difference',
          publisherId: settlement.publisherId,
          holdCents: settlement.holdCents,
          exactCents: exact,
          error: message,
        },
      })
    } catch (alertError) {
      // Callers rely on this never throwing (a throw would read as a failed item and refund it in full).
      console.error('[usage] settle-failure alert also failed:', alertError)
    }
    return { chargedCents: settlement.holdCents, refundedCents: 0, failed: true }
  }
}
