import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai'

import type { ChatMessageData } from './ChatMessage'

/**
 * ENG-214 — projection from the AI SDK's message list to the panel's render model.
 *
 * `useChat` owns `UIMessage[]` (one message per turn, whose `parts` array grows as the turn
 * streams). ChatPanel renders `ChatMessageData[]` — one ROW per part, because a tool call and the
 * text around it are separate bubbles. This module is the whole translation, kept pure so the
 * chunk-by-chunk behaviour it replaces (`consumeWorkflowStream`) stays testable without a stream.
 *
 * The output is byte-compatible with what the bespoke parser produced, because `ToolCallMessage`
 * derives its spinner/tick/cross state by REGEX over `content` (`"Calling x"` / `"x: Done"` /
 * `"x: Failed"`) and by `metadata.done` — so these strings are a contract, not cosmetics.
 */

/** Tool part states that mean "submitted, no outcome yet" — the row renders as a live spinner. */
const RUNNING_TOOL_STATES = new Set([
  'input-streaming',
  'input-available',
  'approval-requested',
  'approval-responded',
])

/** Tools whose completion produces a new feed item. Shared with ChatPanel's placeholder. */
export const CONTENT_PRODUCING_TOOLS = new Set([
  'generate_full_pipeline',
  'generate_avatar',
  'render_video',
  'generate_video',
])

function isRunningToolPart(part: UIMessage['parts'][number]): part is UIMessage['parts'][number] & {
  state: string
  toolCallId: string
} {
  return isToolUIPart(part) && RUNNING_TOOL_STATES.has(part.state)
}

/**
 * ENG-245 Cause B — a tool that never returned, then the model called the same tool again.
 *
 * The SDK keeps the first part at `input-available` forever, so the accordion shows two spinning
 * "Creating the content" rows. Mutating `chat.messages` does not hold: the next stream chunk
 * restores the original state. The projection is the seam that can close the first spinner on
 * every render without fighting the SDK.
 *
 * Later same-name (running or settled) supersedes an earlier running call. Different tools in
 * parallel are left spinning — research then generate is a real overlap, not a retry.
 */
export function supersededRunningToolCallIds(messages: readonly UIMessage[]): Set<string> {
  const tools: { id: string; name: string; running: boolean }[] = []
  for (const message of messages) {
    if (message.role === 'user') continue
    for (const part of message.parts) {
      if (!isToolUIPart(part)) continue
      tools.push({
        id: part.toolCallId,
        name: getToolName(part),
        running: RUNNING_TOOL_STATES.has(part.state),
      })
    }
  }
  const superseded = new Set<string>()
  for (let i = 0; i < tools.length; i++) {
    if (!tools[i].running) continue
    if (tools.slice(i + 1).some((later) => later.name === tools[i].name)) {
      superseded.add(tools[i].id)
    }
  }
  return superseded
}

/**
 * ENG-245 — stop a live spinner the stream never settled.
 *
 * `all-failed`: the turn died. Every still-running tool becomes a failed row so the accordion
 * stops spinning, including a `generate_full_pipeline` that already wrote its article (the feed
 * is the source of truth for that; the step just has to leave `running`).
 *
 * `oldest-content-done`: an article (or other feed row) landed while a producing tool was still
 * `input-available`. Mark the oldest such step done — the user can see the piece; the stream
 * never said so. Returns the same array reference when nothing changed.
 */
export function settleRunningToolParts(
  messages: readonly UIMessage[],
  mode: 'all-failed' | 'oldest-content-done',
): UIMessage[] {
  let changed = false
  let settledContent = false
  const next = messages.map((message) => {
    let partsChanged = false
    const parts = message.parts.map((part) => {
      if (!isRunningToolPart(part)) return part
      if (mode === 'all-failed') {
        partsChanged = true
        return { ...part, state: 'output-error', errorText: 'This step stopped before it finished.' }
      }
      if (settledContent || !CONTENT_PRODUCING_TOOLS.has(getToolName(part))) return part
      settledContent = true
      partsChanged = true
      return { ...part, state: 'output-available', output: { success: true, landed: true } }
    })
    if (!partsChanged) return message
    changed = true
    return { ...message, parts }
  })
  return changed ? next : (messages as UIMessage[])
}

/**
 * Row id for a streamed part. Parts carry no id of their own (only the `text-delta` CHUNKS did), so
 * it is derived from the owning message plus the part's index — stable across re-renders because a
 * part's index never shifts once the SDK has appended it.
 *
 * The `agent-`/`tool-` prefixes are retained from the old parser: `reconcileMessages` keeps only
 * `done-*` rows from the client list at end-of-turn, so every id here is expected to be superseded
 * by its authoritative DB row.
 */
function textRowId(messageId: string, partIndex: number): string {
  return `agent-${messageId}-${partIndex}`
}

