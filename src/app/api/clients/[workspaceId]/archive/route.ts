import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { archiveWorkspace } from '@/lib/clients/archive-workspace'

/**
 * POST /api/clients/[workspaceId]/archive
 *
 * Soft-deletes a client workspace by setting `archived_at = now()`.
 * Archived workspaces are hidden from the index, return 404 on the detail
 * page, and return 403 on every /api/clients/[id]/* call (the existing
 * `createStaffWorkspaceSession` already filters them out).
 *
 * Staff-only. Any staff user can archive any client (matches the cross-staff
 * visibility model — Clients-section workspaces are shared between staff,
 * not owned by a single AM).
 *
 * Note: we do NOT use `createStaffWorkspaceSession` here because we want this
 * route to succeed exactly once. After the archive completes, subsequent
 * calls would 403 (the session helper filters archived rows). So we do the
 * staff gate inline and let the helper return `already_archived` on retry.
 */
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

  const { data: publisher, error: publisherErr } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisherErr) {
    console.error('[archive] staff check failed', publisherErr)
    return NextResponse.json(
      { error: 'staff_check_failed' },
      { status: 500 }
    )
  }
  if ((publisher as { is_staff?: boolean } | null)?.is_staff !== true) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const service = await createServiceClient()
  const result = await archiveWorkspace(service, {
    workspaceId,
    actorUserId: user.id,
  })

  if (result.status === 'not_found') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }
  if (result.status === 'already_archived') {
    return NextResponse.json({ error: 'already_archived' }, { status: 409 })
  }

  return NextResponse.json({
    workspaceId: result.workspaceId,
    archivedAt: result.archivedAt,
  })
}
