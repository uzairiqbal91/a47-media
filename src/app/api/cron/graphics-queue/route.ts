/**
 * Graphics queue drain (ENG-179 U2).
 *
 * Renders the graphics that `generateContentForRun` left at `awaiting_image`, so a ~3m41s image can
 * never again be held open by a chat turn against a 300s ceiling.
 *
 * Triggered by Vercel Cron every minute (`vercel.json`). Vercel crons run on PRODUCTION deployments
 * only — nothing here is exercisable on a preview; use `vercel crons run /api/cron/graphics-queue`
 * to trigger it on demand rather than waiting for a tick.
 *
 * Auth: Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { drainGraphicsQueue, hasAwaitingGraphics } from '@/lib/content/graphics-queue'

/**
 * 300s, matching the AI-video queue. `generateInfographicImage` bounds itself to 270s (210s render +
 * 60s post-process), so one render provably fits with margin; `MAX_GRAPHICS_PER_TICK` is 1 for
 * exactly that reason. CAS claims mean overlapping ticks never double-render, and a tick killed
 * mid-render leaves a `rendering` row the stranded-work reaper reclaims on its own longer window.
 */
export const maxDuration = 300

export async function GET(request: NextRequest) {
  // The `!cronSecret` arm is the load-bearing half and the repo's standing pattern: without it an
  // UNSET `CRON_SECRET` interpolates to the literal `Bearer undefined`, which any caller can send —
  // so the environment most likely to be misconfigured is exactly the one where this endpoint, which
  // spends money on image renders, becomes unauthenticated.
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  if (!(await hasAwaitingGraphics(client))) {
    console.log('[graphics-queue] skipped_idle')
    return NextResponse.json({
      success: true,
      skipped_idle: true,
      claimed: 0,
      rendered: 0,
      requeued: 0,
      failed: 0,
      skipped: 0,
      unresolved: 0,
    })
  }

  const result = await drainGraphicsQueue(client)

  if (result.claimed || result.skipped) {
    console.log('[graphics-queue] drain complete:', result)
  }

  return NextResponse.json({ success: true, skipped_idle: false, ...result })
}
