import { NextRequest, NextResponse } from 'next/server'
import { resolveChatPreferenceActor } from '@/lib/chat-preferences/actor'
import { listLearnedHabits } from '@/lib/chat-preferences/store'

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * GET /api/clients/[workspaceId]/chat-preferences
 *
 * Any desk user (owner, staff, or allowlisted coworker). Rows are filtered to
 * this workspace id after `resolveWorkspaceActor`. Writes use the service
 * client; authenticated RLS on the table is still staff SELECT only.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const actor = await resolveChatPreferenceActor(workspaceId)
  if (!actor.ok) return actor.response

  try {
    const preferences = await listLearnedHabits(actor.session.client, actor.session.workspaceId)
    return NextResponse.json({ preferences })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load preferences'
    const missingTable = /workspace_chat_preferences/i.test(message) || /42P01/.test(message)
    console.error('[chat-preferences] list error:', message)
    return NextResponse.json(
      {
        error: missingTable
          ? 'Chat preferences table is missing. Apply supabase/migrations/20260817_workspace_chat_preferences.sql'
          : 'Failed to load preferences',
      },
      { status: 500 },
    )
  }
}
