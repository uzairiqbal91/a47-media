/**
 * Validates the article-only requirements that a staff member confirmed for the pinned lens
 * version. The writer receives the same requirements in its prompt; this used to be a persistence
 * gate that REFUSED a response which did not follow them — ENG-326 turned it into a record.
 */
import { marked } from 'marked'

import type { ArticleRequirements } from '@/lib/lens/writer-constraints'
import type { ArticleRequirementsStatus } from './article-requirements-flag'
import { STRUCTURAL_SOURCES_MARKER } from './sources'

export type ArticleRequirementViolation =
  | { code: 'opening_summary_missing' | 'opening_summary_bullet_count'; actual: number; expected: number }
  | { code: 'opening_summary_bullet_words' | 'paragraph_words'; index: number; actual: number; max: number }

interface MarkdownToken {
  readonly type?: string
  readonly raw?: string
  readonly text?: string
  readonly depth?: number
  readonly ordered?: boolean
  readonly items?: readonly MarkdownListItem[]
  readonly tokens?: readonly MarkdownToken[]
  readonly header?: readonly MarkdownTableCell[]
  readonly rows?: readonly (readonly MarkdownTableCell[])[]
}

interface MarkdownListItem {
  readonly text?: string
  readonly tokens?: readonly MarkdownToken[]
}

interface MarkdownTableCell {
  readonly text?: string
}

export class ArticleRequirementsParseError extends Error {
  constructor(cause: unknown) {
    super('Could not parse article requirements Markdown')
    this.name = 'ArticleRequirementsParseError'
    this.cause = cause
  }
}

const MARKDOWN_IMAGE = /!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g

