import { NextRequest, NextResponse } from 'next/server'

import { CHECK_AD_CATCH_UP_SINCE, settleExpiredCheckAdHolds } from '@/lib/mcp/check-ad-hold-cleanup'
import { createServiceClient } from '@/lib/supabase/server'

/**
 * GET /api/cron/check-ad-holds — every 15 minutes (ENG-2055).
 *
 * Gives back `check_ad` holds whose quote expired unfinished, once the ledger shows the charge landed
 * and nothing was given back on it, and the unused part of finished checks whose settle failed. The
 * rules, and why no running check can be refunded under, live in `@/lib/mcp/check-ad-hold-cleanup`.
 *
 * The one-off catch-up (Andre, 17 Nov) is the same call with `?catchUp=launch`: it reads back to when
 * `check_ad` opened to customers. When the reply has `nextAfter`, call again with `&after=<nextAfter>`
 * until it is null (the next page starts at it, and stays at any quote the refund cap deferred). Each call still gives back at most 25 holds, so repeat until `refunded` and
 * `deferred` are both 0.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  // FAIL CLOSED, the same form as every other cron here: with CRON_SECRET unset nobody gets in.
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const params = req.nextUrl.searchParams
  const catchUp = params.get('catchUp')
  if (catchUp !== null && catchUp !== 'launch') {
    return NextResponse.json({ ok: false, error: 'catchUp must be "launch"' }, { status: 400 })
  }
  const after = params.get('after')
  if (after !== null && Number.isNaN(Date.parse(after))) {
    return NextResponse.json({ ok: false, error: 'after must be a timestamp (a nextAfter value)' }, { status: 400 })
  }

  try {
    const summary = await settleExpiredCheckAdHolds(await createServiceClient(), {
      since: catchUp ? new Date(CHECK_AD_CATCH_UP_SINCE) : undefined,
      after,
    })
    console.log(
      `[check-ad-holds]${catchUp ? ' catch-up:' : ''} scanned ${summary.scanned}, finished checks ${summary.finishedChecks}, `
      + `refunded ${summary.refunded}, failed ${summary.failed}, `
      + `deferred ${summary.deferred}, unreadable ${summary.unreadable}, already closed ${summary.alreadyClosed}, `
      + `not charged ${summary.notCharged}, alerts resolved ${summary.alertsResolved}${summary.truncated ? ', more waiting' : ''}`,
    )
    return NextResponse.json({ ok: true, ...summary })
  } catch (e) {
    console.error('[check-ad-holds] failed:', (e as Error).message)
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 })
  }
}
