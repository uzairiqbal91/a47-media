/**
 * Whether a tool result says the call failed.
 *
 * The chat stream often hands the executor's own `{ success: false, error }` object. The model
 * messages the turn keeps afterwards wrap that same object as `{ type: 'json', value }` — or, when
 * the call threw, `{ type: 'error-text', value }`. Reading only a top-level `success` flag treats
 * the wrapped failure as "no outcome", and the stored step is then written `Done` with a green tick
 * while the reply says the watch failed (ENG-1121). TikTok, Instagram, and Facebook watches and the
 * X backup read (`read_social_post`) all come back through this one shape.
 */

const FAILURE_OUTPUT_TYPES = new Set(['error-text', 'error-json', 'execution-denied'])
const WRAPPED_OUTPUT_TYPES = new Set(['json', 'text', 'content'])

export function toolSuccessFromOutput(output: unknown, depth = 0): boolean | undefined {
  if (depth > 4 || !output || typeof output !== 'object') return undefined
  const record = output as Record<string, unknown>
  const type = record.type
  if (typeof type === 'string' && FAILURE_OUTPUT_TYPES.has(type)) return false
  if (typeof type === 'string' && WRAPPED_OUTPUT_TYPES.has(type) && 'value' in record) {
    return toolSuccessFromOutput(record.value, depth + 1)
  }
  return typeof record.success === 'boolean' ? record.success : undefined
}

/** The longest error kept on a stored step: what "Show details" shows. */
export const TOOL_ERROR_MAX_CHARS = 1_000

/**
 * ENG-1336 — the error text a failed result carries, in the same shapes `toolSuccessFromOutput`
 * reads. It is the text the model was given, kept so the step's "Show details" can show why it
 * failed after a reload. Undefined when the output carries no text.
 */
export function toolErrorFromOutput(output: unknown, depth = 0): string | undefined {
  if (depth > 4) return undefined
  if (typeof output === 'string') return output.trim().slice(0, TOOL_ERROR_MAX_CHARS) || undefined
  if (output instanceof Error) return toolErrorFromOutput(output.message, depth + 1)
  if (!output || typeof output !== 'object') return undefined
  const record = output as Record<string, unknown>
  const type = record.type
  if (typeof type === 'string' && (FAILURE_OUTPUT_TYPES.has(type) || WRAPPED_OUTPUT_TYPES.has(type)) && 'value' in record) {
    return toolErrorFromOutput(record.value, depth + 1)
  }
  return record.success === false ? toolErrorFromOutput(record.error, depth + 1) : undefined
}

function messageParts(message: unknown): Record<string, unknown>[] {
  if (!message || typeof message !== 'object') return []
  const content = (message as { content?: unknown }).content
  if (!Array.isArray(content)) return []
  return content.filter((part): part is Record<string, unknown> => !!part && typeof part === 'object')
}

/**
 * Tool calls whose final recorded result is a failure. A call with no outcome is omitted — absence
 * is not a failure. The last boolean outcome wins when the same id appears twice.
 */
export function failedToolCallsFromMessages(
  messages: readonly unknown[],
): ReadonlyArray<{ toolCallId: string; toolName: string; error?: string }> {
  const names = new Map<string, string>()
  const outcomes = new Map<string, boolean>()
  const errors = new Map<string, string | undefined>()
  for (const message of messages) {
    for (const part of messageParts(message)) {
      const toolCallId = typeof part.toolCallId === 'string' ? part.toolCallId : ''
      if (!toolCallId) continue
      const toolName = typeof part.toolName === 'string' ? part.toolName.trim() : ''
      if (toolName) names.set(toolCallId, toolName)
      if (part.type === 'tool-error') {
        outcomes.set(toolCallId, false)
        errors.set(toolCallId, toolErrorFromOutput(part.error))
        continue
      }
      if (part.type !== 'tool-result') continue
      const success = toolSuccessFromOutput(part.output)
      if (typeof success === 'boolean') outcomes.set(toolCallId, success)
      errors.set(toolCallId, success === false ? toolErrorFromOutput(part.output) : undefined)
    }
  }
  const failed: { toolCallId: string; toolName: string; error?: string }[] = []
  for (const [toolCallId, success] of outcomes) {
    if (success) continue
    const error = errors.get(toolCallId)
    failed.push({ toolCallId, toolName: names.get(toolCallId) || 'tool', ...(error ? { error } : {}) })
  }
  return failed
}

