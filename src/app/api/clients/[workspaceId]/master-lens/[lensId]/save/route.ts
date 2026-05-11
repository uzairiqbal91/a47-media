import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { saveMasterLens } from '@/lib/clients/master-lens-saver'
import {
  requireNumber,
  requireString,
  invalidBodyResponse,
} from '@/lib/api/validate-body'

/**
 * POST /api/clients/[workspaceId]/master-lens/[lensId]/save
 *
 * Persists an in-place edit to the workspace's current Master Lens version.
 * If the current version is Definitive the new version inherits the
 * Definitive flag (per origin Key Decision); otherwise it stays a draft.
 *
 * Optimistic locking via `expected_version` — a 409 with the latest
 * version number is returned when the AM raced another save.
 *
 * Body: `{ master_lens_md: string, expected_version: number }`
 *
 * 200 → `{ version_id, version_number, master_lens_md, is_definitive }`
 * 400 → bad body (missing fields, wrong types)
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 404 → lens row has no current version (master never generated)
 * 409 → `{ error: 'stale', current_version }` — version mismatch (canonical
 *       envelope mirrors `editorial-guideline/[id]/save` per B3 / api-001)
 * 500 → re-validation of the supplied markdown failed (`missing[]` lists gaps)
 */

type Params = { params: Promise<{ workspaceId: string; lensId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, lensId } = await params

  // ─── Auth ───
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // ─── Staff cross-access ───
  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 }
    )
  }

  // ─── Body validation (B3 / api-007 — uniform helpers) ───
  const rawBody = (await request.json().catch(() => ({}))) as Record<
    string,
    unknown
  >
  const masterLensMdResult = requireString(rawBody, 'master_lens_md')
  const expectedVersionResult = requireNumber(rawBody, 'expected_version')

  const missing: string[] = []
  const wrongType: string[] = []
  if (!masterLensMdResult.ok) {
    ;(rawBody.master_lens_md === undefined ? missing : wrongType).push(
      'master_lens_md',
    )
  }
  if (!expectedVersionResult.ok) {
    ;(rawBody.expected_version === undefined ? missing : wrongType).push(
      'expected_version',
    )
  }
  if (missing.length > 0 || wrongType.length > 0) {
    return invalidBodyResponse({ missing, wrong_type: wrongType })
  }
  if (!masterLensMdResult.ok || !expectedVersionResult.ok) {
    return invalidBodyResponse({}) // unreachable
  }
  if (masterLensMdResult.value.trim().length === 0) {
    return invalidBodyResponse({
      wrong_type: ['master_lens_md'],
      message: 'master_lens_md must be a non-empty string',
    })
  }

  const result = await saveMasterLens(session.client, {
    workspaceId,
    lensId,
    expectedVersion: expectedVersionResult.value,
    masterLensMd: masterLensMdResult.value,
    changedByUserId: user.id,
  })

  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'Master Lens has no current version for this lens_id' },
      { status: 404 }
    )
  }
  if (result.status === 'stale') {
    // Canonical CAS-409 envelope (B3 / api-001) — mirrors
    // editorial-guideline/[id]/save so consumers get one shape across the
    // Clients API.
    return NextResponse.json(
      { error: 'stale', current_version: result.currentVersion },
      { status: 409 }
    )
  }
  if (result.status === 'validation_error') {
    return NextResponse.json(
      {
        error: 'Master Lens markdown missing required structural components',
        missing: result.missing,
      },
      { status: 500 }
    )
  }

  return NextResponse.json({
    version_id: result.versionId,
    version_number: result.versionNumber,
    master_lens_md: result.masterLensMd,
    is_definitive: result.isDefinitive,
  })
}
