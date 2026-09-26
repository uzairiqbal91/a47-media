/**
 * Studio queue cron (ENG-721) — every minute (vercel.json).
 *
 * Reconciles rows the webhook did not close (poll Higgsfield, copy outputs home, give up on
 * stranded ones), then drains waiting rows into free slots. Idle minutes return before touching
 * Higgsfield.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { isHiggsfieldConfigured } from '@/lib/studio/higgsfield-client'
import { drainQueue, hasActiveWork, reconcileRendering } from '@/lib/studio/queue'
import { sweepIncomingClips } from '@/lib/studio/storage'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  // Once an hour, idle or not: clip uploads nobody finalized (ENG-831).
  if (new Date().getUTCMinutes() === 23) {
    const swept = await sweepIncomingClips(client).catch((err) => {
      console.error('[studio-queue] incoming clip sweep failed', err instanceof Error ? err.message : err)
      return 0
    })
    if (swept > 0) console.log('[studio-queue] swept incoming clips', { swept })
  }
  if (!(await hasActiveWork(client))) {
    console.log('[studio-queue] skipped_idle')
    return NextResponse.json({ success: true, skipped_idle: true })
  }
  if (!isHiggsfieldConfigured()) {
    console.error('[studio-queue] HIGGSFIELD_API_KEY is not an ID:SECRET pair; work is waiting')
    return NextResponse.json({ success: false, error: 'not_configured' }, { status: 500 })
  }

  const reconciled = await reconcileRendering(client)
  const drained = await drainQueue(client)
  console.log('[studio-queue] pass', { reconciled, drained })
  return NextResponse.json({ success: true, reconciled, drained })
}
