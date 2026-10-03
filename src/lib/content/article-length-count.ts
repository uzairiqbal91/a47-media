import { resolveArticleBody } from '@/lib/content/article-body'
import { countArticleWords } from '@/lib/content/article-requirements'

/**
 * ENG-992 — the finished article's reader-facing word count, for the chat's length notice: the
 * SAME counter the guideline check judges the band with (`countArticleWords` — prose, lists,
 * quotes and tables; not headings, not the Sources footnote), so the chat and the check cannot
 * disagree about whether a piece landed in its band. Null when the content has no article body.
 *
 * Its own module, not `article-length.ts`: that one ships in the Workflow bundle and stays free of
 * the markdown lexer.
 */
export function finishedArticleWords(content: unknown): number | null {
  const resolved = resolveArticleBody(content)
  if (!resolved) return null
  const words = countArticleWords(resolved.body)
  return words > 0 ? words : null
}
