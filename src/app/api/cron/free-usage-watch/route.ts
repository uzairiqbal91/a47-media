/**
 * ENG-1422 — the free-usage watch, hourly at :55 so the last run of a UTC day covers all but its
 * final five minutes.
 *
 * 1. Adds up today's (UTC) vendor cost of free usage and raises one urgent ops alert (Mission
 *    Control, email, bell) once it reaches $20. The ENG-1362 farm ran six days before anyone noticed.
 *    One static dedupe key: the alert bumps while it stays open, and reopens (and emails again) on a
 *    later breach after someone resolves it.
 * 2. Deletes `signup_events` rows older than 90 days.
 *
 * Observe only. Nothing here blocks, pauses or limits anyone.
 */
import { NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import {
  FREE_TIER_DAILY_ALERT_USD,
  FREE_TIER_SPEND_ALERT,
  FREE_TIER_SPEND_PROBE_ALERT,
  freeTierSpendMessage,
  readFreeTierSpend,
  utcDayStart,
  type FreeTierSpend,
} from '@/lib/ops/free-tier-spend'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const now = new Date()
  const day = utcDayStart(now)

  let spend: FreeTierSpend | null = null
  let alerted = false
  try {
    spend = await readFreeTierSpend(service, day, now)
    if (spend.usd >= FREE_TIER_DAILY_ALERT_USD) {
      const result = await reportOpsAlert(service, {
        ...FREE_TIER_SPEND_ALERT,
        message: freeTierSpendMessage(spend, day),
        context: {
          day: day.toISOString().slice(0, 10),
          usd: spend.usd,
          users: spend.users,
          thresholdUsd: FREE_TIER_DAILY_ALERT_USD,
          topUsers: spend.top,
        },
      })
      alerted = result.outcome !== 'dropped'
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[free-usage-watch] spend check failed:', message)
    await reportOpsAlert(service, {
      ...FREE_TIER_SPEND_PROBE_ALERT,
      message: `Could not measure today's free-usage spend: ${message}`,
      context: { error: message },
    })
  }

  let pruned: number | null = null
  const { data: prunedRows, error: pruneError } = await service.rpc('prune_signup_events')
  if (pruneError) console.error('[free-usage-watch] signup_events prune failed:', pruneError.message)
  else pruned = Number(prunedRows ?? 0)

  return NextResponse.json({
    usd: spend?.usd ?? null,
    users: spend?.users ?? null,
    thresholdUsd: FREE_TIER_DAILY_ALERT_USD,
    alerted,
    pruned,
  })
}
