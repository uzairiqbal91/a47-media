/**
 * Explicit trigger (ENG-320): remember-shaped talk.
 * Passive cadence (ENG-321): every PASSIVE_NAP_EVERY user messages.
 */
const EXPLICIT_REMEMBER =
  /\b(remember(?:\s+this)?|from now on|always|never)\b/i

/** Count of user text messages between passive glances. Ticket says 3–4; 4 is the quieter bound. */
export const PASSIVE_NAP_EVERY = 4

export function looksLikeExplicitRemember(message: string): boolean {
  return EXPLICIT_REMEMBER.test(message.trim())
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
