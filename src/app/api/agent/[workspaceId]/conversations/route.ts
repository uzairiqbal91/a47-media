import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * GET /api/agent/[workspaceId]/conversations
 *
 * List recent conversations for a workspace, ordered by most recent first.
 * Returns title (or first user message as fallback) + created_at.
 *
 * Query params:
 *   limit — max conversations to return (default 20, max 50)
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor

  const { searchParams } = new URL(request.url)
  const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10) || 20, 50)

  // Fetch conversations
  const { data: conversations, error } = await client
    .from('agent_conversations')
    .select('id, title, created_at, started_by')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    console.error('[conversations] Query error:', error)
    return NextResponse.json({ error: 'Failed to fetch conversations' }, { status: 500 })
  }

  // Batch-fetch first user message for untitled conversations (fixes N+1)
  const untitled = (conversations || []).filter((c) => !c.title)
  const untitledIds = untitled.map((c) => c.id)
  const fallbackMap = new Map<string, string>()

  if (untitledIds.length > 0) {
    // Fetch first user message per conversation in a single query
    const { data: firstMessages } = await client
      .from('agent_messages')
      .select('conversation_id, content')
      .in('conversation_id', untitledIds)
      .eq('role', 'user')
      .order('created_at', { ascending: true })

    // Group by conversation_id, keep only the first
    for (const msg of firstMessages || []) {
      if (!fallbackMap.has(msg.conversation_id)) {
        const text = msg.content || ''
        fallbackMap.set(
          msg.conversation_id,
          text.slice(0, 60) + (text.length > 60 ? '...' : '')
        )
      }
    }
  }

  // Resolve owner names (R12) + compute the composer gate (R13). One batched publishers lookup.
  const ownerIds = Array.from(
    new Set(
      (conversations || [])
        .map((c) => c.started_by)
        .filter((id): id is string => Boolean(id)),
    ),
  )
  const ownerNameById = new Map<string, string>()
  if (ownerIds.length > 0) {
    const { data: owners } = await client
      .from('publishers')
      .select('id, display_name, name')
      .in('id', ownerIds)
    for (const p of owners || []) {
      ownerNameById.set(p.id, p.display_name || p.name || 'Unknown')
    }
  }

  const results = (conversations || []).map((conv) => ({
    id: conv.id,
    title: conv.title || fallbackMap.get(conv.id) || 'New conversation',
    created_at: conv.created_at,
    owner: conv.started_by
      ? { id: conv.started_by, name: ownerNameById.get(conv.started_by) || 'Unknown' }
      : null,
    // The workspace owner (via:'owner') may reply anywhere in their workspace; a legacy NULL-owner
    // thread is open; otherwise a staff viewer may reply only to a conversation they started (R13).
    canReply: actor.via === 'owner' || conv.started_by == null || conv.started_by === user.id,
  }))

  return NextResponse.json({ conversations: results })
}
