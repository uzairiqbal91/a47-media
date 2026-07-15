/**
 * Core agent loop — runs Claude with tool calling via OpenRouter.
 *
 * Executes tools, persists messages, streams progress via SSE writer.
 * Max 15 iterations. Stops on complete_task tool or iteration limit.
 *
 * TRIAGE #289: Fast-path inline execution (maxDuration=300).
 * TRIAGE #298: CAS status transitions on agent_tasks.
 * TRIAGE #290: Paused status for multi-turn conversations.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { executeAgentTool, type AgentToolName } from './agent-tools'
import { loadEnabledTools, toolDefinitionsFor } from './tool-policy'
import { buildAgentSystemPrompt } from './workspace-context'
import type { OpenRouterChatResponse } from '@/lib/supabase/utils'

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions'
const AGENT_MODEL = 'anthropic/claude-sonnet-4.5'
const MAX_ITERATIONS = 15
const MAX_CONVERSATION_MESSAGES = 20
const MAX_MESSAGES_IN_CONTEXT = 40

export interface SSEWriter {
  write(event: AgentSSEEvent): void
}

export type AgentSSEEvent =
  | { type: 'text_delta'; content: string }
  | { type: 'tool_call_start'; toolName: string; toolCallId: string }
  | { type: 'tool_call_result'; toolCallId: string; result: unknown; success: boolean }
  | { type: 'status'; message: string }
  | { type: 'error'; message: string; recoverable: boolean }
  | { type: 'done'; messageId: string }
  | { type: 'conversation_title'; title: string }

interface AgentLoopInput {
  workspaceId: string
  userId: string
  conversationId: string
  taskId: string
  userMessage: string
  serviceClient: SupabaseClient
  writer: SSEWriter
  signal?: AbortSignal
}

interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
  tool_call_id?: string
}

/**
 * Run the agent loop. Persists all messages to DB and streams SSE events.
 */
