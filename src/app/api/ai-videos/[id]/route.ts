import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  pollSeedanceJob,
  isAllowedVideoUrl,
} from '@/lib/ai/ai-video-providers'
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { downloadAndUploadVideo, deleteVideoFromStorage, type StorageProvider } from '@/lib/storage/upload-video'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'

function isStorageProvider(v: unknown): v is StorageProvider {
  return v === 'supabase' || v === 'tos'
}

// Allow up to 120s for download+reupload of large video files (Vercel serverless default is 10s)
export const maxDuration = 120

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

  // Save account_index for internal use, strip from all client responses
  const rowAccountIndex: number | null = (row as Record<string, unknown>).account_index as number | null ?? null
  delete (row as Record<string, unknown>).account_index

  // Terminal statuses — return immediately, no external API call needed
  if (['completed', 'failed', 'cancelled'].includes(row.status)) {
    return NextResponse.json(row)
  }

  // If queued (pending + no task ID), include queue position
  if (row.status === 'pending' && !row.external_task_id) {
    const { count: position } = await serviceClient
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'pending')
      .is('external_task_id', null)
      .lte('created_at', row.created_at)

    return NextResponse.json({ ...row, queue_position: position ?? 0 })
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

      const apiKey = getKeyForAccount(rowAccountIndex)
      const result = await pollSeedanceJob(row.external_task_id, apiKey)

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

        const pollClaimedAt = Date.now()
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

        // Download, validate, and upload to storage (shared with webhook handler)
        const dlResult = await downloadAndUploadVideo({
          videoUrl: result.videoUrl,
          publisherId: row.publisher_id,
          rowId: row.id,
          serviceClient,
        })

        if (!dlResult.ok) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: dlResult.reason })
            .eq('id', row.id)
          await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, dlResult.reason)
          return NextResponse.json({ ...row, status: 'failed' })
        }

        const { data: completedRow } = await serviceClient
          .from('ai_video_generations')
          .update({
            status: 'completed',
            storage_path: dlResult.storagePath,
            video_url: dlResult.videoUrl,
            storage_provider: dlResult.storageProvider,
            completed_at: new Date().toISOString(),
            completed_via: 'poll',
          })
          .eq('id', row.id)
          .select()
          .single()

        console.log(`[baseline-timing] ${row.id}: poll-to-completed=${Date.now() - pollClaimedAt}ms, size=${dlResult.fileSizeBytes}bytes, via=poll`)
        // Slot opened — drain pending queue (fire-and-forget; cron is safety net)
        drainPendingJobs(serviceClient).catch(err =>
          console.error('[ai-videos] Background drain failed:', err)
        )
        return NextResponse.json(completedRow ?? { ...row, status: 'completed', video_url: dlResult.videoUrl })
      }

      if (result.status === 'failed') {
        const errMsg = result.errorMessage || 'Model generation failed'
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: errMsg })
          .eq('id', row.id)
        await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, errMsg)
        // Slot opened — drain pending queue (fire-and-forget; cron is safety net)
        drainPendingJobs(serviceClient).catch(err =>
          console.error('[ai-videos] Background drain failed:', err)
        )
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
    .select('id, publisher_id, status, storage_path, storage_provider, options, credit_cost')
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
    // Slot freed — drain pending queue so next job starts immediately
    drainPendingJobs(serviceClient).catch(err =>
      console.error('[ai-videos] Background drain after cancel failed:', err)
    )
    return NextResponse.json({ success: true })
  }

  // Delete video file from correct storage backend (non-fatal)
  if (row.storage_path) {
    try {
      const provider: StorageProvider = isStorageProvider(row.storage_provider)
        ? row.storage_provider : 'supabase'
      await deleteVideoFromStorage(row.storage_path, provider, serviceClient)
    } catch (err) {
      console.error('[ai-videos] Storage delete failed (non-fatal):', err instanceof Error ? err.message : err)
    }
  }

  // Clean up frame upload images if they exist in options (always on Supabase)
  if (row.options && typeof row.options === 'object') {
    const opts = row.options as Record<string, unknown>
    const framePaths: string[] = []
    for (const key of ['firstFrameUrl', 'lastFrameUrl', 'referenceImageUrl'] as const) {
      const url = opts[key]
      if (typeof url === 'string' && url.includes('/ai_videos/')) {
        const storagePath = url.split('/ai_videos/')[1]
        if (storagePath) framePaths.push(storagePath)
      }
    }
    if (framePaths.length > 0) {
      await serviceClient.storage.from('ai_videos').remove(framePaths)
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
