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

export const maxDuration = 120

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

  // Recovery leg for synchronous google (Gemini) rows the drain loop intentionally skips —
  // fail + refund any that were orphaned 'pending' by a hard-killed request (never a live one).
  const googleRecovery = await recoverStuckGoogleJobs(client)

  console.log('[ai-video-queue] Cron drain complete:', { ...result, ...googleRecovery })

  return NextResponse.json({
    success: true,
    ...result,
    googleRecovered: googleRecovery.recovered,
  })
}
