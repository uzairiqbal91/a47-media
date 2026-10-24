/**
 * ENG-1420 — the ENG-1362 farm watch, daily at 00:46 UTC (8:46 AM Malaysia). Replaces the Claude
 * scheduled task that ran the same query by hand.
 *
 * Reads the last 24 hours of signup and video signals and raises one urgent ops alert (Mission
 * Control, email, bell) when any threshold fires. `?test=1` raises a clearly marked test alert on its
 * own row instead, to prove the alert reaches people. Emails go out on production only.
 *
 * Observe only. Nothing here blocks, bans or limits anyone.
 */
import { NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import {
  FARM_WATCH_ALERT,
  FARM_WATCH_PROBE_ALERT,
  FARM_WATCH_TEST_ALERT,
  farmWatchMessage,
  firedConditions,
  readFarmWatchMetrics,
  type FarmWatchMetrics,
} from '@/lib/ops/farm-watch'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const test = new URL(request.url).searchParams.get('test') === '1'

  let metrics: FarmWatchMetrics | null = null
  let fired: string[] = []
  let alerted = false
  try {
    metrics = await readFarmWatchMetrics(service)
    fired = firedConditions(metrics)
    if (fired.length > 0 || test) {
      const result = await reportOpsAlert(service, {
        ...(test ? FARM_WATCH_TEST_ALERT : FARM_WATCH_ALERT),
        message: test
          ? 'TEST farm watch alert (ENG-1420) — ignore, then resolve it in Mission Control.'
          : farmWatchMessage(fired),
        context: { test, fired, metrics },
      })
      alerted = result.outcome !== 'dropped'
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[farm-watch] check failed:', message)
    await reportOpsAlert(service, {
      ...FARM_WATCH_PROBE_ALERT,
      message: `Could not run the daily farm watch: ${message}`,
      context: { error: message },
    })
  }

  return NextResponse.json({ test, metrics, fired, alerted })
}