function readerFacingText(text: string): string {
  return text
    .replace(MARKDOWN_IMAGE, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/[*_`~]/g, '')
}

function readerWords(text: string): number {
  return readerFacingText(text)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .length
}

function isReaderFacingParagraph(token: MarkdownToken): boolean {
  if (token.type !== 'paragraph') return false
  const text = token.text?.trim() ?? ''
  if (!text || /^\[\^[^\]]+\]:/.test(text)) return false
  // An image-only markdown paragraph has no prose to constrain. Its alt text is presentation
  // metadata, not article prose; mixed image/prose paragraphs retain their prose for counting.
  return readerFacingText(text).trim().length > 0
}

function lexMarkdown(markdown: string): MarkdownToken[] {
  try {
    return marked.lexer(markdown, { gfm: true }) as unknown as MarkdownToken[]
  } catch (cause) {
    throw new ArticleRequirementsParseError(cause)
  }
}

function readerFacingParagraphs(markdown: string): string[] {
  return lexMarkdown(markdown)
    .filter(isReaderFacingParagraph)
    .map((token) => readerFacingText(token.text ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

function directListItemBlocks(item: MarkdownListItem): MarkdownToken[] {
  return (item.tokens ?? [])
    .filter((token) => token.type === 'paragraph' || token.type === 'text')
    .filter((token) => readerFacingText(token.text ?? '').trim().length > 0)
}

function openingSummaryBullets(markdown: string): string[] {
  const summary = topLevelOpeningSummary(lexMarkdown(markdown))
  return (summary?.items ?? []).map((item) => directListItemBlocks(item)
    .map((token) => readerFacingText(token.text ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' '))
}

function collectReaderFacingClaims(
  tokens: readonly MarkdownToken[],
  claims: string[],
): void {
  for (const token of tokens) {
    if (token.type === 'paragraph' || token.type === 'text') {
      const text = readerFacingText(token.text ?? '').replace(/\s+/g, ' ').trim()
      if (text && !/^\[\^[^\]]+\]:/.test(text)) claims.push(text)
      continue
    }
    if (token.type === 'list') {
      for (const item of token.items ?? []) collectReaderFacingClaims(item.tokens ?? [], claims)
      continue
    }
    if (token.type === 'table') {
      const cells = [token.header ?? [], ...(token.rows ?? [])].map((row) => row.map((cell) => (
        readerFacingText(cell.text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
      )))
      claims.push(JSON.stringify(cells))
      continue
    }
    if (token.type === 'blockquote') collectReaderFacingClaims(token.tokens ?? [], claims)
  }
}

function residualReaderFacingClaims(markdown: string): string {
  const claims: string[] = []
  collectReaderFacingClaims(lexMarkdown(withoutOpeningSummaryForRepairParity(markdown)), claims)
  return claims.join(' ').replace(/\s+/g, ' ').trim()
}

function completeBodySentences(markdown: string): string[] {
  return readerFacingParagraphs(withoutOpeningSummaryForRepairParity(markdown))
    .flatMap((paragraph) => paragraph.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [])
    .map((sentence) => sentence.normalize('NFKC').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

function normalizeReaderClaim(claim: string): string {
  return readerFacingText(claim).normalize('NFKC').replace(/\s+/g, ' ').trim()
}

function hasDistinctMatches(
  claims: readonly string[],
  sources: readonly string[],
  matches: (claim: string, source: string) => boolean,
): boolean {
  const used = new Set<number>()
  function visit(index: number): boolean {
    if (index === claims.length) return true
    for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
      if (used.has(sourceIndex) || !matches(claims[index]!, sources[sourceIndex]!)) continue
      used.add(sourceIndex)
      if (visit(index + 1)) return true
      used.delete(sourceIndex)
    }
    return false
  }
  return visit(0)
}

/**
 * The opening-summary exception is structural, not permission to rewrite claims. Existing bullets
 * must remain verbatim after reader-facing Markdown and whitespace normalization. Any newly added
 * bullet must be a complete reader-facing body sentence copied verbatim from a distinct source.
 */
export function openingSummaryClaimsArePreserved(before: string, after: string): boolean {
  const original = openingSummaryBullets(before)
  const repaired = openingSummaryBullets(after)
  const bodySentences = completeBodySentences(before)

  function matchInOrder(repairedIndex: number, originalIndex: number, additions: string[]): boolean {
    if (repairedIndex === repaired.length) {
      return originalIndex === original.length && hasDistinctMatches(
        additions,
        bodySentences,
        (claim, source) => normalizeReaderClaim(claim) === normalizeReaderClaim(source),
      )
    }

    const repairedClaim = repaired[repairedIndex]!
    if (
      originalIndex < original.length
      && normalizeReaderClaim(repairedClaim) === normalizeReaderClaim(original[originalIndex]!)
      && matchInOrder(repairedIndex + 1, originalIndex + 1, additions)
    ) return true

    return matchInOrder(repairedIndex + 1, originalIndex, [...additions, repairedClaim])
  }

  return matchInOrder(0, 0, [])
}

function topLevelOpeningSummary(tokens: readonly MarkdownToken[]): MarkdownToken | null {
  let sawOptionalH1 = false
  for (const token of tokens) {
    if (token.type === 'space') continue
    if (!sawOptionalH1 && token.type === 'heading' && token.depth === 1) {
      sawOptionalH1 = true
      continue
    }
    return token.type === 'list' && token.ordered === false ? token : null
  }
  return null
}

/**
 * Remove only the optional opening H1 and the one top-level unordered opening-summary list.
 *
 * The generic furniture gate remains strict for every list. Article-requirement repair alone may
 * alter this exact list because it is the thing being corrected; comparing the residual markdown
 * separately makes an edit to any later list (including Sources) fail parity as before.
 */
export function withoutOpeningSummaryForRepairParity(markdown: string): string {
  const tokens = lexMarkdown(markdown)

  let index = 0
  while (tokens[index]?.type === 'space') index += 1
  if (tokens[index]?.type === 'heading' && tokens[index]?.depth === 1) {
    tokens[index] = { ...tokens[index], raw: '' }
    index += 1
  }
  while (tokens[index]?.type === 'space') index += 1
  if (tokens[index]?.type === 'list' && tokens[index]?.ordered === false) {
    tokens[index] = { ...tokens[index], raw: '' }
  }
  return tokens.map((token) => token.raw ?? '').join('')
}

/**
 * A repair may add a missing opening-summary bullet and re-wrap prose, but it must not rewrite
 * reader-facing claims. The residual comparison includes later lists as well as ordinary prose;
 * joining reader-facing blocks permits a paragraph split without permitting changed words.
 */
export function readerFacingProseIsPreserved(before: string, after: string): boolean {
  return openingSummaryClaimsArePreserved(before, after)
    && residualReaderFacingClaims(before) === residualReaderFacingClaims(after)
}

/**
 * ─── §15 U9 — ARTICLE LENGTH, ON ITS OWN PATH ───
 *
 * `writer_target_article_words` has always been a PROMPT TARGET with nothing behind it. Run
 * `3d522cf0` asked for 700 words and produced roughly 1,100, which is why correcting a client's
 * stored number is not on its own enough: nothing counts what comes back.
 *
 * WHY THIS IS DELIBERATELY NOT AN `ArticleRequirementViolation` (KTD9)
 * -------------------------------------------------------------------
 * Routing a length violation into {@link validateArticleRequirements} would send it to the repair
 * arm above, and that arm gates on `readerFacingProseIsPreserved` — byte-identical reader-facing
 * prose. A 1,100-to-800-word cut cannot preserve prose by construction, so every length repair
 * would fail that gate.
 *
 * When this was written that meant the piece was DISCARDED. ENG-326 ended the discarding, so the
 * cost has changed rather than disappeared: every over-length article would now be saved carrying a
 * permanent `repair_failed` flag that no repair could ever clear, which makes the flagged queue
 * unworkable and tells an operator nothing they can act on.
 *
 * So length stays a separate violation type, checked by a separate function, repaired on the §15
 * path with U3's comparator, and saved whatever happens. Keeping the types distinct is what stops
 * a future caller folding the two back together by accident.
 */
export type ArticleLengthViolation =
  | { code: 'article_words_over'; actual: number; max: number }
  | { code: 'article_words_under'; actual: number; min: number }

/** A confirmed word band. Either bound may be absent; both absent means nothing to check. */
export interface ArticleLengthBand {
  min: number | null
  max: number | null
}

/**
 * Everything after the canonical Sources footnote, removed before counting.
 *
 * At the pipeline seam the check runs BEFORE the append, so this is normally a no-op — but the
 * same counter is used by the repair loop and by any later caller reading a persisted body, where
 * the footnote IS present. Counting a client's provenance block against their word cap would
 * refuse an article for citing its sources.
 *
 * Cuts on the STRUCTURAL marker (`---\nSources:`), the exact string `formatSourceFootnote` emits —
 * never a bare "Sources:" substring, which ordinary prose ("sources familiar with the matter",
 * "our sources: two officials") can contain.
 */
function withoutSourcesFootnote(markdown: string): string {
  const at = markdown.indexOf(STRUCTURAL_SOURCES_MARKER)
  return at === -1 ? markdown : markdown.slice(0, at)
}

function collectCountableText(tokens: readonly MarkdownToken[], out: string[]): void {
  for (const token of tokens) {
    // HEADINGS ARE EXCLUDED. A headline is furniture the client counts separately, and including
    // it would make the same article pass or fail on whether its H1 survived into the body field.
    if (token.type === 'heading') continue
    if (token.type === 'paragraph' || token.type === 'text') {
      const text = readerFacingText(token.text ?? '').replace(/\s+/g, ' ').trim()
      // A footnote DEFINITION (`[^1]: https://…`) is provenance, not prose.
      if (text && !/^\[\^[^\]]+\]:/.test(text)) out.push(text)
      continue
    }
    if (token.type === 'list') {
      for (const item of token.items ?? []) collectCountableText(item.tokens ?? [], out)
      continue
    }
    if (token.type === 'blockquote') collectCountableText(token.tokens ?? [], out)
    if (token.type === 'table') {
      for (const row of [token.header ?? [], ...(token.rows ?? [])]) {
        for (const cell of row) {
          const text = readerFacingText(cell.text ?? '').replace(/\s+/g, ' ').trim()
          if (text) out.push(text)
        }
      }
    }
  }
}

