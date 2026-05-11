import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { rollbackToVersion } from '@/lib/clients/editorial-guideline-rollback'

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
 * 403 → not staff, workspace missing / archived, or guideline does not
 *       belong to this workspace, or source version belongs to a different
 *       guideline (cross-workspace probe)
 * 404 → source version not found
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

  // ─── Body validation ───
  const body = (await request.json().catch(() => ({}))) as {
    source_version_id?: unknown
  }
  if (
    typeof body.source_version_id !== 'string' ||
    body.source_version_id.length === 0
  ) {
    return NextResponse.json(
      { error: 'source_version_id is required (uuid string)' },
      { status: 400 },
    )
  }

  const result = await rollbackToVersion(session.client, {
    guidelineId,
    sourceVersionId: body.source_version_id,
    createdByUserId: user.id,
  })

  if (result.status === 'source_not_found') {
    return NextResponse.json(
      { error: 'Source version not found' },
      { status: 404 },
    )
  }
  if (result.status === 'wrong_guideline') {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  return NextResponse.json(result.newVersion, { status: 201 })
}
