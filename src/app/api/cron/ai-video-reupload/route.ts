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
import { releaseVirtualPortraits } from '@/lib/ai/byteplus-library'
import { burnNextPendingAdCaption } from '@/lib/ads/burn-ad-captions'
import { providerDownloadIsDead, saveMeasuredDuration, SOURCE_EXPIRED, uploadHeldClip } from '@/lib/storage/persist-provider-video'
import { requestCaptionBurn } from '@/lib/storage/kick-owned-video'
import {
  commitReuploadRun,
  dropOwnUpload,
  listStaleReuploadClaims,
  openReuploadRun,
  releaseObservedStaleClaim,
  releaseReuploadRun,
  reuploadClaimFields,
  REUPLOAD_FAILED,
} from '@/lib/storage/reupload-claim'

export const maxDuration = 120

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
    const captions = await burnNextPendingAdCaption(serviceClient)
    if (!captions) {
      console.log('[reupload] skipped_idle')
      return NextResponse.json({ ok: true, processed: 0, skipped_idle: true })
    }
    return NextResponse.json({ ok: true, processed: 0, captions: 1 })
  }

  // ENG-622: probe with SELECT before UPDATE. PostgREST still records an UPDATE in
  // pg_stat_statements when zero rows match — every empty cron tick was paying that tax twice.
  // Each reset matches the token we just read, so a takeover that replaced it is left alone.
  const staleCandidates = await listStaleReuploadClaims(serviceClient)
  let staleReset = 0
  for (const stale of staleCandidates) {
    if (await releaseObservedStaleClaim(serviceClient, stale)) staleReset += 1
  }
  if (staleReset > 0) console.log(`[reupload] stale_reset: ${staleReset}`)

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
        .eq('reupload_status', 'pending')
      skipped++
      continue
    }

    // SSRF defense-in-depth: re-validate URL before server-side fetch
    if (!isAllowedVideoUrl(row.provider_video_url)) {
      await serviceClient
        .from('ai_video_generations')
        .update({ reupload_status: 'failed' })
        .eq('id', row.id)
        .eq('reupload_status', 'pending')
      skipped++
      continue
    }

    // CAS: pending → uploading, named by this run's token.
    const run = openReuploadRun(row.id)
    const { data: claimed, error: casError } = await serviceClient
      .from('ai_video_generations')
      .update(reuploadClaimFields(run))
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
        run,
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
        await requestCaptionBurn(row.id as string)
        await releaseVirtualPortraits(serviceClient, row.publisher_id, row.id, row.options, row.account_index ?? 0)
          .catch(err => console.error('[reupload] virtual portrait release failed:', row.id, err instanceof Error ? err.message : err))
        processed++
        continue
      }
      const result = upload.result

      if (!result.ok) {
        if (providerDownloadIsDead(result.reason)) {
          await releaseReuploadRun(serviceClient, row.id, run.token, 'failed', { error_message: SOURCE_EXPIRED })
          failed++
          continue
        }
        throw new Error(result.reason || 'download+upload failed')
      }

      console.log(`[reupload] ${row.id}: ${elapsed}ms, ${result.fileSizeBytes}bytes`)

      // Success: swap video_url to permanent Supabase URL, only while we still hold the claim.
      const saved = await commitReuploadRun(serviceClient, row.id, run.token, {
        video_url: result.videoUrl,
        storage_path: result.storagePath,
        storage_provider: result.storageProvider,
      })

      if (!saved) {
        console.warn(`[reupload] ${row.id}: lost claim`)
        await dropOwnUpload(serviceClient, row.id, {
          storagePath: result.storagePath,
          storageProvider: result.storageProvider,
        })
        continue
      }

      await saveMeasuredDuration(serviceClient, row.id, result.durationSec)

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
        await requestCaptionBurn(row.id as string)
      }
      await releaseVirtualPortraits(serviceClient, row.publisher_id, row.id, row.options, row.account_index ?? 0)
        .catch(err => console.error('[reupload] virtual portrait release failed:', row.id, err instanceof Error ? err.message : err))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      console.error(`[reupload] failed ${row.id}:`, message)

      // Reset to pending for retry (the 12h cutoff above prevents infinite loops). Only while
      // we still hold the claim: a save another request finished must not be undone.
      await releaseReuploadRun(serviceClient, row.id, run.token, 'pending')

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

      const retryRun = openReuploadRun(row.id)
      const { data: claimed } = await serviceClient
        .from('ai_video_generations')
        .update(reuploadClaimFields(retryRun))
        .eq('id', row.id)
        .eq('reupload_status', REUPLOAD_FAILED)
        .select('id')
        .maybeSingle()

      if (!claimed) continue

      try {
        const result = await downloadAndUploadVideo({
          videoUrl: pollResult.videoUrl,
          publisherId: row.publisher_id,
          rowId: row.id,
          objectName: retryRun.objectName,
          serviceClient,
        })

        if (!result.ok) {
          console.log(`[reupload] retry ${row.id}: download failed — ${result.reason}`)
          await releaseReuploadRun(serviceClient, row.id, retryRun.token, 'failed')
          continue
        }

        const saved = await commitReuploadRun(serviceClient, row.id, retryRun.token, {
          video_url: result.videoUrl,
          provider_video_url: pollResult.videoUrl,
          storage_path: result.storagePath,
          storage_provider: result.storageProvider,
        })
        if (!saved) {
          console.warn(`[reupload] retry ${row.id}: lost claim`)
          await dropOwnUpload(serviceClient, row.id, {
            storagePath: result.storagePath,
            storageProvider: result.storageProvider,
          })
          continue
        }

        await saveMeasuredDuration(serviceClient, row.id, result.durationSec)
        console.log(`[reupload] retry RECOVERED ${row.id}`)
        retryRecovered++
      } catch (err) {
        console.error(`[reupload] retry ${row.id} error:`, err instanceof Error ? err.message : err)
        // We claimed uploading. Restore failed only while this run still holds the token.
        await releaseReuploadRun(serviceClient, row.id, retryRun.token, 'failed')
      }
    }
  } else {
    console.log(`[reupload] skipping retry recovery — main batch took ${elapsedMs}ms (budget: ${RETRY_TIME_BUDGET_MS}ms)`)
  }

  // Held, failed and cancelled portrait releases are swept by /api/cron/byteplus-portraits.
  console.log(`[reupload] batch: ${processed} processed, ${failed} failed, ${skipped} skipped, ${retryRecovered} recovered`)
  return NextResponse.json({ ok: true, processed, failed, skipped, retryRecovered })
}
