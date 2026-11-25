/**
 * Render the Gemini Omni (`google`) rows produced by the stage-2 moderation fallback.
 *
 * The queue drainer deliberately skips `google` (it is synchronous — no submit/poll leg). A row
 * re-routed to Omni by `attemptModerationFallback` therefore sits `pending` until this leg renders it.
 * Gemini is synchronous (~generate + in-request reupload), so this is BOUNDED to one row per run and
 * is meant to be called from the video queue cron alongside `recoverStuckGoogleJobs`.
 *
 * Billing: the row already carries its charge (kept across the re-route — same resolution cost), so
 * this does NOT re-bill. On a hard failure (end of the chain) it fails + refunds, exactly like the
 * drainer's terminal path.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateGeminiVideo } from '@/lib/ai/gemini-video-provider'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { PREVIEW_MOCK_FILTER_COLUMN } from '@/lib/ai/preview-mock-video-flag'
import { admitChargedRows, CHARGE_HELD_FILTER_COLUMN } from '@/lib/ai/queue-charge-check'
import { isIndeterminateSubmitError, markSubmitIndeterminate } from '@/lib/ai/submit-indeterminate'
import { attemptModerationFallback, type FallbackRow } from '@/lib/ai/moderation-fallback'
import { recordVideoGenerationCost } from '@/lib/costs/video-cost'
import { foreignObjectIn } from '@/lib/storage/owned-media-url'
import { refuseForeignFileRow } from '@/lib/ai/refuse-foreign-file-row'

// Gemini renders synchronously in-request; one at a time so a cron can never stack multiple.
const MAX_GOOGLE_FALLBACK_PER_RUN = 1

export async function submitGoogleFallbackJobs(
  serviceClient: SupabaseClient,
): Promise<{ rendered: number; failed: number }> {
  const result = { rendered: 0, failed: 0 }

  const { data: queued } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, media_request_id, prompt, model, provider, options, credit_cost, fallback_stage')
    .eq('provider', 'google')
    .eq('status', 'pending')
    .gte('fallback_stage', 2)
    .is('external_task_id', null)
    .is(PREVIEW_MOCK_FILTER_COLUMN, null)
    .is(CHARGE_HELD_FILTER_COLUMN, null)
    .order('created_at', { ascending: true })
    .limit(MAX_GOOGLE_FALLBACK_PER_RUN)
  // ENG-2374: the same charge check as the queue drain.
  const rows = await admitChargedRows(serviceClient, queued ?? [])

  if (rows.length === 0) return result

  for (const row of rows) {
    // ENG-2367: never a file of somebody else (the options are the owner's to edit).
    if (foreignObjectIn(row.options, row.publisher_id)) {
      if (await refuseForeignFileRow(serviceClient, row)) result.failed++
      continue
    }
    // CAS claim pending → processing so a concurrent cron can't double-render (Gemini is a paid call).
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'processing', processing_started_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle()
    if (!claimed) continue

    const opts = row.options && typeof row.options === 'object' ? (row.options as Record<string, unknown>) : {}
    const keyframeUrl = typeof opts.keyframeUrl === 'string' ? opts.keyframeUrl : undefined
    try {
      const gen = await generateGeminiVideo(row.prompt ?? '', {
        ratio: typeof opts.ratio === 'string' ? opts.ratio : '9:16',
        publisherId: row.publisher_id,
        rowId: row.id,
        serviceClient,
        firstFrameUrl: keyframeUrl,
      })
      // Complete from 'processing'. Keep the existing charge (same-cost fallback — no re-bill).
      await serviceClient
        .from('ai_video_generations')
        .update({
          status: 'completed',
          video_url: gen.videoUrl,
          provider_video_url: gen.videoUrl,
          storage_path: gen.storagePath,
          storage_provider: gen.storageProvider,
          reupload_status: 'completed',
          completed_at: new Date().toISOString(),
          completed_via: 'sync',
        })
        .eq('id', row.id)
        .eq('status', 'processing')
      recordVideoGenerationCost(serviceClient, row.id, { outputSeconds: gen.outputSeconds })
      result.rendered++
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (isIndeterminateSubmitError(err)) {
        // Google may have made and billed it: no reroute, no refund; the settle step alerts ops (ENG-1335).
        await markSubmitIndeterminate(serviceClient, row.id, {
          provider: 'google',
          accountIndex: null,
          reason: message,
          fromStatuses: ['processing'],
        })
        continue
      }
      // Stage 2 is the end of the chain — attemptModerationFallback returns false → genuine fail+refund.
      const rerouted = await attemptModerationFallback(serviceClient, row as unknown as FallbackRow, message)
      if (!rerouted) {
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: `Gemini fallback failed: ${message.slice(0, 180)}` })
          .eq('id', row.id)
          .eq('status', 'processing')
        await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'gemini fallback failed')
        result.failed++
      }
    }
  }
  return result
}
