import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { promoteMasterLens } from '@/lib/clients/master-lens-definitive'
import { applyVoiceDraftWithoutReview } from '@/lib/clients/voice-draft-apply'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { hasOpenLensReviewFindings } from '@/lib/clients/lens-review-open-findings'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

/**
 * POST /api/clients/[workspaceId]/voice-guide/settle
 *
 * ENG-477 — the voice guide is settled when you leave screen 4. Nothing goes live.
 *
 * ─── Why this is its own route ───
 *
 * Andre, fourth run-through: *"Where in the house lens screen do we mark the house lens as
 * definitive? For me, something would become definitive once it passes the lens review."*
 *
 * Before this, the only thing that marked a voice guide Definitive was the receipt — the click that
 * also took the client live. So through screens 5 and 6 the guide sat unpromoted, and every surface
 * that checks for a definitive lens said so: the guideline screen showed "mark it Definitive first"
 * and its refresh control errored. The operator was being told to do something the flow gave them
 * no way to do.
 *
 * Settling is now where it belongs. Going live stays on screen 7, three screens later, with the
 * button that writes the first article.
 *
 * ─── The review is the bar, and it is checked HERE ───
 *
 * `hasOpenLensReviewFindings` is the same predicate `deriveChapters` uses to hold Next shut, asked
 * again at the write. The screen's gate is a courtesy to the operator; this one is the rule. Two
 * reasons it cannot be left to the UI alone: findings can be raised by a review that lands between
 * render and click, and a POST is reachable without the screen.
 *
 * ─── ENG-481 round 2: the second door, for LIVE workspaces only ───
 *
 * On a live workspace a saved voice edit is a held draft — the writer keeps the previous version
 * until the review is applied. "Apply without review" is the deliberate way past that hold, and
 * it is this route with `{ skipReview: true, versionId }`:
 *
 *   - LIVE only. The onboarding gate ENG-477 built (the voice will not release with open
 *     findings) must not gain a one-click bypass; a not-live workspace gets 409 `not_live`.
 *   - The caller names the version it rendered the button against. Two staffers can be on the
 *     same client: one saves a draft, the other clicks apply. Promoting "whatever is current"
 *     would put the first staffer's unreviewed words in front of the writer under the second's
 *     name. A mismatch is 409 `stale`: reload, read, decide again.
 *   - It promotes AND rebuilds the rules, through the same helper the review's apply uses.
 *
 * ─── No version id from the client, on the default path ───
 *
 * Resolved here, at click time, like the receipt's. "Definitive" is a claim about which document a
 * person read, so the id must come from the server's own answer to "which document is current",
 * never from the caller. (The live path above CHECKS the caller's id against that answer; it never
 * promotes an id the server did not resolve itself.)
 *
 * 200 → `{ ok: true, status }` — a promotion, or a version already promoted
 * 409 → `{ error: 'open_findings' }` — the review has findings nobody has resolved
 * 409 → `{ error: 'not_live' }` — skipReview asked on a workspace that is not live
 * 409 → `{ ok: false, status }` — the RPC refused (`no_am`, `stale`, `not_found`)
 * 400 → `{ error: 'no_voice_guide' }` — nothing to settle
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }
  const client = session.client

  const body = (await req.json().catch(() => ({}))) as { skipReview?: unknown; versionId?: unknown }
  const skipReview = body.skipReview === true
  const askedVersionId = typeof body.versionId === 'string' ? body.versionId : null

  const masterLens = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
  if (!masterLens) {
    return NextResponse.json({ error: 'no_voice_guide' }, { status: 400 })
  }

  if (skipReview) {
    // ENG-2131: the rules live in `applyVoiceDraftWithoutReview`, shared with staff applying from chat.
    const outcome = await applyVoiceDraftWithoutReview(client, {
      workspaceId,
      live: isWorkspaceUnlocked(
        (session.workspace as { onboarding_status?: string | null }).onboarding_status ?? null,
      ),
      askedVersionId,
      current: masterLens,
      actorUserId: user.id,
    })
    if (outcome.status === 'not_live') {
      return NextResponse.json(
        {
          error: 'not_live',
          detail: 'Applying without a review is only offered on a live client. Run the review here.',
        },
        { status: 409 },
      )
    }
    if (outcome.status === 'changed') {
      return NextResponse.json(
        {
          error: 'stale',
          detail: 'The voice guide changed since this page loaded. Reload, read it, and decide again.',
          current_version: outcome.currentVersion,
        },
        { status: 409 },
      )
    }
    if (outcome.status === 'refused') {
      // The screen renders `error`/`detail`; a body carrying only `status` gave the operator
      // "Could not apply the draft." with no cause, for three refusals that each want a
      // different next action.
      return NextResponse.json(
        {
          ok: false,
          status: outcome.reason,
          error: outcome.reason,
          detail:
            outcome.reason === 'no_am'
              ? 'Nobody is named as this client\u2019s account manager, so the draft cannot be put in front of the writer. Appoint one, then try again.'
              : outcome.reason === 'stale'
                ? 'Someone saved another change first. Reload, read the newest draft, and decide again.'
                : 'That version could not be found. Reload and try again.',
        },
        { status: 409 },
      )
    }
    return NextResponse.json({
      ok: true,
      status: 'promoted_without_review',
      regen_started: outcome.regenStarted,
    })
  }

  const openFindings = await hasOpenLensReviewFindings(client, workspaceId, {
    versionId: masterLens.versionId,
    versionNumber: masterLens.versionNumber,
  })
  if (openFindings) {
    return NextResponse.json(
      {
        error: 'open_findings',
        detail: 'The review on this voice guide still has findings nobody has decided on.',
      },
      { status: 409 },
    )
  }

  const promotion = await promoteMasterLens(client, {
    workspaceId,
    lensId: masterLens.lensId,
    targetVersionId: masterLens.versionId,
    changedByUserId: user.id,
  })

  // `already_definitive` is a success: leaving screen 4 twice settles the same document twice, and
  // the second time there is nothing to do. Anything else is reported with the RPC's own word,
  // because the two that can genuinely happen here need different actions from the operator —
  // `no_am` wants an account manager named, `stale` wants a refresh.
  const settled = promotion.status === 'ok' || promotion.status === 'already_definitive'

  return NextResponse.json(
    { ok: settled, status: promotion.status },
    { status: settled ? 200 : 409 },
  )
}
