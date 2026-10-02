import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { loadConversationPieceLinks } from '@/lib/agent/chat-piece-links'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * GET /api/agent/[workspaceId]/conversations/[conversationId]/pieces
 *
 * ENG-1002 — the pieces this chat's requests made or changed, keyed by the message each one belongs
 * to, so every reply can open its piece. Read-only, and separate from `/messages` so the chat can
 * refresh the links when a piece lands without re-reconciling its transcript mid-turn.
 *
 * Same authorization as `/messages`: the viewer resolves on the workspace (owner | staff | allowlist)
 * and the conversation must belong to it.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string; conversationId: string }> },
) {
  const { workspaceId, conversationId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor

  const { data: conv } = await client
    .from('agent_conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (!conv) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })

  try {
    const links = await loadConversationPieceLinks(client, { workspaceId, conversationId })
    return NextResponse.json({ links })
  } catch (error) {
    console.error('[conversation pieces] lookup failed:', error)
    return NextResponse.json({ error: 'Failed to load pieces' }, { status: 500 })
  }
}
