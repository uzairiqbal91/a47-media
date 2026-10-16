import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  reconcileUpscale,
  UPSCALE_ROW_COLUMNS,
  videoUpscaleEnabled,
  type UpscaleRow,
} from '@/lib/video-upscale/upscale-service'

export const maxDuration = 300

const ACTIVE = new Set(['submitting', 'processing', 'checking', 'finishing'])
/** A watching browser reads Topaz at most this often; the cron covers everyone else. */
const RECHECK_MS = 20_000

// GET /api/v1/video-upscales/[id] — the caller's upscale; nudges a stale active one forward.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!videoUpscaleEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const read = () => service
    .from('video_upscales')
    .select(`${UPSCALE_ROW_COLUMNS}, topaz_progress, error_message, result_generation_id, last_checked_at`)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  let { data: row } = await read()
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const lastChecked = row.last_checked_at ? Date.parse(row.last_checked_at) : 0
  if (ACTIVE.has(row.status) && Date.now() - lastChecked > RECHECK_MS) {
    await reconcileUpscale(service, row as UpscaleRow).catch((error) =>
      console.error(`[video-upscale] reconcile of ${id} failed:`, error),
    )
    row = (await read()).data ?? row
  }

  return NextResponse.json({
    id: row.id,
    status: row.status,
    target: row.target,
    progress: row.topaz_progress,
    cents: row.credit_cost,
    resultGenerationId: row.result_generation_id,
    error: row.status === 'failed' ? row.error_message : null,
  })
}
