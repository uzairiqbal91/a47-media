import { NextRequest, NextResponse } from 'next/server'
import { resolveChatPreferenceActor } from '@/lib/chat-preferences/actor'
import { loadLatestPreferenceLearningRun } from '@/lib/chat-preferences/consolidate'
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
    let last_run: {
      kind: string
      created_at: string
      added: number
      merged: number
      dropped: number
    } | null = null
    try {
      const latest = await loadLatestPreferenceLearningRun(
        actor.session.client,
        actor.session.workspaceId,
      )
      if (latest) {
        last_run = {
          kind: latest.kind,
          created_at: latest.created_at,
          added: latest.added_count,
          merged: latest.merged_count,
          dropped: latest.dropped_count,
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load the last learning run'
      console.error('[chat-preferences] last run error:', message)
    }
    return NextResponse.json({ preferences, last_run })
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
