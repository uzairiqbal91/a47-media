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
import { createServiceClient } from '@/lib/supabase/server'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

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

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()
  const cutoff = Date.now() - TTL_MS

  // List the workspace folders under the bucket root (paginated). Folder entries have no dot
  // in their name; object names carry an extension (and Supabase's `.emptyFolderPlaceholder`).
  const workspaceFolders: string[] = []
  const PAGE = 1000
  let offset = 0
  while (workspaceFolders.length < 100_000) {
    const { data, error } = await serviceClient.storage
      .from(TRANSIENT_ATTACHMENT_BUCKET)
      .list('', { limit: PAGE, offset })
    if (error) {
      console.error('[chat-attachments-cleanup] list root error:', error.message)
      return NextResponse.json({ error: error.message }, { status: 500 })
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
    if (toDelete.length >= MAX_DELETES_PER_RUN) break
    // Paginate the per-workspace listing (a single limit:1000 leaves a busy workspace's tail never
    // enumerated). Object names are random UUIDs uncorrelated with age, so an expired object can sort
    // anywhere — without pagination it could be starved forever behind newer, unexpired uploads.
    let wsOffset = 0
    let capReached = false
    while (!capReached) {
      const { data: files, error } = await serviceClient.storage
        .from(TRANSIENT_ATTACHMENT_BUCKET)
        .list(workspaceId, { limit: PAGE, offset: wsOffset })
      if (error || !files || files.length === 0) break

      for (const f of files) {
        scanned++
        const created = f.created_at ? new Date(f.created_at).getTime() : 0
        if (created > 0 && created < cutoff) {
          toDelete.push(`${workspaceId}/${f.name}`)
          if (toDelete.length >= MAX_DELETES_PER_RUN) {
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
      const { error } = await serviceClient.storage.from(TRANSIENT_ATTACHMENT_BUCKET).remove(chunk)
      if (error) {
        console.error('[chat-attachments-cleanup] remove chunk failed:', error.message)
        continue
      }
      deleted += chunk.length
    }
  }

  console.log(
    `[chat-attachments-cleanup] scanned=${scanned} deleted=${deleted} ttlHours=${TTL_MS / 3_600_000}`,
  )
  return NextResponse.json({ scanned, deleted, ttlHours: TTL_MS / 3_600_000 })
}
