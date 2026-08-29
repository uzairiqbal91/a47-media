import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { resolveOnboardingBoard } from '@/lib/clients/onboarding-board'
import { resolveRulesReviewState } from '@/lib/clients/rules-review-state'

/**
 * GET /api/clients/[workspaceId]/onboarding/board
 *
 * ENG-421 U6 (R6, R8; KTD7) — every board row's state, in one read.
 *
 * ONE route, not one per row. The client polls this at 8s while anything is non-terminal (the
 * `BrandSources` cadence), which is only affordable because a poll is a single request; seven
 * endpoints on a 8s timer would be 52 requests a minute per open board.
 *
 * The board is DERIVED — there is no status table. See `onboarding-board.ts` for why, and for why
 * a read that fails renders that row `unknown` rather than collapsing the board.
 *
 * Auth: staff via `createStaffWorkspaceSession` — the same gate as every other route on this
 * surface. `resolveOnboardingBoard` reads with the session's service client, which is what lets it
 * see `onboarding_chain_runs` and `guideline_regen_runs` (both service-role-write, staff-read).
 *
 * 200 → `{ rows, complete, anyInFlight, rulesReview }`
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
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

  const [board, rulesReview] = await Promise.all([
    resolveOnboardingBoard(session.client, workspaceId),
    // Carried on the same poll so the board's review notice and its rows can never disagree about
    // the same client, and so an 8s tick stays one request.
    resolveRulesReviewState(session.client, workspaceId),
  ])

  return NextResponse.json({ ...board, rulesReview })
}
