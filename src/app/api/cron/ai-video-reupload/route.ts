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

export const maxDuration = 120

// Typed constant for intermediate status (prevents ghost-status typo bugs)
const REUPLOAD_UPLOADING = 'uploading' as const

// CDN URLs expire after 24h. Stop retrying after 12h to avoid wasting cron cycles.
const MAX_REUPLOAD_AGE_MS = 12 * 60 * 60 * 1000

export async function GET(request: NextRequest) {
  // Auth: verify Vercel Cron secret
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  // Stale cleanup: reset stuck 'uploading' rows (>10 min) back to 'pending'
  const { data: staleRows } = await serviceClient
    .from('ai_video_generations')
    .update({ reupload_status: 'pending' })
    .eq('reupload_status', REUPLOAD_UPLOADING)
    .lt('updated_at', new Date(Date.now() - 10 * 60 * 1000).toISOString())
    .select('id')

  if (staleRows?.length) {
    console.log(`[reupload] stale_reset: ${staleRows.length}`)
  }

  // Expire old pending reuploads — CDN URLs are stale after 12h, no point retrying
  const reuploadCutoff = new Date(Date.now() - MAX_REUPLOAD_AGE_MS).toISOString()
  const { data: expiredRows } = await serviceClient
    .from('ai_video_generations')
    .update({ reupload_status: 'failed' })
    .eq('reupload_status', 'pending')
    .lt('completed_at', reuploadCutoff)
    .select('id')

  if (expiredRows?.length) {
    console.warn(`[reupload] expired: ${expiredRows.length} rows past ${MAX_REUPLOAD_AGE_MS / 3600000}h cutoff`)
  }

  // Find pending reuploads (FIFO by completion time)
  // Process up to BATCH_SIZE sequentially per cron cycle (memory-safe: one buffer at a time)
  const BATCH_SIZE = parseInt(process.env.REUPLOAD_BATCH_SIZE || '3')

  const { data: rows } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, provider_video_url, credit_cost, completed_at')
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
      const result = await downloadAndUploadVideo({
        videoUrl: row.provider_video_url,
        publisherId: row.publisher_id,
        rowId: row.id,
        serviceClient,
      })
      const elapsed = Date.now() - t0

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
        processed++
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      console.error(`[reupload] failed ${row.id}:`, message)

      // Reset to pending for retry (the 12h cutoff above prevents infinite loops)
      await serviceClient
        .from('ai_video_generations')
        .update({ reupload_status: 'pending' })
        .eq('id', row.id)

      failed++
    }
  }

  console.log(`[reupload] batch: ${processed} processed, ${failed} failed, ${skipped} skipped`)
  return NextResponse.json({ ok: true, processed, failed, skipped })
}
