import type { SupabaseClient } from '@supabase/supabase-js'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

/**
 * ENG-2487 — the one body behind `refundImageCredits`, `refundVoiceCredits` and `refundVideoCredits`.
 *
 * Each table keeps its OWN refund RPC and its own once-only guard (the RPC flips that table's
 * `credits_refunded` for the row it names): never point one table's refund at another's RPC.
 * What they share is the shape around the call, and that is all this holds:
 *   - an amount <= 0 refunds nothing;
 *   - an RPC `{ error }` or a throw raises one deduplicated `refund_failure` alert and answers false;
 *   - the `-1` sentinel (already refunded) answers false SILENTLY — two writers reaching the same
 *     row (route, sweep, cancel) is a normal race, never an alert.
 * Log lines, descriptions and alert messages stay exactly what each wrapper wrote before.
 */
export interface TableRefundSpec {
  /** Log prefix, e.g. `refundImageCredits`. */
  name: string
  rpc: 'refund_image_credits' | 'refund_voice_credits' | 'refund_credits'
  table: 'ai_image_generations' | 'ai_voice_generations' | 'ai_video_generations'
  /** `AI Image`, `AI Voice`, `AI Video`. */
  label: string
  /** The RPC parameter that names the row. */
  idParam: 'p_image_gen_id' | 'p_voice_gen_id' | 'p_video_gen_id'
  /** What the log lines call the row (`gen` or `job`). */
  noun: 'gen' | 'job'
  /** The ledger description. */
  description: (id: string, amount: number, reason: string) => string
  /** The throw log line's amount unit (video says "cents"). */
  threwUnit: '' | ' cents'
  /** Fixed extra RPC parameters (video: `p_related_id: null`). */
  extraParams?: Record<string, unknown>
}

/** @returns true only when this call refunded the row. */
export async function tableRefund(
  spec: TableRefundSpec,
  serviceClient: SupabaseClient,
  id: string,
  publisherId: string,
  amount: number,
  reason: string,
): Promise<boolean> {
  if (amount <= 0) return false

  try { // rpc-trycatch-ok: best-effort refund — { error } checked below; try guards a network throw
    const { data: newBalance, error } = await serviceClient.rpc(spec.rpc, {
      p_publisher_id: publisherId,
      p_amount: amount,
      p_description: spec.description(id, amount, reason),
      ...spec.extraParams,
      [spec.idParam]: id,
    })

    if (error) {
      // .rpc() resolves { error } on a PG failure (it does not throw) — surface it instead of
      // silently returning success.
      console.error(`[${spec.name}] ${spec.rpc} error for ${spec.noun} ${id}:`, error)
      await reportRefundFailure(serviceClient, {
        dedupeKey: id,
        message: `${spec.label} refund of ${amount} cents failed — ${reason}`,
        context: { table: spec.table, rpc: spec.rpc, publisherId, amount, reason, error: error.message },
      })
      return false
    }
    // -1 sentinel = already refunded (idempotent, not an error — and never an alert)
    if (newBalance === -1) return false
    return true
  } catch (error) {
    console.error(`[${spec.name}] Failed to refund ${amount}${spec.threwUnit} for ${spec.noun} ${id} (threw):`, error)
    await reportRefundFailure(serviceClient, {
      dedupeKey: id,
      message: `${spec.label} refund of ${amount} cents threw — ${reason}`,
      context: { table: spec.table, rpc: spec.rpc, publisherId, amount, reason, error: error instanceof Error ? error.message : String(error) },
    })
    return false
  }
}
