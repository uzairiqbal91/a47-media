/**
 * ENG-890 follow-up (PR #1247 review, finding 2) — the server-side `background_topics` guard, shared by
 * both research producers (the durable `research` handler that serves live chat, and the inline
 * executor), like `widen-guard.ts` is for `widen_search`.
 *
 * GPT-6 Sol fills every optional field of a tool call (ENG-848; `text-models.ts`), so a plain "the
 * latest Top Glove results" would otherwise get a "Company background" part it never asked for: a
 * second search and a background section in a news piece. A part is honoured only when the operator's
 * OWN words for this request ask for more than the main topic (an origin, a history, a background, a
 * profile, "and also …") — not negated, not inside quoted copy — or when the part's own words are
 * theirs. Anything else is dropped, recorded as a count and a reason, and reported back in the result
 * (`background_not_researched`) so the agent never claims the piece covers it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
import type { BackgroundNotResearched } from '@/lib/agent/research-result-notes'
import { QUOTED_SPAN } from '@/lib/ai/recency-window'
import { normalizeBackgroundTopics } from '@/lib/ai/research-topic'
import { loadOperatorRequestWords } from '@/lib/content/operator-brief'
import { askedPhrases } from '@/lib/content/own-copy'

export type BackgroundIgnoredReason = 'not_asked' | 'unverifiable'

export interface BackgroundGuardVerdict {
  kept: string[]
  /** The parts dropped, as written: reported to the model, never recorded as text. */
  dropped: string[]
  ignored: { count: number; reason: BackgroundIgnoredReason } | null
}

/**
 * The operator asking for more than the news, as one global pattern for `askedPhrases` (which finds
 * each phrase and whether it is negated). "Background" and "profile" in their design senses ("a dark
 * background", "link in profile", "Instagram profile") are not asks for a company's story.
 */
const BACKGROUND_ASK = new RegExp([
  String.raw`\borigins?\b|\bhistor(?:y|ical)\b|\bback[\s-]?stor(?:y|ies)\b|\bbiograph(?:y|ical)\b|\bheritage\b|\btimeline\b`,
  String.raw`\bfound(?:ed|ing|ers?)\b|\bbeginnings?\b|\band\s+also\b`,
  String.raw`\bhow\s+(?:\S+\s+){0,4}?(?:started|began|got\s+started|came\s+to\s+be|was\s+founded|grew)\b`,
  String.raw`(?<!\b(?:dark|light|white|black|blue|red|green|pink|plain|solid|gradient|image|photo|video|colou?r|transparent)\s)\bbackground\b(?!\s+(?:image|colou?r|photo|music|noise|video|picture|removal|remover))`,
  String.raw`(?<!\b(?:instagram|linkedin|tiktok|facebook|twitter|x|youtube|threads|audience|customer|user|risk|credit|high|low|in|your|my|our)[\s-])\bprofile\b(?!\s+(?:picture|photo|pic|image|link|page|bio)s?\b)`,
  // Malay and Chinese, the other languages the desks write in.
  String.raw`\bsejarah\b|\basal[\s-]usul\b|\blatar\s+belakang\b|\bprofil\b|\bpengasas\b|\bditubuhkan\b`,
  '历史|起源|背景|简介|创始|创办',
].join('|'), 'giu')

/**
 * PR #1247 review, round 3 finding 6 — "no history or background", "without the backstory", "skip the
 * history": own-copy's negation cues, and the words that drop a section.
 */
const BACKGROUND_NEGATION = /\b(?:not|no|never|don['’]?t|dont|doesn['’]?t|isn['’]?t|shouldn['’]?t|won['’]?t|rather than|instead of|without|skip|skipping|leave out|leaving out|drop|omit|exclude|excluding|no need for|forget)\b/i
const CLAUSE_BREAK = /[.!?;:,()\n—–]|\bbut\b/i

/** Their words with quoted copy taken out: "our history began in 1991" in a caption is not an ask. */
const unquoted = (words: string): string => words.replace(QUOTED_SPAN, ' ')

export function operatorAsksForBackground(words: string): boolean {
  return askedPhrases(unquoted(words), null, BACKGROUND_ASK, BACKGROUND_NEGATION).some((negated) => !negated)
}

const GUARD_STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'for', 'to', 'with', 'its', 'their', 'his', 'her',
  'about', 'from', 'into', 'by', 'at', 'as', 'is', 'are', 'was', 'were', 'be', 'it', 'this', 'that',
])

const guardWords = (text: string): string[] =>
  (text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 && !GUARD_STOP_WORDS.has(word))

/** Their words in the clauses they did not negate, quoted copy aside: "no company background" says nothing for it. */
function affirmedWords(words: string): string {
  return unquoted(words).split(CLAUSE_BREAK).filter((clause) => !BACKGROUND_NEGATION.test(clause)).join(' ')
}

/**
 * Are the part's own words — the ones the main topic does not already carry — all in the operator's
 * affirmed words? "Company background" under "the latest Top Glove results": "company" and
 * "background" are not theirs. A part that adds no word of its own to the topic is no evidence.
 */
