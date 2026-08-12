import type { ResearchPosture } from '@/lib/lens/writer-constraints'

export type TopicAdherenceResult =
  | { ok: true }
  | { ok: false; reason: 'title_mismatch' | 'subject_pivot' }

const TOPIC_STOP_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'how', 'in', 'is', 'of', 'on', 'the', 'to',
  'what', 'why', 'with',
])
const MIN_SUBJECT_OVERLAP = 0.5
const STRONG_SUBJECT_OVERLAP = 0.75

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

function firstLeadSentence(markdown: string): string | null {
  const body = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .join(' ')
  if (!body) return null
  return body.match(/^.*?(?:[.!?](?:\s|$)|$)/)?.[0]?.trim() || null
}

function expandProtectedAcronyms(tokens: Set<string>, protectedTopic: string): void {
  for (const [acronym, words] of properNameAcronyms(protectedTopic)) {
    if (tokens.has(acronym)) words.forEach((word) => tokens.add(word))
  }
}

function subjectOverlap(protectedTopic: string, candidate: string): number {
  const protectedTokens = subjectTokens(protectedTopic)
  const candidateTokens = subjectTokens(candidate)
  expandProtectedAcronyms(candidateTokens, protectedTopic)
  const overlap = [...protectedTokens].filter((token) => candidateTokens.has(token)).length
  return protectedTokens.size > 0 ? overlap / protectedTokens.size : 0
}

function hasNovelAcronym(protectedTopic: string, candidate: string): boolean {
  const protectedNames = properNameAcronyms(protectedTopic)
  const protectedAcronyms = new Set([
    ...(protectedTopic.match(/\b[A-Z]{2,}\b/g) ?? []),
    ...[...protectedNames.keys()].map((token) => token.toLocaleUpperCase('en')),
  ])
  return (candidate.match(/\b[A-Z]{2,}\b/g) ?? [])
    .some((token) => !protectedAcronyms.has(token))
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
 * Current-news output retains the legacy flexible-headline behavior. The evergreen gate judges the
 * H1 and first lead sentence rather than trying to infer the whole article with another model call.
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

  // Current-news headlines are intentionally allowed to foreground the verified development. Its
  // retrieval, score floor, and why-now synthesis posture remain the legacy subject guard; the exact
  // title/anti-pivot rule is the additional invariant evergreen explainers require.
  if (input.posture === 'current_news') return { ok: true }

  const exactTitle = title === protectedTopic
  const overlapRatio = subjectOverlap(protectedTopic, title)

  // A new acronym in an evergreen headline is a strong signal that a supporting organisation or
  // event has become the lead subject (the observed failure was an OPEC-exit story replacing the
  // requested oil/UAE explainer).
  if (hasNovelAcronym(protectedTopic, title) || overlapRatio < MIN_SUBJECT_OVERLAP) {
    return { ok: false, reason: 'subject_pivot' }
  }
  if (!exactTitle) return { ok: false, reason: 'title_mismatch' }

  const lead = firstLeadSentence(input.markdown)
  const leadOverlap = lead ? subjectOverlap(protectedTopic, lead) : 0
  const novelLeadAcronym = lead ? hasNovelAcronym(protectedTopic, lead) : false
  if (
    !lead
    || leadOverlap < MIN_SUBJECT_OVERLAP
    || (novelLeadAcronym && leadOverlap < STRONG_SUBJECT_OVERLAP)
  ) {
    return { ok: false, reason: 'subject_pivot' }
  }

  return { ok: true }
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
