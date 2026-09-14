import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import {
  reapStaleLensReviews,
  deleteExpiredLensReviews,
  LENS_REVIEW_RETENTION_MONTHS,
} from '@/lib/clients/lens-review-engine'
import { reapStaleGuidelineRegens } from '@/lib/clients/guideline-regen-runs'
import { enqueueGuidelineRegen } from '@/lib/clients/enqueue-guideline-regen'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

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
 *  3. **Reap stale rulebook regenerations (ENG-421 U3 / KTD4).** Same failure, same shape: a
 *     regeneration stuck at `running` shows the Rules chapter "regenerating" forever AND, through
 *     the one-running unique index, blocks every future save from regenerating that client's
 *     rulebook. When the reaped run carried `rerun_requested`, the client's LAST lens edit never
 *     reached their rules — so the re-run is started here rather than waiting for them to save
 *     again to find out.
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
  const [reaped, deleted, staleRegens] = await Promise.all([
    reapStaleLensReviews(client).catch((err) => {
      console.error('[lens-review-maintenance] reap threw', { error: String(err) })
      return 0
    }),
    deleteExpiredLensReviews(client).catch((err) => {
      console.error('[lens-review-maintenance] retention threw', { error: String(err) })
      return 0
    }),
    reapStaleGuidelineRegens(client).catch((err) => {
      console.error('[lens-review-maintenance] regen reap threw', { error: String(err) })
      return []
    }),
  ])

  // Honour `rerun_requested` when reaping (KTD4). Serially and only for the flagged rows: this is
  // a 60-90s model call per client, and the reaper has no business starting a stampede of them.
  let regensRestarted = 0
  for (const run of staleRegens) {
    if (!run.rerunRequested || !run.startedByUserId) continue
    const { data: workspaceRow } = await client
      .from('client_workspaces')
      .select('onboarding_status')
      .eq('id', run.workspaceId)
      .eq('workspace_kind', 'standard')
      .maybeSingle()
    if (!workspaceRow) continue

    const current = await getCurrentLensVersion(client, {
      workspaceId: run.workspaceId,
      lensType: 'master',
    })
    if (!current) continue

    // Safe to read fresh here: unlike the save route, nothing in this flow has written
    // `onboarding_status` before this point.
    const live = isWorkspaceUnlocked(
      (workspaceRow as { onboarding_status?: string | null } | null)?.onboarding_status ?? null,
    )

    // ENG-481 round 2 — on a live workspace the current version may be a DRAFT held for review.
    // The workflow's first step promotes whatever version it is handed, so seeding it with the
    // draft would put an unreviewed voice in front of the writer from a maintenance cron. Rebuild
    // from the version the writer actually reads instead.
    let versionId = current.versionId
    if (live) {
      const approved = await resolveApprovedLensVersion(client, current.lensId).catch(() => null)
      if (!approved || approved.outcome !== 'definitive') continue
      versionId = approved.version.id
    }

    const { started } = await enqueueGuidelineRegen({
      workspaceId: run.workspaceId,
      lensId: current.lensId,
      versionId,
      savedByUserId: run.startedByUserId,
      savedFromLiveWorkspace: live,
    })
    if (started) regensRestarted += 1
  }

  const summary = {
    staleRunsFailed: reaped,
    expiredRunsDeleted: deleted,
    retentionMonths: LENS_REVIEW_RETENTION_MONTHS,
    staleRegensFailed: staleRegens.length,
    regensRestarted,
  }
  console.log('[lens-review-maintenance] completed', summary)
  return NextResponse.json(summary)
}
