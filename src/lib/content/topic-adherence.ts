import type { ResearchPosture } from '@/lib/lens/writer-constraints'
import { marked, type Token, type Tokens } from 'marked'

export type TopicAdherenceResult =
  | { ok: true }
  | { ok: false; reason: 'title_mismatch' | 'subject_pivot' }

const TOPIC_STOP_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'how', 'in', 'is', 'of', 'on', 'the', 'to',
  'what', 'why', 'with',
])
const TOPIC_FRAMING_WORDS = new Set([
  'analysis', 'article', 'current', 'developments', 'explainer', 'guide', 'has', 'have', 'had',
  'impact', 'importance', 'important', 'latest', 'overview', 'report', 'role', 'shaped', 'shapes',
  'shaping', 'story', 'today',
])
const GENERIC_HEADING_WORDS = new Set([
  'background', 'comparison', 'context', 'details', 'effect', 'effects', 'example', 'findings', 'foundations',
  'implementation', 'implications', 'introduction', 'key', 'long', 'next', 'outlook', 'response',
  'snapshot', 'term', 'timeline',
])
const MIN_SUBJECT_OVERLAP = 0.5
const STRONG_SUBJECT_OVERLAP = 0.75

function normalize(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[’']s\b/g, '')
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function originalTokens(value: string): string[] {
  return value
    .normalize('NFKC')
    .replace(/[’']s\b/g, '')
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

function subjectTokens(value: string): Set<string> {
  return new Set(originalTokens(value)
    .filter((token) => token.length > 2 || /^[A-Z]{2,}$/u.test(token))
    .map((token) => token.toLocaleLowerCase('en'))
    .filter((token) => !TOPIC_STOP_WORDS.has(token)))
}

function firstH1(markdown: string): string | null {
  const match = markdown.match(/^#\s+(.+?)\s*$/m)
  return match?.[1]?.trim() || null
}

function proseParagraphs(markdown: string): string[] {
  try {
    const paragraphs: string[] = []
    for (const token of marked.lexer(markdown, { gfm: true })) {
      if (token.type === 'heading') continue

      const passages = renderedPassages(token)
      if (passages.length === 0) continue

      // An opening bullet summary is one reader-facing unit. Collapsing only that first list keeps
      // three faithful summary bullets from outvoting an article body that has changed subject;
      // lists later in the article retain item-level coverage.
      if (token.type === 'list' && paragraphs.length === 0) paragraphs.push(passages.join('\n'))
      else paragraphs.push(...passages)
    }
    return paragraphs
  } catch {
    return []
  }
}

function renderedPassages(token: Token): string[] {
  if (token.type === 'paragraph' || token.type === 'text') {
    return token.text.trim() ? [token.text.trim()] : []
  }
  if (token.type === 'code') {
    return token.text.trim() ? [token.text.trim()] : []
  }
  if (token.type === 'html') {
    const text = token.text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
    return text ? [text] : []
  }
  if (token.type === 'table') {
    const renderedTable = [token.header, ...token.rows]
      .map((row) => row.map((cell: Tokens.TableCell) => cell.text).join(' '))
      .join('\n')
    return renderedTable.trim() ? [renderedTable.trim()] : []
  }
  if (token.type === 'blockquote' && Array.isArray(token.tokens)) {
    return token.tokens.flatMap(renderedPassages)
  }
  if (token.type === 'list' && 'items' in token && Array.isArray(token.items)) {
    return token.items
      .map((item: Tokens.ListItem) => item.tokens.flatMap(renderedPassages).join('\n').trim())
      .filter(Boolean)
  }
  return []
}

function sentencePassages(value: string): string[] {
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text) return []
  return text.split(/(?<=[.!?])\s+/u).map((sentence) => sentence.trim()).filter(Boolean)
}

function structuredFieldPassages(value: string): string[] {
  return proseParagraphs(value).flatMap(sentencePassages)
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

function protectedEntityGroups(protectedTopic: string): string[][] {
  const groups: string[][] = []
  for (const words of properNameAcronyms(protectedTopic).values()) groups.push(words)

  for (const token of originalTokens(protectedTopic)) {
    if (/^[A-Z]{2,}$/u.test(token)) groups.push([token.toLocaleLowerCase('en')])
  }

  const firstMeaningful = originalTokens(protectedTopic)
    .find((token) => !TOPIC_STOP_WORDS.has(token.toLocaleLowerCase('en')))
  if (
    firstMeaningful
    && /^\p{Lu}/u.test(firstMeaningful)
    && !TOPIC_FRAMING_WORDS.has(firstMeaningful.toLocaleLowerCase('en'))
  ) {
    groups.push([firstMeaningful.toLocaleLowerCase('en')])
  }

  return [...new Map(groups.map((group) => [group.join('\0'), group])).values()]
}

function hasEntitySubstitution(protectedTopic: string, candidate: string): boolean {
  const protectedGroups = protectedEntityGroups(protectedTopic).filter((group) => group.length > 1)
  const capitalizedSubstitution = [...properNameAcronyms(candidate).values()].some((candidateGroup) => (
    protectedGroups.some((protectedGroup) => {
      const shared = candidateGroup.filter((token) => protectedGroup.includes(token))
      return shared.length > 0 && !protectedGroup.every((token) => candidateGroup.includes(token))
    })
  ))
  if (capitalizedSubstitution) return true

  const candidateWords = originalTokens(candidate).map(normalize)
  return protectedGroups.some((protectedGroup) => {
    const head = protectedGroup.at(-1)
    const protectedModifier = protectedGroup.at(-2)
    if (!head || !protectedModifier) return false
    return candidateWords.some((word, index) => {
      if (word !== head) return false
      const preceding = candidateWords[index - 1]
      if (!preceding || preceding === protectedModifier || /^\d/u.test(preceding)) return false
      if (TOPIC_STOP_WORDS.has(preceding) || TOPIC_FRAMING_WORDS.has(preceding)) return false
      return /^\p{L}{3,}$/u.test(preceding)
    })
  })
}

function protectedLexicalAnchors(protectedTopic: string): Set<string> {
  const entityTokens = new Set(protectedEntityGroups(protectedTopic).flat())
  return new Set([...subjectTokens(protectedTopic)].filter((token) => (
    !entityTokens.has(token) && !TOPIC_FRAMING_WORDS.has(token)
  )))
}

function candidateRetainsEntities(protectedTopic: string, candidate: string): boolean {
  const candidateTokens = subjectTokens(candidate)
  expandProtectedAcronyms(candidateTokens, protectedTopic)
  const requiredAcronyms = originalTokens(protectedTopic)
    .filter((token) => /^[A-Z]{2,}$/u.test(token))
    .map((token) => token.toLocaleLowerCase('en'))
  return requiredAcronyms.every((token) => candidateTokens.has(token))
    && !hasEntitySubstitution(protectedTopic, candidate)
}

function candidateRetainsAnchors(protectedTopic: string, candidate: string): boolean {
  const candidateTokens = subjectTokens(candidate)
  expandProtectedAcronyms(candidateTokens, protectedTopic)
  const lexicalAnchors = protectedLexicalAnchors(protectedTopic)
  return candidateRetainsEntities(protectedTopic, candidate)
    && (lexicalAnchors.size === 0 || [...lexicalAnchors].some((token) => candidateTokens.has(token)))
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

function passageKeepsSubject(protectedTopic: string, passage: string): boolean {
  const overlap = subjectOverlap(protectedTopic, passage)
  return overlap >= MIN_SUBJECT_OVERLAP
    && candidateRetainsAnchors(protectedTopic, passage)
    && (!hasNovelAcronym(protectedTopic, passage) || overlap >= STRONG_SUBJECT_OVERLAP)
}

function tagKeepsSubject(protectedTopic: string, tag: string): boolean {
  const candidateTokens = subjectTokens(tag)
  expandProtectedAcronyms(candidateTokens, protectedTopic)
  const anchorTokens = new Set([
    ...protectedEntityGroups(protectedTopic).flat(),
    ...protectedLexicalAnchors(protectedTopic),
  ])
  return [...anchorTokens].some((token) => candidateTokens.has(token))
}

function passagePivotsSubject(protectedTopic: string, passage: string): boolean {
  const overlap = subjectOverlap(protectedTopic, passage)
  return (hasNovelAcronym(protectedTopic, passage) && overlap < STRONG_SUBJECT_OVERLAP)
    || (overlap >= MIN_SUBJECT_OVERLAP && !candidateRetainsEntities(protectedTopic, passage))
}

function contextStems(value: string): Set<string> {
  return new Set([...subjectTokens(value)]
    .filter((token) => !TOPIC_FRAMING_WORDS.has(token))
    .map((token) => token.length >= 7 ? token.slice(0, 6) : token))
}

function classifyContextualPassages(
  protectedTopic: string,
  passages: readonly string[],
): { faithful: string[]; related: string[]; unrelated: string[] } {
  const faithful: string[] = []
  const related: string[] = []
  const unrelated: string[] = []
  const context = new Set<string>()
  let previousWasRelated = false

  for (const passage of passages) {
    if (passageKeepsSubject(protectedTopic, passage)) {
      faithful.push(passage)
      contextStems(passage).forEach((stem) => context.add(stem))
      previousWasRelated = true
      continue
    }

    const stems = contextStems(passage)
    const sharesContext = [...stems].some((stem) => context.has(stem))
    const explicitlyContinues = /^(?:these|this|those|such|their|its)\b/iu.test(passage)
      && previousWasRelated
    const isBudgetEvidence = subjectTokens(protectedTopic).has('budget')
      && /\b(?:allocat\w*|fund\w*|spend\w*|RM\s?\d|\d+(?:m|bn|billion|million))\b/iu.test(passage)
    if (
      !passagePivotsSubject(protectedTopic, passage)
      && (sharesContext || explicitlyContinues || isBudgetEvidence)
    ) {
      related.push(passage)
      stems.forEach((stem) => context.add(stem))
      previousWasRelated = true
      continue
    }

    unrelated.push(passage)
    previousWasRelated = false
  }

  return { faithful, related, unrelated }
}

function headingPivotsSubject(
  protectedTopic: string,
  heading: string,
  primaryPassages: readonly string[],
): boolean {
  if (passagePivotsSubject(protectedTopic, heading)) return true
  // Headings are negative-only assertions. Use exact normalized words here: the looser prefix stems
  // that help follow ordinary prose context would conflate unrelated words such as "transformed"
  // and "transfers", allowing a visible subject-pivoted heading to pass.
  const headingTokens = subjectTokens(heading)
  const coreTokens = new Set(primaryPassages.flatMap((passage) => [...subjectTokens(passage)]))
  if ([...headingTokens].some((token) => coreTokens.has(token))) return false
  return [...headingTokens].some((token) => (
    !GENERIC_HEADING_WORDS.has(token) && !TOPIC_FRAMING_WORDS.has(token)
  ))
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
 * Current-news output retains flexible headlines but each title must still name enough of the
 * protected subject to prevent an unrelated story from passing. The gate evaluates every
 * reader-facing title and rendered prose passage rather than making a second model call. Callers
 * with structured output may supply its primary fields directly; supporting metadata stays outside
 * the primary vote. An opening summary list counts as one passage so repeated bullets cannot
 * outvote a subject-pivoted body.
 */
export function assessTopicAdherence(input: {
  protectedTopic: string
  posture: ResearchPosture
  markdown: string
  displayTitle?: string | null
  displayTitles?: readonly string[]
  primaryPassages?: readonly string[]
  negativePassages?: readonly string[]
  supportingPassages?: readonly string[]
  supportingTags?: readonly string[]
}): TopicAdherenceResult {
  const protectedTopic = input.protectedTopic.trim()
  const bodyTitle = firstH1(input.markdown)
  const displayTitles = [input.displayTitle, ...(input.displayTitles ?? [])]
    .map((title) => title?.trim() || null)
    .filter((title): title is string => title !== null)
  const titles = [...new Set(
    [bodyTitle, ...displayTitles].filter((title): title is string => Boolean(title)),
  )]
  if (!protectedTopic || titles.length === 0) {
    return { ok: false, reason: input.posture === 'evergreen' ? 'title_mismatch' : 'subject_pivot' }
  }

  for (const candidateTitle of titles) {
    // A new acronym in an evergreen headline is a strong signal that a supporting organisation or
    // event has become the lead subject (the observed failure was an OPEC-exit story replacing the
    // requested oil/UAE explainer).
    if (
      (input.posture === 'evergreen' && hasNovelAcronym(protectedTopic, candidateTitle))
      || subjectOverlap(protectedTopic, candidateTitle) < MIN_SUBJECT_OVERLAP
      || !candidateRetainsEntities(protectedTopic, candidateTitle)
    ) {
      return { ok: false, reason: 'subject_pivot' }
    }
    if (input.posture === 'evergreen' && candidateTitle !== protectedTopic) {
      return { ok: false, reason: 'title_mismatch' }
    }
  }

  const primaryPassages = (input.primaryPassages
    ? input.primaryPassages.flatMap(structuredFieldPassages)
    : proseParagraphs(input.markdown))
    .filter(Boolean)
  if (!primaryPassages[0] || !passageKeepsSubject(protectedTopic, primaryPassages[0])) {
    return { ok: false, reason: 'subject_pivot' }
  }

  if ((input.negativePassages ?? [])
    .some((passage) => headingPivotsSubject(protectedTopic, passage, primaryPassages))) {
    return { ok: false, reason: 'subject_pivot' }
  }

  const contextual = input.primaryPassages
    ? classifyContextualPassages(protectedTopic, primaryPassages)
    : {
        faithful: primaryPassages.filter((passage) => passageKeepsSubject(protectedTopic, passage)),
        related: [],
        unrelated: primaryPassages.filter(
          (passage) => subjectOverlap(protectedTopic, passage) < MIN_SUBJECT_OVERLAP,
        ),
      }
  const faithfulPassages = contextual.faithful
  const relatedPassages = [...faithfulPassages, ...contextual.related]
  const unrelatedPassages = contextual.unrelated
  const pivotedPassages = primaryPassages.filter((passage) => passagePivotsSubject(protectedTopic, passage))
  const faithfulTokenCount = faithfulPassages
    .reduce((count, passage) => count + subjectTokens(passage).size, 0)
  const unrelatedTokenCount = unrelatedPassages
    .reduce((count, passage) => count + subjectTokens(passage).size, 0)
  if (
    pivotedPassages.length >= faithfulPassages.length
    || unrelatedPassages.length > relatedPassages.length
    || (
      unrelatedPassages.length === relatedPassages.length
      && unrelatedTokenCount > faithfulTokenCount
    )
  ) {
    return { ok: false, reason: 'subject_pivot' }
  }

  const supportingPassages = (input.supportingPassages ?? [])
    .flatMap(structuredFieldPassages)
    .filter(Boolean)
  if (supportingPassages.some((passage) => !passageKeepsSubject(protectedTopic, passage))) {
    return { ok: false, reason: 'subject_pivot' }
  }

  const supportingTags = (input.supportingTags ?? [])
    .map((tag) => tag.trim())
    .filter(Boolean)
  if (supportingTags.some((tag) => !tagKeepsSubject(protectedTopic, tag))) {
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
