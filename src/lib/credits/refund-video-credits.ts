import { SupabaseClient } from '@supabase/supabase-js'

/**
 * Refund credits for a failed/cancelled AI video generation.
 * Uses the atomic idempotency guard in the Postgres refund_credits() function
 * (via p_video_gen_id) to prevent double-refunds.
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
      p_description: `AI Video refund — ${reason} — ${creditCost} credits`,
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
      return false
    }
    if (newBalance === -1) {
      // Already refunded — idempotent, not an error
      return false
    }
    return true
  } catch (error) {
    console.error(`[refundVideoCredits] Failed to refund ${creditCost} credits for job ${jobId} (threw):`, error)
    return false
  }
}
