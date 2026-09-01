/**
 * ENG-391 — measure how hard an article is to read. DETECT-ONLY: it records, it never edits.
 *
 * ─── Why this exists ───
 *
 * At least two clients carry a plain-language rule in their editorial guideline. Daman Markets:
 * *"Do not use overly technical language or jargon. Where jargon is necessary, use one additional
 * line to explain what it means, such that it makes sense to a beginner-level reader."* takaful
 * emarat carries its own. Those rules reach the writer on every run — ENG-391 verified it across 12
 * consecutive Daman runs — and **nothing anywhere checks whether the output obeys them.** A piece
 * that ignores the rule completely passes every gate we have. The client's complaint that the
 * output reads "technical and jargon-heavy" is therefore unfalsifiable today.
 *
 * ─── Why these two instruments, and not words-per-sentence ───
 *
 * Words-per-sentence is the obvious readability measure and it is UNUSABLE here. Our own superscript
 * citation markers defeat the sentence splitter on exactly the clients that have this rule (ENG-377):
 * `.⁽⁷⁾ ` is not a sentence end, so a cited article reads as one enormous sentence. ENG-391 chose
 * splitter-free instruments for that reason and this keeps them:
 *
 *   - mean characters per word
 *   - share of words of 8+ characters
 *
 * ─── A WARNING carried from ENG-272, which finished the same day ───
 *
 * That measurement's cheap stylometric proxy (words per sentence) pointed the OPPOSITE way to its
 * forced-choice judge: the proxy said the rewriter moved text away from the client's voice, the
 * judge preferred the rewritten text 30–4. **A cheap proxy is evidence about the proxy.** Treat
 * these two numbers as a tripwire that says "look at this piece", never as a verdict that the rule
 * was obeyed or broken. That is why nothing here returns a pass/fail.
 */
import { countWords } from '@/lib/content/slop/rules'

/**
 * Superscript citation markers, matching `CITATION_MARKER_CHARS` in `./slop/sentences.ts`.
 *
 * Duplicated rather than imported because that constant is module-private and widening its export
 * for a measurement would let a future edit there silently change what this counts. If the two ever
 * need to agree, make that the explicit change — do not let them drift by accident.
 * Note ¹²³ are Latin-1 (U+00B9/B2/B3), not the U+207x block.
 */
const CITATION_MARKER_RUN = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁽⁾]+/g

/** Markdown furniture that would otherwise be counted as word characters. */
const MARKDOWN_FURNITURE = /(^#{1,6}\s+)|([*_`>]+)|(\[|\])|(\(https?:\/\/[^)]*\))/gm

export interface ReadingLevel {
  /** Mean characters per word. Higher = longer words. */
  readonly charsPerWord: number
  /** Share of words of 8+ characters, 0..1. Higher = denser vocabulary. */
  readonly longWordShare: number
  /** Words measured, after stripping markers and furniture. Zero means nothing was measurable. */
  readonly words: number
}

/**
 * Strip what is not prose before measuring: citation markers, markdown furniture and URLs.
 *
 * A superscript run left in place attaches to the preceding word and inflates its length; a URL is
 * one enormous "word" that would dominate both instruments on a well-cited piece. Neither says
 * anything about how hard the writing is to read.
 */
export function proseOnly(text: string): string {
  return text
    .replace(CITATION_MARKER_RUN, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(MARKDOWN_FURNITURE, ' ')
}

export function readingLevel(text: string | null | undefined): ReadingLevel {
  const prose = proseOnly(text ?? '')
  const words = prose.trim().split(/\s+/).filter(Boolean)
  // Punctuation is not difficulty. "government," and "government" are the same word to a reader.
  const lengths = words.map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, '').length).filter((n) => n > 0)
  if (lengths.length === 0) return { charsPerWord: 0, longWordShare: 0, words: 0 }
  const total = lengths.reduce((a, b) => a + b, 0)
  return {
    charsPerWord: total / lengths.length,
    longWordShare: lengths.filter((n) => n >= 8).length / lengths.length,
    words: lengths.length,
  }
}

/**
 * The comparison that makes the numbers mean something: this article against the client's OWN
 * published writing.
 *
 * A bare "6.9 characters per word" answers nothing — no one knows whether that is jargon or simply
 * how finance reads. The client's own samples are the only honest reference we hold, and they are
 * the same evidence the lens was built from. Returns null when there is nothing to compare against,
 * rather than inventing a threshold.
 */
export interface ReadingLevelComparison {
  readonly article: ReadingLevel
  readonly clientBaseline: ReadingLevel
  /** Article minus baseline, as a share of the baseline. Positive = our piece is denser. */
  readonly charsPerWordDelta: number
  /**
   * NULL, not 0, when the client's own writing contains no long words at all.
   *
   * A relative delta against a zero baseline is undefined, and returning 0 would make "cannot be
   * computed" indistinguishable from "identical to the client" — a reader would see 0 and conclude
   * the piece matched. `charsPerWord` cannot hit this: any word has length.
   */
  readonly longWordShareDelta: number | null
}

export function compareToClientWriting(
  articleText: string | null | undefined,
  clientSamples: readonly string[],
): ReadingLevelComparison | null {
  const article = readingLevel(articleText)
  if (article.words === 0) return null
  // One combined measurement over all samples, not a mean of per-sample means: a 200-word sample
  // would otherwise carry the same weight as a 2,000-word one.
  const clientBaseline = readingLevel(clientSamples.join('\n\n'))
  if (clientBaseline.words === 0) return null
  return {
    article,
    clientBaseline,
    charsPerWordDelta: (article.charsPerWord - clientBaseline.charsPerWord) / clientBaseline.charsPerWord,
    longWordShareDelta:
      clientBaseline.longWordShare === 0
        ? null
        : (article.longWordShare - clientBaseline.longWordShare) / clientBaseline.longWordShare,
  }
}

/** Kept so the tokenizer this module measures with cannot drift from the repo's own. */
export const WORD_COUNTER_PARITY = countWords
