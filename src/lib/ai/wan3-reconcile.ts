import type { SupabaseClient } from '@supabase/supabase-js'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

export async function reconcileWan3Completion(
  client: SupabaseClient,
  row: { id: string; publisher_id: string; credit_cost: number; model: string; options?: unknown },
  inputVideoDuration: number | undefined,
  outputVideoDuration: number | undefined,
): Promise<void> {
  if (row.model !== 'wan3.0-r2v'
    || inputVideoDuration === undefined
    || outputVideoDuration === undefined
    || !Number.isFinite(inputVideoDuration)
    || !Number.isFinite(outputVideoDuration)
    || inputVideoDuration <= 0
    || outputVideoDuration <= 0) return

  const resolution = row.options && typeof row.options === 'object'
    && typeof (row.options as Record<string, unknown>).resolution === 'string'
    ? (row.options as Record<string, unknown>).resolution as string
    : '720P'
  const reconciledCost = calculateVideoCreditCost(
    row.model,
    outputVideoDuration,
    resolution,
    inputVideoDuration,
  )
  const refund = row.credit_cost - reconciledCost
  if (refund <= 0) return

  const applied = await refundVideoCredits(
    client,
    row.id,
    row.publisher_id,
    refund,
    `reconciled to ${reconciledCost} credits (${inputVideoDuration}s input + ${outputVideoDuration}s output)`,
  )
  if (!applied) return

  const { error } = await client
    .from('ai_video_generations')
    .update({ credit_cost: reconciledCost })
    .eq('id', row.id)
  if (error) console.error('[wan3-reconcile] credit_cost write failed for row', row.id, ':', error)
}
