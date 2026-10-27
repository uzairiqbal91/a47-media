import type { FormatIntent } from '@/lib/content/format-intent'

export interface ArticleTextRequestContext {
  intent: FormatIntent | null | undefined
  formatSpecName: string | null | undefined
}

const FIXED_ARTICLE_FORMATS = new Set(['Blog Post Long', 'Blog Post Short'])

export function isFixedBlogPostFormat(formatSpecName: string | null | undefined): boolean {
  return typeof formatSpecName === 'string' && FIXED_ARTICLE_FORMATS.has(formatSpecName)
}

/**
 * True when the format is a fixed Blog article or sanitized format intent explicitly identifies
 * free-form text as an article.
 *
 * `modality: "text"` also carries scripts, captions, poems, newsletters, and
 * other written forms. The free-form description is subject matter as well as
 * format guidance, so keyword matching cannot safely authorize destructive or
 * persistence-blocking article behavior. Missing free-form intent is classified
 * only through the fixed Blog Post allowlist; other structured formats remain
 * under their own render and publish contracts.
 */
export function isArticleTextRequest({
  intent,
  formatSpecName,
}: ArticleTextRequestContext): boolean {
  if (isFixedBlogPostFormat(formatSpecName)) return true
  if (intent) return intent.modality === 'text' && intent.textKind === 'article'
  return false
}

/** ENG-1651 — the words that ask for text spoken aloud: "read-aloud script", "voiceover", "spoken script". */
const READ_ALOUD_FORMAT = /\bread(?:[\s-]+it)?[\s-]+aloud\b|\bvoice[\s-]?over\b|\bspoken[\s-]+(?:script|word|version)\b/i

/**
 * ENG-1651 — a free-form NON-article text asked for as words read aloud ("Another short read-aloud
 * script from the saved idea …", prod 25 Oct). Its heading lines are taken out of the finished body,
 * since nobody says "The Spot" aloud. Read from the format description only (WHAT to produce), never
 * an article, and the strip it allows removes only lines that are wholly a heading.
 */
export function isReadAloudTextRequest({ intent }: ArticleTextRequestContext): boolean {
  return intent?.modality === 'text' && intent.textKind !== 'article' && READ_ALOUD_FORMAT.test(intent.description ?? '')
}

/**
 * True when the generated output contract is the free-form scalar Markdown
 * body that can be validated and repaired without flattening structured JSON.
 */
export function isScalarArticleTextRequest({ intent }: ArticleTextRequestContext): boolean {
  return intent?.modality === 'text' && intent.textKind === 'article'
}
