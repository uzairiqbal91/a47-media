/**
 * Kling completion-poll cron — reconciliation leg, mirroring poll-byteplus (ENG-205 U7).
 * Triggered by Vercel Cron every 60s (vercel.json).
 *
 * The webhook is the PRIMARY completion path (R19); this exists for missed or late callbacks
 * (never registered, dropped in transit, or a local submission whose callback targets
 * localhost). Both legs converge on the same processing→downloading CAS, so a race is
 * harmless — exactly one claims the row.
 *
 * Kling-specific: GET /tasks supports comma-separated batch queries, so the whole page polls
 * in ONE request; and a `failed` task whose message is the async over-limit signal re-queues
 * with the charge held (KTD2) instead of failing the row.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { pollKlingJobs, type KlingTaskState } from '@/lib/ai/kling-video-provider'
import { contentBlockedMessage } from '@/lib/ai/ai-video-models'
import { falKlingEndpointFromStored, getKlingTransport, pollFalKlingJob } from '@/lib/ai/fal-kling-video-provider'
import { reconcileKlingCompletion, resolutionFromOptions } from '@/lib/ai/kling-reconcile'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { hasProviderProcessingPolls } from '@/lib/ai/video-generation-idle'

export const maxDuration = 120

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()

  if (!(await hasProviderProcessingPolls(client, ['kling', 'fal']))) {
    console.log('[poll-kling] skipped_idle')
    return NextResponse.json({
      success: true,
      skipped_idle: true,
      polled: 0,
      completed: 0,
      failed: 0,
      requeued: 0,
      pending: 0,
    })
  }

  // processing Kling jobs with a task id, idle ≥30s (give the webhook first crack;
  // the CAS below makes a webhook/poll race harmless either way)
  const cutoff = new Date(Date.now() - 30_000).toISOString()
  const { data: rows } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, model, provider, status, external_task_id, credit_cost, client_workspace_id, options')
    .in('provider', ['kling', 'fal'])
    .eq('status', 'processing')
    .not('external_task_id', 'is', null)
    .lt('updated_at', cutoff)
    .order('updated_at', { ascending: true })
    .limit(25)

  let completed = 0, failed = 0, requeued = 0, pending = 0

  if (rows && rows.length > 0) {
    let states = new Map<string, KlingTaskState>()
    try {
      const directRows = rows.filter(row => row.provider === 'kling'
        && getKlingTransport((row.options ?? {}) as Record<string, unknown>) === 'direct')
      if (directRows.length > 0) {
        states = await pollKlingJobs(directRows.map(r => r.external_task_id as string))
      }
      const falRows = rows.filter(row => row.provider === 'fal'
        || getKlingTransport((row.options ?? {}) as Record<string, unknown>) === 'fal')
      const falStates = await Promise.allSettled(falRows.map(async row => {
        const options = (row.options ?? {}) as Record<string, unknown>
        const state = await pollFalKlingJob(falKlingEndpointFromStored(options), row.external_task_id as string)
        return [row.external_task_id as string, state] as const
      }))
      for (const result of falStates) {
        if (result.status === 'fulfilled') {
          const [taskId, state] = result.value
          states.set(taskId, state)
        } else {
          console.error('[poll-kling] isolated FAL poll failed:', result.reason)
        }
      }
    } catch (err) {
      console.error('[poll-kling] provider poll failed:', err instanceof Error ? err.message : err)
      return NextResponse.json({ success: false, polled: rows.length, error: 'poll failed' }, { status: 502 })
    }

    for (const row of rows) {
      const state = states.get(row.external_task_id as string)
      if (!state || state.status === 'pending' || state.status === 'processing') {
        pending++
        continue
      }

      try {
        if (state.status === 'succeeded' && state.videoUrl) {
          // CAS processing → downloading (loses to a concurrent webhook → bail)
          const { data: claimed } = await client
            .from('ai_video_generations').update({ status: 'downloading' })
            .eq('id', row.id).eq('status', 'processing').select('id').maybeSingle()
          if (!claimed) { pending++; continue }
          const completion = await handleVideoCompletion(client, row, state.videoUrl, 'poll')
          if (completion.success) {
            // Reconcile the upfront charge to the observed output (Motion Control bills by
            // output; no-op elsewhere). Post-CAS AND post-success — this leg won the claim
            // and the row is genuinely completed.
            //
            // The success gate is load-bearing for MONEY, not just for row status:
            // `refund_credits` is ONE-SHOT per row (it CASes `credits_refunded` false→true and
            // returns -1 forever after). Reconciling a row whose completion failed would spend
            // that single refund on the duration delta, and the later failure/stale refund of
            // the remaining `credit_cost` would silently no-op — the user eats the difference.
            const storedOptions = (row.options ?? {}) as Record<string, unknown>
            const observedSeconds = state.durationSec
              ?? (typeof storedOptions.motionObservedDurationSec === 'number' ? storedOptions.motionObservedDurationSec : undefined)
            await reconcileKlingCompletion(client, row, row.model as string, resolutionFromOptions(row.options), observedSeconds)
            completed++
          } else if (completion.retryable) {
            // Hand the row back so the next cycle (or the webhook) can retry it. Guarded by
            // the same status predicate as the claim so we can only undo OUR OWN claim.
            await client
              .from('ai_video_generations')
              .update({ status: 'processing' })
              .eq('id', row.id).eq('status', 'downloading')
            pending++
          } else {
            // Non-retryable: handleVideoCompletion has already finalized the row internally.
            console.error('[poll-kling] Completion failed (non-retryable):', row.id)
            failed++
          }
        } else if (state.status === 'failed') {
          if (state.failureClass === 'retryable') {
            // Async over-limit: re-queue with the charge held; clear the task id so the
            // drain's pending fetch picks the row up (KTD2, never a refund).
            const { data: reclaimed } = await client
              .from('ai_video_generations')
              .update({ status: 'pending', external_task_id: null })
              .eq('id', row.id).eq('status', 'processing')
              .select('id').maybeSingle()
            if (reclaimed) requeued++
            else pending++
            continue
          }

          const errMsg = state.failureClass === 'moderation'
            ? contentBlockedMessage(row.model as string, state.errorMessage ?? '')
            : (state.errorMessage ?? 'Generation failed')
          const { data: claimedFail } = await client.from('ai_video_generations')
            .update({ status: 'failed', error_message: errMsg })
            .eq('id', row.id).eq('status', 'processing')
            .select('id').maybeSingle()
          if (claimedFail) {
            await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, errMsg)
            if (row.client_workspace_id) {
              await syncGenerationFeedRow(client, {
                table: 'ai_video_generations',
                id: row.id as string,
                workspaceId: row.client_workspace_id as string,
                actorUserId: row.publisher_id as string,
              }).catch((e) => console.warn('[poll-kling] feed sync (failed) miss', row.id, e instanceof Error ? e.message : e))
            }
            failed++
          } else {
            pending++
          }
        }
      } catch (err) {
        console.error('[poll-kling] reconcile error for', row.id, err instanceof Error ? err.message : err)
        pending++
      }
    }
  }

  if (completed > 0 || failed > 0 || requeued > 0) {
    drainPendingJobs(client).catch(e => console.error('[poll-kling] drain failed:', e))
  }
  console.log('[poll-kling] done:', { polled: rows?.length ?? 0, completed, failed, requeued, pending })
  return NextResponse.json({
    success: true,
    skipped_idle: false,
    polled: rows?.length ?? 0,
    completed,
    failed,
    requeued,
    pending,
  })
}
