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

/** User text messages between passive glances. Quieter than the old every-4th cadence. */
export const PASSIVE_NAP_EVERY = 10

/** At most one passive distill per chat inside this window. Explicit remember is not gated. */
export const PASSIVE_NAP_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000

export function passiveNapIsRecent(nappedAtIso: string | null, nowMs: number): boolean {
  if (!nappedAtIso) return false
  const at = Date.parse(nappedAtIso)
  if (Number.isNaN(at)) return false
  const age = nowMs - at
  return age >= 0 && age < PASSIVE_NAP_MIN_INTERVAL_MS
}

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
