import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createWorkspaceScopedClient } from '@/lib/workspace/workspace-scoped-client'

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

  let client
  try {
    ({ client } = await createWorkspaceScopedClient(workspaceId, user.id))
  } catch {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
  }

  const { searchParams } = new URL(request.url)
  const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10) || 20, 50)

  // Fetch conversations
  const { data: conversations, error } = await client
    .from('agent_conversations')
    .select('id, title, created_at')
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

  const results = (conversations || []).map((conv) => ({
    id: conv.id,
    title: conv.title || fallbackMap.get(conv.id) || 'New conversation',
    created_at: conv.created_at,
  }))

  return NextResponse.json({ conversations: results })
}