/**
 * The article's reader-facing word count: prose, list items, quotes and table cells; NOT headings
 * and NOT the Sources footnote.
 *
 * NEVER THROWS on unparseable markdown — it falls back to a whitespace count over the raw text.
 * A parse error here would otherwise become a thrown generation, and this check exists on a path
 * whose whole contract is that it costs a record and never an article.
 */
export function countArticleWords(markdown: string): number {
  const body = withoutSourcesFootnote(markdown)
  const parts: string[] = []
  try {
    collectCountableText(lexMarkdown(body), parts)
  } catch {
    return readerWords(body)
  }
  return readerWords(parts.join(' '))
}

/**
 * Is the article inside the client's confirmed word band?
 *
 * Returns at most one violation — over or under, never both — naming the COUNT and the CAP, so the
 * repair prompt and the operator notice can both say the actual numbers rather than "too long".
 * An absent bound is not checked; a band with neither bound returns nothing.
 */
export function validateArticleLength(
  markdown: string,
  band: ArticleLengthBand | null | undefined,
): ArticleLengthViolation[] {
  if (!band || (band.min === null && band.max === null)) return []
  const actual = countArticleWords(markdown)
  if (band.max !== null && actual > band.max) {
    return [{ code: 'article_words_over', actual, max: band.max }]
  }
  if (band.min !== null && actual < band.min) {
    return [{ code: 'article_words_under', actual, min: band.min }]
  }
  return []
}

