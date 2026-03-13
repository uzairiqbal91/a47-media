import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  pollSeedanceJob,
  isAllowedVideoUrl,
} from '@/lib/ai/ai-video-providers'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

// Allow up to 120s for download+reupload of large video files (Vercel serverless default is 10s)
export const maxDuration = 120

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const BUCKET = 'ai_videos'

// GET /api/ai-videos/[id] — poll status; triggers download+reupload on completion
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()

  const { data: row, error } = await serviceClient
    .from('ai_video_generations')
    .select('*')
    .eq('id', id)
    .eq('publisher_id', user.id)  // ownership check
    .maybeSingle()            // returns null instead of throwing PGRST116

  if (error || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Terminal statuses — return immediately, no external API call needed
  if (['completed', 'failed', 'cancelled'].includes(row.status)) {
    return NextResponse.json(row)
  }

  // If webhook is currently downloading, don't interfere — return current state
  if (row.status === 'downloading') {
    return NextResponse.json(row)
  }

  // If processing, poll the external API for status updates
  // Debounce: skip if last poll was <10s ago (prevents multi-tab API amplification)
  const lastUpdated = new Date(row.updated_at).getTime()
  const secondsSinceUpdate = (Date.now() - lastUpdated) / 1000

  if (row.status === 'processing' && row.external_task_id && secondsSinceUpdate < 10) {
    return NextResponse.json(row)
  }

  if (row.status === 'processing' && row.external_task_id) {
    // Touch updated_at to debounce concurrent polls
    await serviceClient
      .from('ai_video_generations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'processing')
    try {
      // Legacy wan-2-6-t2v rows: migration should have cleaned them up,
      // but return failed immediately if any somehow reach polling.
      if (row.model !== 'seedance-1-5') {
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: 'Model no longer supported' })
          .eq('id', row.id)
        await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'model no longer supported')
        return NextResponse.json({ ...row, status: 'failed' })
      }

      const result = await pollSeedanceJob(row.external_task_id)

      if (result.status === 'succeeded' && result.videoUrl) {
        // SSRF check: validate hostname before fetching from external URL
        if (!isAllowedVideoUrl(result.videoUrl)) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Invalid video URL from provider' })
            .eq('id', row.id)
          await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'invalid video URL')
          return NextResponse.json({ ...row, status: 'failed' })
        }

        // Idempotency guard: CAS transition processing → downloading.
        // If webhook already set status to 'downloading', this returns null and we bail.
        const { data: claimed } = await serviceClient
          .from('ai_video_generations')
          .update({ status: 'downloading' })
          .eq('id', row.id)
          .eq('status', 'processing')
          .select('id')
          .maybeSingle()

        if (!claimed) {
          // Another request (webhook or concurrent poll) is handling completion
          return NextResponse.json(row)
        }

        // Download from external provider
        // arrayBuffer() loads the full file into memory (~8-22 MB for 5s 720p)
        const videoResponse = await fetch(result.videoUrl, {
          signal: AbortSignal.timeout(120_000),
        })

        if (!videoResponse.ok) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Failed to download video from provider' })
            .eq('id', row.id)
          await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'download failed')
          return NextResponse.json({ ...row, status: 'failed' })
        }

        // Validate content-type before uploading
        const contentType = videoResponse.headers.get('content-type') ?? ''
        if (!contentType.startsWith('video/')) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Provider returned non-video content' })
            .eq('id', row.id)
          await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'non-video content')
          return NextResponse.json({ ...row, status: 'failed' })
        }

        // Size guard: reject videos over 100MB to prevent OOM on serverless
        const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
        if (contentLength > 100 * 1024 * 1024) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Video file too large (>100MB)' })
            .eq('id', row.id)
          await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'video too large')
          return NextResponse.json({ ...row, status: 'failed' })
        }

        const videoBuffer = await videoResponse.arrayBuffer()

        // Fallback size guard: Content-Length may be absent with chunked transfer encoding
        if (videoBuffer.byteLength > 100 * 1024 * 1024) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Video file too large (>100MB)' })
            .eq('id', row.id)
          await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'video too large')
          return NextResponse.json({ ...row, status: 'failed' })
        }

        const storagePath = `${user.id}/${row.id}.mp4`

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
          await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'storage upload failed')
          return NextResponse.json({ ...row, status: 'failed' })
        }

        const videoUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${storagePath}`

        const { data: completedRow } = await serviceClient
          .from('ai_video_generations')
          .update({
            status: 'completed',
            storage_path: storagePath,
            video_url: videoUrl,
            completed_at: new Date().toISOString(),
          })
          .eq('id', row.id)
          .select()
          .single()

        return NextResponse.json(completedRow ?? { ...row, status: 'completed', video_url: videoUrl })
      }

      if (result.status === 'failed') {
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: 'Model generation failed' })
          .eq('id', row.id)
        await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'model generation failed')
        return NextResponse.json({ ...row, status: 'failed' })
      }

      // Still pending or processing — return current DB state
      return NextResponse.json(row)
    } catch (err) {
      // Transient network error — reset to processing so next poll can retry.
      console.error('[ai-videos] Poll error for job', row.id, err instanceof Error ? err.message : err)
      // If we claimed the row (set to 'downloading'), reset it so it can be retried
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'processing' })
        .eq('id', row.id)
        .eq('status', 'downloading')
      return NextResponse.json(row)
    }
  }

  return NextResponse.json(row)
}

// DELETE /api/ai-videos/[id]
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()

  // Fetch row with double ownership guard (serviceClient + .eq publisher_id)
  const { data: row, error } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, status, storage_path, options, credit_cost')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  if (error || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // In-progress: soft-cancel to prevent orphaned completion handler + refund credits
  if (['pending', 'processing', 'downloading'].includes(row.status)) {
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'cancelled' })
      .eq('id', row.id)
    await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'cancelled by user')
    return NextResponse.json({ success: true })
  }

  // Delete storage file if exists (use storage_path column, not URL parsing)
  if (row.storage_path) {
    await serviceClient.storage.from(BUCKET).remove([row.storage_path])
    // Non-fatal: proceed with DB delete regardless of storage result
  }

  // Clean up frame upload images if they exist in options
  if (row.options && typeof row.options === 'object') {
    const opts = row.options as Record<string, unknown>
    const framePaths: string[] = []
    for (const key of ['firstFrameUrl', 'lastFrameUrl'] as const) {
      const url = opts[key]
      if (typeof url === 'string' && url.includes('/ai_videos/')) {
        const storagePath = url.split('/ai_videos/')[1]
        if (storagePath) framePaths.push(storagePath)
      }
    }
    if (framePaths.length > 0) {
      await serviceClient.storage.from(BUCKET).remove(framePaths)
    }
  }

  // Delete DB row (second ownership guard in .eq)
  await serviceClient
    .from('ai_video_generations')
    .delete()
    .eq('id', row.id)
    .eq('publisher_id', user.id)

  return NextResponse.json({ success: true })
}
