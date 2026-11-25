import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { autoCheckMode, runDueAutoChecks } from '@/lib/ads/auto-check-ad'
import { liveAutoCheckDeps } from '@/lib/ads/auto-check-live'
import { createServiceClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/** A download, one model call (about a minute) and maybe a remake start, for up to 2 ads. */
export const maxDuration = 300

function authorized(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  const left = Buffer.from(request.headers.get('authorization') ?? '')
  const right = Buffer.from(`Bearer ${cronSecret}`)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** ENG-2049: the automatic check (and staff-brand remake) for make_ad ads, and start_video ads from a plan (ENG-2349), that are due. */
export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // Off unless AD_AUTO_CHECK_ENABLED is check or remake: nothing is read, checked or spent.
  if (autoCheckMode() === 'off') return NextResponse.json({ idle: true, off: true })
  try {
    const service = await createServiceClient()
    const outcomes = await runDueAutoChecks(liveAutoCheckDeps(service))
    if (outcomes === 'off') return NextResponse.json({ idle: true, off: true })
    if (outcomes === 'missing') return NextResponse.json({ idle: true, note: 'ad_auto_checks is not there yet' })
    if (outcomes === 'error') return NextResponse.json({ error: 'due ads could not be read' }, { status: 500 })
    return NextResponse.json({ idle: outcomes.length === 0, outcomes })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Automatic ad check failed'
    console.error('[ad-auto-check] run failed', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
