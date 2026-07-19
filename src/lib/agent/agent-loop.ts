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

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions'
const AGENT_MODEL = 'anthropic/claude-sonnet-4.5'
const MAX_ITERATIONS = 15
const MAX_CONVERSATION_MESSAGES = 20
const MAX_MESSAGES_IN_CONTEXT = 40
// Mirrors callOpenRouterBase's MAX_RETRIES / RETRY_DELAY so the streaming path degrades the same
// way every other AI call in the codebase does.
const STREAM_MAX_ATTEMPTS = 3
const STREAM_RETRY_DELAY_MS = 1000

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

type AssistantToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }

interface StreamedAssistant {
  content: string
  tool_calls: AssistantToolCall[] | undefined
}

/** Transient upstream failures — the same set `callOpenRouterBase` retries for every other AI call. */
function isRetryableStreamError(err: unknown): boolean {
  const status = (err as { status?: number })?.status
  return status === 429 || status === 502 || status === 503
}

/**
 * Retry wrapper around {@link streamTurnOnce}.
 *
 * Every other AI call in the codebase goes through `callOpenRouterBase`, which retries 429/502/503
 * three times with backoff. This streaming path was written from scratch and had none — so a
 * transient rate-limit killed a whole agent turn that the rest of the app would have shrugged off.
 *
 * The one constraint streaming adds: retry ONLY while nothing has been emitted yet. Once tokens are
 * on the operator's screen, a second attempt would replay them and produce a duplicated reply — so
 * past that point the error is real and propagates (the caller persists a partial-turn failure).
 * An abort is the user's own cancellation and is never retried.
 */
export async function streamAssistantTurn(params: {
  messages: OpenRouterMessage[]
  tools: unknown
  signal?: AbortSignal
  onTextDelta: (chunk: string) => void
}): Promise<StreamedAssistant> {
  let lastError: unknown
  for (let attempt = 0; attempt < STREAM_MAX_ATTEMPTS; attempt++) {
    let emitted = false
    try {
      return await streamTurnOnce({
        ...params,
        onTextDelta: (chunk) => {
          emitted = true
          params.onTextDelta(chunk)
        },
      })
    } catch (err) {
      lastError = err
      if (params.signal?.aborted) throw err
      if (emitted) throw err
      if (!isRetryableStreamError(err) || attempt === STREAM_MAX_ATTEMPTS - 1) throw err
      console.warn(
        `[agent-loop] streamAssistantTurn attempt ${attempt + 1} failed (retryable) — retrying`,
        { error: (err as Error).message },
      )
      await new Promise((resolve) => setTimeout(resolve, STREAM_RETRY_DELAY_MS * (attempt + 1)))
    }
  }
  throw lastError
}

/**
 * Stream ONE assistant turn from OpenRouter with tool support — a single attempt.
 *
 * Emits each content token via `onTextDelta` the instant it arrives — the chat client accumulates
 * them into the reply bubble, producing a real ChatGPT-style typing effect — while accumulating the
 * FULL content and any tool-call deltas. Tool calls stream fragmented across chunks (id, name, and
 * a piecemeal `arguments` string, keyed by `index`), so they're reassembled here. Returns the
 * assembled message so the loop executes tools / persists exactly as it did with the non-streaming
 * call.
 *
 * Throws on any transport or in-stream error, carrying `status` where known so
 * {@link streamAssistantTurn} can decide whether it is worth another attempt. Retry policy lives
 * there, not here — this function is one attempt and nothing more.
 */
