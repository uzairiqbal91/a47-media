import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { generateQaLensForClient } from '@/lib/clients/qa-lens-generator'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'

/**
 * POST /api/clients/[workspaceId]/interview/generate-qa-lens
 *
 * Synthesises a Q&A House Lens from the AM-captured interview answers and
 * persists it as a new `lens_versions` row with `lens_type = 'qa'`. The
 * Master Lens (U7) will merge sample + qa later — nothing auto-fires here.
 *
 * Auth: staff via `createStaffWorkspaceClient`. Body: none.
 *
 * 201 → `{ lens_id, version_id, version_number, json_payload }` — new row
 *        created (B3 / api-002 — matches editorial-guideline generate)
 * 400 → no interview row, or any of the 6 captured answers missing
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 422 → `{ error: 'validation_error', details: { missing } }` — AI output
 *        failed shape validation (permanent — do NOT retry; per B3 / api-010)
 * 500 → `{ error: 'ai_error', detail }` — transient AI failure
 */

export const maxDuration = 180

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

  const workspace = session.workspace as {
    name: string
    editorial_owner_name: string | null
    primary_beats: string[] | null
  }

  // ─── In-flight lock (B4 / rel-003): serialise concurrent Q&A Lens generates
  //      per workspace. Mirrors the master-lens/generate pattern so a
  //      double-click or retry from the chained orchestration doesn't double
  //      bill LLM time or race on lens_versions inserts.
  const lockKey = hashLockKey(`${workspaceId}:qa_lens:generate`)
  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    const result = await generateQaLensForClient(session.client, {
      workspaceId,
      workspaceName: workspace.name,
      createdByUserId: user.id,
      clientMetadata: {
        publication_name: workspace.name,
        editorial_owner_name: workspace.editorial_owner_name ?? null,
        primary_beats: workspace.primary_beats ?? [],
      },
    })

    if (result.status === 'no_interview') {
      return NextResponse.json(
        { error: 'No interview in progress for this workspace' },
        { status: 400 }
      )
    }
    if (result.status === 'incomplete_answers') {
      return NextResponse.json(
        {
          error: 'Captured answers are incomplete',
          missing: result.missing,
        },
        { status: 400 }
      )
    }
    if (result.status === 'ai_error') {
      return NextResponse.json(
        { error: 'AI generation failed', detail: result.message },
        { status: 500 }
      )
    }
    if (result.status === 'validation_error') {
      // B3 / api-010: permanent validation failures return 422 (Unprocessable
      // Entity). Clients should NOT retry.
      return NextResponse.json(
        {
          error: 'validation_error',
          details: { missing: result.missing },
        },
        { status: 422 }
      )
    }

    // B3 / api-002: new row creation returns 201 (matches editorial-guideline).
    return NextResponse.json(
      {
        lens_id: result.lensId,
        version_id: result.versionId,
        version_number: result.versionNumber,
        json_payload: result.jsonPayload,
      },
      { status: 201 }
    )
  })

  if (!locked.acquired) {
    return NextResponse.json(
      { error: 'generate_in_progress' },
      { status: 409 }
    )
  }
  return locked.result
}
