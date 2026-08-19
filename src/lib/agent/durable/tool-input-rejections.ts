import { AGENT_TOOL_DEFINITIONS } from '@/lib/agent/tool-registry'

/**
 * ENG-343 R5 — a durable record of every tool call the schema threw out.
 *
 * WHY THIS IS NOT IN `onStepEnd`. It is the obvious place and it cannot work: `buildStepResult`
 * filters invalid tool calls OUT of the step before any step callback sees it, which is precisely
 * why nothing was ever recorded. `agent_messages` holds 0 rows containing `AI_InvalidToolInputError`
 * and `agent_task_events` 0 containing `InvalidToolInput`, across 1,279 events — while ~23% of tool
 * steps were being rejected. The failure existed only in the live UI stream and was gone on reload.
 *
 * The conversation messages DO carry it: the assistant message keeps every tool call, invalid ones
 * included, and the paired tool message carries an `error-text` result. So the scan runs once, after
 * the stream, in the ORCHESTRATOR's generator scope — the same safe class as the existing
 * `rememberDeskHabitHandledInMessages` post-scan. It is a plain function over data the generator
 * already holds; nothing is passed into a `'use step'` call, which is the boundary that took
 * production down (ENG-312).
 *
 * NAMES ONLY, NEVER VALUES. These rows are browser-readable through `agent_task_events` RLS. The
 * SDK's model-facing error text embeds the entire rejected input — `Type validation failed:
 * Value: {…}` — so this module never persists that string, and it only extracts key names from the
 * ajv fragment AFTER the value blob (see `ajvFragment`).
 */

export const TOOL_INPUT_REJECTED = 'tool_input_rejected'

/**
 * The SDK's own template: `Invalid input for tool ${toolName}: ${getErrorMessage(cause)}`.
 *
 * MATCHED WITH `includes`, NOT `startsWith`, AND THAT IS THE WHOLE BUG THIS MODULE ONCE HAD.
 * `createInvalidToolResult` writes `getErrorMessage(toolCall.error)` into the result, and that
 * stringifies the error — so the value carries the error CLASS NAME first and the template second:
 *
 *   .message                    "Invalid input for tool X: AI_TypeValidationError: …"
 *   what reaches the messages   "AI_InvalidToolInputError: Invalid input for tool X: …"
 *
 * A `startsWith` on the template matched nothing, every rejection was skipped, and production
 * recorded `couldNotObserve` rows instead of named ones. Reading the SDK source did not show it;
 * only running a real `WorkflowAgent` did — see `workflow-agent-rejection-seam.test.ts`, which is
 * the only test here that produces this string rather than assuming it.
 */
const REJECTION_MARKER = 'Invalid input for tool '
/**
 * `safeParseJSON` fails with one of two AI SDK error classes and the class name is in the message.
 * The SHAPE cannot tell them apart: a tool call whose arguments are not valid JSON reaches the
 * messages with its input coerced to `{}` (`part.invalid && typeof part.input !== 'object' ? {} :
 * part.input`), which is indistinguishable from a call that really sent an empty object.
 */
const JSON_PARSE_FAILURE = 'AI_JSONParseError'
/** ajv's own text begins after this label; everything before it includes the rejected input. */
const AJV_TEXT_LABEL = '\nError message:'

/** A model-invented key NAME can itself carry operator prose, and these rows are readable. */
const MAX_KEY_LENGTH = 64
const MAX_KEYS = 20

export type ToolInputRejection = Readonly<{
  toolName: string
  toolCallId: string
  offendingKeys: readonly string[]
  attempt: number
  inputUnparsed: boolean
  keysTruncated: boolean
}>

type MessageLike = { role?: unknown; content?: unknown }

const DECLARED_PROPERTIES: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  AGENT_TOOL_DEFINITIONS.map((definition) => [
    definition.function.name,
    new Set(Object.keys(
      (definition.function.parameters as { properties?: Record<string, unknown> }).properties ?? {},
    )),
  ]),
)

function parts(message: MessageLike): Record<string, unknown>[] {
  return Array.isArray(message.content)
    ? message.content.filter((part): part is Record<string, unknown> =>
        !!part && typeof part === 'object')
    : []
}

function errorText(part: Record<string, unknown>): string {
  const output = part.output
  if (typeof output === 'string') return output
  if (!output || typeof output !== 'object') return ''
  const record = output as { type?: unknown; value?: unknown }
  // Only `error-text` — an `error-json` or a successful result is not a schema rejection, and
  // treating one as such would record a row for a call that ran.
  if (record.type !== 'error-text') return ''
  return typeof record.value === 'string' ? record.value : ''
}

/**
 * The ajv portion of the SDK's message, or ''.
 *
 * The split is a containment boundary, not a convenience: everything before the label is
 * `Type validation failed: Value: {…}` — the operator's own words, verbatim. Matching key-name
 * patterns against that would copy client content into a browser-readable row under the guise of a
 * field name.
 */
