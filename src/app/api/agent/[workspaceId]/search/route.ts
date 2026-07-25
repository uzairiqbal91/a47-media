import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { queryInChunks } from '@/lib/db/query-in-chunks'
import { splitSnippet, stripSnippetMarks } from '@/lib/agent/chat-search'

/**
 * GET /api/agent/[workspaceId]/search?q=&limit=
 *
 * Full-text search over a workspace's chats (ENG-120). Covers EVERYONE's chats in the workspace,
 * archived included (R21) — each result carries an `archived` flag rather than being hidden. Only
 * human and agent TEXT turns are searchable (R20); tool_call / status / error rows are machine
 * chatter and are excluded by the RPC.
 *
 * ─── Tenancy (KTD6) ───
 *
 * `search_workspace_chats` is granted to `service_role` ONLY, precisely so it cannot be called
 * directly by a logged-in user with an arbitrary workspace id. This route is its only caller, it
 * runs after `resolveWorkspaceActor`, and it passes `actor.workspaceId` — the VERIFIED id off the
 * resolved actor, never the raw route param. Do not "simplify" that to `workspaceId`: the param is
 * attacker-controlled and only the resolver has checked it.
 */
export const maxDuration = 15
export const dynamic = 'force-dynamic'

/** v1 returns one ranked page. 50 is the plan's starting point, to be revisited against real data. */
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

interface SearchHit {
  conversation_id: string
  title: string
  message_id: string | null
  snippet: string | null
  sender_id: string | null
  created_at: string
  archived: boolean
  rank: number
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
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
  const q = (searchParams.get('q') ?? '').trim()
  const limit = Math.min(
    Math.max(parseInt(searchParams.get('limit') || String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  )

  // An empty query is 200 with no results, NOT a 400 (R25). The search box fires on clear, and a
  // 400 there would paint an error banner every time someone empties the field.
  if (!q) {
    return NextResponse.json({ results: [], query: '' })
  }

  const { data, error } = await client.rpc('search_workspace_chats', {
    p_workspace_id: actor.workspaceId,
    p_query: q,
    p_limit: limit,
  })

  if (error) {
    console.error('[agent/search] rpc error:', error.message)
    return NextResponse.json({ error: 'Search failed' }, { status: 500 })
  }

  const hits = (data ?? []) as SearchHit[]

  // Resolve human sender names through one chunked publishers lookup, matching the conversations and
  // messages routes. Agent turns and title matches carry no sender_id → no name.
  const senderIds = Array.from(
    new Set(hits.map((h) => h.sender_id).filter((id): id is string => Boolean(id))),
  )
  const nameById = new Map<string, string>()
  const senders = await queryInChunks(senderIds, async (chunk) => {
    const { data: rows } = await client
      .from('publishers')
      .select('id, display_name, name')
      .in('id', chunk)
    return rows ?? []
  })
  for (const p of senders) {
    nameById.set(p.id, p.display_name || p.name || 'Unknown')
  }

  const results = hits.map((h) => ({
    conversationId: h.conversation_id,
    title: h.title,
    // Null on a title-only match (KTD8) — the caller opens the chat without attempting a jump.
    messageId: h.message_id,
    snippet: stripSnippetMarks(h.snippet ?? ''),
    snippetSegments: splitSnippet(h.snippet ?? ''),
    senderName: h.sender_id ? nameById.get(h.sender_id) || 'Unknown' : null,
    createdAt: h.created_at,
    archived: h.archived === true,
  }))

  return NextResponse.json({ results, query: q })
}
