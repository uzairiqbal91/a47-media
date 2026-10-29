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
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { pollWanJob, getDashScopeUserMessage } from '@/lib/ai/dashscope-video-provider'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { reconcileGenerationFailure, isTransientGenCode, MAX_GEN_RETRIES } from '@/lib/ai/reconcile-generation-failure'
import { attemptModerationFallback } from '@/lib/ai/moderation-fallback'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { reconcileWan3Completion } from '@/lib/ai/wan3-reconcile'
import { hasProviderProcessingPolls, hasUsageSettlementWork } from '@/lib/ai/video-generation-idle'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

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

  const hasProcessing = await hasProviderProcessingPolls(client, ['dashscope'])
  const hasSettlement = await hasUsageSettlementWork(client, 'wan3.0-r2v')
  if (!hasProcessing && !hasSettlement) {
    console.log('[poll-dashscope] skipped_idle')
    return NextResponse.json({
      success: true,
      skipped_idle: true,
      polled: 0,
      completed: 0,
      failed: 0,
      stillRunning: 0,
      reconciled: 0,
    })
  }

  // Fetch active DashScope tasks
  const { data: activeRows, error } = hasProcessing
    ? await client
      .from('ai_video_generations')
      .select('id, publisher_id, media_request_id, prompt, model, provider, options, fallback_stage, external_task_id, status, credit_cost, created_at, gen_retry_count, usage_reconciliation_status')
      .eq('provider', 'dashscope')
      .in('status', ['processing'])
      .not('external_task_id', 'is', null)
      .order('created_at', { ascending: true })
      .limit(100)
    : { data: [], error: null }

  if (error) {
    console.error('[poll-dashscope] Active-task query failed:', error.message)
    return NextResponse.json({ success: false, polled: 0 }, { status: 500 })
  }
  const rows = activeRows ?? []
  if (rows.length === 0) {
    console.log('[poll-dashscope] No active tasks to poll')
  } else {
    console.log(`[poll-dashscope] Polling ${rows.length} tasks`)
  }

  let completed = 0
  let failed = 0
  let stillRunning = 0

  // Process in batches of MAX_CONCURRENT_POLLS
  for (let i = 0; i < rows.length; i += MAX_CONCURRENT_POLLS) {
    const batch = rows.slice(i, i + MAX_CONCURRENT_POLLS)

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
              // Post-CAS and post-success — this leg won the claim. DashScope has no webhook,
              // so this cron is the primary completer; the client GET is the open-tab secondary.
              // Settlement uses adjust_ai_video_credits (not refund_credits) so a later failure
              // refund still has the one-shot guard. Still gate on success: reconciling a failed
              // completion would shrink credit_cost before the full failure refund.
              await reconcileWan3Completion(client, row, result.inputVideoDuration, result.outputVideoDuration)
              completed++
            } else if (completionResult.retryable) {
              // Reset to processing for next poll — only our own claim (ENG-1781)
              await client
                .from('ai_video_generations')
                .update({ status: 'processing' })
                .eq('id', row.id)
                .eq('status', 'downloading')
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
  //
  // Only rows DashScope never gave a task id are failed here. A row with a task id is settled by
  // DashScope's answer in the poll above, never by this timer: a long render may still finish, and
  // refunding it would give away a video we pay for (ENG-1533).
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data: staleRows } = hasProcessing
    ? await client
      .from('ai_video_generations')
      .select('id, publisher_id, credit_cost')
      .eq('provider', 'dashscope')
      .eq('status', 'processing')
      .is('external_task_id', null)
      .or(`processing_started_at.lt.${thirtyMinAgo},and(processing_started_at.is.null,created_at.lt.${thirtyMinAgo})`)
    : { data: [] }

  if (staleRows && staleRows.length > 0) {
    console.log(`[poll-dashscope] Cleaning up ${staleRows.length} stale jobs`)
    for (const stale of staleRows) {
      // The task id can land between the read above and this write. Fail and refund
      // only when it is still missing, and only once this write wins.
      const { data: timedOut } = await client
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Generation timed out' })
        .eq('id', stale.id)
        .eq('status', 'processing')
        .is('external_task_id', null)
        .select('id')
        .maybeSingle()
      if (!timedOut) continue
      await refundVideoCredits(client, stale.id, stale.publisher_id, stale.credit_cost, 'generation timed out')
      failed++
    }
  }

  const overdueAlerted = hasProcessing ? await alertOverdueDashScopeTasks(client) : 0

  // A process can stop after media completion but before usage settlement. Completed WAN 3.0
  // reference-video rows remain recoverable by task id until they reach a terminal status.
  const { data: settlementRows } = hasSettlement
    ? await client
      .from('ai_video_generations')
      .select('id, publisher_id, model, options, credit_cost, external_task_id, usage_reconciliation_status')
      .eq('model', 'wan3.0-r2v')
      .eq('status', 'completed')
      .in('usage_reconciliation_status', ['pending', 'missing-usage', 'retryable-error'])
      .not('external_task_id', 'is', null)
      .order('updated_at', { ascending: true })
      .limit(25)
    : { data: [] }

  let reconciled = 0
  for (const row of settlementRows ?? []) {
    try {
      const result = await pollWanJob(row.external_task_id as string)
      if (result.status === 'completed') {
        const outcome = await reconcileWan3Completion(
          client,
          row,
          result.inputVideoDuration,
          result.outputVideoDuration,
        )
        if (outcome === 'applied' || outcome === 'no-adjustment' || outcome === 'absorbed-overage') reconciled++
      }
    } catch (err) {
      console.error('[poll-dashscope] settlement recovery failed for', row.id, err instanceof Error ? err.message : err)
    }
  }

  // If any slots opened, drain pending queue
  if (completed > 0 || failed > 0) {
    drainPendingJobs(client).catch(err =>
      console.error('[poll-dashscope] Background drain failed:', err)
    )
  }

  console.log(`[poll-dashscope] Done: ${completed} completed, ${failed} failed, ${stillRunning} running, ${reconciled} reconciled`)

  return NextResponse.json({
    success: true,
    skipped_idle: false,
    polled: rows.length,
    completed,
    failed,
    stillRunning,
    reconciled,
    overdueAlerted,
  })
}

