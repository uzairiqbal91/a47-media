import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { parseFalWebhook, verifyFalWebhook, type FalWebhookPayload } from '@/lib/ai/fal-kling-video-provider'
import { contentBlockedMessage } from '@/lib/ai/ai-video-models'
import { reconcileKlingCompletion, resolutionFromOptions } from '@/lib/ai/kling-reconcile'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'

export const maxDuration = 30

export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  let signatureValid = false
  try {
    signatureValid = await verifyFalWebhook(rawBody, req.headers)
  } catch (error) {
    console.error('[fal-kling-webhook] Signature verification unavailable:', error)
    return NextResponse.json({ error: 'Signature verification unavailable' }, { status: 503 })
  }
  if (!signatureValid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: FalWebhookPayload
  try {
    body = JSON.parse(rawBody) as FalWebhookPayload
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = parseFalWebhook(body)
  if (!parsed) return NextResponse.json({ error: 'Unrecognised callback shape' }, { status: 400 })

  const serviceClient = await createServiceClient()
  const { data: row } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, status, credit_cost, client_workspace_id, model, options')
    .eq('external_task_id', parsed.taskId)
    .eq('provider', 'fal')
    .eq('status', 'processing')
    .maybeSingle()

  if (!row || !row.options || typeof row.options !== 'object' || (row.options as Record<string, unknown>).transport !== 'fal') {
    return NextResponse.json({ received: true, ignored: true })
  }

  const state = parsed.state
  if (state.status === 'failed') {
    if (state.failureClass === 'retryable') {
      const { data: requeued } = await serviceClient
        .from('ai_video_generations')
        .update({ status: 'pending', external_task_id: null })
        .eq('id', row.id)
        .eq('status', 'processing')
        .select('id')
        .maybeSingle()
      if (requeued) {
        console.warn('[fal-kling-webhook] Transient failure, re-queued row:', row.id)
        drainPendingJobs(serviceClient).catch(error => console.error('[fal-kling-webhook] drain failed:', error))
      }
      return NextResponse.json({ received: true })
    }

    const errMsg = state.failureClass === 'moderation'
      ? contentBlockedMessage(row.model, state.errorMessage ?? '')
      : (state.errorMessage ?? 'Generation failed')
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: errMsg })
      .eq('id', row.id)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()
    if (claimed) {
      await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, errMsg)
      if (row.client_workspace_id) {
        await syncGenerationFeedRow(serviceClient, {
          table: 'ai_video_generations',
          id: row.id,
          workspaceId: row.client_workspace_id,
          actorUserId: row.publisher_id,
        }).catch(error => console.warn('[fal-kling-webhook] feed sync failed', row.id, error))
      }
      drainPendingJobs(serviceClient).catch(error => console.error('[fal-kling-webhook] drain failed:', error))
    }
    return NextResponse.json({ received: true })
  }

  if (state.status === 'succeeded' && state.videoUrl) {
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'downloading' })
      .eq('id', row.id)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()
    if (!claimed) return NextResponse.json({ received: true, ignored: true })

    const completion = await handleVideoCompletion(serviceClient, row, state.videoUrl, 'webhook')
    if (completion.success) {
      const storedOptions = row.options as Record<string, unknown>
      const observedSeconds = state.durationSec
        ?? (typeof storedOptions.motionObservedDurationSec === 'number' ? storedOptions.motionObservedDurationSec : undefined)
      await reconcileKlingCompletion(serviceClient, row, row.model, resolutionFromOptions(row.options), observedSeconds)
      drainPendingJobs(serviceClient).catch(error => console.error('[fal-kling-webhook] drain failed:', error))
    } else if (completion.retryable) {
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'processing' })
        .eq('id', row.id)
        .eq('status', 'downloading')
    }
    return NextResponse.json({ received: true })
  }

  return NextResponse.json({ received: true })
}
