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

/**
 * True when the generated output contract is the free-form scalar Markdown
 * body that can be validated and repaired without flattening structured JSON.
 */
export function isScalarArticleTextRequest({ intent }: ArticleTextRequestContext): boolean {
  return intent?.modality === 'text' && intent.textKind === 'article'
}