async function streamTurnOnce(params: {
  messages: OpenRouterMessage[]
  tools: unknown
  signal?: AbortSignal
  onTextDelta: (chunk: string) => void
}): Promise<StreamedAssistant> {
  const { messages, tools, signal, onTextDelta } = params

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
      tools,
      temperature: 0.7,
      max_tokens: 4096,
      stream: true,
    }),
    signal,
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    // Carry the status so the retry wrapper can tell a transient 429/502/503 from a 4xx that will
    // never succeed.
    throw Object.assign(
      new Error(`OpenRouter error ${response.status}: ${errorText.slice(0, 200)}`),
      { status: response.status },
    )
  }
  if (!response.body) {
    throw new Error('No response body from model')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  const toolCallsByIndex = new Map<number, { id: string; name: string; arguments: string }>()

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? '' // keep the incomplete tail

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const payload = trimmed.slice(5).trim()
      if (!payload || payload === '[DONE]') continue

      let parsed: {
        error?: { message?: string; code?: number }
        choices?: Array<{
          delta?: {
            content?: string | null
            tool_calls?: Array<{
              index?: number
              id?: string
              function?: { name?: string; arguments?: string }
            }>
          }
        }>
      }
      try {
        parsed = JSON.parse(payload)
      } catch {
        continue
      }

      // OpenRouter wraps upstream 429/5xx errors inside a 200 stream event — surface them, and
      // carry `code` through as `status` so a rate-limit delivered this way is just as retryable
      // as one delivered as an HTTP status (it is the same failure).
      if (parsed.error) {
        throw Object.assign(
          new Error(`OpenRouter stream error: ${parsed.error.message ?? 'unknown'}`),
          { status: parsed.error.code },
        )
      }

      const delta = parsed.choices?.[0]?.delta
      if (!delta) continue

      if (typeof delta.content === 'string' && delta.content.length > 0) {
        content += delta.content
        onTextDelta(delta.content)
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0
          const acc = toolCallsByIndex.get(idx) ?? { id: '', name: '', arguments: '' }
          if (tc.id) acc.id = tc.id
          if (tc.function?.name) acc.name = tc.function.name
          if (tc.function?.arguments) acc.arguments += tc.function.arguments
          toolCallsByIndex.set(idx, acc)
        }
      }
    }
  }

  const tool_calls =
    toolCallsByIndex.size > 0
      ? Array.from(toolCallsByIndex.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, tc]) => ({
            id: tc.id,
            type: 'function' as const,
            function: { name: tc.name, arguments: tc.arguments },
          }))
      : undefined

  return { content, tool_calls }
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

    // Persist user message. `sender_id` is the human who sent it (R11) — server-managed by the U8
    // trigger. Only the human 'user' turn carries a sender; agent/tool/system inserts leave it NULL.
    await serviceClient.from('agent_messages').insert({
      conversation_id: conversationId,
      workspace_id: workspaceId,
      role: 'user',
      message_type: 'text',
      content: userMessage,
      sender_id: userId,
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

      // Call OpenRouter with tools — STREAMING: content tokens reach the client as they arrive (a
      // real typing effect), tool-call deltas are reassembled into the final message.
      writer.write({ type: 'status', message: 'Thinking...' })

      const assistantMessage = await streamAssistantTurn({
        messages,
        tools: toolDefinitions,
        signal,
        onTextDelta: (chunk) => writer.write({ type: 'text_delta', content: chunk }),
      })

      // A turn with neither content nor tool calls satisfies no branch below: nothing is appended
      // to `messages`, so the loop re-sends an identical request and spins to MAX_ITERATIONS —
      // fifteen billed model calls for one dead turn. The pre-streaming loop threw here; the
      // streaming rework dropped it. The outer catch maps this to an error event + a 'failed' task,
      // which is the honest outcome.
      if (!assistantMessage.content && !assistantMessage.tool_calls?.length) {
        throw new Error('No response from model')
      }

      // Handle text response
      if (assistantMessage.content) {
        // (Tokens were already streamed above — do NOT re-emit the full content here.)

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

          // Persist tool call message. Capture its id so we can attach the tool's citation
          // sources after execution (the chat reconciles against the DB after each turn, so
          // sources must live on the persisted row to survive a history re-read).
          const toolMetadata: Record<string, unknown> = {
            taskId,
            toolName,
            toolCallId: toolCall.id,
            args: toolArgs,
            iteration: iterations,
          }
          const { data: toolMsg } = await serviceClient
            .from('agent_messages')
            .insert({
              conversation_id: conversationId,
              workspace_id: workspaceId,
              role: 'agent',
              message_type: 'tool_call',
              content: `Calling ${toolName}`,
              metadata: toolMetadata,
            })
            .select('id')
            .single()

          // Execute tool
          const result = await executeAgentTool(
            toolName,
            toolArgs,
            workspaceId,
            userId,
            serviceClient,
            conversationId,
            // Audit context: the task id links a provenance-stamping tool call (resolve_partial_video)
            // back to the human instruction that triggered this turn (agent_tasks.triggered_by).
            { agentTaskId: taskId }
          )

          writer.write({
            type: 'tool_call_result',
            toolCallId: toolCall.id,
            result: result.data,
            success: result.success,
          })

          // Persist the citation sources back onto the tool_call row (bounded — sources only, not
          // the whole result) so the reconcile re-read still renders them.
          const toolSources = (result.data as { sources?: unknown } | null)?.sources
          if (
            (toolMsg as { id?: string } | null)?.id &&
            Array.isArray(toolSources) &&
            toolSources.length > 0
          ) {
            await serviceClient
              .from('agent_messages')
              .update({ metadata: { ...toolMetadata, result: { sources: toolSources } } })
              .eq('id', (toolMsg as { id: string }).id)
          }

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
