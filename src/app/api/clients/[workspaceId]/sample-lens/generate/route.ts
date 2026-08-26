import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { generateSampleLensForClient } from '@/lib/clients/sample-lens-generator'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'

/**
 * POST /api/clients/[workspaceId]/sample-lens/generate
 *
 * Generates a Sample House Lens for the given client workspace from a list of
 * writing samples. Persists the result as a new `lens_versions` row with
 * `lens_type = 'sample'`, marking any prior sample versions stale.
 *
 * Auth: caller must be authenticated AND staff (`is_staff(uid) = true`). Staff
 * gate is enforced by `createStaffWorkspaceClient`, which also returns a
 * service-role client scoped to the verified workspace — RLS bypass is safe
 * here because staff membership is already verified at the route boundary.
 *
 * Body: `{ samples: string[] }` — at least 3 entries of at least 100 chars
 * each. Empty / short entries are dropped before counting.
 *
 * 201 → `{ lens_id, version_id, version_number, json_payload }` — new row
 *        created (B3 / api-002 — matches editorial-guideline generate)
 * 400 → invalid body (too few or too short samples)
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 409 → `{ error: 'generate_in_progress' }` — another Sample Lens generate
 *        is already running for this workspace (B4 / rel-003 advisory lock).
 * 422 → `{ error: 'validation_error', details: { missing } }` — AI output
 *        missing required sections (permanent — do NOT retry; B3 / api-010)
 * 500 → AI generation failed (transient `{ error: 'AI generation failed', detail }`)
 */
export const maxDuration = 180

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  // Auth (route-level)
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Staff cross-access guard — verifies is_staff(uid) AND workspace exists.
  const staffSession = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!staffSession.ok) {
    return staffSessionErrorResponse(staffSession)
  }

  const body = await request.json().catch(() => ({}))
  const samples: unknown = (body as { samples?: unknown })?.samples

  // ─── In-flight lock (B4 / rel-003): serialise concurrent Sample Lens
  //      generates per workspace.
  const lockKey = hashLockKey(`${workspaceId}:sample_lens:generate`)
  const locked = await withAdvisoryLock(staffSession.client, lockKey, async () => {
    const result = await generateSampleLensForClient({
      client: staffSession.client,
      workspaceId,
      workspaceName: staffSession.workspace.name as string,
      userId: user.id,
      samples,
    })

    // ENG-421 U2 (R10): interview questions follow the sample voice with no button in between.
    // Enqueued, not run inline — question generation is its own 180s model call and this handler
    // has already spent its budget. `enqueueOnboardingChain` never throws, so a workflow service
    // that is down cannot lose the lens this request just generated.
    if (result.ok) {
      await enqueueOnboardingChain({
        workspaceId,
        actorUserId: user.id,
        stage: 'interview_questions',
      })
    }

    return NextResponse.json(result.body, { status: result.status })
  })

  if (!locked.acquired) {
    return NextResponse.json(
      { error: 'generate_in_progress' },
      { status: 409 }
    )
  }
  return locked.result
}
