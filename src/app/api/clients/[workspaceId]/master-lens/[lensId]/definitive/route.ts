import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { markMasterDefinitive } from '@/lib/clients/master-lens-definitive'

/**
 * POST /api/clients/[workspaceId]/master-lens/[lensId]/definitive
 *
 * Promotes a Master Lens version to Definitive — the bar above which the
 * writer agent is allowed to publish autonomously. The atomic flip (clear
 * prior Definitive + set target Definitive + lens_id pointer + audit row)
 * runs inside the `promote_master_to_definitive` Postgres function.
 *
 * Body: `{ confirmed: true, target_version_id: string }`
 *   - `confirmed`: server-side guard that the UI's confirmation dialog OK
 *     was clicked. The dialog payload is required because Definitive
 *     unblocks autonomous publishing — a misclick on the wrong button must
 *     not promote the wrong version.
 *   - `target_version_id`: the version_id the AM saw at the moment they
 *     confirmed; if it's not the current draft anymore, we return 409.
 *
 * 200 → `{ definitive_version_id, definitive_at, am_name }`
 * 400 → bad body (confirmed !== true or missing target_version_id), or the
 *       workspace has am_user_id IS NULL (U6 — AM-required hard gate)
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 404 → target version not found
 * 409 → target version is no longer the current draft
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

  // ─── Body validation ───
  const body = (await request.json().catch(() => ({}))) as {
    confirmed?: unknown
    target_version_id?: unknown
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      { error: 'Confirmation required — body must include { confirmed: true }' },
      { status: 400 }
    )
  }
  if (typeof body.target_version_id !== 'string' || body.target_version_id.length === 0) {
    return NextResponse.json(
      { error: 'target_version_id is required (uuid string)' },
      { status: 400 }
    )
  }

  const result = await markMasterDefinitive(session.client, {
    workspaceId,
    lensId,
    targetVersionId: body.target_version_id,
    changedByUserId: user.id,
  })

  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'Target Master Lens version not found' },
      { status: 404 }
    )
  }
  if (result.status === 'stale') {
    return NextResponse.json(
      { error: 'Target version is no longer the current draft' },
      { status: 409 }
    )
  }
  if (result.status === 'no_am') {
    return NextResponse.json(
      {
        error:
          'Cannot mark Definitive without an Account Manager assigned. Set am_user_id on the workspace first.',
      },
      { status: 400 }
    )
  }
  if (result.status === 'already_definitive') {
    return NextResponse.json({
      definitive_version_id: result.definitiveVersionId,
      definitive_at: null,
      am_name: result.amName,
      already_definitive: true,
    })
  }

  return NextResponse.json({
    definitive_version_id: result.definitiveVersionId,
    definitive_at: result.definitiveAt,
    am_name: result.amName,
  })
}
