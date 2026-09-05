import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { applyLensReview } from '@/lib/clients/lens-review-apply'
import type { DraftPromotionOutcome } from '@/lib/clients/lens-draft-promotion'

/**
 * ENG-404 U13 (R22, R23, R24; KD14, KD19; KTD10) — finish the walk-through.
 *
 * Every accepted rewrite lands as ONE new lens version. The new version inherits `is_definitive`
 * and the client's confirmed writer constraints from the version it replaces, so an onboarded
 * client's writer reads it immediately, an onboarding client's stays a draft their AM promotes, and
 * neither loses the rules they agreed to. Nothing here touches `onboarding_status` or promotion.
 *
 * 200 → applied, or nothing to apply
 * 409 → `run_not_finished` / `already_finished` / `undecided_findings` — the walk-through is not in
 *       a state that can be applied. Refusals, not no-ops: the "nothing to apply" path stamps
 *       `walkthrough_finished_at`, which LOCKS every card permanently.
 * 409 → `lens_changed` — the lens moved since the review ran; re-run the review (KTD10)
 * 422 → `invalid_result` / `passage_missing` — the accepted set cannot be applied; nothing written
 */
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string; runId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, runId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) return staffSessionErrorResponse(session)

  const result = await applyLensReview(session.client, {
    workspaceId,
    runId,
    actorUserId: user.id,
  })

  switch (result.status) {
    case 'ok':
      return NextResponse.json({
        status: 'ok',
        version_id: result.versionId,
        version_number: result.versionNumber,
        is_definitive: result.isDefinitive,
        applied: result.applied,
        ...promotionFields(result.promotion),
      })
    case 'nothing_to_apply':
      return NextResponse.json({
        status: 'nothing_to_apply',
        applied: 0,
        ...promotionFields(result.promotion),
      })
    case 'run_not_found':
      return NextResponse.json({ error: 'not_found' }, { status: 404 })
    case 'run_not_finished':
      return NextResponse.json(
        {
          error: 'run_not_finished',
          run_status: result.runStatus,
          detail:
            result.runStatus === 'running'
              ? 'This review is still reading the Lens. Wait for it to finish, then walk the cards.'
              : 'This review did not finish, so there is nothing to apply. Run the review again.',
        },
        { status: 409 },
      )
    case 'already_finished':
      return NextResponse.json(
        {
          error: 'already_finished',
          detail: 'This review has already been finished. Run a new review to make further changes.',
        },
        { status: 409 },
      )
    case 'undecided_findings':
      return NextResponse.json(
        {
          error: 'undecided_findings',
          undecided: result.undecided,
          detail:
            `${result.undecided} suggestion${result.undecided === 1 ? ' is' : 's are'} still undecided. `
            + 'Accept or reject each one before finishing — nothing was saved.',
        },
        { status: 409 },
      )
    case 'lens_changed':
      return NextResponse.json(
        {
          error: 'lens_changed',
          current_version: result.currentVersion,
          detail:
            'The Master Lens changed since this review ran, so these suggestions may no longer '
            + 'match the wording. Nothing was saved — run the review again.',
        },
        { status: 409 },
      )
    case 'passage_missing':
      return NextResponse.json(
        {
          error: 'passage_missing',
          finding_id: result.findingId,
          detail:
            'One accepted suggestion points at wording that is no longer in the Lens. Nothing was '
            + 'saved — run the review again.',
        },
        { status: 422 },
      )
    case 'invalid_result':
      return NextResponse.json(
        {
          error: 'invalid_result',
          missing: result.missing,
          detail:
            'Applying these suggestions would remove a section the Lens needs: '
            + `${result.missing.join(', ')}. Nothing was saved.`,
        },
        { status: 422 },
      )
  }
}

/**
 * ENG-481 round 2 — what the promotion did, in the response.
 *
 * On a live workspace applying (or clearing) a review is what puts the held draft in front of the
 * writer. That promotion can legitimately refuse: `no_am` when nobody is named to attribute it to,
 * `stale` when a newer save arrived first, `not_found` when the version is gone. Returning 200
 * with no mention of it told the operator the draft was live when it was not — they would go back
 * to a rail still reading "Draft, not live" with nothing saying why.
 *
 * `null` means the workspace is not live: onboarding promotes on settle, and there is nothing to
 * report here.
 */
function promotionFields(
  promotion: DraftPromotionOutcome | null,
): Record<string, unknown> {
  if (!promotion) return {}
  if (promotion.status === 'promoted') {
    return { promotion: 'promoted', regen_started: promotion.regenStarted }
  }
  const detail =
    promotion.status === 'no_am'
      ? 'The voice guide was updated, but nobody is named as this client\u2019s account manager, so it could not be put in front of the writer. Appoint one, then apply without review.'
      : promotion.status === 'stale'
        ? 'The voice guide was updated, but someone saved another change first, so it was not put in front of the writer. Reload and apply the newest draft.'
        : 'The voice guide was updated, but the version could not be found to put in front of the writer. Reload and try again.'
  return { promotion: promotion.status, promotion_detail: detail }
}
