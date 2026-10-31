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
import { pollHiggsfieldCustomerVideos } from '@/lib/ai/higgsfield-customer-settle'
import { advanceHiggsfieldPublisherJobs, hasHiggsfieldPublisherWork } from '@/lib/ai/power-studio-seedance-higgsfield'
import { hasGoogleNonterminalJobs, hasHiggsfieldCopyInFlight, hasPendingUnsubmittedJobs, hasProviderProcessingPolls, hasStuckDownloadingJobs, hasSubmitIndeterminateWork } from '@/lib/ai/video-generation-idle'
import { recoverStuckDownloadingJobs } from '@/lib/ai/recover-stuck-downloading'
import { settleIndeterminateSubmits } from '@/lib/ai/settle-indeterminate-submits'
import { advanceShowcaseRecreations, hasShowcaseRecreationWork } from '@/lib/dashboard/showcase-recreation'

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
  const hasPending = await hasPendingUnsubmittedJobs(client)
  const hasGoogle = await hasGoogleNonterminalJobs(client)
  // Power Studio rows carry executionRoute=higgsfield. Customer overflow rows do not.
  // A processing overflow row has a task id, so the pending probe does not see it.
  const hasPublisherHiggsfield = await hasHiggsfieldPublisherWork(client)
  const hasCustomerHiggsfield = (await hasProviderProcessingPolls(client, ['higgsfield']))
    || (await hasHiggsfieldCopyInFlight(client))
  const showcaseDue = await hasShowcaseRecreationWork(client)
  const hasIndeterminate = await hasSubmitIndeterminateWork(client)
  const hasStuckDownloading = await hasStuckDownloadingJobs(client)
  if (!hasPending && !hasGoogle && !hasPublisherHiggsfield && !hasCustomerHiggsfield && !showcaseDue && !hasIndeterminate && !hasStuckDownloading) {
    console.log('[ai-video-queue] skipped_idle')
    return NextResponse.json({
      success: true,
      skipped_idle: true,
      submitted: 0,
      failed: 0,
      skipped: 0,
      googleFallbackRendered: 0,
      googleFallbackFailed: 0,
      googleRecovered: 0,
      downloadingRecovered: 0,
      higgsfieldPolled: 0,
      higgsfieldChecked: 0,
      higgsfieldCompleted: 0,
      higgsfieldFailed: 0,
      indeterminateChecked: 0,
      indeterminateAdopted: 0,
      indeterminateRefunded: 0,
      indeterminateAlerted: 0,
    })
  }

  console.log('[ai-video-queue] Cron drain starting')

  const result = hasPending
    ? await drainPendingJobs(client)
    : { submitted: 0, failed: 0, skipped: 0 }

  // Stage-2 moderation fallback: render the Gemini Omni rows the drain loop skips (synchronous, no
  // submit/poll leg). Bounded to one per run. Runs BEFORE the recovery leg so a fresh Omni row is
  // rendered, not mistaken for a stranded one.
  const googleFallback = hasGoogle
    ? await submitGoogleFallbackJobs(client)
    : { rendered: 0, failed: 0 }

  // Recovery leg for synchronous google (Gemini) rows the drain loop intentionally skips —
  // fail + refund any that were orphaned 'pending' by a hard-killed request (never a live one).
  const googleRecovery = hasGoogle
    ? await recoverStuckGoogleJobs(client)
    : { recovered: 0 }

  // ENG-1781: a BytePlus/Kling/DashScope/fal row whose completion was cut off goes back to the poll crons.
  const downloadingRecovery = hasStuckDownloading
    ? await recoverStuckDownloadingJobs(client)
    : { recovered: 0 }

  const publisherHiggsfield = hasPublisherHiggsfield
    ? await advanceHiggsfieldPublisherJobs(client)
    : { polled: 0, completed: 0, failed: 0 }
  const customerHiggsfield = hasCustomerHiggsfield
    ? await pollHiggsfieldCustomerVideos(client)
    : { checked: 0, completed: 0, failed: 0 }
  // A showcase failure must not stop the customer settle below (ENG-1520). The logo burn is not
  // here at all: it runs on its own schedule in /api/internal/showcase-logo.
  let showcase = { published: 0, failed: 0, preview: 0, held: 0 }
  if (showcaseDue) {
    try {
      showcase = await advanceShowcaseRecreations(client)
    } catch (error) {
      console.error('[ai-video-queue] showcase step failed:', error)
    }
  }
  // Submits that got no answer (ENG-1335): adopt the provider's job, refund once it provably
  // doesn't exist, or alert ops. Never resends, never refunds on a timer.
  const indeterminate = hasIndeterminate
    ? await settleIndeterminateSubmits(client)
    : { checked: 0, adopted: 0, refunded: 0, alerted: 0 }

  console.log('[ai-video-queue] Cron drain complete:', {
    ...result,
    ...googleFallback,
    ...googleRecovery,
    downloadingRecovered: downloadingRecovery.recovered,
    publisherHiggsfield,
    customerHiggsfield,
    showcase,
    indeterminate,
  })

  return NextResponse.json({
    success: true,
    skipped_idle: false,
    ...result,
    googleFallbackRendered: googleFallback.rendered,
    googleFallbackFailed: googleFallback.failed,
    googleRecovered: googleRecovery.recovered,
    downloadingRecovered: downloadingRecovery.recovered,
    higgsfieldPolled: publisherHiggsfield.polled,
    higgsfieldChecked: customerHiggsfield.checked,
    higgsfieldCompleted: publisherHiggsfield.completed + customerHiggsfield.completed,
    higgsfieldFailed: publisherHiggsfield.failed + customerHiggsfield.failed,
    showcasePublished: showcase.published,
    showcaseFailed: showcase.failed,
    showcasePreview: showcase.preview ?? 0,
    showcaseHeld: showcase.held ?? 0,
    indeterminateChecked: indeterminate.checked,
    indeterminateAdopted: indeterminate.adopted,
    indeterminateRefunded: indeterminate.refunded,
    indeterminateAlerted: indeterminate.alerted,
  })
}
