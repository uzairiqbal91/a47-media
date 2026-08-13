import type { SupabaseClient } from '@supabase/supabase-js'
import { calculateSeedanceCreditsFromCompletionTokens } from '@/lib/ai/ai-video-models'

export function seedanceResolutionFromOptions(options: unknown): string {
  if (options && typeof options === 'object') {
    const resolution = (options as Record<string, unknown>).resolution
    if (typeof resolution === 'string') return resolution
  }
  return '720p'
}

export async function reconcileSeedanceCompletion(
  client: SupabaseClient,
  row: { id: string; publisher_id: string; credit_cost: number; model: string; options?: unknown },
  completionTokens: number | undefined,
): Promise<void> {
  if (completionTokens === undefined) return
  const finalCost = calculateSeedanceCreditsFromCompletionTokens(
    row.model,
    seedanceResolutionFromOptions(row.options),
    completionTokens,
  )
  if (finalCost === null || finalCost >= row.credit_cost) return

  const amount = row.credit_cost - finalCost
  const { data, error } = await client.rpc('adjust_ai_video_credits', {
    p_publisher_id: row.publisher_id,
    p_video_gen_id: row.id,
    p_amount: amount,
    p_description: `AI Video usage adjustment — ${completionTokens} tokens — ${amount} credits`,
  })
  if (error) {
    console.error('[seedance-reconcile] adjustment failed for row', row.id, ':', error.message)
    return
  }
  if (data === -1) return
}
