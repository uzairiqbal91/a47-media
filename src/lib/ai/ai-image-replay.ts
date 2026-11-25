import type { createServiceClient } from '@/lib/supabase/server'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { IMAGE_SIGNED_TTL_SECONDS, studioSignedResponseUrl } from '@/lib/storage/studio-signed-playback'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

export type ReplayedImage =
  | { id: string; status: 'completed'; image_url: string | null }
  | { id: string; status: 'failed'; error_message: string }
  | { id: string; status: 'cancelled' | 'processing' }

type ImageRow = {
  id: string
  status: string
  image_url: string | null
  storage_path: string | null
  error_message: string | null
}

const POLL_MS = 2_000
// The first request makes the pictures inside its own 300s budget. A retry waits for that result
// so every client gets the same `{ images }` answer it would have had, and stops short of its own 300s.
const WAIT_LIMIT_MS = 240_000

/**
 * ENG-1781 — the answer to a retried image submit (same idempotency key). Nothing is charged
 * again: this only reads the first request's rows, waiting while they are still being made.
 */
export async function replayImageSubmit(
  client: ServiceClient,
  publisherId: string,
  ids: string[],
  options: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<ReplayedImage[] | null> {
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  const now = options.now ?? Date.now
  const deadline = now() + WAIT_LIMIT_MS
  let rows: ImageRow[] = []
  for (;;) {
    const { data, error } = await client
      .from('ai_image_generations')
      .select('id, status, image_url, storage_path, error_message')
      .eq('publisher_id', publisherId)
      .in('id', ids)
    if (error || !data) return null
    rows = data as ImageRow[]
    const working = rows.some((row) => row.status === 'pending' || row.status === 'processing')
    if (!working || now() + POLL_MS > deadline) break
    await sleep(POLL_MS)
  }
  const byId = new Map(rows.map((row) => [row.id, row]))
  return Promise.all(ids.flatMap((id) => {
    const row = byId.get(id)
    return row ? [replayedImage(client, publisherId, row)] : []
  }))
}

async function replayedImage(client: ServiceClient, publisherId: string, row: ImageRow): Promise<ReplayedImage> {
  if (row.status === 'completed') {
    // ENG-2367: only a file of the caller's own is signed.
    if (!row.storage_path || !ownedStoragePath(publisherId, row.storage_path)) return { id: row.id, status: 'completed', image_url: row.image_url }
    try {
      return {
        id: row.id,
        status: 'completed',
        image_url: await studioSignedResponseUrl(client, STORAGE_BUCKET, row.storage_path, IMAGE_SIGNED_TTL_SECONDS),
      }
    } catch {
      return { id: row.id, status: 'completed', image_url: row.image_url }
    }
  }
  if (row.status === 'failed') return { id: row.id, status: 'failed', error_message: row.error_message ?? 'Image generation failed' }
  if (row.status === 'cancelled') return { id: row.id, status: 'cancelled' }
  return { id: row.id, status: 'processing' }
}
