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
import {
  executeAgentTool,
  createTurnResearchState,
  createTurnUrlState,
  type AgentToolName,
  type TurnResearchState,
  type TurnUrlState,
} from './agent-tools'
import { loadEnabledTools, toolDefinitionsFor } from './tool-policy'
import { buildAgentSystemPrompt } from './workspace-context'
import { attachmentManifestFor, type ChatAttachmentRef } from './chat-attachments'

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

/**
 * Optional run caps for the headless automation runner (KTD7 / U9). Chat passes none — the loop is
 * byte-identical when `caps` is undefined. The wall-clock ceiling is enforced by the caller via an
 * `AbortSignal` (checked at each iteration boundary); `deadlineAt` lets the loop additionally refuse
 * to *start* a long/paid render tool it cannot finish inside the budget, steering the agent to wrap
 * up rather than blowing the function's 300s ceiling mid-render (a static withDeadline sum can't do
 * this because the agent picks its tool sequence at runtime).
 */
export interface AgentRunCaps {
  /** Epoch-ms wall-clock deadline for the whole turn. */
  deadlineAt: number
}

/**
 * Minimum wall-clock a long/paid render tool needs before it is worth starting. Only these tools are
 * gated — cheap text/read tools always run. Estimates are conservative floors, not SLAs; the point is
 * to avoid kicking off a multi-minute render with seconds left on the clock.
 */
const PAID_TOOL_MIN_MS: Partial<Record<AgentToolName, number>> = {
  generate_full_pipeline: 60_000,
  generate_video: 30_000,
  render_video: 60_000,
  // watch_video charges upfront then runs a single Gemini video-ingest call with its OWN 200s
  // timeout (not tied to the run's AbortSignal). Started late in a headless turn, that call would
  // outlive the 300s function ceiling, get killed mid-flight, and strand the just-deducted credits
  // (the refund never runs). Gate it at its true worst-case cost so it only starts with enough
  // budget to finish AND refund. Matches the `timeout` in watch-video.ts's analyzeYouTubeVideo.
  watch_video: 200_000,
  // research_topic runs live web search + LLM synthesis + a bounded source-image cascade, none of
  // which are tied to the run's AbortSignal — once started it runs to completion. Started late in a
  // headless turn it can outlive the turn/cron wall-clock budget and be hard-killed mid-flight,
  // leaving the run's rows non-terminal until the next natural schedule. Gate it at a conservative
  // worst-case floor so it only starts with enough budget to finish.
  //
  // Raised from 120s for ENG-176. The pinned-read phase is no longer one fetch per pasted URL: U3
  // follows the first outbound link of each, so the phase is two sequential 15s-timeout fetches per
  // URL through a bounded pool (~45s → ~90s worst case), on top of the unchanged search + verify +
  // synthesis. At 120s the floor no longer bought what it exists to buy — the tool could clear the
  // gate and still be hard-killed mid-flight, which is the exact failure the floor prevents. This
  // number is a worst-case ESTIMATE, not a measurement; it must move again if the fan-out does.
  research_topic: 200_000,
}

/**
 * True when starting `toolName` now would blow the run's wall-clock deadline. Pure + exported so the
 * automation runner's budget behaviour is unit-testable without driving the whole loop.
 */
