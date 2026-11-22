/**
 * Webhook receiver for BytePlus video generation callbacks.
 * BytePlus sends status updates (queued → running → succeeded/failed) to this endpoint.
 *
 * Auth: secret token embedded in callback_url query param (?token=...)
 * On succeeded: marks completed with CDN URL immediately → background cron reuploads to storage.
 * Idempotency: CAS transition processing→downloading so only one handler can claim.
 */

import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { noteAdAutomationVideoFailed } from '@/lib/automation/ad-video-failed'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { onFailedTask, requeueSeedanceRefusal } from '@/lib/ai/reconcile-generation-failure'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { byteplusFailureMessage, parseSeedanceDurationSec, pollSeedanceJob } from '@/lib/ai/ai-video-providers'
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'
import { reconcileSeedanceCompletion } from '@/lib/ai/seedance-reconcile'
import { isSeedance25Model, parseSeedance25TotalTokens } from '@/lib/ai/seedance-2-5-pricing'
import { reconcileSeedance25Completion } from '@/lib/ai/seedance-2-5-reconcile'
import { adoptCallbackTask } from '@/lib/ai/settle-indeterminate-submits'

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

// No longer downloading/uploading — just DB writes. Keep 30s for safety.
export const maxDuration = 30

export async function POST(req: NextRequest) {
  // 1. Auth — verify secret token in query param
  const token = req.nextUrl.searchParams.get('token')
  const expectedSecret = process.env.BYTEPLUS_WEBHOOK_SECRET
  if (!expectedSecret || !token || !safeCompare(token, expectedSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 2. Parse callback body
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const taskId = typeof body.id === 'string' ? body.id : undefined
  const status = typeof body.status === 'string' ? body.status : undefined
  const content = body.content && typeof body.content === 'object' ? body.content as Record<string, unknown> : undefined
  const videoUrl = typeof content?.video_url === 'string' ? content.video_url : undefined

  console.log('[byteplus-webhook] Callback received:', {
    taskId,
    status,
    hasVideoUrl: !!videoUrl,
    bodyKeys: Object.keys(body),
  })

  if (!taskId || !status) {
    return NextResponse.json({ error: 'Missing id or status' }, { status: 400 })
  }

  // 3. A submit that got no answer (ENG-1335): the callback address names our row, so claim the
  // task id now, on whichever callback arrives first. Only a flagged row without a task id is touched.
  const rowParam = req.nextUrl.searchParams.get('row')
  let serviceClient: Awaited<ReturnType<typeof createServiceClient>> | null = null
  if (rowParam && /^[0-9a-f-]{36}$/i.test(rowParam)) {
    serviceClient = await createServiceClient()
    const adopted = await adoptCallbackTask(serviceClient, rowParam, {
      id: taskId,
      model: typeof body.model === 'string' ? body.model : undefined,
      safetyIdentifier: typeof body.safety_identifier === 'string' ? body.safety_identifier : undefined,
    })
    if (adopted) console.log('[byteplus-webhook] Adopted task for a submit that got no answer:', { rowId: rowParam, taskId })
  }

  // Non-terminal statuses — acknowledge, no further DB work needed
  if (['submitted', 'queued', 'running'].includes(status)) {
    return NextResponse.json({ received: true })
  }

  serviceClient ??= await createServiceClient()

  // 4. Look up DB row by external_task_id — only match rows still processing
  const { data: row } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, status, credit_cost, client_workspace_id, model, options, account_index, billing_input_tier, billing_policy_version, seedance_draft_role')
    .eq('external_task_id', taskId)
    .eq('status', 'processing')
    .maybeSingle()

  if (!row) {
    // Row not found, already completed/cancelled, or doesn't exist — ack to stop retries
    return NextResponse.json({ received: true, ignored: true })
  }

  // 5. Handle failed / expired
  if (status === 'failed' || status === 'expired') {
    // Extract error detail from BytePlus callback body
    const errBody = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : null
    const reason = errBody?.message || errBody?.code || body.message || body.reason
    const errMsg = reason ? byteplusFailureMessage(reason) : `Generation ${status}`
    // Read as an edit (ENG-1331), or its music refused as copyright (ENG-2247): resend once, charge kept.
    // The row was found by this task id; the guards below apply to this task only (ENG-2247).
    const failedRow = { ...row, external_task_id: taskId }
    if (await requeueSeedanceRefusal(serviceClient, failedRow, errMsg)) {
      drainPendingJobs(serviceClient).catch(err =>
        console.error('[byteplus-webhook] Background drain failed:', err)
      )
      return NextResponse.json({ received: true, requeued: true })
    }
    const { data: claimedFail } = await onFailedTask(serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: errMsg })
      .eq('id', row.id)
      .eq('status', 'processing'), failedRow)
      .select('id')
      .maybeSingle()
    if (claimedFail) {
      await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, errMsg)
      await noteAdAutomationVideoFailed(serviceClient, { generationId: row.id, errorMessage: errMsg })
    }
    // Reflect the failure into the workspace feed (agent single-scene generations only), but ONLY
    // when THIS handler won the processing→failed CAS — a concurrent poll racer that lost must not
    // also backfill-create the (index-less) feed row. Else the clip sits 'processing'.
    if (claimedFail && row.client_workspace_id) {
      await syncGenerationFeedRow(serviceClient, {
        table: 'ai_video_generations',
        id: row.id as string,
        workspaceId: row.client_workspace_id as string,
        actorUserId: row.publisher_id as string,
      }).catch(err => console.warn('[byteplus-webhook] feed sync (failed) miss', row.id, err instanceof Error ? err.message : err))
    }
    // Slot opened — drain pending queue (fire-and-forget; cron is safety net)
    drainPendingJobs(serviceClient).catch(err =>
      console.error('[byteplus-webhook] Background drain failed:', err)
    )
    return NextResponse.json({ received: true })
  }

  // 6. Handle succeeded — mark completed with CDN URL immediately, reupload later via cron
  if (status === 'succeeded' && videoUrl) {
    // Idempotency guard — CAS transition processing → downloading.
    // Only one handler (webhook or poll) can claim the row; the loser's
    // WHERE clause won't match and .maybeSingle() returns null.
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'downloading' })
      .eq('id', row.id)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()

    if (!claimed) {
      console.log('[byteplus-webhook] Row already claimed by another handler:', row.id)
      return NextResponse.json({ received: true, ignored: true })
    }

    const result = await handleVideoCompletion(serviceClient, row, videoUrl, 'webhook', parseSeedanceDurationSec(body))

    if (result.success) {
      if (isSeedance25Model(row.model)) {
        let totalTokens = parseSeedance25TotalTokens(body)
        if (totalTokens === undefined) {
          try {
            const polled = await pollSeedanceJob(taskId, getKeyForAccount((row.account_index as number | null) ?? null))
            totalTokens = polled.totalTokens
          } catch (error) {
            console.warn('[byteplus-webhook] usage lookup failed for row', row.id, error instanceof Error ? error.message : error)
          }
        }
        await reconcileSeedance25Completion(serviceClient, row, totalTokens)
      } else {
        const webhookUsage = body.usage && typeof body.usage === 'object'
          ? (body.usage as Record<string, unknown>).completion_tokens
          : undefined
        let completionTokens = typeof webhookUsage === 'number' ? webhookUsage : undefined
        if (completionTokens === undefined) {
          try {
            const polled = await pollSeedanceJob(taskId, getKeyForAccount((row.account_index as number | null) ?? null))
            completionTokens = polled.completionTokens
          } catch (error) {
            console.warn('[byteplus-webhook] usage lookup failed for row', row.id, error instanceof Error ? error.message : error)
          }
        }
        await reconcileSeedanceCompletion(serviceClient, row, completionTokens)
      }
      console.log('[byteplus-webhook] Video completed with CDN URL:', { rowId: row.id, videoUrl: videoUrl.slice(0, 80) })
      // Slot opened — drain pending queue (fire-and-forget; cron is safety net)
      drainPendingJobs(serviceClient).catch(err =>
        console.error('[byteplus-webhook] Background drain failed:', err)
      )
    } else if (result.retryable) {
      // Reset to processing so polling fallback can retry
      console.error('[byteplus-webhook] Completion failed (retryable):', { rowId: row.id, reason: result.reason })
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'processing' })
        .eq('id', row.id)
        .eq('status', 'downloading')
    } else {
      console.error('[byteplus-webhook] Completion failed (non-retryable):', { rowId: row.id, reason: result.reason })
    }

    return NextResponse.json({ received: true })
  }

  // Unknown status or succeeded without video_url
  console.warn('[byteplus-webhook] Unexpected payload:', { taskId, status, hasVideoUrl: !!videoUrl })
  return NextResponse.json({ received: true })
}
