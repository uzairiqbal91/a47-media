import { countArticleWords } from '@/lib/content/article-requirements'
import { headingSequence } from '@/lib/content/slop/furniture-parity'

/**
 * Does a chat reply have ARTICLE SHAPE? (ENG-314)
 *
 * The agent is forbidden from authoring article-shaped content in chat — prose it types into the
 * conversation passes none of the gates a generated piece passes (source fidelity, claim check,
 * constraint enforcement, the Sources footnote) and is never saved, so the operator cannot review,
 * publish, or download it while it reads as a finished article. Twice in two days the agent did it
 * anyway after `generate_full_pipeline` failed, and nothing could count it.
 *
 * The prohibition binds SHAPE, not labeling: the second incident was framed as "research notes" and
 * was the same failure. So this classifier reads structure only — it never looks at what the text
 * calls itself.
 *
 * PURE AND TOTAL. Both counters are pure functions over a string with no I/O; `countArticleWords`
 * is already wrapped to fall back to a whitespace count rather than throw on unparseable markdown.
 * The caller wraps this in a try/catch anyway (a detector may never end a turn), but nothing here
 * is expected to reach it.
 */

/**
 * At least one markdown heading AND at least 250 reader-facing words.
 *
 * Sized against the two live incidents: a full headed article, and one-heading structured prose of
 * roughly 300 words. It passes a short failure report and a bulleted list of source titles, which
 * are the legitimate replies nearest the line. Both arms are required — 1,000 words of unheaded
 * conversation is a long answer, not an article, and one heading over three sentences is a
 * formatted reply.
 *
 * IF THESE NUMBERS ARE WRONG, THE RECORDS SAY SO. Every detection stores its measured
 * `headingCount` and `readerWords`, so recalibration is a query over real flagged replies rather
 * than another guess. A false positive costs one metadata record and nothing else — the reply is
 * delivered unchanged either way.
 */
export const ARTICLE_SHAPE_MIN_HEADINGS = 1
export const ARTICLE_SHAPE_MIN_READER_WORDS = 250

export type ArticleShapeClassification = {
  isArticleShaped: boolean
  headingCount: number
  readerWords: number
}

export function classifyArticleShape(text: string): ArticleShapeClassification {
  const headingCount = headingSequence(text).length
  const readerWords = countArticleWords(text)
  return {
    isArticleShaped:
      headingCount >= ARTICLE_SHAPE_MIN_HEADINGS && readerWords >= ARTICLE_SHAPE_MIN_READER_WORDS,
    headingCount,
    readerWords,
  }
}
