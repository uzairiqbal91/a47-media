/**
 * Orphan cleanup cron — deletes reference uploads in ai_videos/{uid}/uploads/
 * older than ORPHAN_TTL_DAYS (default 7). Reference uploads (first/last frame,
 * multimodal references, audio) are consumed at submission time and never
 * referenced again after the generation completes.
 *
 * Exception (ENG-1361): Power Studio upload blocks save their file in the same
 * uploads/ folder and a saved canvas keeps pointing at it. Any upload referenced
 * by a power_studio_projects.graph_state is kept, however old. If the canvases
 * can't be read, the run deletes nothing.
 *
 * Runs daily. Batches to keep memory + runtime bounded.
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { canvasUploadPaths } from '@/lib/power-studio/canvas-upload-paths'

export const maxDuration = 120

const BUCKET = 'ai_videos'
const ORPHAN_TTL_DAYS = parseInt(process.env.AI_VIDEOS_ORPHAN_TTL_DAYS || '7', 10)
const MAX_DELETES_PER_RUN = parseInt(process.env.AI_VIDEOS_CLEANUP_MAX || '500', 10)
const CANVAS_PAGE = 50

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

async function loadCanvasUploadPaths(serviceClient: ServiceClient): Promise<Set<string> | { error: string }> {
  const keep = new Set<string>()
  for (let from = 0; ; from += CANVAS_PAGE) {
    const { data, error } = await serviceClient
      .from('power_studio_projects')
      .select('id, graph_state')
      .order('id')
      .range(from, from + CANVAS_PAGE - 1)
    if (error) return { error: error.message }
    for (const row of data ?? []) {
      for (const path of canvasUploadPaths(row.graph_state, BUCKET)) keep.add(path)
    }
    if (!data || data.length < CANVAS_PAGE) return keep
  }
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()
  const cutoff = Date.now() - ORPHAN_TTL_DAYS * 24 * 60 * 60 * 1000

  const canvasUploads = await loadCanvasUploadPaths(serviceClient)
  if (!(canvasUploads instanceof Set)) {
    console.error('[cleanup-uploads] could not read Power Studio canvases, skipping run:', canvasUploads.error)
    return NextResponse.json({ error: canvasUploads.error }, { status: 500 })
  }

  // List every user folder under the bucket root (pagination).
  const userFolders: string[] = []
  const PAGE = 1000
  let offset = 0
  while (userFolders.length < 100_000) {
    const { data, error } = await serviceClient.storage
      .from(BUCKET)
      .list('', { limit: PAGE, offset })
    if (error) {
      console.error('[cleanup-uploads] list root error:', error.message)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    if (!data || data.length === 0) break
    for (const entry of data) {
      if (entry.name && !entry.name.includes('.')) userFolders.push(entry.name)
    }
    if (data.length < PAGE) break
    offset += PAGE
  }

  let scanned = 0
  let deleted = 0
  let keptForCanvas = 0
  const toDelete: string[] = []

  for (const userId of userFolders) {
    if (toDelete.length >= MAX_DELETES_PER_RUN) break
    const folder = `${userId}/uploads`
    const { data: files, error } = await serviceClient.storage
      .from(BUCKET)
      .list(folder, { limit: 1000 })
    if (error || !files) continue

    for (const f of files) {
      scanned++
      const created = f.created_at ? new Date(f.created_at).getTime() : 0
      if (created > 0 && created < cutoff) {
        const path = `${folder}/${f.name}`
        if (canvasUploads.has(path)) {
          keptForCanvas++
          continue
        }
        toDelete.push(path)
        if (toDelete.length >= MAX_DELETES_PER_RUN) break
      }
    }
  }

  if (toDelete.length > 0) {
    // Supabase remove() accepts up to ~1000 paths per call.
    const CHUNK = 100
    for (let i = 0; i < toDelete.length; i += CHUNK) {
      const chunk = toDelete.slice(i, i + CHUNK)
      const { error } = await serviceClient.storage.from(BUCKET).remove(chunk)
      if (error) {
        console.error('[cleanup-uploads] remove chunk failed:', error.message)
        continue
      }
      deleted += chunk.length
    }
  }

  console.log(
    `[cleanup-uploads] scanned=${scanned} deleted=${deleted} keptForCanvas=${keptForCanvas} ttlDays=${ORPHAN_TTL_DAYS}`,
  )
  return NextResponse.json({ scanned, deleted, keptForCanvas, ttlDays: ORPHAN_TTL_DAYS })
}
