/**
 * ENG-1250 — moves every active Topaz upscale toward its answer by reading its status at Topaz.
 * It never fails or refunds a job on age alone; a job Topaz cannot account for is held as
 * `checking` with an ops alert.
 */
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { reconcileUpscale, UPSCALE_ROW_COLUMNS, videoUpscaleEnabled, type UpscaleRow } from '@/lib/video-upscale/upscale-service'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const BATCH = 10

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  // Rows can exist only while the switch was on; finish them even after it is turned off.
  const service = await createServiceClient()
  const { data: rows, error } = await service
    .from('video_upscales')
    .select(UPSCALE_ROW_COLUMNS)
    .in('status', ['submitting', 'processing', 'checking', 'finishing'])
    .order('updated_at', { ascending: true })
    .limit(BATCH)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const outcomes: Record<string, string> = {}
  for (const row of rows ?? []) {
    outcomes[row.id] = await reconcileUpscale(service, row as UpscaleRow).catch((err) => {
      console.error(`[video-upscales cron] ${row.id}:`, err)
      return 'error'
    })
  }
  return NextResponse.json({ enabled: videoUpscaleEnabled(), checked: rows?.length ?? 0, outcomes })
}
