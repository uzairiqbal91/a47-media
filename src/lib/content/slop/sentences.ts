/**
 * ENG-126 — offset-carrying sentence segmentation.
 *
 * Every consumer of this module splices back into the ORIGINAL string by offset (KTD3), so a
 * sentence is a `{ start, end }` pair into that string and never a detached copy. `text.slice(s.start,
 * s.end)` is the sentence, always.
 *
 * Deliberately small. This is not a linguistics problem worth a dependency — but "small" is not
 * "low stakes", and the earlier version of this comment claimed it was. It said a wrong boundary
 * only ever produces "a flag that a guard refuses, not an edit that lands in the wrong place".
 * THAT WAS FALSE, and ENG-377 is what falsified it. Six consumers read these boundaries, and one of
 * them — `enforce-constraints.ts`, live on every workspace since 2026-08-08 — spends model calls
 * REWRITING a client's article on what this function says a sentence is. A merged span is not a
 * refused flag; it is a paid pass that shortens prose which was already compliant.
 *
 * So a boundary change here is a production change to the rewriter, and both directions of it have
 * to be counted before it ships: violations that disappear AND violations newly surfaced. ENG-377's
 * marker fix was gated on exactly that measurement — `scripts/eng377-splitter-before-after.ts` and
 * `docs/analysis/2026-08-22-eng377-splitter-before-after.md`. Change a boundary the same way.
 */

/** Abbreviations whose trailing period does not end a sentence. */
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'no', 'vs', 'etc', 'eg', 'ie',
  'inc', 'ltd', 'co', 'corp', 'sdn', 'bhd', 'plc', 'dept', 'est', 'approx', 'fig',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'tan', 'sri', 'datuk', 'dato', 'tun', 'haji', 'hj',
])

/**
 * Superscript citation markers: superscript digits plus superscript parentheses (ENG-377, KTD2).
 *
 * Deliberately WIDER than `citationMarkers()` in `./furniture-parity.ts`, which matches
 * `[⁰¹²³⁴⁵⁶⁷⁸⁹]+` only. That module compares markers across a rewrite and does not need the
 * brackets; this one has to clear every character standing between the full stop and the space, so
 * `⁽` (U+207D) and `⁾` (U+207E) belong here. The two charsets are not being harmonized — they
 * answer different questions. Note ¹²³ are Latin-1 (U+00B9/B2/B3), not the U+207x block.
 *
 * Superscript LETTERS are excluded here and there: `ᵃ` after a stop is an ordinal or a footnote
 * style nobody in production uses, and bracket styles (`[7]`, `[^7]`) are a separate, riskier
 * change — consuming `[` collides with markdown links (ENG-386 follow-up).
 */
const CITATION_MARKER_CHARS = '⁰¹²³⁴⁵⁶⁷⁸⁹⁽⁾'

/** Closing quotes/brackets and citation markers — one run, any interleaving. */
const CLOSING_RUN_CHARS = `"'”’)]${CITATION_MARKER_CHARS}`

export interface SentenceSpan {
  readonly start: number
  readonly end: number
}

/**
 * Split `text` into sentence spans. Whitespace between sentences belongs to neither span, so the
 * spans are disjoint and none begins or ends on whitespace.
 */
export function splitSentences(text: string): SentenceSpan[] {
  const spans: SentenceSpan[] = []
  let cursor = 0
  let i = 0

  const push = (start: number, end: number) => {
    let s = start
    let e = end
    while (s < e && /\s/.test(text[s]!)) s++
    while (e > s && /\s/.test(text[e - 1]!)) e--
    if (e > s) spans.push({ start: s, end: e })
  }

  while (i < text.length) {
    const ch = text[i]!

    // A blank line is a hard boundary regardless of punctuation — headings and list items rarely
    // carry a terminator, and merging them into the next paragraph corrupts every later offset.
    if (ch === '\n' && /^\n\s*\n/.test(text.slice(i))) {
      push(cursor, i)
      const m = /^\n\s*\n/.exec(text.slice(i))!
      i += m[0].length
      cursor = i
      continue
    }
    if (ch === '\n') {
      // A single newline ends a sentence only when the next line starts a new block (heading,
      // list item, quote) — otherwise it is a soft wrap inside one sentence.
      if (/^\n\s*(#{1,6}\s|[-*+]\s|\d+\.\s|>)/.test(text.slice(i))) {
        push(cursor, i)
        i += 1
        cursor = i
        continue
      }
      i += 1
      continue
    }

    if (ch === '.' || ch === '!' || ch === '?') {
      // Consume a run of terminators, then ONE combined run of closing quotes/brackets and
      // superscript citation markers, in any interleaving — `.⁽⁷⁾`, `."⁽¹²⁾`, `.⁽⁷⁾"`, `.⁽⁷⁾⁽⁸⁾`.
      //
      // The markers are part of the run rather than a separate lookahead because the boundary test
      // below demands whitespace IMMEDIATELY after the run: a client whose confirmed house style
      // puts a citation marker after every full stop (ENG-377) otherwise has three compliant
      // sentences measured as one long violation — and the live rewriter edits real prose on that
      // measurement. `j` still lands after the whole run, so the markers ride INSIDE the ending
      // sentence, which the filter's flag-containment lookup, the fragmentation rule's adjacency
      // test and the furniture gate's marker-survives-a-rewrite check all require.
      let j = i
      while (j < text.length && '.!?'.includes(text[j]!)) j++
      while (j < text.length && CLOSING_RUN_CHARS.includes(text[j]!)) j++

      const after = text.slice(j)
      const endsHere = j >= text.length || /^\s/.test(after)
      if (endsHere) {
        const before = text.slice(cursor, i)
        const lastWord = /([A-Za-z]+)$/.exec(before)?.[1]?.toLowerCase()
        const isAbbrev = ch === '.' && lastWord !== undefined && ABBREVIATIONS.has(lastWord)
        // A single capital letter before the period is an initial ("J. Smith"), not a boundary.
        const isInitial = ch === '.' && /(^|[\s(])[A-Za-z]$/.test(before)
        // "4." at the head of a line is an ordered-list marker. Treating it as a sentence turned
        // every numbered citation in a Sources footnote into a two-word "sentence", which is what
        // made the fragmentation rule the top-firing rule on the frozen sample.
        const isListMarker = ch === '.' && /(^|\n)[ \t]*\d+$/.test(text.slice(0, i))
        const nextStartsSentence = j >= text.length || /^\s+["'“‘(]?[A-Z0-9‘“]/.test(after) || /^\s*$/.test(after)
        if (!isAbbrev && !isInitial && !isListMarker && nextStartsSentence) {
          push(cursor, j)
          i = j
          cursor = j
          continue
        }
      }
      i = j
      continue
    }
    i += 1
  }
  push(cursor, text.length)
  return spans
}

/** The sentence span containing `offset`, or undefined when it falls in the gap between two. */
export function sentenceAt(spans: readonly SentenceSpan[], offset: number): SentenceSpan | undefined {
  return spans.find((s) => offset >= s.start && offset < s.end)
}
