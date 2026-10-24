/**
 * ENG-1495 — moves every active background removal toward its answer by reading its status at
 * fal. It never fails or refunds a run on age alone; a run fal cannot account for is held as
 * `checking` with an ops alert.
 */
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import {
  ACTIVE_REMOVAL_STATUSES,
  backgroundRemovalEnabled,
  reconcileRemoval,
  REMOVAL_ROW_COLUMNS,
  type RemovalRow,
} from '@/lib/background-removal/removal-service'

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
    .from('background_removals')
    .select(REMOVAL_ROW_COLUMNS)
    .in('status', [...ACTIVE_REMOVAL_STATUSES])
    .order('updated_at', { ascending: true })
    .limit(BATCH)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const outcomes: Record<string, string> = {}
  for (const row of rows ?? []) {
    outcomes[row.id] = await reconcileRemoval(service, row as RemovalRow).catch((err) => {
      console.error(`[background-removals cron] ${row.id}:`, err)
      return 'error'
    })
  }
  return NextResponse.json({ enabled: backgroundRemovalEnabled(), checked: rows?.length ?? 0, outcomes })
}
