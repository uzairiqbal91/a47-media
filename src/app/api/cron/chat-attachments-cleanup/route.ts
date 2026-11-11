/**
 * Transient chat-attachment cleanup (plan 2026-07-22-004, U1/KTD5).
 *
 * `agent-chat-attachments` objects are turn-scoped: an upload conditions the next generation,
 * and nothing renders from it after that. Supabase Storage has no native object TTL, so this
 * daily cron deletes anything older than CHAT_ATTACHMENTS_TTL_HOURS (default 24). The bucket
 * root is workspace folders (`{workspaceId}/{uuid}.{ext}`), so the scan is one level deep.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { deleteExpiredWatches } from '@/lib/mcp/watch-jobs'
import { createServiceClient } from '@/lib/supabase/server'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  TRANSIENT_DOCUMENT_BUCKET,
  TRANSIENT_VIDEO_BUCKET,
} from '@/lib/workspace/workspace-references'

export const maxDuration = 120

// Fail-safe parse: a non-numeric env value must not become NaN — a NaN TTL makes `created < cutoff`
// always false (silent no-op, nothing ever deleted); a NaN/0 cap breaks the loop guard. Fall back
// to the default on anything non-positive.
function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] || '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}
const TTL_MS = envInt('CHAT_ATTACHMENTS_TTL_HOURS', 24) * 60 * 60 * 1000
// Raised from 500: at 500/day a workspace producing >500 expirable objects/day can never catch up,
// so PRIVATE transient objects would outlive their advertised 24h TTL indefinitely. 20k/run (chunked
// 100/delete) still finishes inside maxDuration, and the per-workspace listing below is now paginated
// so a busy workspace's tail is enumerated rather than starved.
const MAX_DELETES_PER_RUN = envInt('CHAT_ATTACHMENTS_CLEANUP_MAX', 20000)

const PAGE = 1000

type SweepOutcome =
  | { ok: true; scanned: number; deleted: number }
  /** The bucket could not be listed at all — missing on this deployment, or storage refused. */
  | { ok: false; scanned: number; deleted: number; error: string }

/**
 * Expire one bucket's objects, spending at most `budget` deletes.
 *
 * The run's cap exists so it finishes inside `maxDuration`; the caller splits it into one share per
 * bucket (see GET) so no bucket can spend another's.
 */
