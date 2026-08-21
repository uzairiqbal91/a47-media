/**
 * FROZEN COPY — ENG-377 measurement only. DO NOT EDIT, DO NOT IMPORT FROM `src/`.
 *
 * `src/lib/content/slop/sentences.ts` exactly as it stood at commit 7c0d7663, before the
 * citation-marker boundary fix. It is the "before" arm of
 * `scripts/eng377-splitter-before-after.ts`; the live splitter is the "after" arm. Everything the
 * header below says about the risk of a wrong boundary is what the fix corrects — read the live
 * file, not this one, for the current statement.
 */
/**
 * ENG-126 — offset-carrying sentence segmentation.
 *
 * Every consumer of this module splices back into the ORIGINAL string by offset (KTD3), so a
 * sentence is a `{ start, end }` pair into that string and never a detached copy. `text.slice(s.start,
 * s.end)` is the sentence, always.
 *
 * Deliberately small. This is not a linguistics problem worth a dependency: the rules that use it
 * (em dash classification, colon reveal, dramatic fragmentation, the closing kicker) and the U3
 * rewriter all degrade safely when a boundary is wrong — a mis-split sentence produces a flag that
 * a guard refuses, not an edit that lands in the wrong place.
 */

/** Abbreviations whose trailing period does not end a sentence. */
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'no', 'vs', 'etc', 'eg', 'ie',
  'inc', 'ltd', 'co', 'corp', 'sdn', 'bhd', 'plc', 'dept', 'est', 'approx', 'fig',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'tan', 'sri', 'datuk', 'dato', 'tun', 'haji', 'hj',
])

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
      // Consume a run of terminators plus any closing quote/bracket.
      let j = i
      while (j < text.length && '.!?'.includes(text[j]!)) j++
      while (j < text.length && '"\'”’)]'.includes(text[j]!)) j++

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
