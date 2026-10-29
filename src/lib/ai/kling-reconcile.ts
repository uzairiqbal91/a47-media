/**
 * Kling completion reconcile (ENG-205 Motion Control) — refund the upfront charge down to
 * the observed output duration, the Gemini Omni pattern.
 *
 * Kling bills BY OUTPUT duration. Motion Control's output is unknowable at submit (the model
 * extracts only usable continuous motion, so output can be shorter than the reference), so
 * the route charges the orientation cap upfront and this reconciles after completion.
 * Applied to EVERY Kling completion, not just Motion Control: for t2v/i2v/omni the observed
 * output matches the requested duration (measured: 5s → 5.041s → rounds to 5 → refund 0), so
 * it is a no-op there — and if Kling ever shorts an output, the user is refunded exactly what
 * Kling didn't charge us for.
 *
 * Call AFTER the row is completed (post-CAS, single winner), so the refund can never race a
 * failure refund. Mirrors the Gemini rule: credit_cost is lowered ONLY when the refund
 * actually applied — a failed refund must leave credit_cost at what the wallet still holds.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { calculateVideoCreditCost, isSeedance2 } from '@/lib/ai/ai-video-models'
import { computeKlingReconcileRefund } from '@/lib/ai/kling-video-provider'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

export async function reconcileKlingCompletion(
  client: SupabaseClient,
  row: { id: string; publisher_id: string; credit_cost: number; options?: unknown },
  model: string,
  resolution: string,
  observedSeconds: number | undefined
): Promise<void> {
  // Persist the provider-reported output length regardless of refund — the lightbox uses it
  // to explain a short Motion Control follow against the reference video's length.
  // duration_sec is an INTEGER column; round the same way Kling bills (nearest second, floor 1).
  if (observedSeconds !== undefined && Number.isFinite(observedSeconds) && observedSeconds > 0) {
    const { error: durErr } = await client
      .from('ai_video_generations')
      .update({ duration_sec: Math.max(1, Math.round(observedSeconds)) })
      .eq('id', row.id)
    if (durErr) console.warn('[kling-reconcile] duration_sec write failed for row', row.id, ':', durErr.message)
  }
  // ENG-1779: a Seedance face overflow on fal finishes through the fal poll too. Its price was
  // the flat quote the person confirmed, so it is never re-priced at Kling rates.
  if (isSeedance2(model)) return

  const { refund, reconciledCost } = computeKlingReconcileRefund(
    row.credit_cost,
    observedSeconds,
    // ENG-1142: same sound flag the hold used, so a no-sound job reconciles on the no-sound row.
    // A row without a model id is priced as Kling 3.0 (with sound unless stored otherwise).
    (sec) => calculateVideoCreditCost(typeof model === 'string' && model ? model : 'kling-3-0', sec, resolution, 0, generateAudioFromOptions(row.options))
  )
  if (refund <= 0) return

  const applied = await refundVideoCredits(
    client, row.id, row.publisher_id, refund,
    `reconciled to ${reconciledCost}-cent output (${observedSeconds}s)`
  )
  if (applied) {
    const { error } = await client
      .from('ai_video_generations')
      .update({ credit_cost: reconciledCost })
      .eq('id', row.id)
    if (error) console.error('[kling-reconcile] credit_cost write failed for row', row.id, ':', error)
  }
}

/** Pull the billing resolution out of a row's stored options, defaulting conservatively. */
export function resolutionFromOptions(options: unknown): string {
  if (options && typeof options === 'object') {
    const res = (options as Record<string, unknown>).resolution
    if (typeof res === 'string') return res
  }
  return '720p'
}

/**
 * The Kling sound flag stored on the row (`generateAudio`, or `generate_audio`). Unknown is left
 * undefined, which the price module prices WITH sound — never below what was held.
 */
export function generateAudioFromOptions(options: unknown): boolean | undefined {
  if (!options || typeof options !== 'object') return undefined
  const record = options as Record<string, unknown>
  if (typeof record.generateAudio === 'boolean') return record.generateAudio
  if (typeof record.generate_audio === 'boolean') return record.generate_audio
  return undefined
}
