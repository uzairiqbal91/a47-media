import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { rollbackToVersion } from '@/lib/clients/editorial-guideline-rollback'
import { requireUuid, invalidBodyResponse } from '@/lib/api/validate-body'

/**
 * POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/rollback
 *
 * Copy-forward a prior version's `json_payload` into a NEW row with
 * `version_number = MAX + 1`. The source row is untouched. Approval state
 * does NOT transfer (R27) — the new row is `is_approved=false`.
 *
 * Body: `{ source_version_id: string }`
 *
 * 201 → new version row
 * 400 → bad body
 * 401 → unauthenticated
 * 403 → not staff, workspace missing / archived, guideline does not belong
 *       to this workspace, source version belongs to a different guideline,
 *       OR source version doesn't exist at all (B3 / api-005 — collapsed
 *       into the same envelope so a caller can't distinguish "doesn't exist"
 *       from "exists in a different workspace's guideline").
 */

type Params = {
  params: Promise<{ workspaceId: string; guidelineId: string }>
}

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, guidelineId } = await params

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
      { status: 403 },
    )
  }

  // ─── Verify guideline belongs to workspace ───
  const { data: parent } = await session.client
    .from('editorial_guidelines')
    .select('client_workspace_id')
    .eq('id', guidelineId)
    .maybeSingle()
  const parentRow = parent as { client_workspace_id?: string } | null
  if (!parentRow || parentRow.client_workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  // ─── Body validation (B3 / api-007 — uniform helpers) ───
  const rawBody = (await request.json().catch(() => ({}))) as Record<
    string,
    unknown
  >
  const sourceVersionResult = requireUuid(rawBody, 'source_version_id')
  if (!sourceVersionResult.ok) {
    return invalidBodyResponse({
      [rawBody.source_version_id === undefined ? 'missing' : 'wrong_type']: [
        'source_version_id',
      ],
    })
  }

  const result = await rollbackToVersion(session.client, {
    guidelineId,
    sourceVersionId: sourceVersionResult.value,
    createdByUserId: user.id,
  })

  // B3 / api-005: collapse `source_not_found` and `wrong_guideline` into the
  // same 403 envelope. The two cases are indistinguishable to a caller and
  // returning 404 vs 403 would let an attacker probe UUIDs to discover which
  // source_version_ids exist somewhere on the platform.
  if (
    result.status === 'source_not_found' ||
    result.status === 'wrong_guideline'
  ) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  return NextResponse.json(result.newVersion, { status: 201 })
}
