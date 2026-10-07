import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { notifyWeeklyLimitReached } from '@/lib/usage/limit-email'

/**
 * ENG-1142 (b) — sweep for "you've used all of this week's usage" emails.
 *
 * The ONLY sender of this email. It claims people whose week has stayed used up for 10+ minutes
 * (a hold that settles down or a refunded failed job never qualifies), at most once per weekly
 * window, through claim_usage_limit_emails. A crash between claim and send loses that week's
 * email — accepted; the in-app banner still shows.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const BATCH = 50

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const sent = await notifyWeeklyLimitReached(service, { limit: BATCH })
  return NextResponse.json({ sent })
}
