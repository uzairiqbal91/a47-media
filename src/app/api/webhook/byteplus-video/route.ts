/**
 * Webhook receiver for BytePlus video generation callbacks.
 * BytePlus sends status updates (queued → running → succeeded/failed) to this endpoint.
 *
 * Auth: secret token embedded in callback_url query param (?token=...)
 * On succeeded: downloads video from BytePlus CDN → uploads to storage → updates DB.
 * Idempotency: CAS transition processing→downloading so only one handler can claim.
 */

import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { downloadAndUploadVideo } from '@/lib/storage/upload-video'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

// Allow up to 120s for video download + reupload (same as [id]/route.ts)
export const maxDuration = 120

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

  // 3. Non-terminal statuses — acknowledge immediately, no DB work needed
  if (['submitted', 'queued', 'running'].includes(status)) {
    return NextResponse.json({ received: true })
  }

  const serviceClient = await createServiceClient()

  // 4. Look up DB row by external_task_id — only match rows still processing
  const { data: row } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, status, credit_cost')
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
    const errMsg = reason ? String(reason).slice(0, 200) : `Generation ${status}`
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: errMsg })
      .eq('id', row.id)
      .eq('status', 'processing')
    await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, errMsg)
    // Slot opened — drain pending queue (fire-and-forget; cron is safety net)
    drainPendingJobs(serviceClient).catch(err =>
      console.error('[byteplus-webhook] Background drain failed:', err)
    )
    return NextResponse.json({ received: true })
  }

  // 6. Handle succeeded — download video and upload to permanent storage
  if (status === 'succeeded' && videoUrl) {
    // SSRF check
    if (!isAllowedVideoUrl(videoUrl)) {
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Invalid video URL from provider' })
        .eq('id', row.id)
      await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'invalid video URL')
      return NextResponse.json({ received: true })
    }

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

    const webhookClaimedAt = Date.now()
    console.log('[byteplus-webhook] Claimed row, starting download:', { rowId: row.id, videoUrl: videoUrl.slice(0, 80) })

    try {
      // Download, validate, and upload to storage (shared with poll handler)
      const dlResult = await downloadAndUploadVideo({
        videoUrl,
        publisherId: row.publisher_id,
        rowId: row.id,
        serviceClient,
      })

      if (!dlResult.ok) {
        console.error('[byteplus-webhook] Download/upload failed:', { rowId: row.id, reason: dlResult.reason })
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: dlResult.reason })
          .eq('id', row.id)
        await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, dlResult.reason)
        return NextResponse.json({ received: true })
      }

      await serviceClient
        .from('ai_video_generations')
        .update({
          status: 'completed',
          storage_path: dlResult.storagePath,
          video_url: dlResult.videoUrl,
          storage_provider: dlResult.storageProvider,
          completed_at: new Date().toISOString(),
          completed_via: 'webhook',
        })
        .eq('id', row.id)

      console.log('[byteplus-webhook] Video completed:', { rowId: row.id, publicUrl: dlResult.videoUrl })
      console.log(`[baseline-timing] ${row.id}: webhook-to-completed=${Date.now() - webhookClaimedAt}ms, size=${dlResult.fileSizeBytes}bytes, via=webhook`)
      // Slot opened — drain pending queue (fire-and-forget; cron is safety net)
      drainPendingJobs(serviceClient).catch(err =>
        console.error('[byteplus-webhook] Background drain failed:', err)
      )
      return NextResponse.json({ received: true })
    } catch (err) {
      console.error('[byteplus-webhook] Unexpected error during download/upload:', {
        rowId: row.id,
        error: err instanceof Error ? err.message : err,
      })
      // Reset to processing so polling fallback can retry
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'processing' })
        .eq('id', row.id)
      return NextResponse.json({ received: true })
    }
  }

  // Unknown status or succeeded without video_url
  console.warn('[byteplus-webhook] Unexpected payload:', { taskId, status, hasVideoUrl: !!videoUrl })
  return NextResponse.json({ received: true })
}
