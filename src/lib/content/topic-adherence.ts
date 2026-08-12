import type { ResearchPosture } from '@/lib/lens/writer-constraints'

export type TopicAdherenceResult =
  | { ok: true }
  | { ok: false; reason: 'title_mismatch' | 'subject_pivot' }

const TOPIC_STOP_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'how', 'in', 'is', 'of', 'on', 'the', 'to',
  'what', 'why', 'with',
])

function normalize(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function subjectTokens(value: string): Set<string> {
  return new Set(
    normalize(value)
      .split(/\s+/)
      .filter((token) => token.length > 2 && !TOPIC_STOP_WORDS.has(token)),
  )
}

function firstH1(markdown: string): string | null {
  const match = markdown.match(/^#\s+(.+?)\s*$/m)
  return match?.[1]?.trim() || null
}

function properNameAcronyms(value: string): Map<string, string[]> {
  const phrases = value.match(/\b(?:[A-Z][\p{L}'’-]*\s+){1,}[A-Z][\p{L}'’-]*\b/gu) ?? []
  const result = new Map<string, string[]>()
  for (const phrase of phrases) {
    const words = phrase.split(/\s+/)
    const acronym = words.map((word) => word[0]).join('').toLocaleLowerCase('en')
    if (acronym.length >= 2) result.set(acronym, words.map(normalize))
  }
  return result
}

/**
 * Deterministic guard for the subject the operator asked the newsroom to cover.
 *
 * Evergreen output has a stronger contract: its H1 must be the exact protected topic. A clearly
 * different headline is reported as a subject pivot; a recognisable paraphrase is a title mismatch.
 * Current-news output retains the legacy flexible-headline behavior. The evergreen gate deliberately
 * judges the H1 rather than trying to infer article meaning from generated prose with another model
 * call.
 */
export function assessTopicAdherence(input: {
  protectedTopic: string
  posture: ResearchPosture
  markdown: string
}): TopicAdherenceResult {
  const protectedTopic = input.protectedTopic.trim()
  const title = firstH1(input.markdown)
  if (!protectedTopic || !title) {
    return { ok: false, reason: input.posture === 'evergreen' ? 'title_mismatch' : 'subject_pivot' }
  }

  if (title === protectedTopic) return { ok: true }

  // Current-news headlines are intentionally allowed to foreground the verified development. Its
  // retrieval, score floor, and why-now synthesis posture remain the legacy subject guard; the exact
  // title/anti-pivot rule is the additional invariant evergreen explainers require.
  if (input.posture === 'current_news') return { ok: true }

  const protectedTokens = subjectTokens(protectedTopic)
  const titleTokens = subjectTokens(title)
  const protectedNames = properNameAcronyms(protectedTopic)
  for (const [acronym, words] of protectedNames) {
    if (titleTokens.has(acronym)) words.forEach((word) => titleTokens.add(word))
  }
  const overlap = [...protectedTokens].filter((token) => titleTokens.has(token)).length
  const overlapRatio = protectedTokens.size > 0 ? overlap / protectedTokens.size : 0

  // A new acronym in an evergreen headline is a strong signal that a supporting organisation or
  // event has become the lead subject (the observed failure was an OPEC-exit story replacing the
  // requested oil/UAE explainer).
  const protectedAcronyms = new Set([
    ...(protectedTopic.match(/\b[A-Z]{2,}\b/g) ?? []),
    ...[...protectedNames.keys()].map((token) => token.toLocaleUpperCase('en')),
  ])
  const novelAcronym = (title.match(/\b[A-Z]{2,}\b/g) ?? [])
    .some((token) => !protectedAcronyms.has(token))
  if (novelAcronym || overlapRatio < 0.5) return { ok: false, reason: 'subject_pivot' }

  return { ok: false, reason: 'title_mismatch' }
}

export function buildProtectedTopicPrompt(input: {
  protectedTopic: string
  posture: ResearchPosture
}): string {
  const protectedTopic = input.protectedTopic.trim()
  if (!protectedTopic) return ''
  return `## PROTECTED TOPIC
${protectedTopic}

- This is the fixed subject.
- Current events are supporting examples, never a replacement.
- Research posture: ${input.posture}.
- When the research posture is evergreen, use the exact protected-topic text as the title.`
}
