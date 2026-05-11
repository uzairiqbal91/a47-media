import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'

/**
 * POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve
 *
 * Flips `is_approved=true` on the current draft via CAS UPDATE, snapshots
 * approver name + ISO timestamp + rendered markdown + `version_at_approval`,
 * and writes an audit row. Idempotent: already-approved → 200 with the same
 * row shape (not 409).
 *
 * Body: `{ expected_version: number, version_id: string }`
 *
 * 200 → updated version row (also returned on `already_approved`)
 * 400 → bad body, or version not current draft
 * 401 → unauthenticated
 * 403 → not staff, workspace missing / archived, or version doesn't belong
 *       to this guideline / workspace
 * 404 → version not found
 * 409 → `{ error: 'stale', current_version }` — CAS lost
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
    expected_version?: unknown
    version_id?: unknown
  }
  if (
    typeof body.expected_version !== 'number' ||
    !Number.isFinite(body.expected_version)
  ) {
    return NextResponse.json(
      { error: 'expected_version is required (number)' },
      { status: 400 },
    )
  }
  if (typeof body.version_id !== 'string' || body.version_id.length === 0) {
    return NextResponse.json(
      { error: 'version_id is required (uuid string)' },
      { status: 400 },
    )
  }

  // ─── Verify version belongs to guideline ───
  const { data: targetVersion } = await session.client
    .from('editorial_guideline_versions')
    .select('id, editorial_guideline_id')
    .eq('id', body.version_id)
    .maybeSingle()

  const target = targetVersion as
    | { id: string; editorial_guideline_id: string }
    | null
  if (!target) {
    return NextResponse.json(
      { error: 'Editorial guideline version not found' },
      { status: 404 },
    )
  }
  if (target.editorial_guideline_id !== guidelineId) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  // ─── Resolve approver display name (best-effort) ───
  let approverDisplayName = 'Unknown'
  const { data: publisher } = await session.client
    .from('publishers')
    .select('name, display_name')
    .eq('id', user.id)
    .maybeSingle()
  if (publisher) {
    const row = publisher as {
      name: string | null
      display_name: string | null
    }
    approverDisplayName = row.display_name || row.name || 'Unknown'
  }

  const result = await approveCurrentVersion(session.client, {
    versionId: body.version_id,
    approverUserId: user.id,
    approverDisplayName,
    expectedVersion: body.expected_version,
    sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
  })

  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'Editorial guideline version not found' },
      { status: 404 },
    )
  }
  if (result.status === 'not_current') {
    return NextResponse.json(
      { error: 'not_current' },
      { status: 400 },
    )
  }
  if (result.status === 'stale') {
    // C-011: include current_version_id so the client can navigate to the
    // new current row when a rollback raced. The version_number on its own
    // is misleading if the now-current row is a DIFFERENT row entirely.
    return NextResponse.json(
      {
        error: 'stale',
        current_version: result.currentVersion,
        current_version_id: result.currentVersionId,
      },
      { status: 409 },
    )
  }
  if (result.status === 'already_approved') {
    // Idempotent — re-read the row so the client can render the same shape
    // as the ok path.
    const { data: row } = await session.client
      .from('editorial_guideline_versions')
      .select('*')
      .eq('id', body.version_id)
      .maybeSingle()
    const v = row as
      | {
          id: string
          version: number
          version_number: number
          approved_at: string | null
          approved_by_name: string | null
          version_at_approval: number | null
          rendered_markdown: string | null
          json_payload: unknown
        }
      | null
    if (!v) {
      return NextResponse.json(
        { error: 'Editorial guideline version not found' },
        { status: 404 },
      )
    }
    return NextResponse.json({
      status: 'already_approved',
      version_id: v.id,
      version: v.version,
      version_number: v.version_number,
      approved_at: v.approved_at,
      approved_by_name: v.approved_by_name,
      version_at_approval: v.version_at_approval,
      rendered_markdown: v.rendered_markdown,
      json_payload: v.json_payload,
    })
  }

  const ok = result.version as {
    id: string
    version: number
    version_number: number
    approved_at: string | null
    approved_by_name: string | null
    version_at_approval: number | null
    rendered_markdown: string | null
    json_payload: unknown
  }

  return NextResponse.json({
    status: 'ok',
    version_id: ok.id,
    version: ok.version,
    version_number: ok.version_number,
    approved_at: ok.approved_at,
    approved_by_name: ok.approved_by_name,
    version_at_approval: ok.version_at_approval,
    rendered_markdown: ok.rendered_markdown,
    json_payload: ok.json_payload,
  })
}
