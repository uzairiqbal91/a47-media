/**
 * ENG-1249 — moves every active AI fill reframe toward its answer by reading its status at fal.
 * It never fails or refunds a job on age alone; a job fal cannot account for is held as
 * `checking` with an ops alert.
 */
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { reconcileReframe, REFRAME_ROW_COLUMNS, videoReframeEnabled, type ReframeRow } from '@/lib/video-reframe/reframe-service'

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
    .from('video_reframes')
    .select(REFRAME_ROW_COLUMNS)
    .eq('mode', 'ai_fill')
    .in('status', ['submitting', 'processing', 'checking', 'finishing'])
    .order('updated_at', { ascending: true })
    .limit(BATCH)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const outcomes: Record<string, string> = {}
  for (const row of rows ?? []) {
    outcomes[row.id] = await reconcileReframe(service, row as ReframeRow).catch((err) => {
      console.error(`[video-reframes cron] ${row.id}:`, err)
      return 'error'
    })
  }
  return NextResponse.json({ enabled: videoReframeEnabled(), checked: rows?.length ?? 0, outcomes })
}
