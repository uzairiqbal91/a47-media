/**
 * Background reupload cron — transfers videos from BytePlus CDN to Supabase storage.
 * Triggered by Vercel Cron every 60s (defined in vercel.json).
 * Processes ONE video per invocation (Phase 1 — memory-safe on 512MB Vercel).
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { downloadAndUploadVideo, deleteVideoFromStorage } from '@/lib/storage/upload-video'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { pollWanJob } from '@/lib/ai/dashscope-video-provider'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { hasReuploadWork } from '@/lib/ai/video-generation-idle'
import { notePortraitReleaseTry, PORTRAIT_RELEASE_RETRY_MS, releaseVirtualPortraits } from '@/lib/ai/byteplus-library'
import { uploadHeldClip } from '@/lib/storage/persist-provider-video'

export const maxDuration = 120

// Typed constant for intermediate status (prevents ghost-status typo bugs)
const REUPLOAD_UPLOADING = 'uploading' as const

// CDN URLs expire after 24h. Stop retrying after 12h to avoid wasting cron cycles.
const MAX_REUPLOAD_AGE_MS = 12 * 60 * 60 * 1000

export async function GET(request: NextRequest) {
  const cronStartMs = Date.now()

  // Auth: verify Vercel Cron secret
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  if (!(await hasReuploadWork(serviceClient))) {
    console.log('[reupload] skipped_idle')
    return NextResponse.json({ ok: true, processed: 0, skipped_idle: true })
  }

  // ENG-622: probe with SELECT before UPDATE. PostgREST still records an UPDATE in
  // pg_stat_statements when zero rows match — every empty cron tick was paying that tax twice.
  const staleCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString()
  const { data: staleCandidates } = await serviceClient
    .from('ai_video_generations')
    .select('id')
    .eq('reupload_status', REUPLOAD_UPLOADING)
    .lt('updated_at', staleCutoff)
    .limit(50)

  if (staleCandidates?.length) {
    const { data: staleRows } = await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'pending' })
      .in(
        'id',
        staleCandidates.map((r) => r.id),
      )
      .eq('reupload_status', REUPLOAD_UPLOADING)
      .select('id')

    if (staleRows?.length) {
      console.log(`[reupload] stale_reset: ${staleRows.length}`)
    }
  }

  // Expire old pending reuploads — CDN URLs are stale after 12h, no point retrying
  const reuploadCutoff = new Date(Date.now() - MAX_REUPLOAD_AGE_MS).toISOString()
  const { data: expiredCandidates } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, client_workspace_id')
    .eq('reupload_status', 'pending')
    .lt('completed_at', reuploadCutoff)
    .limit(50)

  if (expiredCandidates?.length) {
    const { data: expiredRows } = await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'failed' })
      .in(
        'id',
        expiredCandidates.map((r) => r.id),
      )
      .eq('reupload_status', 'pending')
      .select('id, publisher_id, client_workspace_id')

    if (expiredRows?.length) {
      console.warn(`[reupload] expired: ${expiredRows.length} rows past ${MAX_REUPLOAD_AGE_MS / 3600000}h cutoff`)
      // The render completed but the permanent-storage reupload gave up → the deliverable is lost.
      // Mark the agent feed row + its anchor run terminally failed (markFailed) so it can't sit at
      // 'processing' forever (the run was created 'processing' and only a sync advances it).
      for (const ex of expiredRows) {
        if (ex.client_workspace_id) {
          await syncGenerationFeedRow(serviceClient, {
            table: 'ai_video_generations',
            id: ex.id as string,
            workspaceId: ex.client_workspace_id as string,
            actorUserId: ex.publisher_id as string,
            markFailed: true,
          }).catch((e) => console.warn('[reupload] feed sync (expired) miss', ex.id, e instanceof Error ? e.message : e))
        }
      }
    }
  }

  // Find pending reuploads (FIFO by completion time)
  // Process up to BATCH_SIZE sequentially per cron cycle (memory-safe: one buffer at a time)
  const BATCH_SIZE = parseInt(process.env.REUPLOAD_BATCH_SIZE || '3')

  const { data: rows } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, provider_video_url, credit_cost, completed_at, client_workspace_id, options, account_index')
    .eq('reupload_status', 'pending')
    .order('completed_at', { ascending: true })
    .limit(BATCH_SIZE)

  if (!rows?.length) {
    return NextResponse.json({ ok: true, processed: 0 })
  }

  let processed = 0
  let failed = 0
  let skipped = 0

  for (const row of rows) {
    // Null guard on provider_video_url (broken data protection)
    if (!row.provider_video_url) {
      await serviceClient
        .from('ai_video_generations')
        .update({ reupload_status: 'failed' })
        .eq('id', row.id)
      skipped++
      continue
    }

    // SSRF defense-in-depth: re-validate URL before server-side fetch
    if (!isAllowedVideoUrl(row.provider_video_url)) {
      await serviceClient
        .from('ai_video_generations')
        .update({ reupload_status: 'failed' })
        .eq('id', row.id)
      skipped++
      continue
    }

    // CAS: pending → uploading
    const { data: claimed, error: casError } = await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: REUPLOAD_UPLOADING })
      .eq('id', row.id)
      .eq('reupload_status', 'pending')
      .select('id')
      .maybeSingle()

    if (casError) {
      console.error('[reupload] CAS failed:', casError)
      skipped++
      continue
    }
    if (!claimed) {
      skipped++
      continue
    }

    // Download from CDN + upload to Supabase storage
    try {
      const t0 = Date.now()
      const upload = await uploadHeldClip(serviceClient, {
        videoUrl: row.provider_video_url,
        publisherId: row.publisher_id,
        rowId: row.id,
      })
      const elapsed = Date.now() - t0

      // ENG-1497: another request (the MCP gallery) stored this clip while we held the claim.
      // The row already plays that file, so the save is done; retrying would hit it every minute.
      if (upload.kind === 'adopted') {
        console.log(`[reupload] ${row.id}: already stored by another request`)
        if (row.client_workspace_id) {
          await syncGenerationFeedRow(serviceClient, {
            table: 'ai_video_generations',
            id: row.id as string,
            workspaceId: row.client_workspace_id as string,
            actorUserId: row.publisher_id as string,
          }).catch((e) => console.warn('[reupload] feed sync miss', row.id, e instanceof Error ? e.message : e))
        }
        await releaseVirtualPortraits(serviceClient, row.publisher_id, row.id, row.options, row.account_index ?? 0)
          .catch(err => console.error('[reupload] virtual portrait release failed:', row.id, err instanceof Error ? err.message : err))
        processed++
        continue
      }
      const result = upload.result

      if (!result.ok) {
        throw new Error(result.reason || 'download+upload failed')
      }

      console.log(`[reupload] ${row.id}: ${elapsed}ms, ${result.fileSizeBytes}bytes`)

      // Success: swap video_url to permanent Supabase URL
      await serviceClient
        .from('ai_video_generations')
        .update({
          video_url: result.videoUrl,
          storage_path: result.storagePath,
          storage_provider: result.storageProvider,
          reupload_status: 'completed',
          reupload_completed_at: new Date().toISOString(),
        })
        .eq('id', row.id)

      // Verify row still exists (user may have deleted during upload)
      const { data: stillExists } = await serviceClient
        .from('ai_video_generations')
        .select('id')
        .eq('id', row.id)
        .maybeSingle()

      if (!stillExists) {
        console.warn(`[reupload] row ${row.id} deleted during upload, cleaning orphan`)
        await deleteVideoFromStorage(result.storagePath, result.storageProvider, serviceClient)
      } else {
        // Sync the permanent URL + completed status into the workspace feed (agent single-scene
        // generations only), AFTER confirming the row survived the upload — else a delete-during-
        // upload race would write a 'completed' feed entry for storage we then delete. Best-effort;
        // create-or-sync also backfills a feed row the inline bridge missed.
        if (row.client_workspace_id) {
          await syncGenerationFeedRow(serviceClient, {
            table: 'ai_video_generations',
            id: row.id as string,
            workspaceId: row.client_workspace_id as string,
            actorUserId: row.publisher_id as string,
          }).catch((e) => console.warn('[reupload] feed sync miss', row.id, e instanceof Error ? e.message : e))
        }
        processed++
      }
      await releaseVirtualPortraits(serviceClient, row.publisher_id, row.id, row.options, row.account_index ?? 0)
        .catch(err => console.error('[reupload] virtual portrait release failed:', row.id, err instanceof Error ? err.message : err))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      console.error(`[reupload] failed ${row.id}:`, message)

      // Reset to pending for retry (the 12h cutoff above prevents infinite loops). Only while
      // we still hold the claim: a save another request finished must not be undone.
      await serviceClient
        .from('ai_video_generations')
        .update({ reupload_status: 'pending' })
        .eq('id', row.id)
        .eq('reupload_status', REUPLOAD_UPLOADING)

      failed++
    }
  }

  // Retry failed DashScope reuploads — re-poll for fresh signed URL
  // DashScope tasks may return fresh URLs for several days after completion.
  // Only retry videos completed within last 7 days to avoid wasting cycles.
  // Time budget: skip retries if main batch consumed >90s of the 120s maxDuration.
  let retryRecovered = 0
  const elapsedMs = Date.now() - cronStartMs
  const RETRY_TIME_BUDGET_MS = 90_000

  if (elapsedMs < RETRY_TIME_BUDGET_MS) {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const { data: failedDashscope } = await serviceClient
      .from('ai_video_generations')
      .select('id, publisher_id, external_task_id, credit_cost')
      .eq('provider', 'dashscope')
      .eq('reupload_status', 'failed')
      .eq('status', 'completed')
      .not('external_task_id', 'is', null)
      .gt('completed_at', sevenDaysAgo)
      .limit(2) // Conservative — 1-2 retries per cron cycle

    for (const row of failedDashscope ?? []) {
      if (!row.external_task_id) continue // Defensive guard (query filters null but TS doesn't narrow)

      // ENG-622: poll BEFORE claiming. Claiming failed→uploading then writing failed again on a
      // no-URL miss rewrote already-terminal rows every minute. Leave `failed` alone until a fresh
      // URL exists; then CAS so overlapping crons still cannot double-upload.
      let pollResult: Awaited<ReturnType<typeof pollWanJob>>
      try {
        pollResult = await pollWanJob(row.external_task_id)
      } catch (err) {
        console.error(`[reupload] retry ${row.id} error:`, err instanceof Error ? err.message : err)
        continue
      }

      if (pollResult.status !== 'completed' || !pollResult.videoUrl) {
        console.log(`[reupload] retry ${row.id}: no fresh URL (status=${pollResult.status})`)
        continue
      }

      const { data: claimed } = await serviceClient
        .from('ai_video_generations')
        .update({ reupload_status: REUPLOAD_UPLOADING })
        .eq('id', row.id)
        .eq('reupload_status', 'failed')
        .select('id')
        .maybeSingle()

      if (!claimed) continue

      try {
        const result = await downloadAndUploadVideo({
          videoUrl: pollResult.videoUrl,
          publisherId: row.publisher_id,
          rowId: row.id,
          serviceClient,
        })

        if (!result.ok) {
          console.log(`[reupload] retry ${row.id}: download failed — ${result.reason}`)
          await serviceClient.from('ai_video_generations').update({ reupload_status: 'failed' }).eq('id', row.id)
          continue
        }

        await serviceClient
          .from('ai_video_generations')
          .update({
            video_url: result.videoUrl,
            provider_video_url: pollResult.videoUrl,
            storage_path: result.storagePath,
            storage_provider: result.storageProvider,
            reupload_status: 'completed',
            reupload_completed_at: new Date().toISOString(),
          })
          .eq('id', row.id)

        console.log(`[reupload] retry RECOVERED ${row.id}`)
        retryRecovered++
      } catch (err) {
        console.error(`[reupload] retry ${row.id} error:`, err instanceof Error ? err.message : err)
        // We claimed uploading — restore failed so the next cycle can try again.
        await serviceClient.from('ai_video_generations').update({ reupload_status: 'failed' }).eq('id', row.id)
      }
    }
  } else {
    console.log(`[reupload] skipping retry recovery — main batch took ${elapsedMs}ms (budget: ${RETRY_TIME_BUDGET_MS}ms)`)
  }

  // ENG-1688: oldest attempt first, and a release that could not finish waits 30 minutes before
  // its next try. Stuck videos cannot hold the 5 places every run, and a short BytePlus outage
  // is not given up after a few minutes.
  const releaseRetryCutoff = new Date(Date.now() - PORTRAIT_RELEASE_RETRY_MS).toISOString()
  const releaseDue = `options->>virtualPortraitReleaseTriedAt.is.null,options->>virtualPortraitReleaseTriedAt.lt.${releaseRetryCutoff}`
  const { data: heldPortraits } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, options, account_index')
    .eq('status', 'completed')
    .eq('reupload_status', 'completed')
    .contains('options', { virtualPortraitRelease: 'pending' })
    .or(releaseDue)
    .order('options->>virtualPortraitReleaseTriedAt', { ascending: true, nullsFirst: true })
    .limit(5)
  // ENG-1688: a video that failed or was cancelled never reaches the stored-copy release, so
  // its portraits used to stay on BytePlus for good and fill the asset room. Release them too.
  const { data: endedPortraits } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, options, account_index')
    .in('status', ['failed', 'cancelled'])
    .contains('options', { virtualPortraitRelease: 'pending' })
    .or(releaseDue)
    .order('options->>virtualPortraitReleaseTriedAt', { ascending: true, nullsFirst: true })
    .limit(5)
  for (const held of [...(heldPortraits ?? []), ...(endedPortraits ?? [])]) {
    try {
      await releaseVirtualPortraits(serviceClient, held.publisher_id, held.id, held.options, held.account_index ?? 0)
    } catch (err) {
      console.error('[reupload] virtual portrait release failed:', held.id, err instanceof Error ? err.message : err)
      await notePortraitReleaseTry(serviceClient, held.publisher_id, held.id, held.options)
        .catch(noteErr => console.error('[reupload] release attempt not recorded:', held.id, noteErr instanceof Error ? noteErr.message : noteErr))
    }
  }

  console.log(`[reupload] batch: ${processed} processed, ${failed} failed, ${skipped} skipped, ${retryRecovered} recovered`)
  return NextResponse.json({ ok: true, processed, failed, skipped, retryRecovered })
}