export async function runAgentLoop(input: AgentLoopInput): Promise<void> {
  const {
    workspaceId,
    userId,
    conversationId,
    taskId,
    userMessage,
    serviceClient,
    writer,
    signal,
  } = input

  // CAS: claim task (processing → executing)
  const { data: claimed } = await serviceClient
    .from('agent_tasks')
    .update({ status: 'executing' })
    .eq('id', taskId)
    .eq('status', 'processing')
    .select('id')
    .single()

  if (!claimed) {
    writer.write({ type: 'error', message: 'Task already being executed', recoverable: false })
    writer.write({ type: 'done', messageId: '' })
    return
  }

  try {
    // Build system prompt
    writer.write({ type: 'status', message: 'Building workspace context...' })
    const systemPrompt = await buildAgentSystemPrompt(workspaceId, userId, serviceClient)

    // Which tools may this workspace's agent call? Gated tools (publish_content) are
    // absent unless a human turned them on. Keeping a disabled tool out of the model's
    // context is the cheap half of the gate; executeAgentTool enforces the other half.
    const toolDefinitions = toolDefinitionsFor(await loadEnabledTools(workspaceId, serviceClient))

    // Load most recent conversation history (windowed to last 20 messages)
    // Fetch descending (newest first), then reverse for chronological order
    const { data: historyDesc } = await serviceClient
      .from('agent_messages')
      .select('role, content, message_type, metadata')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(MAX_CONVERSATION_MESSAGES)

    const history = historyDesc ? [...historyDesc].reverse() : null

    // Build OpenRouter messages array
    const messages: OpenRouterMessage[] = [
      { role: 'system', content: systemPrompt },
    ]

    // Add conversation history
    if (history) {
      for (const msg of history) {
        if (msg.role === 'user') {
          messages.push({ role: 'user', content: msg.content })
        } else if (msg.role === 'agent' && msg.message_type === 'text') {
          messages.push({ role: 'assistant', content: msg.content })
        }
      }
    }

    // Add current user message
    messages.push({ role: 'user', content: userMessage })

    // Persist user message
    await serviceClient.from('agent_messages').insert({
      conversation_id: conversationId,
      workspace_id: workspaceId,
      role: 'user',
      message_type: 'text',
      content: userMessage,
    })

    // Agent loop
    let iterations = 0
    let taskCompleted = false

    while (iterations < MAX_ITERATIONS && !taskCompleted) {
      iterations++

      // Trim message array to prevent unbounded token growth
      // Keep system prompt + first user message + last N messages
      if (messages.length > MAX_MESSAGES_IN_CONTEXT) {
        const systemMsg = messages[0]
        const tail = messages.slice(-MAX_MESSAGES_IN_CONTEXT + 1)
        messages.length = 0
        messages.push(systemMsg, ...tail)
      }

      // Check cancellation
      if (signal?.aborted) {
        await serviceClient
          .from('agent_tasks')
          .update({ status: 'cancelled' })
          .eq('id', taskId)
        writer.write({ type: 'status', message: 'Task cancelled' })
        break
      }

      // Check task status in DB (two-phase cancellation)
      const { data: taskCheck } = await serviceClient
        .from('agent_tasks')
        .select('status')
        .eq('id', taskId)
        .single()

      if (taskCheck?.status === 'cancelled') {
        writer.write({ type: 'status', message: 'Task cancelled' })
        break
      }

      // Call OpenRouter with tools
      writer.write({ type: 'status', message: 'Thinking...' })

      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://a47.media',
        },
        body: JSON.stringify({
          model: AGENT_MODEL,
          messages,
          tools: toolDefinitions,
          temperature: 0.7,
          max_tokens: 4096,
        }),
        signal,
      })

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`OpenRouter error ${response.status}: ${errorText.slice(0, 200)}`)
      }

      const data: OpenRouterChatResponse = await response.json()
      const choice = data.choices?.[0]
      const assistantMessage = choice?.message

      if (!assistantMessage) {
        throw new Error('No response from model')
      }

      // Handle text response
      if (assistantMessage.content) {
        writer.write({ type: 'text_delta', content: assistantMessage.content })

        // Persist agent text message
        const { data: savedMsg } = await serviceClient.from('agent_messages').insert({
          conversation_id: conversationId,
          workspace_id: workspaceId,
          role: 'agent',
          message_type: 'text',
          content: assistantMessage.content,
          metadata: { taskId, iteration: iterations },
        }).select('id').single()

        // Add to conversation
        messages.push({
          role: 'assistant',
          content: assistantMessage.content,
          tool_calls: assistantMessage.tool_calls,
        })

        // If no tool calls, agent is pausing for input (TRIAGE #290)
        if (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0) {
          await serviceClient
            .from('agent_tasks')
            .update({ status: 'paused' })
            .eq('id', taskId)
          writer.write({ type: 'done', messageId: savedMsg?.id || '' })
          return
        }
      } else if (assistantMessage.tool_calls) {
        // Assistant message with only tool calls (no text)
        messages.push({
          role: 'assistant',
          content: '',
          tool_calls: assistantMessage.tool_calls,
        })
      }

      // Handle tool calls
      if (assistantMessage.tool_calls) {
        for (const toolCall of assistantMessage.tool_calls) {
          const toolName = toolCall.function.name as AgentToolName
          let toolArgs: Record<string, unknown> = {}

          try {
            toolArgs = JSON.parse(toolCall.function.arguments || '{}')
          } catch {
            toolArgs = {}
          }

          writer.write({
            type: 'tool_call_start',
            toolName,
            toolCallId: toolCall.id,
          })

          // Persist tool call message
          await serviceClient.from('agent_messages').insert({
            conversation_id: conversationId,
            workspace_id: workspaceId,
            role: 'agent',
            message_type: 'tool_call',
            content: `Calling ${toolName}`,
            metadata: {
              taskId,
              toolName,
              toolCallId: toolCall.id,
              args: toolArgs,
              iteration: iterations,
            },
          })

          // Execute tool
          const result = await executeAgentTool(
            toolName,
            toolArgs,
            workspaceId,
            userId,
            serviceClient,
            conversationId
          )

          writer.write({
            type: 'tool_call_result',
            toolCallId: toolCall.id,
            result: result.data,
            success: result.success,
          })

          // Add tool result to conversation
          messages.push({
            role: 'tool',
            content: JSON.stringify(result),
            tool_call_id: toolCall.id,
          })

          // Check for completion
          if (result.completed) {
            taskCompleted = true
            break
          }
        }
      }
    }

    // Finalize
    const finalStatus = taskCompleted ? 'completed' : (iterations >= MAX_ITERATIONS ? 'completed' : 'paused')

    await serviceClient
      .from('agent_tasks')
      .update({
        status: finalStatus,
        output: { iterations, completed: taskCompleted },
      })
      .eq('id', taskId)

    if (iterations >= MAX_ITERATIONS && !taskCompleted) {
      writer.write({
        type: 'status',
        message: 'Reached maximum iterations. Task paused.',
      })
    }

    // Get last message ID for done event
    const { data: lastMsg } = await serviceClient
      .from('agent_messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    // Auto-generate conversation title before done (so SSE is still open)
    await generateConversationTitle(
      conversationId, userMessage, serviceClient, writer
    ).catch(() => { /* title generation is best-effort */ })

    writer.write({ type: 'done', messageId: lastMsg?.id || '' })
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    // Don't expose internal details
    const safeMessage = errorMessage.includes('OpenRouter')
      ? 'AI service temporarily unavailable. Please try again.'
      : errorMessage.slice(0, 200)

    writer.write({ type: 'error', message: safeMessage, recoverable: true })

    await serviceClient
      .from('agent_tasks')
      .update({ status: 'failed', error: errorMessage })
      .eq('id', taskId)

    // Persist error message
    await serviceClient.from('agent_messages').insert({
      conversation_id: conversationId,
      workspace_id: workspaceId,
      role: 'system',
      message_type: 'error',
      content: safeMessage,
      metadata: { taskId },
    })

    writer.write({ type: 'done', messageId: '' })
  }
}

/**
 * Auto-generate a short title for a conversation if one doesn't exist.
 * Runs after the first agent response. Best-effort — failures are silent.
 */
async function generateConversationTitle(
  conversationId: string,
  userMessage: string,
  serviceClient: SupabaseClient,
  writer: SSEWriter
): Promise<void> {
  // Check if title already exists
  const { data: conv } = await serviceClient
    .from('agent_conversations')
    .select('title')
    .eq('id', conversationId)
    .single()

  if (conv?.title) return // Already has a title

  try {
    const { callOpenRouter } = await import('@/lib/ai/openrouter')
    const result = await callOpenRouter(
      'You generate short conversation titles. Return ONLY the title, nothing else.',
      `Generate a 5-8 word title for this conversation:\n\n"${userMessage.slice(0, 200)}"`,
      { maxTokens: 30, temperature: 0.3 }
    )

    const title = result?.trim().slice(0, 100) // Cap at 100 chars
    if (!title) return

    await serviceClient
      .from('agent_conversations')
      .update({ title })
      .eq('id', conversationId)

    writer.write({ type: 'conversation_title', title })
  } catch {
    // Best-effort — silently ignore failures
  }
}
