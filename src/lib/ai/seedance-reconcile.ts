import type { SupabaseClient } from '@supabase/supabase-js'
import { calculateSeedanceCreditsFromCompletionTokens } from '@/lib/ai/ai-video-models'
import { classifySeedance25InputTier, seedance2OptionsFromStored } from '@/lib/ai/ai-video-providers'
import { recordVideoGenerationCost } from '@/lib/costs/video-cost'

export function seedanceResolutionFromOptions(options: unknown): string {
  if (options && typeof options === 'object') {
    const resolution = (options as Record<string, unknown>).resolution
    if (typeof resolution === 'string') return resolution
  }
  return '720p'
}

/** Same parse the drain submits from: a stored reference video means BytePlus billed the with-reference rate. */
export function seedanceHasReferenceVideo(options: unknown): boolean {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return false
  const references = seedance2OptionsFromStored(options as Record<string, unknown>).references ?? []
  return classifySeedance25InputTier(references) === 'with-reference-video'
}

export async function reconcileSeedanceCompletion(
  client: SupabaseClient,
  row: { id: string; publisher_id: string; credit_cost: number; model: string; options?: unknown },
  completionTokens: number | undefined,
): Promise<void> {
  // ENG-1141 — the vendor cost from BytePlus's own token count (list price × seconds without one).
  recordVideoGenerationCost(client, row.id, { tokens: completionTokens })
  if (completionTokens === undefined) return
  const finalCost = calculateSeedanceCreditsFromCompletionTokens(
    row.model,
    seedanceResolutionFromOptions(row.options),
    completionTokens,
    seedanceHasReferenceVideo(row.options),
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
