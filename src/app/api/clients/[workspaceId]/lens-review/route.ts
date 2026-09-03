import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { enqueueLensReview } from '@/lib/clients/enqueue-lens-review'
import { findRunningLensReview, listLensReviewRuns } from '@/lib/clients/lens-review-reader'

/**
 * ENG-404 U12 (R20, R25; KD12, KTD10) — on-demand Master Lens review, and the review history.
 *
 * POST → start a review of the version THE WRITER READS.
 *
 *   KTD10, and the reason this route resolves the version instead of accepting one: an operator
 *   pressing "review this lens" is asking about the guidance their content is actually being written
 *   under. Reviewing the newest draft would answer a different question — and answer it in a way
 *   that reads as reassurance about live output while the live output follows something else.
 *
 *   The review is advisory (R24) and runs out-of-band, so this returns 202 with a run to watch,
 *   never a finding. The run row is inserted by the workflow, not here, so 202 means ACCEPTED —
 *   the caller polls GET until the run appears.
 *
 *   409 `already_running` when one is in flight for this lens.
 *
 * GET → the review history for this workspace's Master Lens, findings included (feeds U13's card).
 *
 * Auth: staff via `createStaffWorkspaceSession`, same as every other lens surface.
 */
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

async function authorise(workspaceId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { ok: false as const, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return { ok: false as const, response: staffSessionErrorResponse(session) }
  }
  return { ok: true as const, session, userId: user.id }
}

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response

  const lens = await findWorkspaceMasterLensId(auth.session.client, workspaceId)
  if (!lens.ok || !lens.lensId) {
    return NextResponse.json(
      { error: 'no_master_lens', detail: 'This client has no Master Lens to review yet.' },
      { status: 400 },
    )
  }

  const resolution = await resolveApprovedLensVersion(auth.session.client, lens.lensId)

  /**
   * ─── ENG-477: an unpromoted lens IS reviewable, during onboarding ───
   *
   * This used to refuse, on the reasoning that the route's contract is "review what the writer
   * reads", and for an unpromoted lens the writer reads nothing — so reviewing the draft would
   * answer a question nobody asked.
   *
   * That reasoning holds for a LIVE workspace and collapses for one still being onboarded, where
   * the lens is unpromoted BY DESIGN: go-live is now the last click of the flow, on the article
   * screen. Under the old rule the review could never run during onboarding at all. Reported from
   * the third run-through: *"there's an error message that says that this master lens has never
   * been promoted... There is no way for me to mark the master lens as definitive at all."* A dead
   * end, on a step the flow requires before it will let the operator move on.
   *
   * So the draft is reviewable, and the RUN SAYS SO — `reviewing_draft` rides on the response, and
   * the card labels it as a check of the draft rather than of what the writer reads. The contract
   * is kept by being stated accurately, not by refusing.
   *
   * A live workspace with an unpromoted lens is a different matter: there the writer really is
   * reading something else, and reviewing the draft under a label saying otherwise would be the
   * original defect. That case still refuses.
   */
  /**
   * ENG-481 round 2 — on a LIVE workspace a saved edit is held as a draft: the current version is
   * not the definitive one until the review is applied (or a staffer applies without one). The
   * review must therefore target the CURRENT version — the one the operator edited — never the
   * definitive row, which is the OLD voice. Reviewing the old row would produce a run whose apply
   * step compares against the current version and answers `lens_changed` forever.
   *
   * The former refusal ("mark it Definitive first, then review it") is gone with the model that
   * needed it: an unpromoted current version is now the normal state after any live edit.
   */
  const current = await getCurrentLensVersion(auth.session.client, { workspaceId, lensType: 'master' })
    .catch(() => null)
  const reviewingDraft =
    resolution.outcome === 'awaiting_promotion'
    || (resolution.outcome === 'definitive' && current !== null && current.versionId !== resolution.version.id)
  if (
    !reviewingDraft
    && resolution.outcome !== 'definitive'
    && resolution.outcome !== 'newest_current'
  ) {
    return NextResponse.json(
      { error: resolution.outcome === 'error' ? 'lens_read_failed' : 'no_master_lens' },
      { status: resolution.outcome === 'error' ? 500 : 400 },
    )
  }

  // Say so rather than answering 202 "started". The one-running-per-lens unique index means the
  // second run is refused inside the workflow, where the operator never sees it — so pressing
  // Review twice used to report a review that would never happen.
  const running = await findRunningLensReview(auth.session.client, workspaceId, lens.lensId)
  if (running) {
    return NextResponse.json(
      {
        error: 'already_running',
        run_id: running.id,
        detail: 'A review of this Lens is already running. Wait for it to finish.',
      },
      { status: 409 },
    )
  }

  /**
   * Which version to review.
   *
   * `awaiting_promotion` carries `version: null` by design — there IS no promoted version — so the
   * draft path resolves the current one itself rather than reading a field the type says is empty.
   * (A cast here would compile and then throw on the exact path this change exists to open.)
   */
  const target = reviewingDraft && current
    ? { id: current.versionId, version_number: current.versionNumber }
    : resolution.version
      ?? (current ? { id: current.versionId, version_number: current.versionNumber } : null)

  if (!target) {
    return NextResponse.json(
      { error: 'no_master_lens', detail: 'This client has no Master Lens to review yet.' },
      { status: 400 },
    )
  }

  const enqueued = await enqueueLensReview({
    workspaceId,
    lensId: lens.lensId,
    lensVersionId: target.id,
    trigger: 'on_demand',
  })

  // The one place a review-enqueue failure is REPORTED rather than swallowed: a human is standing
  // here waiting for it. The auto path stays silent because nobody asked it for anything.
  if (!enqueued.started) {
    return NextResponse.json(
      { error: 'enqueue_failed', detail: 'Could not start the review. Try again in a moment.' },
      { status: 503 },
    )
  }

  return NextResponse.json(
    {
      status: 'started',
      lens_id: lens.lensId,
      lens_version_id: target.id,
      lens_version_number: target.version_number,
      // The card labels the run honestly: a draft check, not a check of what the writer reads.
      reviewing_draft: reviewingDraft,
    },
    { status: 202 },
  )
}

/** The workspace's lifecycle status, however the session row spells it. */
function workspaceStatusOf(workspace: unknown): string | null {
  return (workspace as { onboarding_status?: string | null } | null)?.onboarding_status ?? null
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response

  const runs = await listLensReviewRuns(auth.session.client, workspaceId)
  return NextResponse.json({ runs })
}
