import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { getGuidelineVersionHistory } from '@/lib/clients/editorial-guideline-persistence'

/**
 * GET /api/clients/[workspaceId]/editorial-guideline-versions
 *
 * Version history for the AM-facing history accordion. Mirrors the shape of
 * `GET /api/clients/[workspaceId]/lens-versions` — sorted `version_number
 * DESC`, creator display names batch-resolved.
 *
 * 200 → `{ versions: Array<{ id, version_number, is_current, is_approved,
 *        approved_by_name, approved_at, version_at_approval, version,
 *        json_payload, rendered_markdown, created_at, created_by_name }> }`
 *        B3 / api-004: `created_by` raw UUID is intentionally omitted —
 *        mirrors lens-versions which only exposes `created_by_name`.
 * 401 → unauthenticated
 * 403 → not staff, or workspace missing / archived
 * 500 → unexpected DB error during history lookup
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

  try {
    const versions = await getGuidelineVersionHistory(session.client, {
      workspaceId,
    })
    return NextResponse.json({ versions })
  } catch (err) {
    return NextResponse.json(
      {
        error: 'Failed to load editorial guideline versions',
        detail: (err as Error).message,
      },
      { status: 500 },
    )
  }
}
