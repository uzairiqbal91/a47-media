import { SupabaseClient } from '@supabase/supabase-js'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

/**
 * Give back the usage (US cents, ENG-1142) held for a stranded AI Image generation.
 *
 * Uses the dedicated refund_image_credits() RPC (NOT refund_credits, whose idempotency guard
 * hardcodes ai_video_generations and therefore does NOTHING on the image path — a second call
 * would refund the same row again; and NOT refund_voice_credits / refund_avatar_credits, which
 * hardcode their own tables). The RPC atomically flips ai_image_generations.credits_refunded via
 * p_image_gen_id, so this is safe to call from every sweep — it refunds exactly once.
 *
 * `/api/ai-images` does NOT call this. It refunds the whole batch in a single `refund_credits`
 * call after marking each failed row, so it has no per-row call to hang a per-row flag on, and it
 * is already correct: a row it refunded is `failed` first, and the stranded sweep only selects
 * `pending`/`processing`. Changing that would mean per-row refunds on a charged path for no
 * correctness gain.
 *
 * @returns true if a refund was applied, false if already refunded, amount <= 0, or the RPC failed
 */
export async function refundImageCredits(
  serviceClient: SupabaseClient,
  genId: string,
  publisherId: string,
  creditsCharged: number,
  reason: string,
): Promise<boolean> {
  if (creditsCharged <= 0) return false

  try { // rpc-trycatch-ok: best-effort refund — { error } checked below; try guards a network throw
    const { data: newBalance, error } = await serviceClient.rpc('refund_image_credits', {
      p_publisher_id: publisherId,
      p_amount: creditsCharged,
      p_description: `AI Image refund — ${reason} — ${creditsCharged} cents — gen ${genId}`,
      p_image_gen_id: genId,
    })

    if (error) {
      // .rpc() resolves { error } on a PG failure (it does not throw) — surface it instead of
      // silently returning success.
      console.error(`[refundImageCredits] refund_image_credits error for gen ${genId}:`, error)
      await reportRefundFailure(serviceClient, {
        dedupeKey: genId,
        message: `AI Image refund of ${creditsCharged} cents failed — ${reason}`,
        context: { table: 'ai_image_generations', rpc: 'refund_image_credits', publisherId, amount: creditsCharged, reason, error: error.message },
      })
      return false
    }
    // -1 sentinel = already refunded (idempotent, not an error — and never an alert)
    if (newBalance === -1) return false
    return true
  } catch (error) {
    console.error(`[refundImageCredits] Failed to refund ${creditsCharged} for gen ${genId} (threw):`, error)
    await reportRefundFailure(serviceClient, {
      dedupeKey: genId,
      message: `AI Image refund of ${creditsCharged} cents threw — ${reason}`,
      context: { table: 'ai_image_generations', rpc: 'refund_image_credits', publisherId, amount: creditsCharged, reason, error: error instanceof Error ? error.message : String(error) },
    })
    return false
  }
}
