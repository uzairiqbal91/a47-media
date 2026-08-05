import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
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
  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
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

  // ─── The lens must belong to THIS workspace (U9a · R17, AE6) ───
  //
  // `lensId` comes off the URL and the session above is is_staff-WIDE — it proves the caller may act
  // on `workspaceId`, not that this lens has anything to do with it. Promotion now takes a workspace
  // live, so an unchecked pair lets a staff caller promote any lens under any workspace's URL and
  // unlock that workspace. The unlock write derives its workspace from the lens row rather than from
  // the URL, so the mismatch would unlock the LENS's workspace while the operator was looking at
  // another one — this refuses the pair outright instead.
  const { data: lensRow, error: lensErr } = await session.client
    .from('lenses')
    .select('id, client_workspace_id, lens_type')
    .eq('id', lensId)
    .maybeSingle()

  if (lensErr) {
    return NextResponse.json({ error: 'Lens lookup failed' }, { status: 500 })
  }
  const lens = lensRow as {
    client_workspace_id?: string | null
    lens_type?: string | null
  } | null
  if (!lens || lens.client_workspace_id !== workspaceId || lens.lens_type !== 'master') {
    return NextResponse.json(
      { error: 'Lens does not belong to this workspace', code: 'lens_workspace_mismatch' },
      { status: 403 }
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
      // R32's retry lands HERE, on the already-definitive branch — the RPC returns early without
      // touching the workspace, so this arm carrying a real unlock outcome is what makes a retry a
      // recovery rather than a no-op that reports success.
      unlock: result.unlock,
    })
  }

  return NextResponse.json({
    definitive_version_id: result.definitiveVersionId,
    definitive_at: result.definitiveAt,
    am_name: result.amName,
    unlock: result.unlock,
  })
}
