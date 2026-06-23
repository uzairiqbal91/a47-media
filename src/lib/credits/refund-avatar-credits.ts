import { SupabaseClient } from '@supabase/supabase-js'

/**
 * Refund credits for a failed/cancelled AI avatar generation.
 *
 * Uses the dedicated refund_avatar_credits() RPC (NOT refund_credits, which
 * hardcodes ai_video_generations in its idempotency guard). The RPC atomically
 * flips ai_avatar_generations.credits_refunded via p_avatar_gen_id, so this is
 * safe to call from every failure path (poll, DELETE, stale-cleanup) — it
 * refunds exactly once.
 *
 * The refund amount MUST be the stored row.credits_charged — never recompute
 * via calculateAvatarCreditCost (the rate is env-configurable and can drift).
 *
 * @returns true if a refund was applied, false if already refunded or amount <= 0
 */
export async function refundAvatarCredits(
  serviceClient: SupabaseClient,
  genId: string,
  publisherId: string,
  creditsCharged: number,
  reason: string,
): Promise<boolean> {
  if (creditsCharged <= 0) return false

  try { // rpc-trycatch-ok: best-effort refund — { error } checked below; try guards a network throw
    const { data: newBalance, error } = await serviceClient.rpc('refund_avatar_credits', {
      p_publisher_id: publisherId,
      p_amount: creditsCharged,
      p_description: `AI Avatar refund — ${reason} — ${creditsCharged} credits — gen ${genId}`,
      p_avatar_gen_id: genId,
    })

    if (error) {
      // .rpc() resolves { error } on a PG failure (it does not throw) — surface it
      // instead of silently returning success.
      console.error(`[refundAvatarCredits] refund_avatar_credits error for gen ${genId}:`, error)
      return false
    }
    // -1 sentinel = already refunded (idempotent, not an error)
    if (newBalance === -1) return false
    return true
  } catch (error) {
    console.error(`[refundAvatarCredits] Failed to refund ${creditsCharged} for gen ${genId} (threw):`, error)
    return false
  }
}
