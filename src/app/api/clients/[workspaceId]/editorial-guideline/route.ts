// Auth model: staff-only for v1. Service-to-service auth deferred to the
// downstream newsroom plan (see docs/plans/2026-05-11-004-feat-editorial-guideline-pipeline-plan.md).
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { getCurrentApprovedVersion } from '@/lib/clients/editorial-guideline-persistence'

/**
 * GET /api/clients/[workspaceId]/editorial-guideline
 *
 * Export endpoint: returns the current Approved version's `structured_json`
 * + `rendered_markdown` (R21). Falls back to the most recent Approved row
 * when the current draft is post-Approved but not yet re-Approved (R20).
 *
 * 200 → `{ structured_json, rendered_markdown, approved_at, approved_by_name, version_number, schema_version }`
 * 401 → unauthenticated
 * 403 → not staff, or workspace missing / archived
 * 404 → `{ error: 'no_approved_version' }` — no version has been Approved
 */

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

  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  const row = await getCurrentApprovedVersion(session.client, { workspaceId })
  if (!row) {
    return NextResponse.json({ error: 'no_approved_version' }, { status: 404 })
  }

  return NextResponse.json({
    structured_json: row.json_payload,
    rendered_markdown: row.rendered_markdown,
    approved_at: row.approved_at,
    approved_by_name: row.approved_by_name,
    version_number: row.version_number,
    schema_version: 1,
  })
}
