/**
 * AI Avatar maintenance cron (Vercel Cron, every 60s — see vercel.json).
 *
 * A) Drive completion for in-progress renders even if the user's tab is closed:
 *    poll HeyGen → complete (mark reupload pending) or fail+refund; stale-timeout
 *    a render stuck past RENDER_TIMEOUT.
 * B) Reupload completed videos from HeyGen's CDN (URL expires ~7 days) to the
 *    ai_avatars Supabase bucket; re-poll HeyGen for a fresh URL if the CDN link expired.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET>.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { pollAvatarStatus } from '@/lib/ai/heygen-avatar-provider'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'

export const maxDuration = 120

const RENDER_TIMEOUT_MS = 35 * 60 * 1000
const REUPLOAD_BATCH = 3
const COMPLETION_BATCH = 5
const MAX_VIDEO_BYTES = 100 * 1024 * 1024
const REUPLOAD_GIVEUP_MS = 7 * 24 * 60 * 60 * 1000 // HeyGen CDN gone after ~7 days
const BUCKET = 'ai_avatars'             // public: generated portraits + reuploaded videos
const UPLOADS_BUCKET = 'ai_avatar_uploads' // private: user-uploaded source photos

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const sc = await createServiceClient()
  let completed = 0, failed = 0, reuploaded = 0, gcDeleted = 0

  // ---- A. Drive completion / timeout for processing rows ----
  const { data: processing } = await sc
    .from('ai_avatar_generations')
    .select('id, publisher_id, external_task_id, credits_charged, processing_started_at, thumbnail_url, client_workspace_id')
    .eq('status', 'processing')
    .not('external_task_id', 'is', null)
    .order('updated_at', { ascending: true })
    .limit(COMPLETION_BATCH)

  for (const row of processing ?? []) {
    try {
      const result = await pollAvatarStatus(row.external_task_id as string)
      if (result.status === 'completed' && result.videoUrl) {
        await sc.from('ai_avatar_generations').update({
          status: 'completed',
          video_url: result.videoUrl,
          thumbnail_url: result.thumbnailUrl ?? row.thumbnail_url,
          final_duration_sec: result.durationSec != null ? Math.round(result.durationSec) : null,
          completed_via: 'poll',
          completed_at: new Date().toISOString(),
          reupload_status: 'pending',
        }).eq('id', row.id).eq('status', 'processing')
        completed++
      } else if (result.status === 'failed') {
        await sc.from('ai_avatar_generations')
          .update({ status: 'failed', error_code: 'provider', error_message: result.errorMessage || 'HeyGen render failed' })
          .eq('id', row.id).eq('status', 'processing')
        // Refund reason is a fixed category (raw provider message stays on error_message).
        await refundAvatarCredits(sc, row.id, row.publisher_id, row.credits_charged, 'render failed')
        // Reflect the failure into the workspace feed row, if this was an agent generation.
        if (row.client_workspace_id) {
          await syncGenerationFeedRow(sc, {
            table: 'ai_avatar_generations',
            id: row.id as string,
            workspaceId: row.client_workspace_id as string,
            actorUserId: row.publisher_id as string,
          }).catch((e) => console.warn('[ai-avatar-reupload] feed sync (failed) miss', row.id, e instanceof Error ? e.message : e))
        }
        failed++
      } else {
        // still processing — stale-timeout only if past the render clock
        const age = row.processing_started_at ? Date.now() - new Date(row.processing_started_at).getTime() : 0
        if (age > RENDER_TIMEOUT_MS) {
          // Only refund if we actually claimed the processing→failed transition (a poll in
          // another request may have completed it first).
          const { data: timedOut } = await sc.from('ai_avatar_generations')
            .update({ status: 'failed', error_code: 'timeout', error_message: 'Render timed out' })
            .eq('id', row.id).eq('status', 'processing')
            .select('id').maybeSingle()
          if (timedOut) {
            await refundAvatarCredits(sc, row.id, row.publisher_id, row.credits_charged, 'render timed out')
            // Reflect the timeout-failure into the workspace feed (agent generations only) — else a
            // timed-out agent avatar sits at 'processing' in the feed forever.
            if (row.client_workspace_id) {
              await syncGenerationFeedRow(sc, {
                table: 'ai_avatar_generations',
                id: row.id as string,
                workspaceId: row.client_workspace_id as string,
                actorUserId: row.publisher_id as string,
              }).catch((e) => console.warn('[ai-avatar-reupload] feed sync (timeout) miss', row.id, e instanceof Error ? e.message : e))
            }
            failed++
          }
        }
      }
    } catch (err) {
      console.error('[ai-avatar-reupload] completion poll error', row.id, err instanceof Error ? err.message : err)
    }
  }

  // ---- B. Reupload completed videos to Supabase ----
  // Reset rows stuck mid-upload (>10 min) back to pending.
  await sc.from('ai_avatar_generations')
    .update({ reupload_status: 'pending' })
    .eq('reupload_status', 'uploading')
    .lt('updated_at', new Date(Date.now() - 10 * 60 * 1000).toISOString())

  // Give up on reuploads whose CDN URL is surely expired (>7 days) — and refund
  // the user, since they've permanently lost the video they paid for (#275).
  const givenUp = await refundGivenUpReuploads(sc)

  const { data: pending } = await sc
    .from('ai_avatar_generations')
    .select('id, publisher_id, external_task_id, video_url, client_workspace_id')
    .eq('status', 'completed')
    .eq('reupload_status', 'pending')
    .order('completed_at', { ascending: true })
    .limit(REUPLOAD_BATCH)

  for (const row of pending ?? []) {
    // CAS pending → uploading
    const { data: claimed } = await sc.from('ai_avatar_generations')
      .update({ reupload_status: 'uploading' })
      .eq('id', row.id).eq('reupload_status', 'pending')
      .select('id').maybeSingle()
    if (!claimed) continue

    try {
      // Resolve a usable download URL (re-poll HeyGen if the stored one isn't allowlisted/expired)
      let url = typeof row.video_url === 'string' && isAllowedVideoUrl(row.video_url) ? row.video_url : ''
      if (!url && row.external_task_id) {
        const fresh = await pollAvatarStatus(row.external_task_id as string)
        if (fresh.status === 'completed' && fresh.videoUrl && isAllowedVideoUrl(fresh.videoUrl)) url = fresh.videoUrl
      }
      if (!url) throw new Error('no downloadable url')

      const resp = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) })
      if (!resp.ok) throw new Error(`download ${resp.status}`)
      const len = Number(resp.headers.get('content-length') || 0)
      if (len > MAX_VIDEO_BYTES) throw new Error('video too large')
      const buf = Buffer.from(await resp.arrayBuffer())
      if (buf.byteLength > MAX_VIDEO_BYTES) throw new Error('video too large')

      const path = `${row.publisher_id}/${row.id}.mp4`
      const { error: upErr } = await sc.storage.from(BUCKET).upload(path, buf, { contentType: 'video/mp4', upsert: true })
      if (upErr) throw new Error(`upload: ${upErr.message}`)
      const { data: pub } = sc.storage.from(BUCKET).getPublicUrl(path)

      await sc.from('ai_avatar_generations').update({
        video_url: pub.publicUrl,
        storage_path: path,
        reupload_status: 'completed',
      }).eq('id', row.id)
      // Sync the permanent URL + completed status into the workspace feed row (agent generations
      // only). Best-effort — a feed miss must never fail the reupload; create-or-sync also backfills
      // a feed row the inline bridge missed (so a charged clip can't be stranded out of the feed).
      if (row.client_workspace_id) {
        await syncGenerationFeedRow(sc, {
          table: 'ai_avatar_generations',
          id: row.id as string,
          workspaceId: row.client_workspace_id as string,
          actorUserId: row.publisher_id as string,
        }).catch((e) => console.warn('[ai-avatar-reupload] feed sync (completed) miss', row.id, e instanceof Error ? e.message : e))
      }
      reuploaded++
    } catch (err) {
      // Re-poll for a fresh CDN URL, then leave pending to retry next cycle.
      let freshUrl: string | undefined
      try {
        if (row.external_task_id) {
          const fresh = await pollAvatarStatus(row.external_task_id as string)
          if (fresh.status === 'completed' && fresh.videoUrl) freshUrl = fresh.videoUrl
        }
      } catch { /* ignore */ }
      await sc.from('ai_avatar_generations')
        .update({ reupload_status: 'pending', ...(freshUrl ? { video_url: freshUrl } : {}) })
        .eq('id', row.id)
      console.error('[ai-avatar-reupload] reupload failed', row.id, err instanceof Error ? err.message : err)
    }
  }

  // ---- C. GC orphaned source images (>24h old, not referenced by any render) ----
  // Generated portraits live in the public bucket (/portraits/, referenced by full URL);
  // uploaded photos live in the private bucket (referenced by bare path). Build both
  // reference sets once, then sweep each bucket.
  try {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

    // Page through ALL referenced portraits. A single PostgREST select is capped at 1000
    // rows — a truncated reference set would mark in-use images as orphans and delete them.
    const referencedPublic = new Set<string>()   // generated portraits, by /ai_avatars/ suffix
    const referencedUploads = new Set<string>()   // uploaded photos, by bare private path
    const REF_PAGE = 1000
    for (let from = 0; ; from += REF_PAGE) {
      const { data: refs } = await sc.from('ai_avatar_generations')
        .select('portrait_url')
        .not('portrait_url', 'is', null)
        .range(from, from + REF_PAGE - 1)
      if (!refs?.length) break
      for (const r of refs) {
        const v = typeof r.portrait_url === 'string' ? r.portrait_url : ''
        if (!v) continue
        if (v.includes('/ai_avatars/')) {
          const key = v.split('/ai_avatars/')[1]
          if (key) referencedPublic.add(key)
        } else {
          referencedUploads.add(v) // bare path in the private uploads bucket
        }
      }
      if (refs.length < REF_PAGE) break
    }

    // Sweep generated portraits in the public bucket.
    const { data: oldPortraits } = await sc.schema('storage').from('objects')
      .select('name')
      .eq('bucket_id', BUCKET)
      .like('name', '%/portraits/%')
      .lt('created_at', dayAgo)
      .limit(200)
    const portraitOrphans = ((oldPortraits as { name: string }[]) ?? [])
      .map(o => o.name)
      .filter(name => name && !referencedPublic.has(name))
    if (portraitOrphans.length) {
      await sc.storage.from(BUCKET).remove(portraitOrphans)
      gcDeleted += portraitOrphans.length
    }

    // Sweep uploaded photos in the private bucket.
    const { data: oldUploads } = await sc.schema('storage').from('objects')
      .select('name')
      .eq('bucket_id', UPLOADS_BUCKET)
      .lt('created_at', dayAgo)
      .limit(200)
    const uploadOrphans = ((oldUploads as { name: string }[]) ?? [])
      .map(o => o.name)
      .filter(name => name && !referencedUploads.has(name))
    if (uploadOrphans.length) {
      await sc.storage.from(UPLOADS_BUCKET).remove(uploadOrphans)
      gcDeleted += uploadOrphans.length
    }
  } catch (err) {
    console.error('[ai-avatar-reupload] portrait GC failed', err instanceof Error ? err.message : err)
  }

  return NextResponse.json({
    ok: true,
    completed,
    failed,
    reuploaded,
    gcDeleted,
    gaveUp: givenUp.gaveUp,
    refunded: givenUp.refunded,
  })
}

