import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import {
  AI_VIDEO_BUCKET,
  IMAGE_SIGNED_TTL_SECONDS,
  imageObjectPathForSign,
  studioSignedResponseUrl,
  videoObjectPathForSign,
  VIDEO_SIGNED_TTL_SECONDS,
} from '@/lib/storage/studio-signed-playback'
import {
  ACTIVE_REMOVAL_STATUSES,
  backgroundRemovalEnabled,
  reconcileRemoval,
  REMOVAL_ROW_COLUMNS,
  type RemovalRow,
} from '@/lib/background-removal/removal-service'

export const maxDuration = 300

const ACTIVE = new Set<string>(ACTIVE_REMOVAL_STATUSES)
/** A watching browser reads fal at most this often; the cron covers everyone else. Photos take seconds. */
const RECHECK_MS = { image: 3_000, video: 15_000 } as const

/** A signed link to the finished cut-out, so the block can show it without another lookup. */
async function resultUrl(service: SupabaseClient, kind: string, generationId: string, publisherId: string): Promise<string | null> {
  if (kind === 'image') {
    const { data } = await service.from('ai_image_generations').select('publisher_id, storage_path, image_url').eq('id', generationId).eq('publisher_id', publisherId).maybeSingle()
    const path = data ? imageObjectPathForSign(data) : null
    return path ? studioSignedResponseUrl(service, AI_IMAGE_BUCKET, path, IMAGE_SIGNED_TTL_SECONDS).catch(() => null) : null
  }
  const { data } = await service.from('ai_video_generations').select('publisher_id, storage_path, storage_provider, video_url').eq('id', generationId).eq('publisher_id', publisherId).maybeSingle()
  if (!data) return null
  const path = videoObjectPathForSign(data)
  if (!path) return typeof data.video_url === 'string' ? data.video_url : null
  return studioSignedResponseUrl(service, AI_VIDEO_BUCKET, path, VIDEO_SIGNED_TTL_SECONDS).catch(() => null)
}

// GET /api/v1/background-removals/[id] — the caller's run; nudges a stale active one forward.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!backgroundRemovalEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const read = () => service
    .from('background_removals')
    .select(`${REMOVAL_ROW_COLUMNS}, error_message, result_image_generation_id, result_video_generation_id, last_checked_at`)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  let { data: row } = await read()
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const lastChecked = row.last_checked_at ? Date.parse(row.last_checked_at) : 0
  if (ACTIVE.has(row.status) && Date.now() - lastChecked > RECHECK_MS[row.media_kind as 'image' | 'video']) {
    await reconcileRemoval(service, row as RemovalRow).catch((error) =>
      console.error(`[background-removal] reconcile of ${id} failed:`, error),
    )
    row = (await read()).data ?? row
  }

  const resultGenerationId: string | null = row.result_image_generation_id ?? row.result_video_generation_id ?? null
  return NextResponse.json({
    id: row.id,
    kind: row.media_kind,
    status: row.status,
    cents: row.credit_cost,
    resultGenerationId,
    resultUrl: row.status === 'completed' && resultGenerationId ? await resultUrl(service, row.media_kind, resultGenerationId, user.id) : null,
    error: row.status === 'failed' ? row.error_message : null,
  })
}
