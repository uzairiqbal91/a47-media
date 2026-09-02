import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { applyOnboardingReceipt } from '@/lib/clients/apply-onboarding-receipt'

/**
 * POST /api/clients/[workspaceId]/onboarding/receipt
 *
 * ENG-421 U7 (R16, R19, R29; KTD6) — "Looks right — apply". The click that takes a client live.
 *
 * ─── A thin wrapper, deliberately ───
 *
 * The three writes live in `applyOnboardingReceipt` (ENG-477). They were inline here, and
 * `go-live-and-write` reached them with an internal `fetch` to this route — which reads its own
 * deployment's origin, can be answered by a preview's protection layer instead of by this handler,
 * and hands the caller only an HTTP status when the answer it needs (`live`) is a field in the body.
 * Both halves of that failed together in the end-to-end run on 2026-09-02.
 *
 * Moving the composition into a module keeps ENG-421's "single writer of `onboarded_at`" — one
 * implementation, two entry points — while letting the other caller invoke it as a function.
 *
 * ─── Partial success is reported, not swallowed (AE6b) ───
 *
 * A regeneration finishing between render and click makes the guideline approve return `stale`.
 * That is not a failure of the whole click: promotion and the constraints attestation landed, and
 * the response says so per-part. A retry completes the rest and duplicates nothing.
 *
 * Auth: staff via `createStaffWorkspaceSession`.
 *
 * 200 → `{ ok, live, parts: { promote, writing_limits, rules_review } }`
 * 400 → `{ error: 'nothing_to_apply' }` — no Master Lens version to promote
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

export const maxDuration = 120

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

  const result = await applyOnboardingReceipt(session.client, { workspaceId, userId: user.id })

  if (result.status === 'nothing_to_apply') {
    return NextResponse.json({ error: 'nothing_to_apply' }, { status: 400 })
  }

  return NextResponse.json({ ok: result.ok, live: result.live, parts: result.parts })
}