/**
 * ─── ENG-326 — THE ARM'S OUTCOME, WRITTEN DOWN INSTEAD OF THROWN ───
 *
 * Every path through the requirements arm used to end in either a saved piece or a THROWN run. The
 * throw destroyed three of Daman Markets' articles in thirteen minutes (2026-08-17 07:20–07:33Z),
 * because their existing house style exceeds the paragraph cap they had just confirmed: the repair
 * rewords, the fidelity comparator demands the same words, and the mismatch ended the run with no
 * saved output at all.
 *
 * So the outcome is a RECORD now. The shapes below are what lands on the row, and the reason each
 * field exists is the postmortem's rule: without the refused candidate on disk, "the comparator
 * over-fires" and "the writer genuinely violates the rule" stay equally consistent with everything
 * stored, and the next argument about this arm is unwinnable from the data.
 */

/** Which acceptance arm refused the repair — never inferred from an empty violation list. */
export type ArticleRequirementsRefusalArm =
  /** The repaired body still violates a confirmed rule. */
  | 'remaining_violations'
  /** {@link readerFacingProseIsPreserved} said the repair changed reader-facing claims. */
  | 'fidelity'
  /** The repaired payload carried a Sources block — never shipped, never stored as the body. */
  | 'sources_marker'
  /** {@link furnitureRegressions} on the whole body (headings, lists, images, code). */
  | 'generic_regressions'
  /** Furniture regressions outside the one opening-summary list the repair is licensed to edit. */
  | 'residual_regressions'
  /** The repair response was cut off, so there is no complete candidate to judge. */
  | 'truncated_repair'
  /** The §15 repair replaced the body afterwards and its prose broke a requirement (KTD8). */
  | 'guideline_repair_broke_rule'
  /** The arm itself threw — a repair-call outage, an unparseable body. Belt, not a verdict. */
  | 'arm_failed'

/** Which body the status describes. `original` is the shipping body on every refusal (KTD7). */
export type ArticleRequirementsJudgedBody =
  | 'original'
  | 'repaired'
  | 'guideline_repaired'
  | 'unresolved'

/** The jsonb detail stored beside the status (KTD2). */
export interface ArticleRequirementsCheckRecord {
  status: ArticleRequirementsStatus
  /** Violations on the ORIGINAL body, before any repair. Empty on a `passed` piece. */
  initialViolations: ArticleRequirementViolation[]
  /** Violations on the body the status describes. Empty unless a candidate was counted. */
  remainingViolations: ArticleRequirementViolation[]
  /** Which arms refused. Empty unless `status` is `repair_failed`. */
  refusedBy: ArticleRequirementsRefusalArm[]
  /** The repair model's finish reason, when a repair call returned at all. */
  repairFinishReason: string | null
  /** The REFUSED text itself, capped. Null when no repair ran or the repair was accepted. */
  refusedCandidate: string | null
  /** Why the arm could not check, when it could not. Null on every ordinary outcome. */
  failureReason: string | null
  /** Which body this status is about (KTD8) — so a stamp can never silently describe stale prose. */
  describesBody: ArticleRequirementsJudgedBody
  checkedAt: string
}