export function paidToolExceedsDeadline(
  toolName: AgentToolName,
  now: number,
  deadlineAt: number,
): boolean {
  const estMs = PAID_TOOL_MIN_MS[toolName]
  if (estMs == null) return false
  return now + estMs > deadlineAt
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
  /** Chat image attachments (plan 2026-07-22-004, U4/R11) — guard-validated `{bucket}/{path}`
   *  refs from the chat route. Surfaced to the model as a manifest on THIS turn's user message
   *  (they condition the CURRENT generation, R12) and persisted on the message's metadata so
   *  the UI can render the chips. */
  attachments?: ChatAttachmentRef[]
  serviceClient: SupabaseClient
  writer: SSEWriter
  signal?: AbortSignal
  /** Headless automation run caps (U9). Undefined for interactive chat. */
  caps?: AgentRunCaps
  /** Tool names hard-stripped from this run regardless of the workspace's `enabledTools` (U9
   *  unattended-run safety — e.g. `publish_content`). Omitted for interactive chat. Enforced twice:
   *  removed from the model's context AND refused at execution. */
  forbiddenTools?: readonly string[]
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
 * Partial state a mid-stream failure carries so the wrapper can decide whether to continue (#360.4).
 * `streamTurnOnce` attaches these to every error it throws once streaming has begun.
 */
interface StreamBreak {
  /** Content accumulated + already emitted before the break. */
  partialContent?: string
  /** True if a tool-call delta was seen mid-stream — a continuation is unsafe (restart/throw instead). */
  sawToolCallDelta?: boolean
  /** True for a truncated EOF: the reader ended (done) without a `[DONE]`/finish_reason terminal. */
  truncated?: boolean
}

/**
 * After-emission continuation eligibility (#360.4 / KTD6). Broader than {@link isRetryableStreamError}
 * (status-only): the two realistic "stream broke after tokens" modes fall OUTSIDE the status set —
 * a mid-stream connection reset throws a no-`status` network error, and a truncated stream ends
 * `done=true` with an unterminated turn. Both are continuation-eligible. Aborts are handled earlier.
 */
function isContinuationEligible(err: unknown): boolean {
  if ((err as StreamBreak)?.truncated === true) return true
  if (isRetryableStreamError(err)) return true
  // A statusless Error mid-stream (after emission, non-abort) is a transport break — treat as eligible.
  const status = (err as { status?: number })?.status
  return typeof status !== 'number' && err instanceof Error
}

/**
 * The prefix to resume FROM: the emitted partial trimmed at its last whitespace boundary (and any
 * trailing whitespace dropped so the prefill never ends in whitespace). Anchoring at a boundary is
 * what makes prefill-continuation reliable — the U9 spike measured 0/15 dup/drop resuming from a
 * whitespace/punctuation boundary, but 3/5 DROP when asked to complete a mid-token fragment. The
 * stranded trailing fragment (`partial.slice(prefix.length)`) is regenerated by the continuation.
 */
export function prefixAtBoundary(partial: string): string {
  const trimmed = partial.replace(/\s+$/, '')
  let lastWs = -1
  for (let i = 0; i < trimmed.length; i++) if (/\s/.test(trimmed[i])) lastWs = i
  return lastWs < 0 ? trimmed : trimmed.slice(0, lastWs)
}

/**
 * Splice `prefix + continuation`, de-duplicating a boundary echo: if the continuation's head repeats
 * the prefix's tail (some models re-emit part of the prefilled content), drop the overlap so the
 * persisted answer is never doubled. This is the runtime seam guard the plan requires — a stochastic
 * (temp 0.7) dup must not surface as a silently-corrupt "complete" answer.
 */
export function spliceContinuation(prefix: string, continuation: string): string {
  const max = Math.min(prefix.length, continuation.length)
  let overlap = 0
  for (let k = max; k > 0; k--) {
    if (prefix.slice(prefix.length - k) === continuation.slice(0, k)) {
      overlap = k
      break
    }
  }
  return prefix + continuation.slice(overlap)
}

/**
 * Retry wrapper around {@link streamTurnOnce}.
 *
 * Every other AI call in the codebase goes through `callOpenRouterBase`, which retries 429/502/503
 * three times with backoff. This streaming path was written from scratch and had none — so a
 * transient rate-limit killed a whole agent turn that the rest of the app would have shrugged off.
 *
 * Two regimes:
 *  - **Before emission** (nothing on screen): retry a transient error up to STREAM_MAX_ATTEMPTS,
 *    exactly as before — a fresh attempt replays nothing.
 *  - **After emission** (#360.4): a naive re-request would replay the tokens already shown, so instead
 *    we CONTINUE the same answer — capture the server-accumulated partial, resume from its last
 *    whitespace boundary as a prefilled assistant message, and keep emitting. The client is unchanged
 *    (it sees one stream); the end-of-turn reconcile (#360.2) is the final authority on the seam. A
 *    mid-tool-call break, an ineligible error, or a continuation that ALSO breaks → the pre-existing
 *    partial-turn failure (throw), never an infinite loop.
 * An abort is the user's own cancellation and is never retried or continued.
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
      if (emitted) {
        // After-emission: continue the answer instead of losing it (throws if not eligible).
        return await continueAfterEmission(err, params)
      }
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
 * Continue a text turn whose stream broke AFTER tokens were emitted (#360.4). Resumes from the
 * partial's whitespace boundary as a prefilled assistant message and keeps emitting. ONE attempt: if
 * the continuation itself breaks (or the error isn't continuation-eligible, or a tool call was in
 * flight), the pre-existing partial-turn failure surfaces (throw). Never loops.
 */
async function continueAfterEmission(
  err: unknown,
  params: {
    messages: OpenRouterMessage[]
    tools: unknown
    signal?: AbortSignal
    onTextDelta: (chunk: string) => void
  },
): Promise<StreamedAssistant> {
  const brk = err as StreamBreak
  // A mid-tool-call break: tools haven't executed, but restarting would replay emitted text and a
  // continuation could desync the pending call — persist the partial-turn failure (the E branch).
  if (brk?.sawToolCallDelta) throw err
  if (!isContinuationEligible(err)) throw err
  const partial = brk?.partialContent
  if (!partial) throw err

  const prefix = prefixAtBoundary(partial)
  if (!prefix) throw err // nothing coherent to resume from (pathological single-token partial)

  // The stranded tail already on screen. The continuation regenerates it (it resumes from `prefix`),
  // so skip that overlap before emitting so the transient text doesn't garble; the reconcile heals
  // any residual mismatch. Correctness of the PERSISTED answer rests on the returned splice, below.
  let pending = partial.slice(prefix.length)
  const onDelta = (chunk: string) => {
    if (pending.length === 0) {
      params.onTextDelta(chunk)
      return
    }
    let i = 0
    while (i < chunk.length && pending.length > 0) {
      if (chunk[i] === pending[0]) {
        pending = pending.slice(1)
        i++
      } else {
        pending = '' // divergence — stop deduping, emit the rest raw
        break
      }
    }
    const rest = chunk.slice(i)
    if (rest.length > 0) params.onTextDelta(rest)
  }

  const continuation = await streamTurnOnce({
    messages: [...params.messages, { role: 'assistant', content: prefix }],
    tools: params.tools,
    signal: params.signal,
    onTextDelta: onDelta,
  })

  return {
    content: spliceContinuation(prefix, continuation.content),
    tool_calls: continuation.tool_calls,
  }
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
  // #360.4 partial-state tracking, exposed on the throw path so the wrapper can continue the answer.
  let sawToolCallDelta = false
  // A cleanly-terminated turn ends with `[DONE]` or a finish_reason; if the reader ends with NEITHER,
  // the stream was truncated (connection cut mid-turn) → continuation-eligible.
  let sawTerminal = false
  const toolCallsByIndex = new Map<number, { id: string; name: string; arguments: string }>()

  try {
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
        if (!payload || payload === '[DONE]') {
          if (payload === '[DONE]') sawTerminal = true
          continue
        }

        let parsed: {
          error?: { message?: string; code?: number }
          choices?: Array<{
            finish_reason?: string | null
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

        // A non-null finish_reason (stop / length / tool_calls) is a clean terminal — an intentional
        // max_tokens cut is NOT a broken stream, so it must not trigger a continuation.
        if (parsed.choices?.[0]?.finish_reason) sawTerminal = true

        const delta = parsed.choices?.[0]?.delta
        if (!delta) continue

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content
          onTextDelta(delta.content)
        }

        if (Array.isArray(delta.tool_calls)) {
          sawToolCallDelta = true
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
  } catch (streamErr) {
    // Attach the partial so streamAssistantTurn can continue the answer (#360.4). Preserves any
    // existing `status` (an in-band 5xx) — Object.assign only adds fields.
    const carrier =
      streamErr && typeof streamErr === 'object' ? streamErr : new Error(String(streamErr))
    throw Object.assign(carrier, { partialContent: content, sawToolCallDelta })
  }

  // Truncated EOF: the reader ended without a terminal, mid text turn with real content and no tool
  // call. Treated as a break so the wrapper continues rather than persisting a half-answer as whole.
  if (!sawTerminal && content.length > 0 && toolCallsByIndex.size === 0) {
    throw Object.assign(new Error('OpenRouter stream truncated (no terminal)'), {
      truncated: true,
      partialContent: content,
      sawToolCallDelta: false,
    })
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
    attachments,
    serviceClient,
    writer,
    signal,
    caps,
    forbiddenTools,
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
    let toolDefinitions = toolDefinitionsFor(await loadEnabledTools(workspaceId, serviceClient))
    // Unattended-run safety (U9): keep hard-forbidden tools out of the model's context entirely. The
    // executor guard below is the actual boundary; this just avoids offering a tool we'd only refuse.
    if (forbiddenTools && forbiddenTools.length > 0) {
      toolDefinitions = toolDefinitions.filter((t) => !forbiddenTools.includes(t.function.name))
    }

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

    // Add current user message. Attachments ride as a TEXT manifest (U4): the model forwards the
    // paths to generate_full_pipeline.reference_images, where the executor re-validates them
    // against the workspace (the guard is the boundary; the manifest is just how the model
    // learns the paths exist). Only THIS turn is annotated — history replays plain content, so
    // an attachment conditions the current generation (R12), not every later one.
    messages.push({ role: 'user', content: attachmentManifestFor(userMessage, attachments) })

    // Persist user message. `sender_id` is the human who sent it (R11) — server-managed by the U8
    // trigger. Only the human 'user' turn carries a sender; agent/tool/system inserts leave it NULL.
    // The attachments persist on METADATA (paths only — the messages route re-signs them for
    // display); the model-facing manifest above is deliberately NOT what we store.
    await serviceClient.from('agent_messages').insert({
      conversation_id: conversationId,
      workspace_id: workspaceId,
      role: 'user',
      message_type: 'text',
      content: userMessage,
      sender_id: userId,
      ...(attachments?.length ? { metadata: { attachments } } : {}),
    })

    // Server-side research outcome for THIS turn (U10 / R21). One mutable holder owned by the loop and
    // passed by reference into every tool call below: `research_topic` records the verified outcome on
    // it, and a later `generate_video`/`generate_avatar` in the same turn reads it to decide WHETHER the
    // piece expects sources. This is what stops the class decision from being steerable by a
    // model-supplied `article_id` — the outcome is recorded from the tool's result, never from args.
    const turnResearch: TurnResearchState = createTurnResearchState()

    // Server-side URL-resolution state for THIS turn (ENG-176 U6 / R13). Same ownership shape as
    // `turnResearch` and for the same reason: the loop detects the URLs in the OPERATOR's message —
    // before the model has said anything — and passes one mutable holder by reference into every tool
    // call, so a drafting tool cannot run while a source-intent URL is unresolved and nothing the
    // model puts in a tool argument can clear it. Built from `userMessage`, not from history, so a
    // link pasted in an earlier turn is not this turn's outstanding obligation.
    const turnUrls: TurnUrlState = createTurnUrlState(userMessage)

    // Agent loop
    let iterations = 0
    let taskCompleted = false
    // True once the abort/cancel path has written a terminal 'cancelled' status — the Finalize block
    // must not overwrite it (see the guard below).
    let cancelled = false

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
        cancelled = true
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
        cancelled = true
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

          // Unattended-run boundary (U9): a hard-forbidden tool (e.g. publish_content) must never
          // execute even if the model emits a call for it — it was omitted from the offered set, but a
          // model can invent a name. This is the code boundary the plan's AE4 guarantee rests on.
          if (forbiddenTools?.includes(toolName)) {
            const refusal = {
              success: false,
              error: `Tool ${toolName} is disabled for automated runs. Finish with the tools available and call complete_task.`,
            }
            writer.write({
              type: 'tool_call_result',
              toolCallId: toolCall.id,
              result: refusal,
              success: false,
            })
            messages.push({
              role: 'tool',
              content: JSON.stringify(refusal),
              tool_call_id: toolCall.id,
            })
            continue
          }

          // Headless run budget (U9/KTD7): refuse to START a long/paid render tool that cannot finish
          // inside the wall-clock deadline. The synthetic result steers the agent to finalize with what
          // it has rather than kicking off a render the function will be killed mid-way through. Only
          // active when `caps` is set (automation path) — chat is unaffected.
          if (caps && paidToolExceedsDeadline(toolName, Date.now(), caps.deadlineAt)) {
            const skipResult = {
              success: false,
              error: `Skipped ${toolName}: not enough time budget remains for this render. Finish with what you already have and call complete_task.`,
            }
            writer.write({
              type: 'tool_call_result',
              toolCallId: toolCall.id,
              result: skipResult,
              success: false,
            })
            messages.push({
              role: 'tool',
              content: JSON.stringify(skipResult),
              tool_call_id: toolCall.id,
            })
            continue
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
            // `research` is the per-turn outcome holder (U10) — research_topic writes it, media tools
            // read it — so it must be the SAME instance across every call in this turn.
            { agentTaskId: taskId, research: turnResearch, urls: turnUrls }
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

    // Finalize. NEVER overwrite a terminal status the abort/cancel path already wrote: on abort the
    // loop sets 'cancelled' then breaks, and this block used to unconditionally rewrite it to 'paused'
    // — which the automation runner then reported as a stranded pause (a wall-clock TIMEOUT surfaced
    // with a false "paused for input" error, and the runner's 'cancelled' branch was dead code). The
    // honest-terminal reconcile depends on 'cancelled' surviving here.
    if (!cancelled) {
      const finalStatus = taskCompleted ? 'completed' : (iterations >= MAX_ITERATIONS ? 'completed' : 'paused')

      await serviceClient
        .from('agent_tasks')
        .update({
          status: finalStatus,
          output: { iterations, completed: taskCompleted },
        })
        .eq('id', taskId)
    }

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
