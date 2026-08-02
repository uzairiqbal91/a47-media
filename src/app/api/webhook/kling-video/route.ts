/**
 * Webhook receiver for Kling video generation callbacks (ENG-205 U7).
 * Kling fires options.callback_url on every status change; this is the PRIMARY completion
 * path (R19) — the poll-kling cron is reconciliation for missed/late callbacks.
 *
 * Own receiver, not a second provider taught to the BytePlus one (KTD3): the two providers'
 * payloads share no field names, and the BytePlus receiver acks anything it does not
 * recognise — correct for its retry suppression, silently destructive for a second schema.
 * Kling additionally documents TWO callback shapes of its own; parseKlingCallback handles
 * both and an unrecognised body is answered 400, never silently acked (KTD4).
 *
 * Auth: secret token in the callback_url query param (?token=...), timing-safe compare.
 * Idempotency: CAS processing→downloading so only one handler (webhook or poll) claims.
 * Row lookup is scoped by provider='kling' AS WELL AS the task id — task ids are
 * provider-namespaced only by convention.
 */

import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { parseKlingCallback } from '@/lib/ai/kling-video-provider'
import { reconcileKlingCompletion, resolutionFromOptions } from '@/lib/ai/kling-reconcile'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

// DB writes + at most one CAS'd completion — no downloading/uploading here.
export const maxDuration = 30

export async function POST(req: NextRequest) {
  // 1. Auth — verify secret token in query param
  const token = req.nextUrl.searchParams.get('token')
  const expectedSecret = process.env.KLING_WEBHOOK_SECRET
  if (!expectedSecret || !token || !safeCompare(token, expectedSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 2. Parse callback body — both documented shapes; neither → loud 400, never a silent ack
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = parseKlingCallback(body)
  if (!parsed) {
    console.error('[kling-webhook] Unrecognised callback shape:', {
      bodyKeys: body && typeof body === 'object' ? Object.keys(body as object) : typeof body,
    })
    return NextResponse.json({ error: 'Unrecognised callback shape' }, { status: 400 })
  }

  const { taskId, state } = parsed
  console.log('[kling-webhook] Callback received:', {
    taskId,
    status: state.status,
    hasVideoUrl: !!state.videoUrl,
    failureClass: state.failureClass,
    billing: state.billing,
  })

  // 3. Non-terminal statuses — acknowledge immediately, no DB work needed
  if (state.status === 'pending' || state.status === 'processing') {
    return NextResponse.json({ received: true })
  }

  const serviceClient = await createServiceClient()

  // 4. Look up the row — provider-scoped, only rows still processing
  const { data: row } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, status, credit_cost, client_workspace_id, model, options')
    .eq('external_task_id', taskId)
    .eq('provider', 'kling')
    .eq('status', 'processing')
    .maybeSingle()

  if (!row) {
    // Row not found, already terminal, or claimed by the poll — ack to stop retries
    return NextResponse.json({ received: true, ignored: true })
  }

  // 5. Failed
  if (state.status === 'failed') {
    if (state.failureClass === 'retryable') {
      // Async over-limit (KTD2): the task was ACCEPTED at submit and then killed by the
      // package's concurrency ceiling — the work was never attempted. Re-queue with the
      // charge held: clear the task id so the drain's pending fetch (external_task_id IS
      // NULL) picks it up. Never a user-facing refusal, never a refund.
      const { data: requeued } = await serviceClient
        .from('ai_video_generations')
        .update({ status: 'pending', external_task_id: null })
        .eq('id', row.id)
        .eq('status', 'processing')
        .select('id')
        .maybeSingle()
      if (requeued) {
        console.warn('[kling-webhook] Transient failure, re-queued row:', row.id)
        // A provider slot just freed — try to drain immediately.
        drainPendingJobs(serviceClient).catch(err =>
          console.error('[kling-webhook] Background drain failed:', err)
        )
      }
      return NextResponse.json({ received: true })
    }

    const errMsg = state.failureClass === 'moderation'
      ? `Content blocked by Kling's content policy: ${(state.errorMessage ?? '').slice(0, 150)}`
      : (state.errorMessage ?? 'Generation failed')
    const { data: claimedFail } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: errMsg })
      .eq('id', row.id)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()
    // Unconditional on Kling's own billing (R13/KTD8): billing[] is logged above for margin
    // diagnostics but never gates the user's refund.
    await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, errMsg)
    // Mirror the BytePlus receiver: reflect agent single-scene failures into the workspace
    // feed, only when THIS handler won the CAS. No agent path routes to Kling today (R16),
    // so client_workspace_id is always null in practice — this is the same guard the
    // BytePlus receiver needed the day agent rows appeared, kept so that day is a no-op.
    if (claimedFail && row.client_workspace_id) {
      await syncGenerationFeedRow(serviceClient, {
        table: 'ai_video_generations',
        id: row.id as string,
        workspaceId: row.client_workspace_id as string,
        actorUserId: row.publisher_id as string,
      }).catch(err => console.warn('[kling-webhook] feed sync (failed) miss', row.id, err instanceof Error ? err.message : err))
    }
    // Slot freed — drain pending queue (fire-and-forget; cron is safety net)
    drainPendingJobs(serviceClient).catch(err =>
      console.error('[kling-webhook] Background drain failed:', err)
    )
    return NextResponse.json({ received: true })
  }

  // 6. Succeeded — CAS-claim, then complete with the provider URL (reupload is queued by
  // handleVideoCompletion and is mandatory here: Kling deletes results after 30 days, R14).
  if (state.status === 'succeeded' && state.videoUrl) {
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'downloading' })
      .eq('id', row.id)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()

    if (!claimed) {
      console.log('[kling-webhook] Row already claimed by another handler:', row.id)
      return NextResponse.json({ received: true, ignored: true })
    }

    const result = await handleVideoCompletion(serviceClient, row, state.videoUrl, 'webhook')

    if (result.success) {
      console.log('[kling-webhook] Video completed with provider URL:', { rowId: row.id, videoUrl: state.videoUrl.slice(0, 80) })
      // Reconcile the upfront charge down to the observed output (Motion Control bills by
      // output; no-op for t2v/i2v/omni where output matches request). Post-CAS, single winner.
      await reconcileKlingCompletion(serviceClient, row, row.model as string, resolutionFromOptions(row.options), state.durationSec)
      drainPendingJobs(serviceClient).catch(err =>
        console.error('[kling-webhook] Background drain failed:', err)
      )
    } else if (result.retryable) {
      console.error('[kling-webhook] Completion failed (retryable):', { rowId: row.id, reason: result.reason })
      // Status-predicated so this can only undo OUR OWN claim. Unqualified, it would resurrect
      // a row that moved on while the completion was in flight — a user DELETE, a cancel, or
      // the stale reaper — flipping a finalized row back to `processing` where it holds a
      // provider slot and never completes.
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'processing' })
        .eq('id', row.id)
        .eq('status', 'downloading')
    } else {
      console.error('[kling-webhook] Completion failed (non-retryable):', { rowId: row.id, reason: result.reason })
    }

    return NextResponse.json({ received: true })
  }

  // Succeeded without a video URL — parseable but incomplete; leave the row for the poll leg.
  console.warn('[kling-webhook] Succeeded callback without video URL:', { taskId })
  return NextResponse.json({ received: true })
}
