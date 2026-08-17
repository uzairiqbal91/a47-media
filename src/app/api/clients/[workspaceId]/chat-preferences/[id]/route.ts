import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { deleteChatPreference } from '@/lib/chat-preferences/store'

type Params = { params: Promise<{ workspaceId: string; id: string }> }

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * DELETE /api/clients/[workspaceId]/chat-preferences/[id]
 */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { workspaceId, id: preferenceId } = await params

  if (!UUID_RE.test(preferenceId)) {
    return NextResponse.json({ error: 'Invalid preference id' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const result = await deleteChatPreference(session.client, {
    workspaceId,
    preferenceId,
  })
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }

  return NextResponse.json({ ok: true })
}
