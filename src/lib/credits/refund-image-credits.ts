import type { SupabaseClient } from '@supabase/supabase-js'
import { tableRefund, type TableRefundSpec } from '@/lib/credits/table-refund'

const IMAGE: TableRefundSpec = {
  name: 'refundImageCredits',
  rpc: 'refund_image_credits',
  table: 'ai_image_generations',
  label: 'AI Image',
  idParam: 'p_image_gen_id',
  noun: 'gen',
  description: (id, amount, reason) => `AI Image refund — ${reason} — ${amount} cents — gen ${id}`,
  threwUnit: '',
}

/**
 * Give back the usage (US cents, ENG-1142) held for a stranded AI Image generation.
 *
 * Uses the dedicated refund_image_credits() RPC (NOT refund_credits, whose idempotency guard
 * hardcodes ai_video_generations and therefore does NOTHING on the image path — a second call
 * would refund the same row again; and NOT refund_voice_credits / refund_avatar_credits, which
 * hardcode their own tables). The RPC atomically flips ai_image_generations.credits_refunded via
 * p_image_gen_id, so this is safe to call from every sweep — it refunds exactly once.
 *
 * `/api/ai-images` calls this for every picture it marks `failed` or `cancelled` (ENG-2487). It
 * used to refund failed pictures in one unguarded `refund_credits` batch call, which left them
 * reading `credits_refunded = false`; per row, a refunded picture always says so, so the stranded
 * sweep can also pick up a failed picture the route never got to refund.
 * Every per-row refund draws on the batch's one `mr:<request>` charge, which caps the total.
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
  return tableRefund(IMAGE, serviceClient, genId, publisherId, creditsCharged, reason)
}
