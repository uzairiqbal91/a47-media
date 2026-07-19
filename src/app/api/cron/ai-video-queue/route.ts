/**
 * Queue drain cron — safety net for the AI video queue.
 * Triggered by Vercel Cron every 60s (defined in vercel.json).
 * Submits pending video jobs to BytePlus as slots open.
 *
 * Primary drain happens via webhook/poll completion triggers.
 * This cron catches any jobs missed by those triggers.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { drainPendingJobs, recoverStuckGoogleJobs } from '@/lib/ai/drain-pending-jobs'
import { submitGoogleFallbackJobs } from '@/lib/ai/submit-google-fallback'

// 300s (was 120): the stage-2 Gemini Omni fallback renders synchronously in-request (~generate +
// reupload), like the AI-videos route (also 300). CAS claims mean overlapping cron runs never
// double-render, and a run killed mid-render leaves a 'processing' row that recoverStuckGoogleJobs
// reclaims. Fast path (no fallback rows) still returns in well under a second.
export const maxDuration = 300

export async function GET(request: NextRequest) {
  // Auth: verify Vercel Cron secret
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  console.log('[ai-video-queue] Cron drain starting')

  const result = await drainPendingJobs(client)

  // Stage-2 moderation fallback: render the Gemini Omni rows the drain loop skips (synchronous, no
  // submit/poll leg). Bounded to one per run. Runs BEFORE the recovery leg so a fresh Omni row is
  // rendered, not mistaken for a stranded one.
  const googleFallback = await submitGoogleFallbackJobs(client)

  // Recovery leg for synchronous google (Gemini) rows the drain loop intentionally skips —
  // fail + refund any that were orphaned 'pending' by a hard-killed request (never a live one).
  const googleRecovery = await recoverStuckGoogleJobs(client)

  console.log('[ai-video-queue] Cron drain complete:', { ...result, ...googleFallback, ...googleRecovery })

  return NextResponse.json({
    success: true,
    ...result,
    googleFallbackRendered: googleFallback.rendered,
    googleFallbackFailed: googleFallback.failed,
    googleRecovered: googleRecovery.recovered,
  })
}
