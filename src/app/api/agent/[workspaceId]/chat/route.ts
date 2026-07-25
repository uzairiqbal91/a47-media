import { NextRequest } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { runAgentLoop, type AgentSSEEvent } from '@/lib/agent/agent-loop'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { resolveWorkspaceReference } from '@/lib/workspace/workspace-references'
import {
  MAX_CHAT_ATTACHMENTS_PER_TURN,
  type ChatAttachmentRef,
} from '@/lib/agent/chat-attachments'

export const maxDuration = 300
// Force the streaming runtime — without this Next can optimize/buffer the response and the SSE
// events don't flush live.
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * POST /api/agent/[workspaceId]/chat
 *
 * SSE streaming endpoint for agent chat.
 * Creates conversation + task, runs agent loop inline, streams progress.
 *
 * Body:
 *   message: string — user's chat message (may be empty when attachments are present)
 *   conversation_id?: string — existing conversation (or creates new)
 *   attachments?: Array<{ path: string; name?: string }> — chat image uploads (plan 2026-07-22-004,
 *     U4/R11). Each `{bucket}/{path}` must pass the workspace reference guard — a sibling
 *     workspace's path, or anything that is not own-storage, 400s the whole send.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const body = await req.json()
  const { message, conversation_id: existingConversationId } = body

  // Plan 2026-07-22-004 (U4): shape-check attachments here (so an attachment-only send is
  // legal); the workspace-reference GUARD runs below, AFTER resolveWorkspaceActor (KTD3) —
  // an unauthorized prober must get the same 403 as always, not a validity oracle.
  const rawAttachments = Array.isArray(body.attachments) ? body.attachments : []
  if (rawAttachments.length > MAX_CHAT_ATTACHMENTS_PER_TURN) {
    return new Response(
      JSON.stringify({ error: `Too many attachments (max ${MAX_CHAT_ATTACHMENTS_PER_TURN} per message)` }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    )
  }

  if (typeof message !== 'string' || (message.trim().length === 0 && rawAttachments.length === 0)) {
    return new Response(JSON.stringify({ error: 'message is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // P2 fix: message length limit (prevents token cost abuse + DB bloat)
  if (message.trim().length > 10000) {
    return new Response(JSON.stringify({ error: 'Message too long (max 10,000 characters)' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // Authorize the actor explicitly — everything below this line runs on a service client,
  // which bypasses RLS. `created_by = actor OR is_staff(actor)`: the workspace layout is
  // already cross-staff, so gating the chat on the creator alone 404'd eight of ten staff
  // on a workspace they could see.
  // O6 hard gate folded into the resolve (#361): a workspace still onboarding cannot be driven by the
  // agent, even by a crafted request that skips the UI redirect. Grandfathered clients are 'onboarded' →
  // unaffected. workspaceActorErrorResponse emits the onboarding 403 for `not_onboarded`.
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // U4 attachment guard — AFTER authorization (KTD3): every attachment must be an own-storage
  // reference under THIS workspace's prefix. A sibling workspace's path, or anything that is not
  // own-storage, refuses the whole send before any task is created.
  const attachments: ChatAttachmentRef[] = []
  for (const raw of rawAttachments) {
    const path = typeof raw?.path === 'string' ? raw.path : ''
    const checked = resolveWorkspaceReference(path, workspaceId)
    if (!checked.ok) {
      return new Response(
        JSON.stringify({ error: 'An attachment is not one of this workspace’s uploads — re-attach it and try again.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      )
    }
    attachments.push({
      path: `${checked.ref.bucket}/${checked.ref.path}`,
      name: typeof raw?.name === 'string' ? raw.name.slice(0, 120) : undefined,
    })
  }

  const serviceClient = await createServiceClient()

  // P2 fix: per-workspace concurrent task limit (prevents cost amplification)
  const MAX_CONCURRENT_TASKS = 3
  const { count: activeTasks } = await serviceClient
    .from('agent_tasks')
    .select('*', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .in('status', ['pending', 'processing', 'executing'])

  if (activeTasks && activeTasks >= MAX_CONCURRENT_TASKS) {
    return new Response(JSON.stringify({
      error: `Too many active tasks (max ${MAX_CONCURRENT_TASKS}). Wait for current tasks to complete.`,
    }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // Get or create conversation
  let conversationId: string

  if (existingConversationId) {
    // Verify conversation belongs to workspace + read its owner for the staff post-guardrail (R13).
    const { data: conv } = await serviceClient
      .from('agent_conversations')
      .select('id, started_by, archived_at')
      .eq('id', existingConversationId)
      .eq('workspace_id', workspaceId)
      .single()

    if (!conv) {
      return new Response(JSON.stringify({ error: 'Conversation not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    // R13: a STAFF actor may only post into a conversation they started. The owner (`via: 'owner'`)
    // is unaffected on their own conversations. A legacy NULL `started_by` (pre-attribution thread)
    // is treated as open — a deliberate, bounded fail-open (matches the pre-migration state where
    // staff could post anywhere; the U7 migration lands before this deploys so new threads are owned).
    if (actor.via === 'staff' && conv.started_by && conv.started_by !== user.id) {
      return new Response(
        JSON.stringify({ error: 'This conversation was started by someone else — start a new chat to reply.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      )
    }
    // ENG-119: an archived chat is READ-ONLY. It stays fully readable (R17) and searchable, but a new
    // message must not land in it — the chat is hidden from the active list, so the reply would be
    // invisible to everyone including its author, and posting does NOT auto-restore. 409 rather than
    // 403 because this is a state conflict, not an authorization failure: the same actor may post here
    // the moment the chat is restored. The switcher also closes the composer client-side; this is the
    // enforcement, since the client guard is only an affordance.
    if (conv.archived_at) {
      return new Response(
        JSON.stringify({ error: 'This chat is archived — restore it to reply.' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      )
    }
    conversationId = conv.id
  } else {
    // Stamp the starter (R12). Server-managed: the U8 trigger blocks any non-service-role write of
    // `started_by`, so a client can neither forge nor clear it.
    const { data: newConv, error: convError } = await serviceClient
      .from('agent_conversations')
      .insert({ workspace_id: workspaceId, started_by: user.id })
      .select('id')
      .single()

    if (convError || !newConv) {
      return new Response(JSON.stringify({ error: 'Failed to create conversation' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    conversationId = newConv.id
  }

  // Create agent task (status: pending → processing).
  // `triggered_by` is the actor — the human who sent this message, never the workspace
  // creator. Every actor-scoped write downstream reads it (runs.publisher_id,
  // compliance_pieces.created_by), and the compliance gate's separation-of-duties check
  // needs it to be a real person, or "a different human approved this" means nothing.
  const { data: task, error: taskError } = await serviceClient
    .from('agent_tasks')
    .insert({
      workspace_id: workspaceId,
      triggered_by: user.id,
      trigger_type: 'chat',
      conversation_id: conversationId,
      status: 'processing',
      task_type: 'chat_response',
      input: { message: message.trim(), ...(attachments.length > 0 ? { attachments } : {}) },
    })
    .select('id')
    .single()

  if (taskError || !task) {
    return new Response(JSON.stringify({ error: 'Failed to create task' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  // Create SSE stream with abort detection
  const encoder = new TextEncoder()
  const abortController = new AbortController()
  const stream = new ReadableStream({
    async start(controller) {
      const writer = {
        write(event: AgentSSEEvent) {
          try {
            const data = JSON.stringify(event)
            controller.enqueue(encoder.encode(`data: ${data}\n\n`))
          } catch {
            // Stream might be closed
          }
        },
      }

      // Send conversation/task IDs as first event
      writer.write({
        type: 'status',
        message: JSON.stringify({
          conversationId,
          taskId: task.id,
        }),
      })

      try {
        await runAgentLoop({
          workspaceId,
          userId: user.id,
          conversationId,
          taskId: task.id,
          userMessage: message.trim(),
          attachments: attachments.length > 0 ? attachments : undefined,
          serviceClient,
          writer,
          signal: abortController.signal,
        })
      } catch (error) {
        writer.write({
          type: 'error',
          message: 'Agent loop failed unexpectedly',
          recoverable: false,
        })
        writer.write({ type: 'done', messageId: '' })
      }

      controller.close()
    },
    cancel() {
      // Client disconnected — abort the agent loop to stop wasting compute
      abortController.abort()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      // `no-transform` stops proxies from gzip-buffering the stream; `X-Accel-Buffering: no`
      // tells nginx/Vercel not to buffer it. Without these the whole event-stream is held until
      // the stream closes, so live status/tool/token events never render — the reply only appears
      // on a page refresh (which re-reads the persisted messages). This is the core fix.
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
