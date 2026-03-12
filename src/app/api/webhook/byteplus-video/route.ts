/**
 * Webhook receiver for BytePlus video generation callbacks.
 * BytePlus sends status updates (queued → running → succeeded/failed) to this endpoint.
 *
 * Auth: secret token embedded in callback_url query param (?token=...)
 * On succeeded: downloads video from BytePlus CDN → uploads to Supabase storage → updates DB.
 * Idempotency: check-and-set guard prevents duplicate processing if webhook + poll race.
 *
 * NOTE: download+reupload logic mirrors src/app/api/ai-videos/[id]/route.ts lines 69-150.
 * Keep in sync if that logic changes.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

// Allow up to 120s for video download + reupload (same as [id]/route.ts)
export const maxDuration = 120

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const BUCKET = 'ai_videos'

export async function POST(req: NextRequest) {
  // 1. Auth — verify secret token in query param
  const token = req.nextUrl.searchParams.get('token')
  const expectedSecret = process.env.BYTEPLUS_WEBHOOK_SECRET
  if (!expectedSecret || token !== expectedSecret) {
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
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: `Generation ${status}` })
      .eq('id', row.id)
      .eq('status', 'processing')
    await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, `generation ${status}`)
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

    // Idempotency guard — CAS transition processing → completing.
    // Only one handler (webhook or poll) can claim the row; the loser's
    // WHERE clause won't match and .maybeSingle() returns null.
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'completing' })
      .eq('id', row.id)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()

    if (!claimed) {
      // Another request already handling completion
      return NextResponse.json({ received: true, ignored: true })
    }

    // Download from BytePlus CDN
    const videoResponse = await fetch(videoUrl, {
      signal: AbortSignal.timeout(120_000),
    })

    if (!videoResponse.ok) {
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Failed to download video from provider' })
        .eq('id', row.id)
      await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'download failed')
      return NextResponse.json({ received: true })
    }

    // Validate content-type
    const contentType = videoResponse.headers.get('content-type') ?? ''
    if (!contentType.startsWith('video/')) {
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Provider returned non-video content' })
        .eq('id', row.id)
      await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'non-video content')
      return NextResponse.json({ received: true })
    }

    // Size guard: reject videos over 100MB to prevent OOM on serverless
    const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
    if (contentLength > 100 * 1024 * 1024) {
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Video file too large (>100MB)' })
        .eq('id', row.id)
      await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'video too large')
      return NextResponse.json({ received: true })
    }

    const videoBuffer = await videoResponse.arrayBuffer()
    const storagePath = `${row.publisher_id}/${row.id}.mp4`

    // Upload to Supabase storage
    const { error: uploadError } = await serviceClient.storage
      .from(BUCKET)
      .upload(storagePath, videoBuffer, {
        contentType: 'video/mp4',
        upsert: false,
      })

    if (uploadError) {
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Storage upload failed' })
        .eq('id', row.id)
      await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'storage upload failed')
      return NextResponse.json({ received: true })
    }

    const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${storagePath}`

    await serviceClient
      .from('ai_video_generations')
      .update({
        status: 'completed',
        storage_path: storagePath,
        video_url: publicUrl,
        completed_at: new Date().toISOString(),
      })
      .eq('id', row.id)

    return NextResponse.json({ received: true })
  }

  // Unknown status or succeeded without video_url
  console.warn('[byteplus-webhook] Unexpected payload:', { taskId, status, hasVideoUrl: !!videoUrl })
  return NextResponse.json({ received: true })
}