async function sweepBucket(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
  bucket: string,
  cutoff: number,
  budget: number,
): Promise<SweepOutcome> {
  if (budget <= 0) return { ok: true, scanned: 0, deleted: 0 }

  // List the workspace folders under the bucket root (paginated). Folder entries have no dot
  // in their name; object names carry an extension (and Supabase's `.emptyFolderPlaceholder`).
  const workspaceFolders: string[] = []
  let offset = 0
  while (workspaceFolders.length < 100_000) {
    const { data, error } = await serviceClient.storage.from(bucket).list('', { limit: PAGE, offset })
    if (error) {
      // NOT fatal to the whole run. A bucket can legitimately be absent on a preview or a rebuilt
      // environment (they are created by hand), and one missing bucket must not stop the other from
      // being swept — that would silently strand every expired object in it.
      return { ok: false, scanned: 0, deleted: 0, error: error.message }
    }
    if (!data || data.length === 0) break
    for (const entry of data) {
      if (entry.name && !entry.name.includes('.')) workspaceFolders.push(entry.name)
    }
    if (data.length < PAGE) break
    offset += PAGE
  }

  let scanned = 0
  let deleted = 0
  const toDelete: string[] = []

  for (const workspaceId of workspaceFolders) {
    if (toDelete.length >= budget) break
    // Paginate the per-workspace listing (a single limit:1000 leaves a busy workspace's tail never
    // enumerated). Object names are random UUIDs uncorrelated with age, so an expired object can sort
    // anywhere — without pagination it could be starved forever behind newer, unexpired uploads.
    let wsOffset = 0
    let capReached = false
    while (!capReached) {
      const { data: files, error } = await serviceClient.storage
        .from(bucket)
        .list(workspaceId, { limit: PAGE, offset: wsOffset })
      if (error || !files || files.length === 0) break

      for (const f of files) {
        scanned++
        const created = f.created_at ? new Date(f.created_at).getTime() : 0
        if (created > 0 && created < cutoff) {
          toDelete.push(`${workspaceId}/${f.name}`)
          if (toDelete.length >= budget) {
            capReached = true
            break
          }
        }
      }
      if (files.length < PAGE) break
      wsOffset += PAGE
    }
  }

  if (toDelete.length > 0) {
    // remove() accepts up to ~1000 paths per call.
    const CHUNK = 100
    for (let i = 0; i < toDelete.length; i += CHUNK) {
      const chunk = toDelete.slice(i, i + CHUNK)
      const { error } = await serviceClient.storage.from(bucket).remove(chunk)
      if (error) {
        console.error(`[chat-attachments-cleanup] remove chunk failed (${bucket}):`, error.message)
        continue
      }
      deleted += chunk.length
    }
  }

  return { ok: true, scanned, deleted }
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()
  const cutoff = Date.now() - TTL_MS

  // ENG-566 — video uploads live in their own bucket and expire on the same clock. An orphan from an
  // upload whose `finalize` never ran is aged out here too: cleanup keys on the object's age, not on
  // whether anything ever claimed it.
  const buckets = [TRANSIENT_ATTACHMENT_BUCKET, TRANSIENT_VIDEO_BUCKET, TRANSIENT_DOCUMENT_BUCKET]
  const perBucket: Record<string, { scanned: number; deleted: number; error?: string }> = {}
  let scanned = 0
  let deleted = 0
  const failures: string[] = []

  // ENG-1041 (ENG-575 item 9) — every bucket gets its own share of the run's budget first. With one
  // shared budget spent in fixed order, a busy image bucket used all of it and the video bucket was
  // never even listed, so 200 MB downloads outlived their 24 h. Whatever a bucket leaves of its
  // share goes, in a second pass, to the buckets that used all of theirs.
  const share = Math.max(1, Math.floor(MAX_DELETES_PER_RUN / buckets.length))
  const record = (bucket: string, outcome: SweepOutcome) => {
    const prior = perBucket[bucket]
    scanned += outcome.scanned
    deleted += outcome.deleted
    perBucket[bucket] = {
      scanned: (prior?.scanned ?? 0) + outcome.scanned,
      deleted: (prior?.deleted ?? 0) + outcome.deleted,
      ...(outcome.ok ? {} : { error: outcome.error }),
    }
    if (!outcome.ok) {
      console.error(`[chat-attachments-cleanup] list root error (${bucket}):`, outcome.error)
      // A bucket counts once, however many passes failed on it — the 500 below compares DISTINCT
      // failed buckets against the bucket list.
      if (!failures.includes(bucket)) failures.push(bucket)
    }
  }

  for (const bucket of buckets) {
    record(bucket, await sweepBucket(serviceClient, bucket, cutoff, Math.min(share, MAX_DELETES_PER_RUN - deleted)))
  }
  for (const bucket of buckets) {
    const remaining = MAX_DELETES_PER_RUN - deleted
    if (remaining <= 0) break
    if (perBucket[bucket].error || perBucket[bucket].deleted < share) continue
    record(bucket, await sweepBucket(serviceClient, bucket, cutoff, remaining))
  }

  // ENG-2034 — MCP watch answers are kept 24 hours on their own `expires_at`; this deletes the rest.
  const watchesDeleted = await deleteExpiredWatches(serviceClient)

  // Only a total failure is a 500: one unlistable bucket is reported and the rest still ran.
  if (failures.length === buckets.length) {
    return NextResponse.json({ error: perBucket[buckets[0]]?.error ?? 'sweep failed', buckets: perBucket, watchesDeleted }, { status: 500 })
  }

  console.log(
    `[chat-attachments-cleanup] scanned=${scanned} deleted=${deleted} ttlHours=${TTL_MS / 3_600_000} watchesDeleted=${watchesDeleted ?? 'failed'}`
    + (failures.length ? ` skipped=${failures.join(',')}` : ''),
  )
  return NextResponse.json({ scanned, deleted, ttlHours: TTL_MS / 3_600_000, buckets: perBucket, watchesDeleted })
}
