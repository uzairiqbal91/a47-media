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
  'background', 'built', 'comparison', 'context', 'details', 'effect', 'effects', 'example', 'findings',
  'foundations', 'implementation', 'implications', 'infrastructure', 'introduction', 'key', 'long',
  'next', 'outlook', 'response', 'snapshot', 'term', 'timeline',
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
  const normalizedInitialisms = value.replace(/\b(?:[\p{L}]\.){2,}/gu, (match) => match.replace(/\./gu, ''))
  return new Set(originalTokens(normalizedInitialisms)
    .filter((token) => token.length > 2 || /^[A-Z]{2,}$/u.test(token))
    .map((token) => token.toLocaleLowerCase('en'))
    .filter((token) => !TOPIC_STOP_WORDS.has(token)))
}

function firstH1(markdown: string): string | null {
  const match = markdown.match(/^#\s+(.+?)\s*$/m)
  return match?.[1]?.trim() || null
}

function withoutCanonicalSourceFootnote(markdown: string): string {
  return markdown.replace(
    /\n\n---\nSources:\n(?:\d+\. [^\r\n]+ — https?:\/\/\S+(?:\r?\n|$))+$/u,
    '',
  )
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
      if (token.type === 'list' && paragraphs.length === 0) paragraphs.push(passages.join(' '))
      else paragraphs.push(...passages.flatMap(sentencePassages))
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
  let text = value.replace(/\s+/g, ' ').trim()
  if (!text) return []

  // Protect punctuation that looks like a sentence boundary but is internal to ordinary prose.
  const protectedPeriods: string[] = []
  const protect = (match: string): string => {
    const index = protectedPeriods.push(match) - 1
    return `\uE000${index}\uE001`
  }
  text = text
    .replace(/\b(?:[\p{L}]\.){2,}/gu, protect)
    .replace(/\b(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St)\./giu, protect)
    .replace(/\b\d+\.\d+\b/gu, protect)

  const restore = (passage: string): string => passage.replace(/\uE000(\d+)\uE001/gu, (_match, index) => (
    protectedPeriods[Number(index)] ?? ''
  ))
  const strongUnits = text
    .split(/(?<=[.!?;:…。！？])\s+/u)
    .map(restore)
    .map((sentence) => sentence.trim())
    .filter(Boolean)

  return strongUnits
}

function structuredFieldPassages(value: string): string[] {
  return proseParagraphs(value)
}

function nonTitleHeadings(markdown: string): string[] {
  try {
    return marked.lexer(markdown, { gfm: true })
      .filter((token): token is Tokens.Heading => token.type === 'heading' && token.depth > 1)
      .map((token) => token.text.trim())
      .filter(Boolean)
  } catch {
    return []
  }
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
    || (hasExplicitSubjectPivot(passage) && overlap < MIN_SUBJECT_OVERLAP)
    || (overlap >= MIN_SUBJECT_OVERLAP && !candidateRetainsEntities(protectedTopic, passage))
}

function hasExplicitSubjectPivot(passage: string): boolean {
  return /\b(?:dominat\w*|central\s+(?:story|subject|focus)|focus\s+of\s+(?:every|this|the)\b|article\s+(?:focuses|is\s+about))\b/iu.test(passage)
}

function hasNovelProperName(protectedTopic: string, passage: string): boolean {
  const protectedTokens = subjectTokens(protectedTopic)
  return originalTokens(passage).slice(1).some((word) => {
    if (!/^\p{Lu}[\p{L}'’-]{2,}$/u.test(word)) return false
    const token = normalize(word)
    return !protectedTokens.has(token)
      && !TOPIC_FRAMING_WORDS.has(token)
      && !GENERIC_HEADING_WORDS.has(token)
  })
}

function safelyClosesContextualDetailRun(protectedTopic: string, passage: string): boolean {
  const passageTokens = subjectTokens(passage)
  const hasLexicalAnchor = [...protectedLexicalAnchors(protectedTopic)]
    .filter((anchor) => !/^\d+$/u.test(anchor))
    .some((anchor) => passageTokens.has(anchor))
  return hasLexicalAnchor
    && !passagePivotsSubject(protectedTopic, passage)
    && !hasNovelProperName(protectedTopic, passage)
}

function contextStems(value: string): Set<string> {
  return new Set([...subjectTokens(value)]
    .filter((token) => !TOPIC_FRAMING_WORDS.has(token))
    .map((token) => (
      token === 'economic' ? 'economy'
        : token.length > 4 && token.endsWith('ies') ? `${token.slice(0, -3)}y`
          : token.length > 4 && token.endsWith('s') ? token.slice(0, -1)
            : token
    )))
}

function classifyContextualPassages(
  protectedTopic: string,
  passages: readonly string[],
  maxBridgeLength: number,
): { faithful: string[]; related: string[]; unrelated: string[] } {
  const faithful: string[] = []
  const related: string[] = []
  const unrelated: string[] = []
  const protectedContext = contextStems(protectedTopic)
  const passageContext = passages.map((passage) => new Set(
    [...contextStems(passage)].filter((token) => !protectedContext.has(token)),
  ))
  const trustedContext = new Set<string>()
  const faithfulIndexes = new Set<number>()

  passages.forEach((passage, index) => {
    if (!passageKeepsSubject(protectedTopic, passage)) return
    faithful.push(passage)
    faithfulIndexes.add(index)
    passageContext[index].forEach((token) => trustedContext.add(token))
  })

  const relatedIndexes = new Set<number>()
  for (let pass = 0; pass < 2; pass += 1) {
    passages.forEach((passage, index) => {
      if (faithfulIndexes.has(index) || relatedIndexes.has(index)) return
      if (passagePivotsSubject(protectedTopic, passage)) return
      const shared = [...passageContext[index]].filter((token) => trustedContext.has(token))
      if (shared.length === 0) return
      if (shared.length >= 1) {
        relatedIndexes.add(index)
        related.push(passage)
        if (shared.length >= 2) passageContext[index].forEach((token) => trustedContext.add(token))
      }
    })
  }

  const trustedIndexes = new Set([...faithfulIndexes, ...relatedIndexes])
  for (let index = 0; index < passages.length;) {
    if (trustedIndexes.has(index)) {
      index += 1
      continue
    }
    const start = index
    while (index < passages.length && !trustedIndexes.has(index)) index += 1
    const gap = passages.slice(start, index)
    const topicEchoes = gap.filter((passage) => subjectOverlap(protectedTopic, passage) > 0)
    const gapTokenCount = gap.reduce((count, passage) => count + subjectTokens(passage).size, 0)
    const adjacentTokenCount = [passages[start - 1], passages[index]]
      .filter((passage): passage is string => Boolean(passage))
      .reduce((count, passage) => count + subjectTokens(passage).size, 0)
    const boundedInterior = gap.length <= maxBridgeLength
      && start > 0 && index < passages.length
      && trustedIndexes.has(start - 1) && trustedIndexes.has(index)
      // Neutral context must remain subordinate to the trusted prose surrounding it. Otherwise two
      // very long unrelated sentences can dominate a short faithful lead and close while still
      // exploiting the unit-count allowance.
      && gapTokenCount * 2 <= adjacentTokenCount * 3
    const boundedLead = gap.length === 1
      && start === 0 && index < passages.length && trustedIndexes.has(index)
    const boundedAnchoredTail = gap.length <= 3
      && start > 0 && index === passages.length && trustedIndexes.has(start - 1)
      && safelyClosesContextualDetailRun(protectedTopic, gap.at(-1) ?? '')
    const boundedBridge = (boundedInterior || boundedLead || boundedAnchoredTail)
      && !gap.some(hasExplicitSubjectPivot)
      // A bounded bridge may carry one supporting mention, but repeated partial topic-token echoes
      // are not neutral: they are the observed way an unrelated sense ("oil painting prices" or
      // "budget airlines") hid between faithful lead and close passages.
      && topicEchoes.length <= 1
    if (!boundedBridge) unrelated.push(...gap)
  }

  return { faithful, related, unrelated }
}

function headingPivotsSubject(
  protectedTopic: string,
  heading: string,
  primaryPassages: readonly string[],
): boolean {
  if (passagePivotsSubject(protectedTopic, heading)) return true
  const protectedVocabulary = contextStems(protectedTopic)
  const faithfulVocabulary = new Set(primaryPassages
    .filter((passage) => passageKeepsSubject(protectedTopic, passage))
    .flatMap((passage) => [...contextStems(passage)]))
  const meaningful = [...contextStems(heading)].filter((token) => (
    !GENERIC_HEADING_WORDS.has(token)
    && !GENERIC_HEADING_WORDS.has(`${token}s`)
    && !TOPIC_FRAMING_WORDS.has(token)
    && !['economic', 'economy', 'matter', 'matters', 'transformation'].includes(token)
  ))
  // A heading is a reader-visible assertion, so a protected word alone cannot bless unrelated
  // qualifiers. Only topic vocabulary or vocabulary established by faithful prose is accounted.
  return meaningful.some((token) => (
    !protectedVocabulary.has(token) && !faithfulVocabulary.has(token)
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
    : proseParagraphs(withoutCanonicalSourceFootnote(input.markdown)))
    .filter(Boolean)
  if (
    !primaryPassages[0]
    || !primaryPassages.slice(0, 2).some((passage) => passageKeepsSubject(protectedTopic, passage))
  ) {
    return { ok: false, reason: 'subject_pivot' }
  }

  const negativePassages = [
    ...(input.negativePassages ?? []),
    ...(input.primaryPassages ? [] : nonTitleHeadings(withoutCanonicalSourceFootnote(input.markdown))),
    ...(input.primaryPassages ?? []).flatMap(nonTitleHeadings),
  ]
  if (negativePassages
    .some((passage) => headingPivotsSubject(protectedTopic, passage, primaryPassages))) {
    return { ok: false, reason: 'subject_pivot' }
  }

  const protectedContext = contextStems(protectedTopic)
  const faithfulContext = new Set(primaryPassages
    .filter((passage) => passageKeepsSubject(protectedTopic, passage))
    .flatMap((passage) => [...contextStems(passage)])
    .filter((token) => !protectedContext.has(token)))
  const hasTopicLinkedHeading = negativePassages.some((heading) => {
    const headingTokens = subjectTokens(heading)
    const headingContext = [...contextStems(heading)].filter((token) => !protectedContext.has(token))
    return [...protectedLexicalAnchors(protectedTopic)].some((anchor) => headingTokens.has(anchor))
      && headingContext.some((token) => faithfulContext.has(token))
  })
  const contextual = classifyContextualPassages(
    protectedTopic,
    primaryPassages,
    hasTopicLinkedHeading ? 4 : 2,
  )
  const faithfulPassages = contextual.faithful
  const relatedPassages = [...faithfulPassages, ...contextual.related]
  const unrelatedPassages = contextual.unrelated
  const pivotedPassages = unrelatedPassages
    .filter((passage) => passagePivotsSubject(protectedTopic, passage))
  const faithfulTokenCount = faithfulPassages
    .reduce((count, passage) => count + subjectTokens(passage).size, 0)
  const unrelatedTokenCount = unrelatedPassages
    .reduce((count, passage) => count + subjectTokens(passage).size, 0)
  if (
    pivotedPassages.some(hasExplicitSubjectPivot)
    || pivotedPassages.length >= faithfulPassages.length
    || unrelatedPassages.length > relatedPassages.length
    || (
      unrelatedPassages.length === relatedPassages.length
      && (
        unrelatedPassages.length > 1
        || unrelatedTokenCount > faithfulTokenCount
      )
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
  /**
   * ENG-890 (RC3) — false for a carousel. The "exact protected-topic text as the title" rule is
   * for articles, where the operator's topic makes the H1. On a carousel the writer followed it
   * literally and painted the research query as the cover: "Malaysia listed company post IPO
   * ongoing disclosure financial reporting investor relations…" (prod n=28), on 4 of the 8
   * evergreen carousels after #1222. Default true: every article prompt is byte-identical.
   */
  titleRule?: boolean
  /**
   * ENG-893 — a carousel built from the operator's OWN copy. The subject line stays (it is a neutral
   * topic drawn from their draft), but "never copy it as a cover headline" must not reach the
   * operator's lines: their opening line may well be the cover, kept as they wrote it.
   */
  operatorLinesAreCopy?: boolean
}): string {
  const protectedTopic = input.protectedTopic.trim()
  if (!protectedTopic) return ''
  const headlineRule = input.titleRule !== false
    ? '\n- When the research posture is evergreen, use the exact protected-topic text as the title.'
    : input.operatorLinesAreCopy
      ? "\n- This is what the operator's own copy is about. Their lines are the copy: use them as written, including as the cover headline."
      : '\n- This is the subject, not a headline: never copy it as a title or a cover headline.'
  return `## PROTECTED TOPIC
${protectedTopic}

- This is the fixed subject.
- Current events are supporting examples, never a replacement.
- Research posture: ${input.posture}.${headlineRule}`
}
