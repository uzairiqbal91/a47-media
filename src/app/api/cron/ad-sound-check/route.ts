import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { isApifyConfigured } from '@/lib/ingest/apify'
import { runAdSoundCheck } from '@/lib/ads/ad-sound-check'

/**
 * GET /api/cron/ad-sound-check — once a day (ENG-2480).
 *
 * Looks up how many TikTok videos use each sound in the competitor ad library. A sound is looked up
 * about weekly: only when its last count is six days old or more, so a day the time or the monthly
 * ceiling ran out is made up the next day. The rules and the money guards live in
 * `@/lib/ads/ad-sound-check`.
 */

export const maxDuration = 300

/** Kept back from `maxDuration` for the last batch's settle, its ledger row and the response. */
const TAIL_MARGIN_MS = 40 * 1000

export async function GET(req: NextRequest) {
  // FAIL CLOSED, the same form as every other cron here: with CRON_SECRET unset nobody gets in.
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!isApifyConfigured()) {
    return NextResponse.json({ ok: true, skipped: 'apify_not_configured' })
  }

  try {
    const summary = await runAdSoundCheck(await createServiceClient(), { budgetMs: maxDuration * 1000 - TAIL_MARGIN_MS })
    console.log(
      `[ad-sound-check] ${summary.skipped ?? 'ran'}: ${summary.sounds} sounds, ${summary.due} due, checked ${summary.checked}, `
      + `no result ${summary.noResult}, failed ${summary.failed}, unknown ${summary.unknown}, deferred ${summary.deferred}, `
      + `cost $${summary.costUsd.toFixed(4)}, month $${summary.spentThisMonthUsd?.toFixed(2) ?? '?'}`
      + (summary.paused ? `, paused: ${summary.paused}` : ''),
    )
    return NextResponse.json({ ok: true, ...summary })
  } catch (e) {
    console.error('[ad-sound-check] failed:', (e as Error).message)
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 })
  }
}
