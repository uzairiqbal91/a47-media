/**
 * BytePlus (Seedance) completion-poll cron — safety net mirroring poll-dashscope.
 * Triggered by Vercel Cron every 60s (vercel.json).
 *
 * BytePlus completion is webhook-driven, but the webhook can be missed (or never
 * registered — e.g. a job submitted without a callback_url, or a local submission
 * whose callback targets localhost). Without a poll, such jobs sit `processing`
 * forever. This polls each processing BytePlus job and reconciles it.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { pollSeedanceJob } from '@/lib/ai/ai-video-providers'
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'
import { noteAdAutomationVideoFailed } from '@/lib/automation/ad-video-failed'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { onFailedTask, requeueSeedanceRefusal } from '@/lib/ai/reconcile-generation-failure'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { reconcileSeedanceCompletion } from '@/lib/ai/seedance-reconcile'
import { reconcileSeedance25Completion } from '@/lib/ai/seedance-2-5-reconcile'
import { isSeedance25Model } from '@/lib/ai/seedance-2-5-pricing'
import { hasProviderProcessingPolls, hasUsageSettlementWork } from '@/lib/ai/video-generation-idle'

export const maxDuration = 120

/** Undo our own processing → downloading claim. A row that completed meanwhile is left alone. */
async function revertDownloadClaim(client: SupabaseClient, id: string): Promise<void> {
  await client
    .from('ai_video_generations')
    .update({ status: 'processing' })
    .eq('id', id)
    .eq('status', 'downloading')
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()

  const hasProcessing = await hasProviderProcessingPolls(client, ['byteplus'])
  // ENG-2134: Seedance 2.5 Flash settles on the same token reconcile as 2.5.
  const hasSettlement = await hasUsageSettlementWork(client, 'seedance-2-5')
    || await hasUsageSettlementWork(client, 'seedance-2-5-flash')
  if (!hasProcessing && !hasSettlement) {
    console.log('[poll-byteplus] skipped_idle')
    return NextResponse.json({
      success: true,
      skipped_idle: true,
      polled: 0,
      completed: 0,
      failed: 0,
      pending: 0,
      reconciled: 0,
    })
  }

  // processing BytePlus jobs with a task id, idle ≥30s (give the webhook first
  // crack; the CAS below makes a webhook/poll race harmless either way)
  const cutoff = new Date(Date.now() - 30_000).toISOString()
  const { data: rows } = hasProcessing
    ? await client
      .from('ai_video_generations')
      .select('id, publisher_id, model, provider, status, external_task_id, account_index, credit_cost, client_workspace_id, options, billing_input_tier, billing_policy_version, seedance_draft_role')
      .eq('provider', 'byteplus')
      .eq('status', 'processing')
      .not('external_task_id', 'is', null)
      .lt('updated_at', cutoff)
      .order('updated_at', { ascending: true })
      .limit(25)
    : { data: [] }

  let completed = 0, failed = 0, pending = 0, requeued = 0
  for (const row of rows ?? []) {
    let claimedDownload = false
    try {
      const apiKey = getKeyForAccount((row.account_index as number | null) ?? null)
      const result = await pollSeedanceJob(row.external_task_id as string, apiKey)

      if (result.status === 'succeeded' && result.videoUrl) {
        // CAS processing → downloading (loses to a concurrent webhook/poll → bail)
        const { data: claimed } = await client
          .from('ai_video_generations').update({ status: 'downloading' })
          .eq('id', row.id).eq('status', 'processing').select('id').maybeSingle()
        if (!claimed) { pending++; continue }
        claimedDownload = true
        const completion = await handleVideoCompletion(client, row, result.videoUrl, 'poll', result.durationSec)
        if (completion.success) {
          if (isSeedance25Model(row.model)) await reconcileSeedance25Completion(client, row, result.totalTokens)
          else await reconcileSeedanceCompletion(client, row, result.completionTokens)
          completed++
        } else if (completion.retryable) {
          // ENG-1781: hand the row back so the next tick retries it, as poll-kling does.
          await revertDownloadClaim(client, row.id as string)
          pending++
        } else {
          failed++ // handleVideoCompletion already finalized the row
        }
      } else if (result.status === 'failed') {
        const errMsg = result.errorMessage || 'Generation failed'
        // Read as an edit (ENG-1331), or its music refused as copyright (ENG-2247): resend once, charge kept.
        if (await requeueSeedanceRefusal(client, row, errMsg)) { requeued++; continue }
        // Only while the row is still on the task that failed: a resend may already be running (ENG-2247).
        const { data: claimedFail } = await onFailedTask(client.from('ai_video_generations')
          .update({ status: 'failed', error_message: errMsg })
          .eq('id', row.id).eq('status', 'processing'), row)
          .select('id').maybeSingle()
        if (claimedFail) {
          await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, errMsg)
          await noteAdAutomationVideoFailed(client, { generationId: row.id as string, errorMessage: errMsg })
        }
        // Reflect the failure into the workspace feed (agent single-scene generations only), but ONLY
        // when THIS handler won the processing→failed CAS — a concurrent webhook racer that lost the
        // CAS must not also backfill-create the (index-less) feed row. Else the clip sits 'processing'.
        if (claimedFail && row.client_workspace_id) {
          await syncGenerationFeedRow(client, {
            table: 'ai_video_generations',
            id: row.id as string,
            workspaceId: row.client_workspace_id as string,
            actorUserId: row.publisher_id as string,
          }).catch((e) => console.warn('[poll-byteplus] feed sync (failed) miss', row.id, e instanceof Error ? e.message : e))
        }
        failed++
      } else {
        pending++ // still running / unknown — leave it
      }
    } catch (err) {
      console.error('[poll-byteplus] poll error for', row.id, err instanceof Error ? err.message : err)
      if (claimedDownload) {
        // The queue cron's stuck-downloading sweep is the backstop if this hand-back fails too.
        await revertDownloadClaim(client, row.id as string)
          .catch(e => console.error('[poll-byteplus] could not hand back', row.id, e instanceof Error ? e.message : e))
      }
      pending++
    }
  }

  // A process can stop after media completion but before usage settlement. Completed 2.5 rows
  // remain recoverable by task id until they reach a terminal reconciliation status.
  const { data: settlementRows } = hasSettlement
    ? await client
      .from('ai_video_generations')
      .select('id, publisher_id, model, external_task_id, account_index, credit_cost, billing_input_tier, billing_policy_version')
      .in('model', ['seedance-2-5', 'seedance-2-5-flash'])
      .eq('provider', 'byteplus')
      .eq('status', 'completed')
      .in('usage_reconciliation_status', ['pending', 'missing-usage', 'retryable-error'])
      .not('external_task_id', 'is', null)
      .order('updated_at', { ascending: true })
      .limit(25)
    : { data: [] }

  let reconciled = 0
  for (const row of settlementRows ?? []) {
    try {
      const apiKey = getKeyForAccount((row.account_index as number | null) ?? null)
      const result = await pollSeedanceJob(row.external_task_id as string, apiKey)
      if (result.status === 'succeeded') {
        const outcome = await reconcileSeedance25Completion(client, row, result.totalTokens)
        if (outcome === 'applied' || outcome === 'no-adjustment' || outcome === 'absorbed-overage') reconciled++
      }
    } catch (err) {
      console.error('[poll-byteplus] settlement recovery failed for', row.id, err instanceof Error ? err.message : err)
    }
  }

  if (completed > 0 || failed > 0 || requeued > 0) {
    drainPendingJobs(client).catch(e => console.error('[poll-byteplus] drain failed:', e))
  }
  console.log('[poll-byteplus] done:', { polled: rows?.length ?? 0, completed, failed, pending, requeued, reconciled })
  return NextResponse.json({
    success: true,
    skipped_idle: false,
    polled: rows?.length ?? 0,
    completed,
    failed,
    pending,
    reconciled,
  })
}
