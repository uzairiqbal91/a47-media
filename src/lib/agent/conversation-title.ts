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
 * ENG-1260 — a message that is nothing but a greeting or thanks.
 * Confirmations ("ok", "please"), capability questions, and any leftover brief stay off it.
 * The wider talk path is `isTalkOnlyMessage`.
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

/**
 * A message the desk cannot act on. Work words, links, and words that point at
 * this chat ("our", "this", "last") stay on the full path. Fail closed.
 */
const DESK_WORK =
  /\b(?:carousels?|reels?|slideshows?|articles?|videos?|images?|posts?|publish(?:ing)?|workspaces?|brands?|feeds?|slides?|captions?|thumbnails?|research|search|find|scan|watch|trending|remember|schedul(?:e|ing)|drafts?|generat(?:e|ing)|creat(?:e|ing)|make|making|write|writing|edit|render|build|design|approv(?:e|al)|reject|instagram|tiktok|youtube|linkedin|newsroom|attachment|look\s+up)\b/i

const NEEDS_CONTEXT =
  /\b(?:we|our|ours|us|desk|workspace|chat|this|these|those|it|above|previous|last|latest|again|continue)\b|\bthat(?!['’])/i

const HAS_LINK = /https?:\/\/|www\./i

const IDENTITY_ONLY = new Set(['who are you', 'what are you'])

function isIdentityQuestion(text: string): boolean {
  let rest = text.trim()
  for (let i = 0; i < 3; i += 1) {
    const next = rest.replace(LEADING_GREETING, '').trim()
    if (next === rest) break
    rest = next
  }
  if (!rest) return false
  return IDENTITY_ONLY.has(normalizeTitleText(rest))
}

const MATH_PREFIX = /^(?:what(?:'s|’s| is)|whats|calculate|compute)\s+/i

/**
 * ENG-2033 — without "what is" / "calculate" in front, only a plain sum such as "2+3" or
 * "6 * 7" counts. A bare "12/11", "3-5", "2026-11-12", "3x" or a phone number is usually the
 * answer to a question the agent just asked (a date, a range, a count), and it needs the
 * history and tools of the full path.
 */
const BARE_SUM = /^\d+(?:\.\d+)?(?:\s*[+*×÷]\s*\d+(?:\.\d+)?)+$/

function isShortMath(text: string): boolean {
  const normalized = text.replace(/[?!]/g, '').replace(/\.+$/, '').trim()
  if (!MATH_PREFIX.test(normalized)) return BARE_SUM.test(normalized)
  const body = normalized.replace(MATH_PREFIX, '')
  if (!/\d/.test(body) || !/[+\-*/x×÷]/.test(body)) return false
  return /^[\d\s+\-*/x×÷().]+$/.test(body)
}

/**
 * ENG-1838 — answer in words, inside the same job, with no tools.
 * Only greetings, thanks, "who are you" / "what are you", and simple maths.
 * Bare "ok", "help", "what can you do", and "who is <person>" stay on the full
 * path (Andre, 4 Nov): confirmations must see history, and news questions keep
 * research.
 */
export function isTalkOnlyMessage(text: string | null | undefined): boolean {
  const raw = (text ?? '').trim()
  if (!raw || raw.length > 160 || raw.includes('\n')) return false
  if (HAS_LINK.test(raw) || DESK_WORK.test(raw) || NEEDS_CONTEXT.test(raw)) return false
  if (isStandaloneGreeting(raw)) return true
  if (isIdentityQuestion(raw)) return true
  if (isShortMath(raw)) return true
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