/** ENG-1336 — the same call refused the same way this many times in one turn ends the turn. */
export const REPEATED_FAILURE_STOP_AT = 3

/** Key order does not change a call's identity. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export type RepeatedToolFailure = { toolName: string; error: string; count: number }

/**
 * ENG-1336 — counts identical failures: the same tool, the same input and the same error.
 *
 * Production, 16 Oct (task e65cb226): `make_reel` got the same refusal for the same input 14 times,
 * the model called it again each time, and the turn ran out of steps with no reply. From the second
 * identical failure the result tells the model to stop and explain; at the third the turn stops
 * (`tripped`) and the turn writes the explanation itself. The input is part of the key, so the same
 * error for different inputs (three pasted links, one call each) is not a repeat. Runs in the
 * workflow context like `observeToolResults`, so on replay the same results arrive in the same order
 * and the same decision is made. A tool that THROWS is not counted: executor failures come back as
 * results, and a throw here can be the workflow's own control flow.
 */
export function createRepeatedFailureGuard(stopAt = REPEATED_FAILURE_STOP_AT) {
  const counts = new Map<string, number>()
  let worst: RepeatedToolFailure | null = null
  return {
    /** Counts the result; a repeated failure comes back with a stop instruction added to its error. */
    observe(toolName: string, input: unknown, result: unknown): unknown {
      if (toolSuccessFromOutput(result) !== false) return result
      const error = toolErrorFromOutput(result) ?? ''
      const key = `${toolName}\u0000${stableJson(input)}\u0000${error}`
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      if (!worst || count > worst.count) worst = { toolName, error, count }
      const record = result as Record<string, unknown>
      if (count < 2 || typeof record.error !== 'string') return result
      return {
        ...record,
        error: `${record.error}\n\n${toolName} has now failed ${count} times with this same input and this same answer. `
          + `Calling it again with the same input will not help: do not. Tell the operator in one or two plain sentences what went wrong and what they can do next.`,
      }
    },
    tripped(): boolean {
      return (worst?.count ?? 0) >= stopAt
    },
    worst(): RepeatedToolFailure | null {
      return worst
    },
  }
}

export type RepeatedFailureGuard = ReturnType<typeof createRepeatedFailureGuard>

/**
 * ENG-1336 — the reply a chat turn ends with when the model wrote none (production, 16 Oct: 14
 * failed steps and no message at all). Operator words: the tool's own error is written for the
 * model and stays behind the step's "Show details".
 */
export function noReplyFallbackText(input: {
  repeated: RepeatedToolFailure | null
  failedSteps: number
  stepLabel?: string
}): string {
  const step = input.stepLabel ? `"${input.stepLabel}"` : 'One step'
  if (input.repeated && input.repeated.count >= REPEATED_FAILURE_STOP_AT) {
    return `I stopped before finishing this. ${step} failed ${input.repeated.count} times with the same problem, so I did not keep trying. `
      + 'Open that step and tap "Show details" to see why, then tell me how you\'d like to go on (or ask again in different words).'
  }
  if (input.failedSteps > 0) {
    return 'I stopped before finishing this. Some steps didn\'t finish; open one and tap "Show details" to see why. '
      + 'Tell me how you\'d like to go on, or ask again in different words.'
  }
  return 'I stopped before finishing this and have no answer to show. Please ask again, maybe in different words.'
}
