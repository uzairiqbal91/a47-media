import type { SupabaseClient } from '@supabase/supabase-js'
import { tableRefund, type TableRefundSpec } from '@/lib/credits/table-refund'

const VOICE: TableRefundSpec = {
  name: 'refundVoiceCredits',
  rpc: 'refund_voice_credits',
  table: 'ai_voice_generations',
  label: 'AI Voice',
  idParam: 'p_voice_gen_id',
  noun: 'gen',
  description: (id, amount, reason) => `AI Voice refund — ${reason} — ${amount} cents — gen ${id}`,
  threwUnit: '',
}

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
  return tableRefund(VOICE, serviceClient, genId, publisherId, creditsCharged, reason)
}
