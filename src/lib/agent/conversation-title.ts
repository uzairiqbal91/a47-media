/**
 * ENG-504 — picker titles come from the first substantive request, not the first greeting.
 *
 * Greeting-only turns stay untitled. Greeting-shaped stored titles may be replaced once a later
 * turn is substantive. Already-good titles stay put. A generated string that only repeats the
 * user message is treated as a failed generation.
 */

const LEADING_GREETING =
  /^(?:hi|hello|hey|yo|sup|thanks|thank you|thx|please|ok|okay)(?:\s+there)?[\s,;.!?\-:]*/i

/** A whole greeting or thanks, not a prefix of a longer word. */
const STANDALONE_GREETING_TOKEN =
  /^(?:hi|hello|hey|yo|sup|thanks|thank you|thx)(?=$|[\s,;.!?\-:])(?:\s+there)?[\s,;.!?\-:]*/i

const CAPABILITIES_ONLY = new Set([
  'what can you do',
  'what do you do',
  'what do you offer',
  'what do you support',
  'how can you help',
  'who are you',
  'what are you',
  'capabilities overview',
  'your capabilities',
  'tell me what you can do',
  'what can you help with',
  'what can you do capabilities overview',
  'capabilities',
  'help',
  'whats up',
  'what is up',
])

function normalizeTitleText(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isGreetingOrCapabilitiesText(text: string | null | undefined): boolean {
  let rest = (text ?? '').trim()
  if (!rest) return true
  for (let i = 0; i < 3; i += 1) {
    const next = rest.replace(LEADING_GREETING, '').trim()
    if (next === rest) break
    rest = next
  }
  if (!rest) return true
  return CAPABILITIES_ONLY.has(normalizeTitleText(rest))
}

/**
 * ENG-1260 — the chat fast path. Only a message that is nothing but a greeting or thanks.
 * Confirmations ("ok", "please"), capability questions, and any leftover brief stay off it.
 */
export function isStandaloneGreeting(text: string | null | undefined): boolean {
  let rest = (text ?? '').trim()
  if (!rest) return false
  for (let i = 0; i < 8; i += 1) {
    const next = rest.replace(STANDALONE_GREETING_TOKEN, '').trim()
    if (next === rest) return false
    rest = next
    if (!rest) return true
  }
  return false
}

export function shouldReplaceConversationTitle(
  existingTitle: string | null | undefined,
  userInstruction: string,
): boolean {
  if (isGreetingOrCapabilitiesText(userInstruction)) return false
  const existing = existingTitle?.trim() ?? ''
  if (!existing) return true
  return isGreetingOrCapabilitiesText(existing)
}

export function usableGeneratedTitle(
  generated: string | null | undefined,
  userInstruction: string,
): string | null {
  const stripped = generated?.trim().replace(/^["'“”]+|["'“”]+$/g, '').trim() ?? ''
  const title = stripped.slice(0, 100)
  if (!title) return null
  if (normalizeTitleText(title) === normalizeTitleText(userInstruction)) return null
  return title
}