/** Longest refused candidate stored on the row. A whole article is the point; a book is not. */
export const MAX_REQUIREMENTS_REFUSED_CANDIDATE_CHARS = 60_000

/**
 * Build the stored record. Every field defaults to its "nothing to say" value so a caller can name
 * only what it knows, and no path can accidentally store a violated-looking record for a pass.
 */
export function buildArticleRequirementsCheck(input: {
  status: ArticleRequirementsStatus
  describesBody: ArticleRequirementsJudgedBody
  initialViolations?: readonly ArticleRequirementViolation[]
  remainingViolations?: readonly ArticleRequirementViolation[]
  refusedBy?: readonly ArticleRequirementsRefusalArm[]
  repairFinishReason?: string | null
  refusedCandidate?: string | null
  failureReason?: string | null
  checkedAt?: string
}): ArticleRequirementsCheckRecord {
  return {
    status: input.status,
    initialViolations: [...(input.initialViolations ?? [])],
    remainingViolations: [...(input.remainingViolations ?? [])],
    refusedBy: [...(input.refusedBy ?? [])],
    repairFinishReason: input.repairFinishReason ?? null,
    refusedCandidate: input.refusedCandidate
      ? input.refusedCandidate.slice(0, MAX_REQUIREMENTS_REFUSED_CANDIDATE_CHARS)
      : null,
    failureReason: input.failureReason ?? null,
    describesBody: input.describesBody,
    checkedAt: input.checkedAt ?? new Date().toISOString(),
  }
}

/**
 * Check reader-facing markdown only. Headings, quotes, later lists, images, and fenced code are
 * outside paragraph-word counting. The full draft is scanned: a model-authored Sources marker is
 * never trusted as an end-of-article boundary.
 */
export function validateArticleRequirements(
  markdown: string,
  requirements: ArticleRequirements,
): ArticleRequirementViolation[] {
  const tokens = lexMarkdown(markdown)

  const violations: ArticleRequirementViolation[] = []
  const openingSummary = topLevelOpeningSummary(tokens)

  if (requirements.openingSummary.enabled) {
    const bullets = openingSummary?.items ?? []
    if (!openingSummary) {
      violations.push({
        code: 'opening_summary_missing',
        actual: 0,
        expected: requirements.openingSummary.bulletCount,
      })
    } else if (bullets.length !== requirements.openingSummary.bulletCount) {
      violations.push({
        code: 'opening_summary_bullet_count',
        actual: bullets.length,
        expected: requirements.openingSummary.bulletCount,
      })
    }
    bullets.forEach((bullet, index) => {
      // Join every direct block so a loose continuation cannot evade the bullet cap. Nested lists
      // remain independent furniture and are deliberately excluded.
      const actual = readerWords(
        directListItemBlocks(bullet).map((token) => token.text ?? '').join(' '),
      )
      if (actual > requirements.openingSummary.maxWordsPerBullet) {
        violations.push({
          code: 'opening_summary_bullet_words',
          index,
          actual,
          max: requirements.openingSummary.maxWordsPerBullet,
        })
      }
    })
  }

  const looseSummaryContinuations = (openingSummary?.items ?? [])
    .flatMap((item) => directListItemBlocks(item).slice(1))
    .filter(isReaderFacingParagraph)
  const paragraphs = [
    ...looseSummaryContinuations,
    ...tokens.filter(isReaderFacingParagraph),
  ]
  for (const [paragraphIndex, token] of paragraphs.entries()) {
    const actual = readerWords(token.text ?? '')
    if (actual > requirements.maxParagraphWords) {
      violations.push({
        code: 'paragraph_words',
        index: paragraphIndex,
        actual,
        max: requirements.maxParagraphWords,
      })
    }
  }

  return violations
}
