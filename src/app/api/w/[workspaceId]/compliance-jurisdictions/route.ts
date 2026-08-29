import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { listSelectableJurisdictionPairs } from '@/lib/compliance/jurisdiction-pairs'

/**
 * GET /api/w/[workspaceId]/compliance-jurisdictions  (ENG-404 U4 — R5, R6)
 *
 * The country → regulator pairs an operator may choose for this client. The pairs ARE the approved,
 * current, baseline rulebooks (see `jurisdiction-pairs.ts`), so a pick can never land on a regime
 * whose rules do not exist — the failure that left the one regulated workspace in production unable
 * to load its rules at all.
 *
 * ─── Why this is workspace-scoped when the answer is not ───
 *
 * The list is identical for every client. The route is still scoped and gated exactly like its
 * siblings (`onboarding-basics`, the guideline routes) because KTD6's rule is that every route this
 * plan adds authorises the same way, in the same place. A workspace-agnostic route would be one
 * more shape to remember when the next auth change sweeps this directory — and the six-publish-
 * surfaces incident is what that costs.
 *
 * 200 → { countries: [{ countryCode, countryName, regulators: [{ jurisdictionKey, regulatorCode, regulatorName }] }] }
 *       An EMPTY list is a valid answer and the correct state at rollout: nothing is approved yet.
 * 401 → unauthenticated · 403 → not staff / workspace missing
 */

export const maxDuration = 15

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, { params }: Params) {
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

  try {
    const countries = await listSelectableJurisdictionPairs(session.client)
    return NextResponse.json({ countries })
  } catch (err) {
    // Fail loud rather than returning an empty list: "nothing is approved yet" and "the lookup
    // broke" must not look identical to the operator, because the first is fixed by approving a
    // rulebook and the second is not fixed by anything they can do.
    console.error('[compliance-jurisdictions] failed to list selectable pairs', {
      workspaceId,
      error: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: 'Failed to load jurisdictions' }, { status: 500 })
  }
}
