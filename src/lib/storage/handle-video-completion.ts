/**
 * Shared completion logic for AI video generation.
 * Marks videos as completed immediately with BytePlus CDN URL,
 * queuing background reupload to Supabase.
 *
 * Used by both webhook and poll handlers.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { recordVideoGenerationCost } from '@/lib/costs/video-cost'
import { handOffOwnedVideo } from '@/lib/storage/kick-owned-video'

export type VideoCompletionResult =
  | { success: true; videoUrl: string; source: 'cdn' }
  | { success: false; reason: string; retryable: boolean }

interface CompletionRow {
  id: string
  publisher_id: string
  credit_cost: number
}

/**
 * Mark a video as completed with the CDN URL and queue background reupload.
 *
 * Assumes the caller has already CAS-claimed the row (processing → downloading).
 * This function transitions downloading → completed.
 */
export async function handleVideoCompletion(
  serviceClient: SupabaseClient,
  row: CompletionRow,
  videoUrl: string,
  completedVia: 'webhook' | 'poll',
  /** The length the provider reports for the finished video (ENG-1730). */
  durationSec?: number,
): Promise<VideoCompletionResult> {
  // SSRF check — re-validate even though webhook payload was authenticated
  if (!isAllowedVideoUrl(videoUrl)) {
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: 'Invalid video URL from provider' })
      .eq('id', row.id)
    await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'invalid video URL')
    return { success: false, reason: 'SSRF check failed', retryable: false }
  }

  // Mark completed immediately with CDN URL — user sees video right away
  // CAS guard: .eq('status', 'downloading') prevents double-write race
  const { data: updated, error } = await serviceClient
    .from('ai_video_generations')
    .update({
      status: 'completed',
      video_url: videoUrl,
      provider_video_url: videoUrl,
      reupload_status: 'pending',
      completed_at: new Date().toISOString(),
      completed_via: completedVia,
      ...(durationSec ? { duration_sec: durationSec } : {}),
    })
    .eq('id', row.id)
    .eq('status', 'downloading')
    .select('id')
    .maybeSingle()

  if (error) {
    return { success: false, reason: error.message, retryable: true }
  }
  if (!updated) {
    return { success: false, reason: 'Already completed by another handler', retryable: false }
  }

  // ENG-1141 — the vendor's cost, recorded once by the handler that won the completion. BytePlus
  // rows are recorded by their token reconcile instead, which knows what the job really used.
  recordVideoGenerationCost(serviceClient, row.id, {}, { skipProvider: 'byteplus' })
  // Staging does not run Vercel crons. Hand the copy to the long internal route.
  // This request only waits for that route to accept the job. The link read
  // copies again if this handoff does not finish. The reupload cron stays the backstop.
  await handOffOwnedVideo(row.id)

  return { success: true, videoUrl, source: 'cdn' }
}
