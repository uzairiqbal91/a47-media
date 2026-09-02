import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { promoteMasterLens } from '@/lib/clients/master-lens-definitive'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { hasOpenLensReviewFindings } from '@/lib/clients/lens-review-open-findings'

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
 * ─── No version id from the client ───
 *
 * Resolved here, at click time, like the receipt's. "Definitive" is a claim about which document a
 * person read, so the id must come from the server's own answer to "which document is current",
 * never from the caller.
 *
 * 200 → `{ ok: true, status }` — a promotion, or a version already promoted
 * 409 → `{ error: 'open_findings' }` — the review has findings nobody has resolved
 * 409 → `{ ok: false, status }` — the RPC refused (`no_am`, `stale`, `not_found`)
 * 400 → `{ error: 'no_voice_guide' }` — nothing to settle
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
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

  const masterLens = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
  if (!masterLens) {
    return NextResponse.json({ error: 'no_voice_guide' }, { status: 400 })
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
