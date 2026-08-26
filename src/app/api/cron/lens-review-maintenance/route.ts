import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import {
  reapStaleLensReviews,
  deleteExpiredLensReviews,
  LENS_REVIEW_RETENTION_MONTHS,
} from '@/lib/clients/lens-review-engine'

/**
 * ENG-404 U12 (R25; KD22) — housekeeping for Master Lens reviews.
 *
 * Two jobs, one route, because both are cheap indexed statements and a second cron slot would buy
 * nothing:
 *
 *  1. **Reap stale runs.** A worker that died mid-review leaves a row stuck at `running`. That is
 *     not only a badge that says "in progress" forever — the one-running-per-lens unique index means
 *     it also blocks every future review of that lens. The badge and the block are the same bug.
 *
 *  2. **Retention.** Runs older than the window are deleted; findings cascade, taking their stored
 *     client quotes with them.
 *
 * Runs hourly. A stuck review is therefore unreviewable for at most the staleness window plus an
 * hour, which is fine for an advisory check whose on-demand route already reports `already_running`
 * honestly rather than pretending to start a second one.
 */
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()

  // Independent: a failure in one must not skip the other. Both already log and return 0 rather
  // than throwing, so this is belt and braces around a future change to either.
  const [reaped, deleted] = await Promise.all([
    reapStaleLensReviews(client).catch((err) => {
      console.error('[lens-review-maintenance] reap threw', { error: String(err) })
      return 0
    }),
    deleteExpiredLensReviews(client).catch((err) => {
      console.error('[lens-review-maintenance] retention threw', { error: String(err) })
      return 0
    }),
  ])

  console.log('[lens-review-maintenance] completed', {
    staleRunsFailed: reaped,
    expiredRunsDeleted: deleted,
    retentionMonths: LENS_REVIEW_RETENTION_MONTHS,
  })
  return NextResponse.json({
    staleRunsFailed: reaped,
    expiredRunsDeleted: deleted,
    retentionMonths: LENS_REVIEW_RETENTION_MONTHS,
  })
}
