import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai'

import { toolSuccessFromOutput } from '@/lib/agent/tool-outcome'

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

/**
 * A later call of the same tool name supersedes an earlier one that never returned.
 * Mutating `chat.messages` does not hold — the next stream chunk restores `input-available`.
 * Parallel *different* tools (research then generate) stay running.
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
  const seenLater = new Set<string>()
  const superseded = new Set<string>()
  for (let i = tools.length - 1; i >= 0; i--) {
    const tool = tools[i]
    if (tool.running && seenLater.has(tool.name)) superseded.add(tool.id)
    seenLater.add(tool.name)
  }
  return superseded
}

/** Settle live tool parts the stream never closed. Same array when nothing changed. */
export function settleRunningToolParts(
  messages: readonly UIMessage[],
  mode: 'all-failed' | 'oldest-content-done',
): UIMessage[] {
  let changed = false
  let settledContent = false
  const next = messages.map((message) => {
    let partsChanged = false
    const parts = message.parts.map((part) => {
      if (!isToolUIPart(part) || !RUNNING_TOOL_STATES.has(part.state)) return part
      // ─── WHY THE CAST, AND WHY IT IS NOT COSMETIC ───
      //
      // Settling a live tool part means moving it to a DIFFERENT member of the `UIMessagePart`
      // union, and a spread cannot express that: the literal widens `state` to `string`, and the
      // settled variants require fields the running ones declare differently (`input` is optional
      // on `input-streaming`; `approval.approved` is `never` on `approval-requested` and `true`
      // once settled). So the object is correct at runtime and unconstructible at the type level
      // without saying what it has become.
      //
      // Without this `next build` fails its TypeScript pass while `npm run test:run` stays green —
      // which is exactly how it reached production red (deployment dpl_32dXVGaM on 05e2bab6).
      if (mode === 'all-failed') {
        partsChanged = true
        return {
          ...part,
          state: 'output-error',
          errorText: SETTLED_STEP_TEXT,
        } as typeof part
      }
      if (settledContent || !CONTENT_PRODUCING_TOOLS.has(getToolName(part))) return part
      settledContent = true
      partsChanged = true
      return {
        ...part,
        state: 'output-available',
        output: { success: true, landed: true },
      } as typeof part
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
 * ENG-1020 — the only failure wording an operator sees on a step.
 *
 * A tool's error string is written for the MODEL: it carries instructions ("Call research_topic
 * first…", "Do NOT tell the operator…") and claims ("nothing was saved") that a later retry in the
 * same turn can make false. The model still receives it verbatim as the tool result; the step line
 * shows this instead, and the agent's own reply explains what happened. The raw result stays behind
 * "Show details".
 */
export const OPERATOR_STEP_FAILURE_TEXT = 'This step didn\u2019t finish.'

/** The panel's own wording for a step the stream never closed — operator text, so it is shown as is. */
const SETTLED_STEP_TEXT = 'This step stopped before it finished.'

/**
 * Whether a tool reported a failure INSIDE a successful transport response.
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
function toolReportedFailure(output: unknown): boolean {
  return toolSuccessFromOutput(output) === false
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
    const failure = toolReportedFailure(part.output)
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
        ...(failure ? { errorText: OPERATOR_STEP_FAILURE_TEXT } : {}),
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
        // The raw error rides as `result` so "Show details" still has it (ENG-1020).
        : part.errorText === SETTLED_STEP_TEXT
          ? { errorText: SETTLED_STEP_TEXT }
          : { errorText: OPERATOR_STEP_FAILURE_TEXT, ...(part.errorText ? { result: { error: part.errorText } } : {}) }),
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

export function isSoloOperatorThread(
  messages: ReadonlyArray<{ role: string; isOwn?: boolean; fromAutomation?: boolean }>,
): boolean {
  const humans = messages.filter((message) => message.role === 'user' && !message.fromAutomation)
  return humans.length > 0 && humans.every((message) => message.isOwn === true)
}

export function userBubbleLabel({
  senderName,
  isOwn,
  soloOperatorThread,
}: {
  senderName?: string | null
  isOwn?: boolean
  soloOperatorThread?: boolean
}): string | null | undefined {
  if (soloOperatorThread && isOwn === true) return 'You'
  return senderName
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
          isOwn: true,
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
                state: 'output-error',
                input: part.input,
                errorText: SETTLED_STEP_TEXT,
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

/**
 * ENG-491 - which streamed messages must SURVIVE the end-of-turn reconcile.
 *
 * The reconcile used to clear the SDK's copy of the turn outright, on the premise that every
 * streamed row has an authoritative DB twin by the time `finish` arrives. It does not always:
 * `agent-turn` emits the UI `finish` chunk when the model stream ends and persists AFTER it, and
 * several of those persists are deliberately fail-soft. When the refetch lands inside that window
 * the DB copy is a strict SUBSET, and blanking the SDK deleted agent text the operator had already
 * read - text that then came back on reload, because it was saved a moment later. A failed carousel
 * run and the agent's retry vanished exactly that way, so the operator watched work disappear with
 * no reason given.
 *
 * A streamed message is therefore dropped only once its TEXT is accounted for in the persisted set.
 * Matching is by content, not id: streamed rows carry client ids (`agent-*`/`user-*`) that never
 * equal a DB uuid, so there is nothing else to match on. User text is compared as the JOIN of its
 * parts and agent text part by part, mirroring how `uiMessagesToChatMessages` emits each as a row.
 *
 * A message with no text at all (tool chips alone) is always dropped: chips are cosmetic, the
 * persisted ones are already flagged done, and keeping a streamed one alive risks a live spinner
 * on a finished turn.
 *
 * Worst case here is a bubble shown twice until the next refetch - which re-runs this filter and
 * drops it. The worst case it replaces was losing the answer.
 */
export function retainUnpersistedStreamedMessages(
  streamed: readonly UIMessage[],
  persisted: readonly ChatMessageData[],
): UIMessage[] {
  const persistedText = new Set(
    persisted
      .filter((message) => message.messageType === 'text' && message.content.trim())
      .map((message) => `${message.role} ${message.content.trim()}`),
  )

  return streamed.filter((message) => {
    const role = message.role === 'user'
      ? 'user'
      : message.role === 'assistant' ? 'agent' : 'system'
    const parts = message.parts.filter(isTextUIPart)
    const texts = (message.role === 'user'
      ? [parts.map((part) => part.text).join('')]
      : parts.map((part) => part.text)
    ).map((text) => text.trim()).filter(Boolean)

    if (texts.length === 0) return false
    return texts.some((text) => !persistedText.has(`${role} ${text}`))
  })
}
