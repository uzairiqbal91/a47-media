/**
 * DashScope polling cron — polls active Wan 2.7 video generation tasks.
 * Triggered by Vercel Cron every 60s (defined in vercel.json).
 *
 * DashScope has no webhook support, so this cron is the PRIMARY completion mechanism
 * (unlike BytePlus where webhook is primary and cron is safety net).
 * Client-side 60s poll loop is the secondary mechanism for open tabs.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { pollWanJob, getDashScopeUserMessage } from '@/lib/ai/dashscope-video-provider'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { reconcileGenerationFailure, isTransientGenCode, MAX_GEN_RETRIES } from '@/lib/ai/reconcile-generation-failure'
import { attemptModerationFallback } from '@/lib/ai/moderation-fallback'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'

// Hard moderation/copyright codes: Gemini Omni is a STRICTER moderator, so escalating these wastes a
// ~$1 paid call and only delays an owed refund. Refund immediately instead (#398 / KTD3).
const HARD_MODERATION_CODES = new Set(['DataInspectionFailed', 'IPInfringementSuspect'])

export const maxDuration = 120

// Bound concurrent poll requests to avoid DDoSing DashScope
const MAX_CONCURRENT_POLLS = 20

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  console.log('[poll-dashscope] Cron starting')

  // Fetch active DashScope tasks
  const { data: activeRows, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, prompt, model, provider, options, fallback_stage, external_task_id, status, credit_cost, created_at, gen_retry_count')
    .eq('provider', 'dashscope')
    .in('status', ['processing'])
    .not('external_task_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(100)

  if (error || !activeRows || activeRows.length === 0) {
    console.log('[poll-dashscope] No active tasks to poll')
    return NextResponse.json({ success: true, polled: 0 })
  }

  console.log(`[poll-dashscope] Polling ${activeRows.length} tasks`)

  let completed = 0
  let failed = 0
  let stillRunning = 0

  // Process in batches of MAX_CONCURRENT_POLLS
  for (let i = 0; i < activeRows.length; i += MAX_CONCURRENT_POLLS) {
    const batch = activeRows.slice(i, i + MAX_CONCURRENT_POLLS)

    await Promise.allSettled(
      batch.map(async (row) => {
        try {
          const result = await pollWanJob(row.external_task_id!)

          // UNKNOWN = temporary state, keep polling
          if (result.status === 'unknown') {
            stillRunning++
            return
          }

          if (result.status === 'completed' && result.videoUrl) {
            // CAS guard: processing → downloading (different status = real CAS)
            const { data: claimed } = await client
              .from('ai_video_generations')
              .update({ status: 'downloading' })
              .eq('id', row.id)
              .eq('status', 'processing')
              .select('id')
              .maybeSingle()

            if (!claimed) return // Another handler got it

            const completionResult = await handleVideoCompletion(client, row, result.videoUrl, 'poll')

            if (completionResult.success) {
              completed++
            } else if (completionResult.retryable) {
              // Reset to processing for next poll
              await client
                .from('ai_video_generations')
                .update({ status: 'processing' })
                .eq('id', row.id)
              stillRunning++
            }
          } else if (result.status === 'failed' || result.status === 'cancelled') {
            const errMsg = result.errorCode
              ? getDashScopeUserMessage(result.errorCode)
              : (result.errorMessage || 'Generation failed')

            // #398 / KTD3 — poll-time moderation escalation, BEFORE any refund and while the row is
            // still `processing`. A video already in the fallback chain (stage ≥ 1) that hits a TRUE
            // terminal failure escalates to the Gemini Omni backup instead of being refunded — but
            // only when Omni could plausibly clear it:
            //   • stage 0 → never escalate here (unchanged fail+refund; the chain only STARTS on a
            //     submit-time face-block via drain-pending-jobs).
            //   • transient code with retries left → let reconcile do the cheap same-model retry.
            //   • hard moderation/copyright (DataInspectionFailed/IPInfringementSuspect) → Omni is
            //     stricter and won't clear it, so refund NOW rather than waste a paid call.
            // On a successful escalation the row is back to `pending`/`google` for the ai-video-queue
            // cron's submitGoogleFallbackJobs leg; credit_cost is untouched (same-cost model → the
            // single original charge persists, no double-charge).
            const stage = row.fallback_stage ?? 0
            const retriesExhausted = (row.gen_retry_count ?? 0) >= MAX_GEN_RETRIES
            const hardModeration = !!result.errorCode && HARD_MODERATION_CODES.has(result.errorCode)
            const shouldEscalate =
              stage >= 1 &&
              !hardModeration &&
              (!isTransientGenCode(result.errorCode) || retriesExhausted)

            if (shouldEscalate) {
              const escalated = await attemptModerationFallback(client, row, errMsg)
              if (escalated) {
                stillRunning++
                return
              }
              // Chain exhausted / route un-rebuildable → fall through to the normal fail+refund.
            }

            // Re-queue transient failures (e.g. InvalidParameter from a flaky
            // reference download) for a fresh submit; finalize + refund otherwise.
            const outcome = await reconcileGenerationFailure(client, row, row.publisher_id, result.errorCode, errMsg)
            if (outcome === 'retried') stillRunning++
            else failed++
          } else {
            stillRunning++
          }
        } catch (err) {
          console.error(`[poll-dashscope] Error polling task ${row.id}:`, err instanceof Error ? err.message : err)
          stillRunning++ // Transient error — will retry next cron
        }
      })
    )
  }

  // Stale job cleanup: >30 min in THIS attempt. Measure from processing_started_at (when the current
  // provider attempt was claimed), not created_at — a moderation-fallback row re-routed to DashScope
  // keeps its old created_at (it ran on Seedance first), so a created_at-based cutoff would kill a
  // fresh HappyHorse render. Fall back to created_at for legacy rows with no processing_started_at.
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data: staleRows } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, credit_cost')
    .eq('provider', 'dashscope')
    .eq('status', 'processing')
    .or(`processing_started_at.lt.${thirtyMinAgo},and(processing_started_at.is.null,created_at.lt.${thirtyMinAgo})`)

  if (staleRows && staleRows.length > 0) {
    console.log(`[poll-dashscope] Cleaning up ${staleRows.length} stale jobs`)
    for (const stale of staleRows) {
      await client
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Generation timed out' })
        .eq('id', stale.id)
        .eq('status', 'processing')
      await refundVideoCredits(client, stale.id, stale.publisher_id, stale.credit_cost, 'generation timed out')
      failed++
    }
  }

  // If any slots opened, drain pending queue
  if (completed > 0 || failed > 0) {
    drainPendingJobs(client).catch(err =>
      console.error('[poll-dashscope] Background drain failed:', err)
    )
  }

  console.log(`[poll-dashscope] Done: ${completed} completed, ${failed} failed, ${stillRunning} running`)

  return NextResponse.json({
    success: true,
    polled: activeRows.length,
    completed,
    failed,
    stillRunning,
  })
}
