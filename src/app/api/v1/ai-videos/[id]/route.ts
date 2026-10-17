import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { pollSeedanceJob } from '@/lib/ai/ai-video-providers'
import { pollWanJob, getDashScopeUserMessage } from '@/lib/ai/dashscope-video-provider'
import { pollKlingJob } from '@/lib/ai/kling-video-provider'
import { contentBlockedMessage } from '@/lib/ai/ai-video-models'
import { cancelFalKlingJob, falKlingEndpointFromStored, getKlingTransport, pollFalKlingJob } from '@/lib/ai/fal-kling-video-provider'
import { reconcileKlingCompletion, resolutionFromOptions } from '@/lib/ai/kling-reconcile'
import { reconcileSeedanceCompletion } from '@/lib/ai/seedance-reconcile'
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { deleteVideoFromStorage, type StorageProvider } from '@/lib/storage/upload-video'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { reconcileGenerationFailure, requeueSeedanceEditRefusal } from '@/lib/ai/reconcile-generation-failure'
import { reconcileSeedance25Completion } from '@/lib/ai/seedance-2-5-reconcile'
import { reconcileWan3Completion } from '@/lib/ai/wan3-reconcile'
import { withPortraitReferencePreviews } from '@/lib/ai/byteplus-library'
import { advanceHiggsfieldPublisherJob } from '@/lib/ai/power-studio-seedance-higgsfield'
import { cancelGeneration } from '@/lib/studio/higgsfield-client'
import { isSubmitIndeterminate, SUBMIT_INDETERMINATE_CANCEL_MESSAGE } from '@/lib/ai/submit-indeterminate'
import { withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'
import { persistProviderVideo, providerVideoStillSaveable } from '@/lib/storage/persist-provider-video'

function isStorageProvider(v: unknown): v is StorageProvider {
  return v === 'supabase' || v === 'tos'
}

/** Copy a finished provider file into Supabase before the temporary link dies. */
async function saveProviderVideo(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
  row: { id: string; reupload_status?: string | null; completed_at?: string | null },
): Promise<void> {
  if (row.reupload_status !== 'pending' && row.reupload_status !== 'uploading') return
  if (!providerVideoStillSaveable(row.completed_at ?? null)) return
  try {
    await persistProviderVideo(serviceClient, row.id)
  } catch (err) {
    console.error('[ai-videos] provider video save failed', row.id, err instanceof Error ? err.message : err)
  }
}

// The poll that sees a finished clip also copies it into Supabase. Staging has no
// reupload cron, so this request is the copy. The download needs the longer budget.
export const maxDuration = 120

// GET /api/ai-videos/[id] — poll status; marks completed with CDN URL on success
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
    if (row.status === 'completed') {
      const needsSave = row.reupload_status === 'pending' || row.reupload_status === 'uploading'
      await saveProviderVideo(serviceClient, row)
      let playbackRow = row
      if (needsSave) {
        const { data: stored } = await serviceClient
          .from('ai_video_generations')
          .select('*')
          .eq('id', row.id)
          .eq('publisher_id', user.id)
          .maybeSingle()
        if (stored) {
          delete (stored as Record<string, unknown>).account_index
          playbackRow = stored
        }
      }
      const [signed] = await withPortraitReferencePreviews(
        serviceClient,
        await withStudioVideoPlayback(serviceClient, user, [playbackRow]),
      )
      return NextResponse.json(signed)
    }
    return NextResponse.json(row)
  }

  // Queued jobs have no task id yet. The status check is what moves them on localhost,
  // including a virtual portrait that is still being accepted. Production also has the
  // queue cron; this claim is safe if both run.
  if (row.status === 'pending' && !row.external_task_id) {
    try {
      await drainPendingJobs(serviceClient)
    } catch (err) {
      console.error('[ai-videos] Queue drain failed:', err)
    }
    const { data: fresh } = await serviceClient
      .from('ai_video_generations')
      .select('*')
      .eq('id', row.id)
      .eq('publisher_id', user.id)
      .maybeSingle()
    const current = fresh ?? row
    delete (current as Record<string, unknown>).account_index
    if (current.status !== 'pending' || current.external_task_id) {
      return NextResponse.json(current)
    }
    const { count: position } = await serviceClient
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'pending')
      .is('external_task_id', null)
      .lte('created_at', current.created_at)

    return NextResponse.json({ ...current, queue_position: position ?? 0 })
  }

  // Power Studio Seedance 2.5 on Higgsfield. Copy the file here: its CDN host is not on the
  // BytePlus allowlist, so the shared completion helper would refund a finished render.
  if (row.provider === 'higgsfield' && row.external_task_id && (row.status === 'processing' || row.status === 'downloading')) {
    const higgsfieldUpdated = new Date(row.updated_at).getTime()
    const higgsfieldAgeSec = (Date.now() - higgsfieldUpdated) / 1000
    const staleCopy = row.status === 'downloading' && higgsfieldAgeSec >= 90
    if (row.status === 'processing' && higgsfieldAgeSec < 10) return NextResponse.json(row)
    if (row.status === 'downloading' && !staleCopy) return NextResponse.json(row)
    try {
      await advanceHiggsfieldPublisherJob(serviceClient, {
        id: row.id,
        publisher_id: row.publisher_id,
        credit_cost: row.credit_cost,
        external_task_id: row.external_task_id,
        status: row.status,
        updated_at: row.updated_at,
      }, { downloadTimeoutMs: 20_000 })
    } catch (err) {
      console.error('[ai-videos] Higgsfield poll failed:', row.id, err instanceof Error ? err.message : err)
    }
    const { data: fresh } = await serviceClient
      .from('ai_video_generations')
      .select('*')
      .eq('id', row.id)
      .eq('publisher_id', user.id)
      .maybeSingle()
    const current = fresh ?? row
    delete (current as Record<string, unknown>).account_index
    if (current.status === 'completed') {
      const [signed] = await withPortraitReferencePreviews(
        serviceClient,
        await withStudioVideoPlayback(serviceClient, user, [current]),
      )
      return NextResponse.json(signed)
    }
    return NextResponse.json(current)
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
      // Legacy wan-2-6-t2v rows: fail immediately
      if (row.model === 'wan-2-6-t2v') {
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: 'Model no longer supported' })
          .eq('id', row.id)
        await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'model no longer supported')
        return NextResponse.json({ ...row, status: 'failed' })
      }

      // Provider dispatch for polling
      const rowProvider = (row as Record<string, unknown>).provider as string | undefined
      let result: { status: string; videoUrl?: string; errorMessage?: string; errorCode?: string; completionTokens?: number; totalTokens?: number; inputVideoDuration?: number; outputVideoDuration?: number }
      let klingObservedSec: number | undefined // provider-reported output duration, for reconcile

      if (rowProvider === 'dashscope') {
        const wanResult = await pollWanJob(row.external_task_id)
        // UNKNOWN = keep polling, don't mark failed
        if (wanResult.status === 'unknown') {
          return NextResponse.json(row)
        }
        result = {
          status: wanResult.status === 'completed' ? 'succeeded' : wanResult.status,
          videoUrl: wanResult.videoUrl,
          errorMessage: wanResult.errorMessage ? getDashScopeUserMessage(wanResult.errorCode) : undefined,
          errorCode: wanResult.errorCode,
          inputVideoDuration: wanResult.inputVideoDuration,
          outputVideoDuration: wanResult.outputVideoDuration,
        }
      } else if (rowProvider === 'kling' || rowProvider === 'fal') {
        // ENG-205 U7: before this branch existed, anything not-dashscope fell through to
        // the BytePlus poll — a Kling task id against a BytePlus key.
        const klingStoredOptions = row.options && typeof row.options === 'object'
          ? row.options as Record<string, unknown>
          : {}
        const klingResult = rowProvider === 'fal' || getKlingTransport(klingStoredOptions) === 'fal'
          ? await pollFalKlingJob(falKlingEndpointFromStored(klingStoredOptions), row.external_task_id)
          : await pollKlingJob(row.external_task_id)
        if (klingResult.status === 'failed') {
          if (klingResult.failureClass === 'retryable') {
            // Async over-limit (KTD2): re-queue with the charge held; clear the task id so
            // the drain resubmits. Never a user-facing failure, never a refund.
            await serviceClient
              .from('ai_video_generations')
              .update({ status: 'pending', external_task_id: null })
              .eq('id', row.id)
              .eq('status', 'processing')
            drainPendingJobs(serviceClient).catch(err =>
              console.error('[ai-videos] Background drain failed:', err)
            )
            return NextResponse.json({ ...row, status: 'pending' })
          }
          // Non-retryable: fail + refund inline. Kling deliberately does NOT ride
          // reconcileGenerationFailure — that carries the BytePlus retry/fallback
          // machinery, and Kling is outside the moderation-fallback chain (R16).
          const errMsg = klingResult.failureClass === 'moderation'
            ? contentBlockedMessage(row.model, klingResult.errorMessage ?? '')
            : (klingResult.errorMessage ?? 'Generation failed')
          const { data: claimedFail } = await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: errMsg })
            .eq('id', row.id)
            .eq('status', 'processing')
            .select('id')
            .maybeSingle()
          if (claimedFail) {
            await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, errMsg)
            drainPendingJobs(serviceClient).catch(err =>
              console.error('[ai-videos] Background drain failed:', err)
            )
            return NextResponse.json({ ...row, status: 'failed' })
          }
          return NextResponse.json(row)
        }
        klingObservedSec = klingResult.durationSec
          ?? (typeof klingStoredOptions.motionObservedDurationSec === 'number'
            ? klingStoredOptions.motionObservedDurationSec
            : undefined)
        result = {
          status: klingResult.status === 'pending' ? 'processing' : klingResult.status,
          videoUrl: klingResult.videoUrl,
        }
      } else {
        const apiKey = getKeyForAccount(rowAccountIndex)
        result = await pollSeedanceJob(row.external_task_id, apiKey)
      }

      if (result.status === 'succeeded' && result.videoUrl) {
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

        const completionResult = await handleVideoCompletion(serviceClient, row, result.videoUrl, 'poll')

        if (completionResult.success) {
          // Kling: reconcile the upfront charge to the observed output (Motion Control
          // bills by output; no-op for other Kling modes). Post-CAS — this leg won.
          if (rowProvider === 'kling' || rowProvider === 'fal') {
            await reconcileKlingCompletion(serviceClient, row, row.model as string, resolutionFromOptions(row.options), klingObservedSec)
          } else if (rowProvider === 'dashscope') {
            await reconcileWan3Completion(serviceClient, row, result.inputVideoDuration, result.outputVideoDuration)
          } else if (rowProvider === 'byteplus') {
            if (row.model === 'seedance-2-5') await reconcileSeedance25Completion(serviceClient, row, result.totalTokens)
            else await reconcileSeedanceCompletion(serviceClient, row, result.completionTokens)
          }
          // Slot opened — drain pending queue (fire-and-forget; cron is safety net)
          drainPendingJobs(serviceClient).catch(err =>
            console.error('[ai-videos] Background drain failed:', err)
          )
          // Copy the provider file into Supabase before handing the player a link.
          // The live-site cron does not run against staging, so this request is the copy.
          await saveProviderVideo(serviceClient, { id: row.id, reupload_status: 'pending', completed_at: new Date().toISOString() })
          // Re-fetch the completed row, then swap our file for a one-hour signed link.
          const { data: completedRow } = await serviceClient
            .from('ai_video_generations')
            .select('*')
            .eq('id', row.id)
            .maybeSingle()
          const playbackRow = completedRow ?? { ...row, status: 'completed', video_url: completionResult.videoUrl }
          delete (playbackRow as Record<string, unknown>).account_index
          const [signed] = await withPortraitReferencePreviews(
            serviceClient,
            await withStudioVideoPlayback(serviceClient, user, [playbackRow]),
          )
          return NextResponse.json(signed)
        }

        if (completionResult.retryable) {
          // Reset to processing so next poll can retry
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'processing' })
            .eq('id', row.id)
        }
        return NextResponse.json({ ...row, status: completionResult.retryable ? row.status : 'failed' })
      }

      if (result.status === 'failed') {
        const errMsg = result.errorMessage || 'Model generation failed'
        // Read as an edit: resend once as an edit at the clip's length, charge kept (ENG-1331).
        if (await requeueSeedanceEditRefusal(serviceClient, row, errMsg)) {
          drainPendingJobs(serviceClient).catch(err =>
            console.error('[ai-videos] Background drain failed:', err)
          )
          return NextResponse.json({ ...row, status: 'pending' })
        }
        // Re-queue transient failures (e.g. InvalidParameter from a flaky reference
        // download) for a fresh submit; finalize + refund once exhausted.
        const outcome = await reconcileGenerationFailure(serviceClient, row, user.id, result.errorCode, errMsg)
        // Slot opened (or a retry was re-queued) — drain to (re)submit pending work.
        drainPendingJobs(serviceClient).catch(err =>
          console.error('[ai-videos] Background drain failed:', err)
        )
        return NextResponse.json({ ...row, status: outcome === 'retried' ? 'processing' : 'failed' })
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

  if (row.status === 'completed') {
    const [signed] = await withStudioVideoPlayback(serviceClient, user, [row])
    return NextResponse.json(signed)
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

  // External Mission Control users cannot delete a video. Regular creators and staff can.
  const serviceClient = await createServiceClient()
  {
    const capabilityDenial = await forbidIfExternal(serviceClient, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  // Fetch row with double ownership guard (serviceClient + .eq publisher_id)
  const { data: row, error } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, status, provider, external_task_id, storage_path, storage_provider, options, credit_cost')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  if (error || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // In-progress: soft-cancel to prevent orphaned completion handler + refund credits
  if (['pending', 'processing', 'downloading'].includes(row.status)) {
    // The provider may still be making it (ENG-1335): a cancel would refund a video that may arrive.
    if (row.status === 'processing' && isSubmitIndeterminate(row.options)) {
      return NextResponse.json({ error: SUBMIT_INDETERMINATE_CANCEL_MESSAGE }, { status: 409 })
    }
    if (row.provider === 'higgsfield' && row.external_task_id) {
      try {
        const cancelled = await cancelGeneration(row.external_task_id)
        if (!cancelled) {
          return NextResponse.json({ error: 'This video already started. Refresh its status before cancelling.' }, { status: 409 })
        }
      } catch (cancelError) {
        console.error('[ai-videos] Higgsfield cancellation failed:', cancelError)
        return NextResponse.json({ error: 'Unable to confirm cancellation with the video provider. No credits were refunded.' }, { status: 502 })
      }
    }
    if (row.provider === 'fal' && row.external_task_id) {
      try {
        const cancelOptions = row.options && typeof row.options === 'object' ? row.options as Record<string, unknown> : {}
        const outcome = await cancelFalKlingJob(
          row.external_task_id,
          typeof cancelOptions.falEndpointId === 'string' ? falKlingEndpointFromStored(cancelOptions) : undefined,
        )
        if (outcome === 'already-terminal') {
          return NextResponse.json({ error: 'Generation is already completing; refresh its status before cancelling.' }, { status: 409 })
        }
      } catch (cancelError) {
        console.error('[ai-videos] FAL cancellation failed:', cancelError)
        return NextResponse.json({ error: 'Unable to confirm cancellation with the video provider. No credits were refunded.' }, { status: 502 })
      }
    }
    const { data: cancelled } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'cancelled' })
      .eq('id', row.id)
      .in('status', ['pending', 'processing', 'downloading'])
      .select('id')
      .maybeSingle()
    if (!cancelled) return NextResponse.json({ error: 'Generation is no longer cancellable' }, { status: 409 })
    await refundVideoCredits(serviceClient, row.id, user.id, row.credit_cost, 'cancelled by user')
    // Slot freed — drain pending queue so next job starts immediately
    drainPendingJobs(serviceClient).catch(err =>
      console.error('[ai-videos] Background drain after cancel failed:', err)
    )
    return NextResponse.json({ success: true })
  }

  // Delete the row before its file. The creator-social DB guard refuses an uploading video and
  // serializes with the posting claim's generation lock. A preflight before deleting the file
  // alone would race: a post could claim the row while we were removing its media.
  const { data: deleted, error: deleteError } = await serviceClient
    .from('ai_video_generations')
    .delete()
    .eq('id', row.id)
    .eq('publisher_id', user.id)
    .select('id')
    .maybeSingle()
  if (deleteError) {
    return NextResponse.json({ error: deleteError.code === '55000'
      ? 'This video is being posted. Wait for posting to finish before deleting it.'
      : 'Unable to delete this video. Its files were kept.' }, { status: deleteError.code === '55000' ? 409 : 500 })
  }
  if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Delete video file from correct storage backend (non-fatal after the DB change succeeded)
  if (row.storage_path) {
    try {
      const provider: StorageProvider = isStorageProvider(row.storage_provider)
        ? row.storage_provider : 'supabase'
      await deleteVideoFromStorage(row.storage_path, provider, serviceClient)
    } catch (err) {
      console.error('[ai-videos] Storage delete failed (non-fatal):', err instanceof Error ? err.message : err)
    }
  }

  // The crop is a generation-owned private derivative, never another generation's reference.
  await serviceClient.storage.from('ai_videos').remove([`${user.id}/${row.id}-social-vertical.mp4`])

  // Clean up frame upload images if they exist in options (always on Supabase)
  if (row.options && typeof row.options === 'object') {
    const opts = row.options as Record<string, unknown>
    const framePaths: string[] = []
    // Kling adds motionImageUrl/motionVideoUrl (Motion Control) and referenceImageUrls[]
    // (Omni, up to 7). Left out of this list they survive the row that owned them — and a
    // motion reference is a VIDEO, so each orphan is orders of magnitude larger than a frame.
    // Gemini adds editVideoUrl (the source clip for an edit — a VIDEO, same size argument as
    // motionVideoUrl) and referenceUrls[]. Both are persisted on the row by the POST handler,
    // so leaving them out here orphans a file whose exact path we recorded.
    //
    // Known, pre-existing shape (NOT introduced by these two keys): "Try Again" re-submits the
    // SAME upload URL on a new row, so deleting the older row removes a file the newer one still
    // points at. That already holds for firstFrameUrl / motionVideoUrl / referenceImageUrls; the
    // fix is a reference check across rows, which belongs to all six keys at once rather than to
    // whichever pair was added last.
    const singleUrlKeys = [
      'firstFrameUrl', 'lastFrameUrl', 'referenceImageUrl',
      'motionImageUrl', 'motionVideoUrl', 'editVideoUrl',
    ] as const
    const candidateUrls: unknown[] = singleUrlKeys.map(k => opts[k])
    if (Array.isArray(opts.referenceImageUrls)) candidateUrls.push(...opts.referenceImageUrls)
    if (Array.isArray(opts.referenceUrls)) candidateUrls.push(...opts.referenceUrls)
    for (const url of candidateUrls) {
      if (typeof url === 'string' && url.includes('/ai_videos/')) {
        const storagePath = url.split('/ai_videos/')[1]
        if (storagePath) framePaths.push(storagePath)
      }
    }
    if (framePaths.length > 0) {
      await serviceClient.storage.from('ai_videos').remove(framePaths)
    }
  }

  return NextResponse.json({ success: true })
}
