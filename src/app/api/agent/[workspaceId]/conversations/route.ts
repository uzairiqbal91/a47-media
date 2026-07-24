import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { queryInChunks } from '@/lib/db/query-in-chunks'

/**
 * GET /api/agent/[workspaceId]/conversations
 *
 * List conversations for a workspace. Two modes, one route (ENG-119):
 *   - default    — ACTIVE chats only (`archived_at IS NULL`), newest-created first.
 *   - ?archived=1 — ARCHIVED chats only, most-recently-archived first, each carrying who
 *                   retired it. Archiving never deletes anything (R17), so this view is the
 *                   full record, not a tombstone list.
 *
 * Returns title (or first user message as fallback), created_at, the conversation owner, the
 * viewer's reply gate, and the archive pair.
 *
 * Query params:
 *   limit    — max conversations to return (default 20, max 50)
 *   archived — '1' for the archived view; anything else (or absent) is the active list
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
  const archivedView = searchParams.get('archived') === '1'

  // Fetch conversations. The archived view orders by when it was ARCHIVED, not when it was created —
  // "what did I just retire?" is the question that view answers.
  const baseQuery = client
    .from('agent_conversations')
    .select('id, title, created_at, started_by, archived_at, archived_by')
    .eq('workspace_id', workspaceId)
  const { data: conversations, error } = await (archivedView
    ? baseQuery.not('archived_at', 'is', null).order('archived_at', { ascending: false })
    : baseQuery.is('archived_at', null).order('created_at', { ascending: false })
  ).limit(limit)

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

  // Resolve owner names (R12) AND archiver names (R14) + compute the composer gate (R13). Both sets
  // go through ONE batched publishers lookup — they overlap heavily in practice (people archive
  // their own chats), and a second round trip for the same table would be pure latency. Chunked
  // because the two sets union to up to 2× the page size, past the ~50-id PostgREST URL ceiling.
  const personIds = Array.from(
    new Set(
      (conversations || [])
        .flatMap((c) => [c.started_by, c.archived_by])
        .filter((id): id is string => Boolean(id)),
    ),
  )
  const nameById = new Map<string, string>()
  const people = await queryInChunks(personIds, async (chunk) => {
    const { data } = await client
      .from('publishers')
      .select('id, display_name, name')
      .in('id', chunk)
    return data ?? []
  })
  for (const p of people) {
    nameById.set(p.id, p.display_name || p.name || 'Unknown')
  }

  const results = (conversations || []).map((conv) => ({
    id: conv.id,
    title: conv.title || fallbackMap.get(conv.id) || 'New conversation',
    created_at: conv.created_at,
    owner: conv.started_by
      ? { id: conv.started_by, name: nameById.get(conv.started_by) || 'Unknown' }
      : null,
    // The workspace owner (via:'owner') may reply anywhere in their workspace; a legacy NULL-owner
    // thread is open; otherwise a staff viewer may reply only to a conversation they started (R13).
    canReply: actor.via === 'owner' || conv.started_by == null || conv.started_by === user.id,
    archived_at: conv.archived_at ?? null,
    // Null on an archived row is the KTD4 case, not a bug: the archiver's publisher row was deleted
    // and the FK's ON DELETE SET NULL degraded the attribution. The chat is still archived; it just
    // has no name on it. The UI must render that as "Archived" with no archiver, never as active.
    archivedBy: conv.archived_by
      ? { id: conv.archived_by, name: nameById.get(conv.archived_by) || 'Unknown' }
      : null,
  }))

  return NextResponse.json({ conversations: results })
}