/** DashScope keeps a task id for 24 hours; a task still unsettled by then needs a person. */
const DASHSCOPE_TASK_OVERDUE_MS = 24 * 60 * 60 * 1000
const OVERDUE_ALERTED_KEY = 'dashscopeOverdueAlertedAt'

/**
 * ENG-1533 — a DashScope task that has not reached SUCCEEDED / FAILED / CANCELED within a day is
 * escalated once to ops and keeps its charge: nothing here fails or refunds it.
 */
async function alertOverdueDashScopeTasks(client: SupabaseClient): Promise<number> {
  const cutoff = new Date(Date.now() - DASHSCOPE_TASK_OVERDUE_MS).toISOString()
  const { data: overdueRows } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, model, external_task_id, credit_cost, options, processing_started_at, created_at')
    .eq('provider', 'dashscope')
    .eq('status', 'processing')
    .not('external_task_id', 'is', null)
    .is(`options->>${OVERDUE_ALERTED_KEY}`, null)
    .or(`processing_started_at.lt.${cutoff},and(processing_started_at.is.null,created_at.lt.${cutoff})`)
    .limit(25)

  let alerted = 0
  for (const row of overdueRows ?? []) {
    const result = await reportOpsAlert(client, {
      kind: 'dashscope_task_overdue',
      dedupeKey: row.id,
      message: `DashScope video ${row.id} (${row.model}) has had no final answer for over 24 hours. It is still charged (${row.credit_cost}¢). Check task ${row.external_task_id} and settle it by hand.`,
      context: {
        generationId: row.id,
        publisherId: row.publisher_id,
        taskId: row.external_task_id,
        creditCost: row.credit_cost,
        attemptStartedAt: row.processing_started_at ?? row.created_at,
      },
    })
    if (result.outcome === 'dropped') continue
    const options = row.options && typeof row.options === 'object' && !Array.isArray(row.options)
      ? row.options as Record<string, unknown>
      : {}
    await client
      .from('ai_video_generations')
      .update({ options: { ...options, [OVERDUE_ALERTED_KEY]: new Date().toISOString() } })
      .eq('id', row.id)
      .eq('status', 'processing')
    alerted++
  }
  return alerted
}
