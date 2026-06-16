/**
 * Story Studio shot-queue drain cron — server-side safety net.
 * Triggered by Vercel Cron every 60s (defined in vercel.json).
 *
 * The interactive client loop (useEpisodeStatus) only submits queued shots
 * while its tab is visible, so a closed/abandoned episode would otherwise
 * strand queued shots forever. This drains them: submits eligible queued
 * shots (respecting the per-user 2-cap) and resets ineligible ones to 'none'.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { drainQueuedShots } from '@/lib/story-studio/drain-queued-shots'

export const maxDuration = 120

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  const result = await drainQueuedShots(client)
  console.log('[story-shot-queue] Cron drain complete:', result)

  return NextResponse.json({ success: true, ...result })
}
