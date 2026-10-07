import { SupabaseClient } from '@supabase/supabase-js'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

/**
 * Refund usage (US cents) for a failed/cancelled AI video generation.
 * Uses the atomic idempotency guard in the Postgres refund_credits() function
 * (via p_video_gen_id) to prevent double-refunds.
 *
 * A FAILED refund (RPC error or throw — NOT the benign -1 already-refunded sentinel) additionally
 * writes a deduplicated staff alert via `reportRefundFailure` (U13). Best-effort: the alert can
 * never mask or change this function's behavior.
 *
 * @returns true if refund was applied, false if already refunded or creditCost <= 0
 */
export async function refundVideoCredits(
  serviceClient: SupabaseClient,
  jobId: string,
  publisherId: string,
  creditCost: number,
  reason: string
): Promise<boolean> {
  if (creditCost <= 0) return false

  try { // rpc-trycatch-ok: best-effort refund — { error } checked below; try guards a network throw
    const { data: newBalance, error } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: publisherId,
      p_amount: creditCost,
      p_description: `AI Video refund — ${reason} — ${creditCost} cents`,
      // `refund_credits` writes p_related_id into credit_transactions.related_run_id, which FKs
      // to `runs`. An AI-video generation is NOT a run, so passing the gen id here violated the
      // FK and made EVERY video refund silently fail (the { error } below was swallowed). Videos
      // aren't part of the runs pipeline — leave the run link null; idempotency uses p_video_gen_id.
      p_related_id: null,
      p_video_gen_id: jobId,
    })

    if (error) {
      // .rpc() resolves { error } on a PG failure (it does not throw) — surface it
      // instead of silently returning success.
      console.error(`[refundVideoCredits] refund_credits error for job ${jobId}:`, error)
      await reportRefundFailure(serviceClient, {
        dedupeKey: jobId,
        message: `AI Video refund of ${creditCost} cents failed — ${reason}`,
        context: { table: 'ai_video_generations', rpc: 'refund_credits', publisherId, amount: creditCost, reason, error: error.message },
      })
      return false
    }
    if (newBalance === -1) {
      // Already refunded — idempotent, not an error (and never an alert)
      return false
    }
    return true
  } catch (error) {
    console.error(`[refundVideoCredits] Failed to refund ${creditCost} cents for job ${jobId} (threw):`, error)
    await reportRefundFailure(serviceClient, {
      dedupeKey: jobId,
      message: `AI Video refund of ${creditCost} cents threw — ${reason}`,
      context: { table: 'ai_video_generations', rpc: 'refund_credits', publisherId, amount: creditCost, reason, error: error instanceof Error ? error.message : String(error) },
    })
    return false
  }
}