/**
 * The error a tool reported INSIDE a successful transport response.
 *
 * `output-available` means "the call returned", not "the call worked". Every executor in
 * `agent-tools.ts` speaks the envelope `{ success, … }`, and `agent-tool-adapters.ts`
 * (`effectExecutionFailure`) deliberately converts a thrown `FatalError: EXECUTION_FAILED: …` into
 * `{ success: false, error }` so the model can read the failure and recover — which means a fatal
 * generation error arrives here as a perfectly ordinary result. Trusting the SDK state alone
 * rendered those steps with a green tick while the agent was apologising for them in the next
 * bubble.
 *
 * Only `success === false` counts. A result with no `success` key is not a failure (an unwrapped
 * tool, or a payload whose own data happens to carry the word).
 */
function toolFailureText(output: unknown): string | undefined {
  const o = output as { success?: unknown; error?: unknown } | undefined
  if (o?.success !== false) return undefined
  return typeof o.error === 'string' && o.error.trim() ? o.error : 'The tool reported a failure.'
}

function toolRow(
  toolName: string,
  toolCallId: string,
  part: { state: string; input?: unknown; output?: unknown; errorText?: string },
): ChatMessageData {
  const base = { id: `tool-${toolCallId}`, role: 'agent' as const, messageType: 'tool_call' as const }
  // `input` rides along as `args` so the group accordion can say WHAT each step is working on
  // ("Researching the topic — AI regulation") rather than only which tool ran. `ToolCallMessage`
  // renders it as a raw JSON block, but that renderer is unreachable now that ChatPanel groups;
  // `toolStepDetail` picks the one field that matters per tool instead of dumping the object.
  if (RUNNING_TOOL_STATES.has(part.state)) {
    return {
      ...base,
      content: `Calling ${toolName}`,
      metadata: { toolName, toolCallId, args: part.input },
    }
  }
  if (part.state === 'output-available') {
    // The result is still carried on a failure — "Show raw" is where an operator goes to find out
    // what actually came back, and that is most useful precisely when the step went wrong.
    const failure = toolFailureText(part.output)
    return {
      ...base,
      content: `${toolName}: ${failure ? 'Failed' : 'Done'}`,
      metadata: {
        toolName,
        toolCallId,
        args: part.input,
        done: true,
        success: !failure,
        result: part.output,
        ...(failure ? { errorText: failure } : {}),
      },
    }
  }
  // `output-error` and `output-denied` both end the call without a result. Denial is a refused
  // approval rather than a crash, so it is flagged separately for callers — but it still renders
  // "Failed", because the row's icon is derived from that suffix.
  return {
    ...base,
    content: `${toolName}: Failed`,
    metadata: {
      toolName,
      toolCallId,
      args: part.input,
      done: true,
      success: false,
      ...(part.state === 'output-denied'
        ? { denied: true }
        : { errorText: part.errorText }),
    },
  }
}

/**
 * Panel-owned fields that ride on a sent message's `UIMessage.metadata`.
 *
 * The SDK owns the user bubble once `sendMessage` is called, but the sender's display name and the
 * attachment thumbnails are ours — the thumbnails in particular are local blob/signed URLs that
 * exist only in this tab, and are never part of what the server streams back. Passing them through
 * `metadata` is how they survive the hop into the SDK's list.
 */
export interface ChatUserMessageMetadata {
  senderName?: string | null
  attachments?: unknown
}

/**
 * Flattens the SDK's message list into the panel's rows.
 *
 * A user turn collapses to ONE bubble (its text parts joined) to match how the panel has always
 * rendered a sent message; an assistant turn expands to one row per text/tool part. Empty text
 * parts produce no row — the old parser only created a bubble once a delta carried content, so a
 * `text-start` with nothing after it never rendered an empty bubble.
 */
export function uiMessagesToChatMessages(
  messages: readonly UIMessage[],
): ChatMessageData[] {
  const rows: ChatMessageData[] = []
  const superseded = supersededRunningToolCallIds(messages)

  for (const message of messages) {
    if (message.role === 'user') {
      const text = message.parts
        .filter(isTextUIPart)
        .map((part) => part.text)
        .join('')
      const meta = message.metadata as ChatUserMessageMetadata | undefined
      if (text) {
        rows.push({
          id: `user-${message.id}`,
          role: 'user',
          messageType: 'text',
          content: text,
          ...(meta?.senderName === undefined ? {} : { senderName: meta.senderName }),
          ...(meta?.attachments ? { metadata: { attachments: meta.attachments } } : {}),
        })
      }
      continue
    }

    const role = message.role === 'assistant' ? 'agent' : 'system'
    message.parts.forEach((part, index) => {
      if (isTextUIPart(part)) {
        if (!part.text) return
        rows.push({
          id: textRowId(message.id, index),
          role,
          messageType: 'text',
          content: part.text,
        })
        return
      }
      if (isToolUIPart(part)) {
        const toolCallId = part.toolCallId
        rows.push(
          superseded.has(toolCallId)
            ? toolRow(getToolName(part), toolCallId, {
                state: 'output-available',
                input: part.input,
                output: { success: true, superseded: true },
              })
            : toolRow(getToolName(part), toolCallId, part),
        )
      }
      // Everything else (reasoning, files, sources, data parts, step markers) has no row in this
      // panel today — the bespoke parser ignored those chunk types too.
    })
  }

  return rows
}
