/**
 * Validates the article-only requirements that a staff member confirmed for the pinned lens
 * version. The writer receives the same requirements in its prompt; this is the persistence gate
 * that refuses a response which did not follow them.
 */
import { marked } from 'marked'

import { STRUCTURAL_SOURCES_MARKER } from '@/lib/content/sources'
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
}

interface MarkdownListItem {
  readonly text?: string
  readonly tokens?: readonly MarkdownToken[]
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

/** A structural sources footnote and every trailing definition are not article prose. */
function articleBodyBeforeSources(markdown: string): string {
  const structuralSourcesAt = markdown.indexOf(STRUCTURAL_SOURCES_MARKER)
  return structuralSourcesAt === -1 ? markdown : markdown.slice(0, structuralSourcesAt)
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
  return lexMarkdown(articleBodyBeforeSources(markdown))
    .filter(isReaderFacingParagraph)
    .map((token) => readerFacingText(token.text ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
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
 * A repair may add or shorten the opening summary and re-wrap prose, but it must not rewrite the
 * article's ordinary claims. Compare reader-facing paragraph text after whitespace normalisation:
 * a paragraph split to meet a word cap remains equal, while a changed or added claim fails closed.
 */
export function readerFacingProseIsPreserved(before: string, after: string): boolean {
  return readerFacingParagraphs(before).join(' ') === readerFacingParagraphs(after).join(' ')
}

/**
 * Check reader-facing markdown only. Headings, quotes, lists after the opening summary, images,
 * fenced code and structural Sources material are deliberately outside paragraph-word counting.
 */
export function validateArticleRequirements(
  markdown: string,
  requirements: ArticleRequirements,
): ArticleRequirementViolation[] {
  const tokens = lexMarkdown(articleBodyBeforeSources(markdown))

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
      // `item.text` includes nested-list text. Count only the item's first reader-facing block,
      // because nested items are independent list furniture and are not opening-summary bullets.
      const firstBlock = bullet.tokens?.find((token) => token.type !== 'space')
      const actual = readerWords(firstBlock?.text ?? '')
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

  let paragraphIndex = 0
  for (const token of tokens) {
    if (!isReaderFacingParagraph(token)) continue
    const actual = readerWords(token.text ?? '')
    if (actual > requirements.maxParagraphWords) {
      violations.push({
        code: 'paragraph_words',
        index: paragraphIndex,
        actual,
        max: requirements.maxParagraphWords,
      })
    }
    paragraphIndex += 1
  }

  return violations
}
