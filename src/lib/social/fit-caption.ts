/** Fit captions without breaking words, links, graphemes, or the required Sources tail. */
import {
  captionLength,
  platformCaptionLimit,
} from '@/lib/content/sources'

export { captionLength, platformCaptionLimit }

const URL_PATTERN = /\b(?:(?:https?:\/\/|www\.)\S+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?:\/\S*)?)/gi

function splitGraphemes(text: string): string[] {
  return typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment)
    : Array.from(text)
}

/**
 * A trailing sources block, if the caption has one.
 *
 * `applyCaptionSources` appends `Sources: a.com, b.com` (compact) or a `Sources` footnote (text
 * formats) as the LAST paragraph. It has to survive the trim, so it is detached before the body is
 * cut and re-attached after.
 */
function splitSourcesTail(text: string): { body: string; tail: string } {
  const paragraphs = text.split(/\n{2,}/)
  if (paragraphs.length < 2) return { body: text, tail: '' }
  const last = paragraphs[paragraphs.length - 1]
  if (!/^\s*(?:---\s*\n)?sources?\s*:/i.test(last)) return { body: text, tail: '' }
  return { body: paragraphs.slice(0, -1).join('\n\n'), tail: last.trim() }
}

/** True when the cut lands inside a link — posting half a URL is worse than dropping it. */
function cutsAUrl(text: string, cut: number): boolean {
  URL_PATTERN.lastIndex = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    if (cut > start && cut < end) return true
  }
  return false
}

/**
 * Longest prefix of `text` that the platform counts as `budget` or less.
 *
 * URLs are all-or-nothing, and grapheme clusters keep emoji and combining sequences intact.
 */
function prefixWithinBudget(text: string, budget: number, platform: string | null | undefined): string {
  if (budget <= 0) return ''

  let result = ''
  let used = 0
  let cursor = 0

  const appendPlain = (segment: string): boolean => {
    for (const grapheme of splitGraphemes(segment)) {
      const cost = captionLength(grapheme, platform)
      if (used + cost > budget) return false
      result += grapheme
      used += cost
    }
    return true
  }

  URL_PATTERN.lastIndex = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
    if (!appendPlain(text.slice(cursor, start))) return retreatOverJoiners(result, text)
    const urlCost = captionLength(match[0], platform)
    if (used + urlCost > budget) return retreatOverJoiners(result, text)
    result += match[0]
    used += urlCost
    cursor = start + match[0].length
  }
  appendPlain(text.slice(cursor))
  return retreatOverJoiners(result, text)
}

const COMBINING = /\p{M}/u
/** ZWJ and the variation selectors — the glue inside a single emoji glyph. */
const JOINER = /[\u200D\uFE0E\uFE0F]/

function retreatOverJoiners(taken: string, full: string): string {
  const all = Array.from(full)
  let points = Array.from(taken)
  while (points.length > 0) {
    const nextChar = all[points.length]
    const lastChar = points[points.length - 1]
    const danglingJoin =
      JOINER.test(lastChar) ||
      (nextChar !== undefined && (JOINER.test(nextChar) || COMBINING.test(nextChar)))
    if (!danglingJoin) break
    points = points.slice(0, -1)
  }
  return points.join('')
}

/**
 * Index just past the last sentence-ending punctuation (and any quote or bracket closing after it).
 * -1 when the text contains no sentence end.
 */
function lastSentenceEnd(text: string): number {
  let end = -1
  for (const match of text.matchAll(/[.!?\u2026]["'\u201D\u2019)\]]*(?=\s|$)/g)) {
    end = (match.index ?? 0) + match[0].length
  }
  return end
}

export interface CaptionFit {
  /** The caption to post. Equal to the input when it already fitted. */
  text: string
  /** The platform's limit, in the platform's own units. */
  limit: number
  /** The input's length in the platform's units — what the counter should show. */
  length: number
  /** True when the caption had to be shortened. */
  trimmed: boolean
  /** True when a `Sources:` block was detached and re-attached rather than cut off. */
  keptSources: boolean
  /** True when a sources block existed but could not fit even alone. Nothing was invented. */
  droppedSources: boolean
}

/**
 * Fit a caption to one platform's caption limit.
 *
 * Order matters. The sources block comes off first so the body is what gets cut. The body is then
 * trimmed to the last sentence end inside the budget; failing that, the last word boundary; failing
 * that (one enormous unbroken token) a hard cut. An ellipsis is added only when the result stops
 * mid-thought — a clean sentence end does not need one.
 *
 * This never invents or reorders text. Whitespace is normalized before fitting.
 */
export function fitCaption(
  input: string,
  platform: string | null | undefined,
  overrideLimit?: number,
): CaptionFit {
  const limit = overrideLimit ?? platformCaptionLimit(platform)
  const text = input.trim()
  const length = captionLength(text, platform)

  if (length <= limit) {
    return { text, limit, length, trimmed: false, keptSources: false, droppedSources: false }
  }

  const { body, tail } = splitSourcesTail(text)

  // Reserve room for the sources block and the blank line that separates it. If it cannot fit even
  // on its own, it goes — but say so, rather than shipping a caption that looks complete.
  const tailCost = tail ? captionLength(`\n\n${tail}`, platform) : 0
  const keepTail = tail !== '' && tailCost < limit
  const budget = keepTail ? limit - tailCost : limit

  let kept = prefixWithinBudget(body, budget, platform)

  // Prefer a sentence end; `…` counts because the writer's own prose uses it.
  const lastSentence = lastSentenceEnd(kept)
  const lastSpace = kept.lastIndexOf(' ')
  const lastBreak = kept.lastIndexOf('\n')

  let cut = kept.length
  let endsCleanly = false
  if (
    lastSentence > 0 &&
    captionLength(kept.slice(0, lastSentence), platform) > budget * 0.4
  ) {
    cut = lastSentence
    endsCleanly = true
  } else if (Math.max(lastSpace, lastBreak) > 0) {
    cut = Math.max(lastSpace, lastBreak)
  }

  // Back off out of a link rather than post a broken one.
  while (cut > 0 && cutsAUrl(body, cut)) {
    const previous = body.lastIndexOf(' ', cut - 1)
    if (previous <= 0) {
      cut = 0
      break
    }
    cut = previous
    endsCleanly = false
  }

  kept = kept.slice(0, cut).replace(/[\s,;:—–-]+$/, '')

  // Adding the ellipsis can itself push us over, so it is charged for and the body re-trimmed.
  if (!endsCleanly && kept !== '') {
    // Back off a word at a time; with no word boundary left (one enormous unbroken token) drop a
    // single code point instead, or the caption empties itself rather than being shortened.
    const ellipsisCost = captionLength('…', platform)
    while (kept !== '' && captionLength(kept, platform) + ellipsisCost > budget) {
      const previous = kept.lastIndexOf(' ')
      kept = previous > 0 ? kept.slice(0, previous) : splitGraphemes(kept).slice(0, -1).join('')
    }
    if (kept !== '') kept = `${kept}…`
  }

  const assembled = keepTail ? (kept ? `${kept}\n\n${tail}` : tail) : kept

  return {
    text: assembled,
    limit,
    length,
    trimmed: true,
    keptSources: keepTail,
    droppedSources: tail !== '' && !keepTail,
  }
}
