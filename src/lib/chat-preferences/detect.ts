/**
 * Explicit trigger (ENG-320): remember-shaped talk.
 * Passive cadence (ENG-321): every PASSIVE_NAP_EVERY user messages.
 */
const EXPLICIT_REMEMBER = /\b(?:remember(?:\s+this)?|from now on)\b/i

/**
 * "always"/"never" only count as an instruction when they OPEN a clause — "Always lead with the
 * number", not "I always enjoy these", "that never works", or "never mind".
 *
 * Matching the bare adverb was expensive in two directions. Every ordinary message containing one
 * started a durable preference workflow and a paid Haiku distillation, and any line that Haiku scored
 * `keep: true` was written to `workspace_chat_preferences` and then injected into the agent's system
 * prompt on every later turn — so an off-hand remark became a standing instruction the operator never
 * asked for and has no reason to look for. A false NEGATIVE here costs almost nothing: the passive nap
 * still glances at habits every `PASSIVE_NAP_EVERY` messages, so this side is deliberately strict.
 */
const DIRECTIVE_ALWAYS_NEVER =
  /(?:^|[.!?;:,\n]\s*)(?:(?:and|but|so|please)\s+)*(?:always|never)\s+(?!mind\b)[a-z]/i

/** Count of user text messages between passive glances. Ticket says 3–4; 4 is the quieter bound. */
export const PASSIVE_NAP_EVERY = 4

export function looksLikeExplicitRemember(message: string): boolean {
  const trimmed = message.trim()
  return EXPLICIT_REMEMBER.test(trimmed) || DIRECTIVE_ALWAYS_NEVER.test(trimmed)
}

export function shouldRunPassiveNap(userMessageCount: number): boolean {
  return userMessageCount > 0 && userMessageCount % PASSIVE_NAP_EVERY === 0
}

export function normalizePreferenceSignature(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
}

export function looksLikeUrl(text: string): boolean {
  return /https?:\/\//i.test(text)
}

/** True when this turn already got a remember_desk_habit tool result — skip the backup nap. */
export function rememberDeskHabitHandledInMessages(
  messages: ReadonlyArray<{ content?: unknown }>,
): boolean {
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (!part || typeof part !== 'object') continue
      const record = part as Record<string, unknown>
      if (record.toolName !== 'remember_desk_habit') continue
      const type = typeof record.type === 'string' ? record.type : ''
      if (type === 'tool-result' || type === 'tool_result') return true
    }
  }
  return false
}