/**
 * Give up on reuploads whose HeyGen CDN URL is surely expired (>7 days) and
 * refund the user for the lost video (#275).
 *
 * The flip-to-`failed` and the give-up set are ONE atomic statement: an
 * `UPDATE … WHERE reupload_status='pending' AND completed_at<expired RETURNING …`
 * so the rows we refund are EXACTLY the rows this run claimed (flipped). A
 * separate SELECT-then-UPDATE would let a row whose status changes between the two
 * queries (e.g. a concurrent reupload succeeding, or another row newly expiring)
 * desync the refunded set from the failed set — refunding a row that was never
 * failed, or failing one that was never refunded. `refundAvatarCredits` is also
 * idempotent (RPC -1 sentinel = already refunded), so a cron re-run is a safe
 * no-op; a `false` return means "already refunded or a logged RPC error" — NOT a
 * hard failure — so we only count successes and never throw out of the cron.
 */
export async function refundGivenUpReuploads(
  sc: Awaited<ReturnType<typeof createServiceClient>>,
): Promise<{ gaveUp: number; refunded: number }> {
  const expiredBefore = new Date(Date.now() - REUPLOAD_GIVEUP_MS).toISOString()

  // Atomic claim: flip pending→failed AND return exactly the rows this run flipped.
  const { data: flipped } = await sc
    .from('ai_avatar_generations')
    .update({ reupload_status: 'failed' })
    .eq('reupload_status', 'pending')
    .lt('completed_at', expiredBefore)
    .select('id, publisher_id, credits_charged, client_workspace_id')

  const rows = flipped ?? []
  if (rows.length === 0) return { gaveUp: 0, refunded: 0 }

  let refunded = 0
  for (const row of rows) {
    const ok = await refundAvatarCredits(
      sc,
      row.id as string,
      row.publisher_id as string,
      row.credits_charged as number,
      '7-day CDN URL expiry give-up',
    )
    if (ok) refunded++
    // The avatar render completed but the CDN video is gone and we've refunded — the deliverable is
    // lost. Mark the agent feed row + its run terminally failed (markFailed) so it can't sit at
    // 'processing' forever.
    if (row.client_workspace_id) {
      await syncGenerationFeedRow(sc, {
        table: 'ai_avatar_generations',
        id: row.id as string,
        workspaceId: row.client_workspace_id as string,
        actorUserId: row.publisher_id as string,
        markFailed: true,
      }).catch((e) => console.warn('[ai-avatar-reupload] feed sync (give-up) miss', row.id, e instanceof Error ? e.message : e))
    }
  }

  console.log(
    `[ai-avatar-reupload] gave up on ${rows.length} expired reupload(s), refunded ${refunded}`,
  )
  return { gaveUp: rows.length, refunded }
}
