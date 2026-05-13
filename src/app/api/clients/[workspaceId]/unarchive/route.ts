import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { unarchiveWorkspace } from '@/lib/clients/archive-workspace'

/**
 * POST /api/clients/[workspaceId]/unarchive
 *
 * Reverses a prior archive by clearing `archived_at`. The workspace becomes
 * visible in the main index again and its detail page + APIs re-enable.
 *
 * Staff-only. Inlines the staff gate (rather than using
 * `createStaffWorkspaceSession`) because the session helper filters archived
 * rows out — by definition this route operates on those.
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
    console.error('[unarchive] staff check failed', publisherErr)
    return NextResponse.json(
      { error: 'staff_check_failed' },
      { status: 500 }
    )
  }
  if ((publisher as { is_staff?: boolean } | null)?.is_staff !== true) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const service = await createServiceClient()
  const result = await unarchiveWorkspace(service, {
    workspaceId,
    actorUserId: user.id,
  })

  if (result.status === 'not_found') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }
  if (result.status === 'not_archived') {
    return NextResponse.json({ error: 'not_archived' }, { status: 409 })
  }

  return NextResponse.json({
    workspaceId: result.workspaceId,
    unarchivedAt: result.unarchivedAt,
  })
}
