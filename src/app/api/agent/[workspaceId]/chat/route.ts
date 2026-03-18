import { NextRequest } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { runAgentLoop, type AgentSSEEvent } from '@/lib/agent/agent-loop'

export const maxDuration = 300

/**
 * POST /api/agent/[workspaceId]/chat
 *
 * SSE streaming endpoint for agent chat.
 * Creates conversation + task, runs agent loop inline, streams progress.
 *
 * Body:
 *   message: string — user's chat message
 *   conversation_id?: string — existing conversation (or creates new)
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

  if (!message || typeof message !== 'string' || message.trim().length === 0) {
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

  // Verify workspace ownership (explicit created_by check — don't rely solely on RLS
  // since subsequent operations use service client which bypasses RLS)
  const { data: workspace } = await supabase
    .from('client_workspaces')
    .select('id')
    .eq('id', workspaceId)
    .eq('created_by', user.id)
    .is('archived_at', null)
    .single()

  if (!workspace) {
    return new Response(JSON.stringify({ error: 'Workspace not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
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
    // Verify conversation belongs to workspace
    const { data: conv } = await serviceClient
      .from('agent_conversations')
      .select('id')
      .eq('id', existingConversationId)
      .eq('workspace_id', workspaceId)
      .single()

    if (!conv) {
      return new Response(JSON.stringify({ error: 'Conversation not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    conversationId = conv.id
  } else {
    const { data: newConv, error: convError } = await serviceClient
      .from('agent_conversations')
      .insert({ workspace_id: workspaceId })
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

  // Create agent task (status: pending → processing)
  const { data: task, error: taskError } = await serviceClient
    .from('agent_tasks')
    .insert({
      workspace_id: workspaceId,
      triggered_by: user.id,
      trigger_type: 'chat',
      conversation_id: conversationId,
      status: 'processing',
      task_type: 'chat_response',
      input: { message: message.trim() },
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
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
