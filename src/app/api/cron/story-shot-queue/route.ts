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
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { drainStoryShots } from '@/lib/story-studio/drain-queued-shots'

// 300s (platform max): the drain submits queued shots via submitShotRender,
// bucket-bridging each shot's keyframe + references (and an existing motion
// board) before handing off to the provider. The generous budget keeps a slow
// batch from timing out mid-submit and orphaning an in-flight shot in
// `rendering`. The run-level lease below prevents the 60s schedule from
// overlapping a long run.
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  // Run-level lease: the 60s schedule can fire again before a slow drain
  // (maxDuration 120s) finishes. A second overlapping run would re-scan the same
  // queued/rendering rows; short-circuit it so only one drain runs at a time.
  const lock = await withAdvisoryLock(
    client,
    hashLockKey('story-shot-queue-drain'),
    () => drainStoryShots(client),
  )
  if (!lock.acquired) {
    console.log('[story-shot-queue] Drain already running — skipped this tick')
    return NextResponse.json({ success: true, skippedConcurrent: true })
  }
  console.log('[story-shot-queue] Cron drain complete:', lock.result)

  return NextResponse.json({ success: true, ...lock.result })
}
