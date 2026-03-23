import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createWorkspaceScopedClient } from '@/lib/workspace/workspace-scoped-client'

/**
 * GET /api/agent/[workspaceId]/conversations/[conversationId]/messages
 *
 * Fetch messages for a conversation, ordered chronologically.
 * Limited to last 200 messages.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string; conversationId: string }> }
) {
  const { workspaceId, conversationId } = await params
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

  // Verify conversation belongs to workspace
  const { data: conv } = await client
    .from('agent_conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('workspace_id', workspaceId)
    .single()

  if (!conv) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  // Fetch last 200 messages in reverse, then flip for chronological order
  const { data: messagesDesc, error } = await client
    .from('agent_messages')
    .select('id, role, message_type, content, metadata, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) {
    console.error('[messages] Query error:', error)
    return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 })
  }

  // Reverse to chronological + filter to displayable types
  const displayable = (messagesDesc || [])
    .reverse()
    .filter((m) => ['text', 'tool_call', 'error', 'status'].includes(m.message_type))

  return NextResponse.json({ messages: displayable })
}
