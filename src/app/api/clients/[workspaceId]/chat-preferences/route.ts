import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { listChatPreferences } from '@/lib/chat-preferences/store'

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * GET /api/clients/[workspaceId]/chat-preferences
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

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

  try {
    const preferences = await listChatPreferences(session.client, workspaceId)
    return NextResponse.json({ preferences })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load preferences'
    const missingTable = /workspace_chat_preferences/i.test(message) || /42P01/.test(message)
    console.error('[chat-preferences] list error:', message)
    return NextResponse.json(
      {
        error: missingTable
          ? 'Chat preferences table is missing — apply supabase/migrations/20260817_workspace_chat_preferences.sql'
          : 'Failed to load preferences',
      },
      { status: 500 },
    )
  }
}