function ajvFragment(text: string): string {
  const at = text.indexOf(AJV_TEXT_LABEL)
  return at === -1 ? '' : text.slice(at + AJV_TEXT_LABEL.length)
}

function boundedKey(key: string): { key: string; truncated: boolean } {
  return key.length > MAX_KEY_LENGTH
    ? { key: key.slice(0, MAX_KEY_LENGTH), truncated: true }
    : { key, truncated: false }
}

/**
 * Which fields the rejection was about.
 *
 * Two sources, because ajv names a field for every error class EXCEPT the one that matters most:
 * `additionalProperties` failures say only "data must NOT have additional properties". ajv knows the
 * key (`params.additionalProperty`); `errorsText()` throws it away and we do not own that call. So an
 * invented key is recovered from the parsed input instead — every key the tool does not declare.
 * That recovery is the whole reason this record exists.
 */
function offendingKeysFor(
  toolName: string,
  input: Record<string, unknown>,
  ajvText: string,
): { keys: string[]; truncated: boolean } {
  const named = new Set<string>()
  let truncated = false

  for (const match of ajvText.matchAll(/required property '([^']+)'/g)) {
    named.add(match[1])
  }
  // `data/modality must be…`, `data/selection/y2 must be…` — the instance path ajv reports for
  // enum, type, pattern and range failures. Rendered dotted so a nested field stays locatable.
  for (const match of ajvText.matchAll(/data((?:\/[^\s/]+)+)\s/g)) {
    named.add(match[1].slice(1).split('/').join('.'))
  }
  const declared = DECLARED_PROPERTIES.get(toolName)
  if (declared) {
    for (const key of Object.keys(input)) {
      if (!declared.has(key)) named.add(key)
    }
  }

  const keys: string[] = []
  for (const key of named) {
    // `agentTaskEventMetadataSchema` requires every entry to be non-empty, and JSON objects can
    // legitimately carry a `""` key. One of those in the list would make `.parse` throw, the append
    // would be swallowed, and the whole row — including the keys that DID mean something — would be
    // lost to a record nobody reads.
    if (!key.trim()) continue
    if (keys.length >= MAX_KEYS) {
      truncated = true
      break
    }
    const bounded = boundedKey(key)
    truncated = truncated || bounded.truncated
    keys.push(bounded.key)
  }
  return { keys, truncated }
}

/**
 * Every schema-rejected tool call in a finished turn's messages, in order, with a per-tool attempt
 * ordinal. Returns [] for a turn with no rejections — the ordinary case.
 *
 * Deliberately tolerant of message shapes: `WorkflowAgentStep`'s type asserts the inverse of what
 * production delivers (ENG-314), so nothing here trusts a declared shape it has not checked.
 */
export function collectToolInputRejections(
  messages: readonly unknown[],
): readonly ToolInputRejection[] {
  const callsById = new Map<string, { toolName: string; input: Record<string, unknown> }>()
  const rejections: ToolInputRejection[] = []
  const attemptsByTool = new Map<string, number>()

  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    for (const part of parts(message as MessageLike)) {
      const toolCallId = typeof part.toolCallId === 'string' ? part.toolCallId : ''
      const toolName = typeof part.toolName === 'string' ? part.toolName : ''
      if (!toolCallId || !toolName) continue

      if (part.type === 'tool-call') {
        callsById.set(toolCallId, {
          toolName,
          input: part.input && typeof part.input === 'object' && !Array.isArray(part.input)
            ? part.input as Record<string, unknown>
            : {},
        })
        continue
      }
      if (part.type !== 'tool-result') continue

      const text = errorText(part)
      if (!text.includes(REJECTION_MARKER)) continue

      const call = callsById.get(toolCallId)
      const inputUnparsed = text.includes(JSON_PARSE_FAILURE)
      // An unparseable input tells us nothing about which fields were wrong — the SDK replaced it
      // with `{}`, so any key list would be invented. Record the fact, not a guess.
      const { keys, truncated } = inputUnparsed
        ? { keys: [] as string[], truncated: false }
        : offendingKeysFor(toolName, call?.input ?? {}, ajvFragment(text))
      const attempt = (attemptsByTool.get(toolName) ?? 0) + 1
      attemptsByTool.set(toolName, attempt)

      rejections.push({
        toolName,
        toolCallId,
        offendingKeys: keys,
        attempt,
        inputUnparsed,
        keysTruncated: truncated,
      })
    }
  }
  return rejections
}

/** Unique on `(task_id, event_key)`, so re-running the scan on a replay updates nothing. */
export function toolInputRejectedEventKey(taskId: string, toolCallId: string): string {
  return `${taskId}:${TOOL_INPUT_REJECTED}:${toolCallId}`.slice(0, 200)
}
