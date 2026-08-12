/**
 * Validates the article-only requirements that a staff member confirmed for the pinned lens
 * version. The writer receives the same requirements in its prompt; this is the persistence gate
 * that refuses a response which did not follow them.
 */
import { marked } from 'marked'

import type { ArticleRequirements } from '@/lib/lens/writer-constraints'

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
