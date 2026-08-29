import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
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

  // `awaiting_promotion` is refused rather than quietly reviewing the draft. The route's contract is
  // "review what the writer reads", and for an unpromoted lens the writer reads NOTHING — a review
  // of the draft would answer a question the operator did not ask, under a label saying otherwise.
  if (resolution.outcome === 'awaiting_promotion') {
    return NextResponse.json(
      {
        error: 'awaiting_promotion',
        detail:
          'This Master Lens has never been promoted, so the writer is not reading it yet. '
          + 'Mark it Definitive first, then review it.',
      },
      { status: 409 },
    )
  }
  if (resolution.outcome !== 'definitive' && resolution.outcome !== 'newest_current') {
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

  const enqueued = await enqueueLensReview({
    workspaceId,
    lensId: lens.lensId,
    lensVersionId: resolution.version.id,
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
      lens_version_id: resolution.version.id,
      lens_version_number: resolution.version.version_number,
    },
    { status: 202 },
  )
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response

  const runs = await listLensReviewRuns(auth.session.client, workspaceId)
  return NextResponse.json({ runs })
}
