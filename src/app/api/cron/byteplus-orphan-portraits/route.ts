/**
 * ENG-1693 — hourly dry run: log face pictures in the shared BytePlus library that production
 * never recorded (`byteplus-orphan-portraits.ts`). Deletes nothing.
 *
 * Production only: anywhere else, production's own pictures would look like orphans.
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { findOrphanPortraits } from '@/lib/ai/byteplus-orphan-portraits'

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (process.env.VERCEL_ENV !== 'production') {
    return NextResponse.json({ skipped: `not production (VERCEL_ENV=${process.env.VERCEL_ENV ?? 'unset'})` })
  }
  const reports = await findOrphanPortraits(await createServiceClient(), Date.now())
  for (const report of reports) {
    if (report.error) {
      console.error(`[byteplus-orphan-portraits] account=${report.account} stopped: ${report.error}`)
      continue
    }
    console.log(
      `[byteplus-orphan-portraits] dry-run account=${report.account} groups=${report.groups} listed=${report.listed}`
      + ` tracked=${report.tracked} too_new=${report.tooNew} no_time=${report.noTime} orphans=${report.orphans.length}`
      + ` complete=${report.complete} would_delete=${report.orphans.map(orphan => `${orphan.id}(${orphan.ageHours}h)`).join(',')}`,
    )
  }
  return NextResponse.json({ dryRun: true, reports })
}
