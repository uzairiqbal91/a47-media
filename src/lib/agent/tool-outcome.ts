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
): ReadonlyArray<{ toolCallId: string; toolName: string }> {
  const names = new Map<string, string>()
  const outcomes = new Map<string, boolean>()
  for (const message of messages) {
    for (const part of messageParts(message)) {
      const toolCallId = typeof part.toolCallId === 'string' ? part.toolCallId : ''
      if (!toolCallId) continue
      const toolName = typeof part.toolName === 'string' ? part.toolName.trim() : ''
      if (toolName) names.set(toolCallId, toolName)
      if (part.type === 'tool-error') {
        outcomes.set(toolCallId, false)
        continue
      }
      if (part.type !== 'tool-result') continue
      const success = toolSuccessFromOutput(part.output)
      if (typeof success === 'boolean') outcomes.set(toolCallId, success)
    }
  }
  const failed: { toolCallId: string; toolName: string }[] = []
  for (const [toolCallId, success] of outcomes) {
    if (success) continue
    failed.push({ toolCallId, toolName: names.get(toolCallId) || 'tool' })
  }
  return failed
}