export function partIsInOperatorWords(part: string, operatorWords: string, topic: string): boolean {
  const topicWords = new Set(guardWords(topic))
  const own = guardWords(part).filter((word) => !topicWords.has(word))
  if (own.length === 0) return false
  const spoken = new Set(guardWords(affirmedWords(operatorWords)))
  return own.every((word) => spoken.has(word))
}

/**
 * The decision, pure: every part kept when the operator asked for background; else only the parts
 * whose own words are theirs. `operatorWords` null means their words could not be established (no
 * such turn): nothing can be shown to be asked for, so every part is dropped as `unverifiable`.
 */
export function guardBackgroundTopics(
  parts: readonly string[],
  operatorWords: string | null,
  topic: string,
): BackgroundGuardVerdict {
  if (parts.length === 0) return { kept: [], dropped: [], ignored: null }
  if (operatorWords === null) return { kept: [], dropped: [...parts], ignored: { count: parts.length, reason: 'unverifiable' } }
  const kept = operatorAsksForBackground(operatorWords)
    ? [...parts]
    : parts.filter((part) => partIsInOperatorWords(part, operatorWords, topic))
  const dropped = parts.filter((part) => !kept.includes(part))
  return { kept, dropped, ignored: dropped.length > 0 ? { count: dropped.length, reason: 'not_asked' } : null }
}

/**
 * The operator's own words for THIS request: this turn's message, the request's earlier turns since
 * the last piece, and their answers to this request's clarifying questions — read at the brief's scope
 * (`loadOperatorRequestWords`, round 3 finding 15), so no read the guard does not use can fail it.
 * `readFailed` is retried by the caller, never read as "they never asked" (ENG-893's rule for the same
 * reads); a turn that does not exist gives `words: null`.
 */
export async function loadBackgroundGuardWords(
  client: SupabaseClient,
  input: { taskId?: string | null; workspaceId?: string | null; conversationId?: string | null },
): Promise<{ words: string | null; readFailed: boolean }> {
  const taskId = (input.taskId ?? '').trim()
  if (!taskId) return { words: null, readFailed: false }
  const loaded = await loadOperatorRequestWords(client, {
    taskId,
    workspaceId: input.workspaceId ?? null,
    conversationId: input.conversationId ?? null,
  })
  if (!loaded) return { words: null, readFailed: false }
  if (loaded.readFailed) return { words: null, readFailed: true }
  return {
    words: [loaded.message, ...loaded.requestMessages, ...loaded.requestAnswers].filter(Boolean).join('\n'),
    readFailed: false,
  }
}

/** The countable record of a drop: one `research_background_ignored` row per call, best-effort. */
export async function recordIgnoredBackground(
  verdict: Pick<BackgroundGuardVerdict, 'ignored'>,
  audit: { taskId?: string | null; workspaceId?: string | null; toolCallId?: string | null },
): Promise<void> {
  const ignored = verdict.ignored
  if (!ignored) return
  if (!audit.taskId || !audit.workspaceId) {
    console.warn(`[background-guard] ${ignored.count} background part(s) ignored (${ignored.reason}) outside an agent task; no record written.`)
    return
  }
  await appendTaskEvent({
    taskId: audit.taskId,
    workspaceId: audit.workspaceId,
    eventKey: `${audit.taskId}:research-background-ignored:${audit.toolCallId || 'research'}`.slice(0, 200),
    eventType: 'research_background_ignored',
    ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
    metadata: {
      taskId: audit.taskId,
      ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
      backgroundIgnored: { count: Math.min(ignored.count, 20), reason: ignored.reason },
    },
  }).catch((error) => {
    console.error('[background-guard] ignored-background record persistence failed:', error)
  })
}

/**
 * The whole guard as both producers run it (round 3 findings 4, 5 and 12): the model's parts cleaned
 * of filler FIRST ("none", "N/A — none"), so a call with no real part reads nothing at all; then the
 * operator's words; then the decision, its record, and the dropped parts as `background_not_researched`
 * entries for the result. `readFailed` → the caller retries.
 */
export async function runBackgroundGuard(
  client: SupabaseClient,
  rawParts: unknown,
  input: {
    topic: string
    taskId?: string | null
    workspaceId?: string | null
    conversationId?: string | null
    toolCallId?: string | null
  },
): Promise<{ kept: string[]; notResearched: BackgroundNotResearched[]; readFailed: boolean }> {
  const parts = normalizeBackgroundTopics(rawParts)
  if (parts.length === 0) return { kept: [], notResearched: [], readFailed: false }
  const loaded = await loadBackgroundGuardWords(client, input)
  if (loaded.readFailed) return { kept: [], notResearched: [], readFailed: true }
  const verdict = guardBackgroundTopics(parts, loaded.words, input.topic)
  await recordIgnoredBackground(verdict, input)
  const reason = verdict.ignored?.reason ?? 'not_asked'
  return { kept: verdict.kept, notResearched: verdict.dropped.map((part) => ({ part, reason })), readFailed: false }
}
