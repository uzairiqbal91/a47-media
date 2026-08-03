import { SupabaseClient } from '@supabase/supabase-js'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

/**
 * Refund credits for a failed AI Voice generation.
 *
 * Uses the dedicated refund_voice_credits() RPC (NOT refund_credits, which
 * hardcodes ai_video_generations in its idempotency guard, and NOT
 * refund_avatar_credits, which hardcodes ai_avatar_generations). The RPC
 * atomically flips ai_voice_generations.credits_refunded via p_voice_gen_id,
 * so this is safe to call from every failure path — it refunds exactly once.
 *
 * The refund amount MUST be the stored row.credits_charged — never recompute
 * via calculateVoiceCreditCost (the per-model rate is config-driven and can drift).
 *
 * @returns true if a refund was applied, false if already refunded or amount <= 0
 */
export async function refundVoiceCredits(
  serviceClient: SupabaseClient,
  genId: string,
  publisherId: string,
  creditsCharged: number,
  reason: string,
): Promise<boolean> {
  if (creditsCharged <= 0) return false

  try { // rpc-trycatch-ok: best-effort refund — { error } checked below; try guards a network throw
    const { data: newBalance, error } = await serviceClient.rpc('refund_voice_credits', {
      p_publisher_id: publisherId,
      p_amount: creditsCharged,
      p_description: `AI Voice refund — ${reason} — ${creditsCharged} credits — gen ${genId}`,
      p_voice_gen_id: genId,
    })

    if (error) {
      // .rpc() resolves { error } on a PG failure (it does not throw) — surface it
      // instead of silently returning success.
      console.error(`[refundVoiceCredits] refund_voice_credits error for gen ${genId}:`, error)
      await reportRefundFailure(serviceClient, {
        dedupeKey: genId,
        message: `AI Voice refund of ${creditsCharged} credits failed — ${reason}`,
        context: { table: 'ai_voice_generations', rpc: 'refund_voice_credits', publisherId, amount: creditsCharged, reason, error: error.message },
      })
      return false
    }
    // -1 sentinel = already refunded (idempotent, not an error — and never an alert)
    if (newBalance === -1) return false
    return true
  } catch (error) {
    console.error(`[refundVoiceCredits] Failed to refund ${creditsCharged} for gen ${genId} (threw):`, error)
    await reportRefundFailure(serviceClient, {
      dedupeKey: genId,
      message: `AI Voice refund of ${creditsCharged} credits threw — ${reason}`,
      context: { table: 'ai_voice_generations', rpc: 'refund_voice_credits', publisherId, amount: creditsCharged, reason, error: error instanceof Error ? error.message : String(error) },
    })
    return false
  }
}
