import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  reconcileReframe,
  REFRAME_ROW_COLUMNS,
  videoReframeEnabled,
  type ReframeRow,
} from '@/lib/video-reframe/reframe-service'

export const maxDuration = 300

const ACTIVE = new Set(['submitting', 'processing', 'checking', 'finishing'])
/** A watching browser reads fal at most this often; the cron covers everyone else. */
const RECHECK_MS = 20_000

// GET /api/v1/video-reframes/[id] — the caller's reframe; nudges a stale active one forward.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!videoReframeEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const read = () => service
    .from('video_reframes')
    .select(`${REFRAME_ROW_COLUMNS}, error_message, result_generation_id, last_checked_at, credits_refunded`)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  let { data: row } = await read()
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const lastChecked = row.last_checked_at ? Date.parse(row.last_checked_at) : 0
  if (ACTIVE.has(row.status) && Date.now() - lastChecked > RECHECK_MS) {
    await reconcileReframe(service, row as ReframeRow).catch((error) =>
      console.error(`[video-reframe] reconcile of ${id} failed:`, error),
    )
    row = (await read()).data ?? row
  }

  return NextResponse.json({
    id: row.id,
    status: row.status,
    mode: row.mode,
    aspectRatio: row.aspect_ratio,
    cents: row.credit_cost,
    refunded: row.credits_refunded,
    resultGenerationId: row.result_generation_id,
    error: row.status === 'failed' ? row.error_message : null,
  })
}
