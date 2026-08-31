/**
 * ENG-126 U1 — the catalogue patterns as offset-carrying rules (R1, R2, KTD1).
 *
 * 27 classifying rules are defined here; ENG-245's 4 lens-derived measurements are spread in from
 * `lens-constraints-rules.ts` at the bottom, so `RULES` covers all 31 catalogue ids.
 *
 * SHAPE BORROWED, NOT INVENTED (KTD1)
 * -----------------------------------
 * `src/lib/compliance/check.ts` already defines the flag shape this repo scans with — `start`/`end`
 * offsets plus the matched substring — and its scan loop already carries the zero-width-match guard
 * (`if (m.index === re.lastIndex) re.lastIndex++`). Both are copied here rather than reinvented, and
 * `marked`'s lexer supplies the protected ranges in U2. No new dependency.
 *
 * EVERY FLAG IS AN OFFSET INTO THE STRING THAT WAS SCANNED
 * --------------------------------------------------------
 * `text.slice(flag.start, flag.end) === flag.match`, always. The deterministic stage scans a MASKED
 * copy and splices into the ORIGINAL (KTD3), which only works because the two are the same length
 * and these offsets are honest.
 *
 * DISPOSITION IS PER INSTANCE (R25)
 * ---------------------------------
 *   mechanical  — the catalogue supplied a context-free replacement for THIS instance.
 *   ambiguous   — a mechanical pattern matched but no safe replacement exists. Never guessed at:
 *                 routed to the structural stage when its own sentence is flagged, else recorded.
 *   structural  — the pattern's repair class is structural; removal means restating the sentence.
 *
 * A `structural` pattern never carries a replacement. `rules.test.ts` asserts that as an invariant
 * over every rule against every fixture, so a future rule cannot quietly acquire one.
 */

import {
  BANNED_VOCABULARY,
  CATALOGUE,
  COPULA_SUBSTITUTES,
  HEDGE_TERMS,
  OFTEN_EMPTY_ADVERBS,
  PATTERN_IDS,
  SYNONYM_CLUSTERS,
  patternById,
  type LexiconEntry,
  type PatternId,
} from './catalogue'
import { classifyEmDashes } from './em-dash'
import { splitSentences } from './sentences'
import { LENS_CONSTRAINT_RULES } from './lens-constraints-rules'

export type FlagDisposition = 'mechanical' | 'ambiguous' | 'structural'

export interface SlopFlag {
  readonly patternId: PatternId
  readonly match: string
  readonly start: number
  readonly end: number
  /** Present ⇒ `disposition === 'mechanical'`. Absent ⇒ nothing deterministic may touch this span. */
  readonly replacement?: string
  readonly disposition: FlagDisposition
  /** Free-form sub-classification for the change record (em dash sub-class, matched lexicon term). */
  readonly subclass?: string
}

export interface SlopRule {
  readonly patternId: PatternId
  scan(text: string): SlopFlag[]
}

// ── shared helpers ──────────────────────────────────────────────────────────────────────────────

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Word count used by every rate in this feature — one definition, so cohorts stay comparable. */
export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

export function flagsPerThousandWords(flagCount: number, words: number): number {
  return words === 0 ? 0 : (flagCount / words) * 1000
}

function makeFlag(
  patternId: PatternId,
  text: string,
  start: number,
  end: number,
  replacement?: string,
  subclass?: string,
): SlopFlag {
  const repair = patternById(patternId).repair
  if (repair === 'structural' && replacement !== undefined) {
    throw new Error(`${patternId} is classified structural but produced a replacement — see R3/R25`)
  }
  const disposition: FlagDisposition =
    repair === 'structural' ? 'structural' : replacement === undefined ? 'ambiguous' : 'mechanical'
  const flag: SlopFlag = {
    patternId,
    match: text.slice(start, end),
    start,
    end,
    disposition,
    ...(replacement === undefined ? {} : { replacement }),
    ...(subclass === undefined ? {} : { subclass }),
  }
  return flag
}

/**
 * ENG-447 (KTD6) — an instance of a MECHANICAL pattern that has no safe mechanical repair *here*.
 *
 * `makeFlag` derives `ambiguous` from "mechanical pattern, no replacement", and under R25's cost
 * rule an ambiguous flag is offered to the structural stage only when something ELSE in its
 * sentence is already flagged. That rule exists to stop one model call per em dash in a world where
 * a lone dash was allowed to stay. R7 removes that world: every dash goes, and a heading that
 * cannot be down-cased safely goes too. An instance that must be repaired and has no mechanical
 * repair is therefore structural — it routes on its own — and the per-piece rewrite cap plus the
 * seam's time budget are what bound the cost now, which is where a cost bound belongs.
 *
 * A flag that DOES carry a replacement is untouched: a free repair is never sent to a model.
 */
function unrepairableHereIsStructural(flag: SlopFlag): SlopFlag {
  return flag.disposition === 'mechanical' ? flag : { ...flag, disposition: 'structural' }
}

/** The compliance scanner's loop, including its zero-width guard. */
function eachMatch(re: RegExp, text: string, fn: (m: RegExpExecArray) => void): void {
  const rx = re.global ? re : new RegExp(re.source, `${re.flags}g`)
  rx.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = rx.exec(text)) !== null) {
    fn(m)
    if (m.index === rx.lastIndex) rx.lastIndex++
  }
}

/** Copy the matched text's leading case onto a replacement, so "Utilize" → "Use" not "use". */
function transplantCase(matched: string, replacement: string): string {
  if (!replacement) return replacement
  const first = matched[0]
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return replacement[0]!.toUpperCase() + replacement.slice(1)
  }
  return replacement
}

/**
 * Grow a deletion span so removing it leaves clean prose: absorb a trailing comma and spaces, and
 * when the deletion starts a sentence, absorb the next letter and return it capitalised.
 *
 * The recasing rides INSIDE the matched span deliberately. R4 requires every character outside a
 * matched span to be identical before and after, so a filter that lowercased the next word "for
 * tidiness" would be editing outside its match.
 */
function buildDeletion(text: string, start: number, end: number): { start: number; end: number; replacement: string } {
  let e = end
  if (text[e] === ',') e += 1
  while (e < text.length && text[e] === ' ') e += 1

  const before = text.slice(0, start)
  const atSentenceStart = /(^|[.!?]["'”’)\]]?\s+|\n[ \t]*)$/.test(before)
  if (atSentenceStart) {
    const next = text[e]
    if (next && /[a-z]/.test(next)) return { start, end: e + 1, replacement: next.toUpperCase() }
    return { start, end: e, replacement: '' }
  }
  const needsSpace =
    start > 0 && !/\s/.test(text[start - 1]!) && e < text.length && !/\s/.test(text[e]!)
  return { start, end: e, replacement: needsSpace ? ' ' : '' }
}

/**
 * A rule built from a lexicon: each entry matches on word boundaries, longest term first so
 * "a myriad of" wins over "myriad". An entry with no `replacement` yields an ambiguous flag (R25).
 */
function lexiconRule(patternId: PatternId, entries: readonly LexiconEntry[], deleteOnEmpty = false): SlopRule {
  const sorted = [...entries].sort((a, b) => b.term.length - a.term.length)
  const alternation = sorted.map((e) => escapeRegex(e.term).replace(/\\?-/g, '[- ]')).join('|')
  const re = new RegExp(`\\b(?:${alternation})\\b`, 'gi')
  const byTerm = new Map(sorted.map((e) => [e.term.toLowerCase().replace(/-/g, ' '), e]))

  return {
    patternId,
    scan(text) {
      const flags: SlopFlag[] = []
      eachMatch(re, text, (m) => {
        const entry = byTerm.get(m[0].toLowerCase().replace(/-/g, ' '))
        if (!entry) return
        if (entry.replacement === undefined) {
          flags.push(makeFlag(patternId, text, m.index, m.index + m[0].length, undefined, entry.term))
          return
        }
        if (entry.replacement === '' && deleteOnEmpty) {
          const d = buildDeletion(text, m.index, m.index + m[0].length)
          flags.push(makeFlag(patternId, text, d.start, d.end, d.replacement, entry.term))
          return
        }
        flags.push(
          makeFlag(
            patternId,
            text,
            m.index,
            m.index + m[0].length,
            transplantCase(m[0], entry.replacement),
            entry.term,
          ),
        )
      })
      return flags
    },
  }
}

/** A rule whose every match is structural: recorded, never deterministically edited. */
function structuralRule(patternId: PatternId, patterns: readonly RegExp[]): SlopRule {
  return {
    patternId,
    scan(text) {
      const flags: SlopFlag[] = []
      for (const re of patterns) {
        eachMatch(re, text, (m) => {
          flags.push(makeFlag(patternId, text, m.index, m.index + m[0].length))
        })
      }
      return flags.sort((a, b) => a.start - b.start)
    },
  }
}

/**
 * Lines that are markdown structure or production markup rather than prose.
 *
 * The list grew during U1's instrument audit. Scoring the frozen sample with only the heading /
 * list / quote cases made `dramatic-fragmentation` the top-firing rule on the whole corpus — and
 * its matches were `"---\nSources:\n1."`, `"**SLIDE 6:**"` and numbered citations, not prose. A
 * harness that feeds markup to a prose rule returns a plausible number instead of failing.
 */
function isBlockLine(line: string): boolean {
  const t = line.trim()
  if (!t) return true
  if (/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>)/.test(t)) return true
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return true // thematic break
  if (/^\*\*[^*]+\*\*:?$/.test(t)) return true // a whole line of bold: a slide or segment label
  if (/^Sources:\s*$/i.test(t)) return true // the structural sources footnote heading
  if (/^\[?\d+\]?[.)]\s*https?:\/\//i.test(t)) return true // a numbered citation line
  return false
}

interface LineSpan {
  readonly start: number
  readonly end: number
  readonly text: string
}

function eachLine(text: string): LineSpan[] {
  const lines: LineSpan[] = []
  let start = 0
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === '\n') {
      lines.push({ start, end: i, text: text.slice(start, i) })
      start = i + 1
    }
  }
  return lines
}

// ── the 12 ported patterns ──────────────────────────────────────────────────────────────────────

const bannedVocabulary = lexiconRule('banned-vocabulary', BANNED_VOCABULARY)

const emDash: SlopRule = {
  patternId: 'em-dash',
  scan(text) {
    return classifyEmDashes(text).map((i) =>
      // KTD6: appositive and numeric-range carry a replacement and stay mechanical; the other six
      // sub-classes become structural candidates in their own right rather than waiting for a
      // second flag to appear in the same sentence.
      unrepairableHereIsStructural(makeFlag('em-dash', text, i.start, i.end, i.replacement, i.subclass)),
    )
  },
}

// NOTE ON THE PORT: the pilot's regexes spelled apostrophes `'` only, so `it’s` — which is what the
// models actually emit, and what the curly-quotes rule flags separately — slipped past every one of
// them. Every ported pattern here accepts both spellings. That makes the expanded catalogue's
// before-figure slightly higher than the pilot's on these rules; the baseline report says so rather
// than presenting the two as the same instrument.
const APOS = "['’]"

const negativeParallelism = structuralRule('negative-parallelism', [
  new RegExp(`\\bnot (just|only|merely|simply)\\b[^.!?]{0,80}?\\b(but|it${APOS}?s|they${APOS}?re)\\b`, 'gi'),
  new RegExp(`\\bit${APOS}?s not\\b[^.!?]{0,60}?,\\s*it${APOS}?s\\b`, 'gi'),
])

const superficialIng = structuralRule('superficial-ing', [
  /,\s+(highlighting|underscoring|showcasing|reflecting|symbolizing|symbolising|emphasizing|emphasising|demonstrating|illustrating|signaling|signalling|marking|cementing|solidifying)\b[^.!?]*/gi,
])

const vagueAttribution = structuralRule('vague-attribution', [
  /\b(experts?|analysts?|observers?|critics?|researchers?)\s+(say|believe|agree|note|argue|suggest|point out)\b/gi,
  /\b(studies|research|data)\s+(show|shows|suggest|suggests|indicate|indicates)\b/gi,
  /\b(many|some|industry insiders|industry observers)\s+(believe|argue|say)\b/gi,
])

const copulaAvoidance = lexiconRule('copula-avoidance', COPULA_SUBSTITUTES)

interface FillerEntry {
  readonly re: RegExp
  /** `undefined` ⇒ recorded only; `'delete'` ⇒ deleted with recasing; otherwise a literal swap. */
  readonly replacement?: string | 'delete' | ((m: RegExpExecArray) => string)
}

const FILLER_PHRASES: readonly FillerEntry[] = [
  { re: /\bin order to\b/gi, replacement: 'to' },
  { re: /\bdue to the fact that\b/gi, replacement: 'because' },
  { re: /\bat this point in time\b/gi, replacement: 'now' },
  { re: /\bin the event that\b/gi, replacement: 'if' },
  { re: /\b(has|have) the ability to\b/gi, replacement: () => 'can' },
  { re: /\bhad the ability to\b/gi, replacement: 'could' },
  { re: /\bit(?: i|')s important to note that\b/gi, replacement: 'delete' },
  { re: /\bit is important to note that\b/gi, replacement: 'delete' },
  { re: /\bit(?: i|')s worth noting that\b/gi, replacement: 'delete' },
  { re: /\bit is worth noting that\b/gi, replacement: 'delete' },
  { re: /\bneedless to say\b/gi, replacement: 'delete' },
  { re: /\bat the end of the day\b/gi, replacement: 'delete' },
  // Restructuring, not a swap: "when it comes to X, Y" has to lose its frame.
  { re: /\bwhen it comes to\b/gi },
]

const fillerPhrases: SlopRule = {
  patternId: 'filler-phrases',
  scan(text) {
    const flags: SlopFlag[] = []
    const claimed: Array<[number, number]> = []
    for (const entry of FILLER_PHRASES) {
      eachMatch(entry.re, text, (m) => {
        const start = m.index
        const end = start + m[0].length
        if (claimed.some(([s, e]) => start < e && end > s)) return
        claimed.push([start, end])
        if (entry.replacement === undefined) {
          flags.push(makeFlag('filler-phrases', text, start, end))
          return
        }
        if (entry.replacement === 'delete') {
          const d = buildDeletion(text, start, end)
          flags.push(makeFlag('filler-phrases', text, d.start, d.end, d.replacement))
          return
        }
        const value = typeof entry.replacement === 'function' ? entry.replacement(m) : entry.replacement
        flags.push(makeFlag('filler-phrases', text, start, end, transplantCase(m[0], value)))
      })
    }
    return flags.sort((a, b) => a.start - b.start)
  },
}

const genericConclusion = structuralRule('generic-conclusion', [
  /\b(the future looks bright|exciting times ahead|only time will tell|one thing is clear|remains to be seen|the road ahead|watch this space)\b[^.!?]*[.!?]?/gi,
])

const CURLY_MAP: Record<string, string> = { '‘': "'", '’': "'", '“': '"', '”': '"' }

const curlyQuotes: SlopRule = {
  patternId: 'curly-quotes',
  scan(text) {
    const flags: SlopFlag[] = []
    eachMatch(/[‘’“”]/g, text, (m) => {
      flags.push(makeFlag('curly-quotes', text, m.index, m.index + 1, CURLY_MAP[m[0]]!))
    })
    return flags
  },
}

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]+/gu

const emojiInHeading: SlopRule = {
  patternId: 'emoji-in-heading',
  scan(text) {
    const flags: SlopFlag[] = []
    for (const line of eachLine(text)) {
      if (!/^#{1,6}\s/.test(line.text)) continue
      eachMatch(EMOJI, line.text, (m) => {
        const start = line.start + m.index
        let end = start + m[0].length
        while (text[end] === ' ') end += 1
        flags.push(makeFlag('emoji-in-heading', text, start, end, ''))
      })
    }
    return flags
  },
}

/**
 * ENG-447 (R6, KTD7) — every emoji OUTSIDE a heading.
 *
 * The two emoji ids PARTITION the text: this rule skips heading lines and `emojiInHeading` owns
 * them. Overlapping the two would count one emoji twice in `fired` and `shippedFired` — the tile's
 * numerator — and hand the deterministic stage a second edit for a span it had already changed,
 * which it would then skip as an overlap. Two ids reporting one tell is a measurement bug, not a
 * belt-and-braces.
 *
 * Because the split can withdraw an exemption a workspace already holds, `lens-exemptions.ts`
 * mirrors a declared `emoji-in-heading` onto this id: a masthead that told us "we use emoji" said
 * it before this id existed and must not lose the body half of it to a refactor.
 */
const emojiAnywhere: SlopRule = {
  patternId: 'emoji-anywhere',
  scan(text) {
    const flags: SlopFlag[] = []
    for (const line of eachLine(text)) {
      if (/^#{1,6}\s/.test(line.text)) continue
      eachMatch(EMOJI, line.text, (m) => {
        const start = line.start + m.index
        let end = start + m[0].length
        // The trailing space goes with the emoji, or "🚀 Big news" leaves " Big news". The leading
        // one does not: at the start of a line there is none, and mid-sentence the word before it
        // still needs its separator.
        while (text[end] === ' ') end += 1
        flags.push(makeFlag('emoji-anywhere', text, start, end, ''))
      })
    }
    return flags
  },
}

/**
 * Title Case In Headings.
 *
 * Down-casing a heading is the one "formatting" repair that can damage an entity: "Bank Negara
 * Raises Rates" must not become "Bank negara raises rates". A word is down-cased ONLY when the body
 * itself uses it lowercase somewhere else, which is evidence from the piece rather than a guess. A
 * heading where no word clears that bar produces an ambiguous flag — recorded, unedited.
 */
const titleCaseHeading: SlopRule = {
  patternId: 'title-case-heading',
  scan(text) {
    const lines = eachLine(text)
    const lowercaseElsewhere = new Set<string>()
    for (const line of lines) {
      if (/^#{1,6}\s/.test(line.text)) continue
      eachMatch(/\b[a-z][a-z'’-]{2,}\b/g, line.text, (m) => lowercaseElsewhere.add(m[0].toLowerCase()))
    }

    const flags: SlopFlag[] = []
    for (const line of lines) {
      const m = /^(#{1,6}\s+)(.+)$/.exec(line.text)
      if (!m) continue
      const heading = m[2]!
      const words = heading.split(/\s+/).filter((w) => w.length > 3)
      if (words.length < 3 || !words.every((w) => /^[A-Z]/.test(w))) continue

      const start = line.start + m[1]!.length
      const end = start + heading.length
      const tokens = heading.split(/(\s+)/)

      // ALL OR NOTHING. A partial conversion is worse than no conversion: it leaves the heading
      // still title-ish AND now internally inconsistent, which is a defect the original did not
      // have. Measured on a real generated article, the earlier per-word version produced
      //   "The Licensing Constraint Nobody Talks About" -> "The licensing constraint Nobody Talks about"
      // because "Nobody"/"Talks" appear nowhere in the body in lowercase. So the rule now emits a
      // replacement only when EVERY eligible word can be down-cased on the body's own evidence, and
      // records the heading untouched otherwise.
      let candidates = 0
      let downcasable = 0
      const rebuilt = tokens
        .map((tok, idx) => {
          if (idx === 0 || /^\s+$/.test(tok)) return tok
          const bare = tok.replace(/[^A-Za-z'’-]/g, '')
          if (!bare || !/^[A-Z]/.test(bare)) return tok
          candidates += 1
          if (!lowercaseElsewhere.has(bare.toLowerCase())) return tok
          downcasable += 1
          return tok.replace(bare, bare[0]!.toLowerCase() + bare.slice(1))
        })
        .join('')
      const complete = candidates > 0 && downcasable === candidates
      // KTD6: a heading the body cannot settle used to be recorded and left. R8 says it must
      // become sentence case, so the unsettled case routes to sentence repair on its own instead.
      flags.push(
        unrepairableHereIsStructural(
          makeFlag('title-case-heading', text, start, end, complete ? rebuilt : undefined),
        ),
      )
    }
    return flags
  },
}

const midSentenceBold: SlopRule = {
  patternId: 'mid-sentence-bold',
  scan(text) {
    const flags: SlopFlag[] = []
    eachMatch(/(\w[^.!?\n]{3,}?)(\*\*([^*\n]+)\*\*)/g, text, (m) => {
      const boldStart = m.index + m[1]!.length
      flags.push(makeFlag('mid-sentence-bold', text, boldStart, boldStart + m[2]!.length, m[3]!))
    })
    return flags
  },
}

// ── the 15 R2 names as never implemented ────────────────────────────────────────────────────────

const rhetoricalTropeOpener: SlopRule = {
  patternId: 'rhetorical-trope-opener',
  scan(text) {
    const flags: SlopFlag[] = []
    const cues = [
      /\bwhat if I told you\b[^.!?]*[.!?]?/gi,
      /\bthink about it\b[^.!?]*[.!?]?/gi,
      /\bplot twist\b\s*[:.]?/gi,
      /\bpicture this\b\s*[:.]?/gi,
      /\bin a world where\b[^.!?]*/gi,
      new RegExp(`\\blet${APOS}?s be honest\\b\\s*[,.]?`, 'gi'),
      /\bimagine (a world|for a moment)\b[^.!?]*/gi,
      new RegExp(`\\bhere${APOS}?s the thing\\b\\s*[:.]?`, 'gi'),
    ]
    for (const re of cues) {
      eachMatch(re, text, (m) => flags.push(makeFlag('rhetorical-trope-opener', text, m.index, m.index + m[0].length)))
    }
    // A self-answered question in the opening: a question sentence followed by a very short answer.
    const sentences = splitSentences(text).slice(0, 4)
    for (let i = 0; i < sentences.length - 1; i++) {
      const q = sentences[i]!
      const a = sentences[i + 1]!
      const qText = text.slice(q.start, q.end)
      const aText = text.slice(a.start, a.end)
      if (isBlockLine(qText)) continue
      if (qText.trimEnd().endsWith('?') && countWords(aText) <= 6) {
        flags.push(makeFlag('rhetorical-trope-opener', text, q.start, a.end))
      }
    }
    return flags.sort((x, y) => x.start - y.start)
  },
}

const fauxInsightSetup = structuralRule('faux-insight-setup', [
  /\bthis is the part most people skip\b[^.!?]*[.!?]?/gi,
  new RegExp(`\\bwhat most people (get wrong|miss|don${APOS}?t (know|realise|realize))\\b[^.!?]*[.!?]?`, 'gi'),
  new RegExp(`\\bhere${APOS}?s what (nobody|no one) tells you\\b[^.!?]*[.!?]?`, 'gi'),
  /\bthe part everyone misses\b[^.!?]*[.!?]?/gi,
  /\bthe (truth|reality) is\b[^.!?]{0,60}/gi,
  /\bwhat (nobody|no one) talks about\b[^.!?]*[.!?]?/gi,
])

/** Noun phrase + colon + lowercase dramatic reveal, outside headings and list items. */
const colonReveal: SlopRule = {
  patternId: 'colon-reveal',
  scan(text) {
    const flags: SlopFlag[] = []
    for (const line of eachLine(text)) {
      if (isBlockLine(line.text)) continue
      eachMatch(/(?:^|(?<=[.!?]\s))([A-Z][^.!?:\n]{4,60}):\s+([a-z])/g, line.text, (m) => {
        flags.push(makeFlag('colon-reveal', text, line.start + m.index, line.start + m.index + m[0].length))
      })
    }
    return flags
  },
}

const dramaticFragmentation: SlopRule = {
  patternId: 'dramatic-fragmentation',
  scan(text) {
    const flags: SlopFlag[] = []
    const sentences = splitSentences(text).filter((s) => {
      const body = text.slice(s.start, s.end)
      // A span crossing a line break is markup or a wrapped block, not a staccato fragment.
      return !body.includes('\n') && !isBlockLine(body)
    })
    let runStart = -1
    let runEnd = -1
    let runLength = 0
    const isFragment = (s: { start: number; end: number }) => {
      const body = text.slice(s.start, s.end)
      return countWords(body) <= 4 && body.length <= 32
    }
    for (let i = 0; i < sentences.length; i++) {
      const s = sentences[i]!
      const gap = text.slice(runEnd, s.start)
      // Same paragraph only. A blank line between two short lines is a layout choice — a slide
      // deck, a tweet thread — not the "X. And Y. And Z." beat this rule is named for.
      const adjacent = runEnd >= 0 && /^\s*$/.test(gap) && !/\n\s*\n/.test(gap)
      if (isFragment(s) && (runLength === 0 || adjacent)) {
        if (runLength === 0) runStart = s.start
        runEnd = s.end
        runLength += 1
        continue
      }
      if (runLength >= 2) flags.push(makeFlag('dramatic-fragmentation', text, runStart, runEnd))
      runLength = isFragment(s) ? 1 : 0
      runStart = isFragment(s) ? s.start : -1
      runEnd = isFragment(s) ? s.end : -1
    }
    if (runLength >= 2) flags.push(makeFlag('dramatic-fragmentation', text, runStart, runEnd))
    return flags
  },
}

const KICKER_CUES = [
  new RegExp(`^(and\\s+)?(that|this|it)(${APOS}s| is)\\b`, 'i'),
  /^in the end\b/i,
  new RegExp(`^that${APOS}?s (it|the whole|all)\\b`, 'i'),
  /\bthe real (story|question|answer|test)\b/i,
  /\bchanges everything\b/i,
  /\bwhat matters (is|now)\b/i,
  /^because\b/i,
]

const fakeProfoundKicker: SlopRule = {
  patternId: 'fake-profound-kicker',
  scan(text) {
    const sentences = splitSentences(text).filter((s) => !isBlockLine(text.slice(s.start, s.end)))
    const last = sentences[sentences.length - 1]
    if (!last) return []
    const body = text.slice(last.start, last.end)
    if (body.length > 90) return []
    if (!KICKER_CUES.some((re) => re.test(body.trim()))) return []
    return [makeFlag('fake-profound-kicker', text, last.start, last.end)]
  },
}

const ruleOfThree = structuralRule('rule-of-three', [
  /\b[\w'’-]+(?:\s+[\w'’-]+){0,2},\s+[\w'’-]+(?:\s+[\w'’-]+){0,2},?\s+and\s+[\w'’-]+(?:\s+[\w'’-]+){0,2}\b/gi,
])

const oftenEmptyAdverbs = lexiconRule('often-empty-adverbs', OFTEN_EMPTY_ADVERBS, true)

/**
 * False ranges.
 *
 * The mechanical case is the "everything/ranging from A to B" frame, which drops to "A and B" with
 * both sides carried through VERBATIM. Both sides may contain figures, which is exactly why the
 * deterministic stage runs the fact-diff guard: a variant of this replacement that lost a side
 * would drop a number with every other guard green.
 */
const falseRanges: SlopRule = {
  patternId: 'false-ranges',
  scan(text) {
    const flags: SlopFlag[] = []
    // The side classes allow a comma INSIDE a figure ("4,000") but stop at a comma that separates
    // clauses — a class that simply banned commas dropped the second half of every range carrying a
    // thousands separator, which is precisely the numeric text this rule has to carry through.
    eachMatch(
      /\b(everything|anything) from ((?:(?!,\s)[^.;:!?\n]){2,60}?) to ((?:(?!,\s)[^.;:!?\n]){2,60}?)(?=[,.;:!?\n]|$)/gi,
      text,
      (m) => {
        flags.push(
          makeFlag('false-ranges', text, m.index, m.index + m[0].length, `${m[2]!} and ${m[3]!}`, 'everything-from'),
        )
      },
    )
    // "ranging from X to Y" with no figures on either side: a false range, but the frame is welded
    // to the verb, so it is recorded rather than swapped.
    eachMatch(
      /\branging from ((?:(?!,\s)[^.;:!?\n]){2,60}?) to ((?:(?!,\s)[^.;:!?\n]){2,60}?)(?=[,.;:!?\n]|$)/gi,
      text,
      (m) => {
        if (/\d/.test(m[1]!) || /\d/.test(m[2]!)) return // a real numeric range
        flags.push(makeFlag('false-ranges', text, m.index, m.index + m[0].length, undefined, 'ranging-from'))
      },
    )
    return flags.sort((a, b) => a.start - b.start)
  },
}

const inlineHeaderVerticalList: SlopRule = {
  patternId: 'inline-header-vertical-list',
  scan(text) {
    const hits: Array<{ start: number; end: number }> = []
    for (const line of eachLine(text)) {
      // Both spellings occur: the colon inside the bold (`**Speed:**`) and outside it (`**Speed**:`).
      const m = /^\s*[-*+]\s+(\*\*[^*\n]+:\*\*|\*\*[^*\n]+\*\*\s*:)/.exec(line.text)
      if (!m) continue
      const offset = line.text.indexOf(m[1]!)
      hits.push({ start: line.start + offset, end: line.start + offset + m[1]!.length })
    }
    if (hits.length < 2) return []
    return hits.map((h) => makeFlag('inline-header-vertical-list', text, h.start, h.end))
  },
}

const synonymCycling: SlopRule = {
  patternId: 'synonym-cycling',
  scan(text) {
    const flags: SlopFlag[] = []
    // Paragraph-scoped: elegant variation is a within-passage effect.
    let cursor = 0
    for (const para of text.split(/\n\s*\n/)) {
      const start = text.indexOf(para, cursor)
      cursor = start + para.length
      if (!para.trim()) continue
      for (const cluster of SYNONYM_CLUSTERS) {
        const found: Array<{ term: string; index: number }> = []
        for (const term of cluster) {
          const re = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i')
          const m = re.exec(para)
          if (m) found.push({ term, index: m.index })
        }
        if (found.length < 3) continue
        found.sort((a, b) => a.index - b.index)
        for (const hit of found.slice(2)) {
          flags.push(
            makeFlag('synonym-cycling', text, start + hit.index, start + hit.index + hit.term.length, undefined, cluster[0]),
          )
        }
      }
    }
    return flags.sort((a, b) => a.start - b.start)
  },
}

/**
 * Excessive hedging.
 *
 * The tell is STACKING. A single hedge is legitimate qualification, and stripping it would change
 * what the sentence claims — the opposite of surface-form-only. So a cluster of two or more hedge
 * terms inside one window keeps the FIRST and deletes the rest.
 */
const HEDGE_WINDOW_WORDS = 8

const excessiveHedging: SlopRule = {
  patternId: 'excessive-hedging',
  scan(text) {
    const alternation = HEDGE_TERMS.map(escapeRegex).join('|')
    const re = new RegExp(`\\b(?:${alternation})\\b`, 'gi')
    const hits: Array<{ start: number; end: number }> = []
    eachMatch(re, text, (m) => hits.push({ start: m.index, end: m.index + m[0].length }))

    const flags: SlopFlag[] = []
    for (let i = 1; i < hits.length; i++) {
      const prev = hits[i - 1]!
      const cur = hits[i]!
      const between = text.slice(prev.end, cur.start)
      if (/[.!?\n]/.test(between)) continue // different sentences: not a cluster
      if (countWords(between) > HEDGE_WINDOW_WORDS) continue
      const d = buildDeletion(text, cur.start, cur.end)
      flags.push(makeFlag('excessive-hedging', text, d.start, d.end, d.replacement))
    }
    return flags
  },
}

const sycophanticTone: SlopRule = {
  patternId: 'sycophantic-tone',
  scan(text) {
    const flags: SlopFlag[] = []
    // Standalone pleasantries: deleting them removes no claim.
    for (const re of [/\b(great|excellent|good|fantastic) question[!.]?\s*/gi, /\b(certainly|of course|absolutely)!\s*/gi]) {
      eachMatch(re, text, (m) => {
        const d = buildDeletion(text, m.index, m.index + m[0].trimEnd().length)
        flags.push(makeFlag('sycophantic-tone', text, d.start, d.end, d.replacement))
      })
    }
    // Carries a claim alongside the flattery: recorded, not deleted.
    for (const re of [
      new RegExp(`\\byou${APOS}?re absolutely right\\b[^.!?]*`, 'gi'),
      new RegExp(`\\bthat${APOS}?s an? (excellent|great) point\\b[^.!?]*`, 'gi'),
    ]) {
      eachMatch(re, text, (m) => flags.push(makeFlag('sycophantic-tone', text, m.index, m.index + m[0].length)))
    }
    return flags.sort((a, b) => a.start - b.start)
  },
}

const chatbotArtifacts: SlopRule = {
  patternId: 'chatbot-artifacts',
  scan(text) {
    const flags: SlopFlag[] = []
    const cues = [
      /\bI hope (this|that) helps[^.!?\n]*[.!?]/gi,
      /\blet me know if[^.!?\n]*[.!?]/gi,
      /\bwould you like me to[^.!?\n]*[?.!]/gi,
      /\bfeel free to (ask|reach out)[^.!?\n]*[.!?]/gi,
      new RegExp(`\\bhere(?: i|${APOS})s (a|an|the) (overview|summary|breakdown) of[^.!?\\n]*[.!?]`, 'gi'),
    ]
    for (const re of cues) {
      eachMatch(re, text, (m) => {
        const d = buildDeletion(text, m.index, m.index + m[0].length)
        flags.push(makeFlag('chatbot-artifacts', text, d.start, d.end, d.replacement))
      })
    }
    return flags.sort((a, b) => a.start - b.start)
  },
}

const knowledgeCutoffDisclaimer = structuralRule('knowledge-cutoff-disclaimer', [
  /\bas of my (last|knowledge|training)\b[^.!?]*/gi,
  /\bup to my last training update\b[^.!?]*/gi,
  /\bwhile (specific )?(details|information)[^.!?]{0,40}(are|remain|is)[^.!?]{0,20}(limited|scarce|not extensively documented)\b[^.!?]*/gi,
  /\bbased on (the )?available information\b[^.!?]*/gi,
])

const challengesFutureProspects = structuralRule('challenges-future-prospects', [
  /^#{1,6}\s*(challenges( and (legacy|future prospects|opportunities))?|future (outlook|prospects|directions))\s*$/gim,
  /\bfaces (several|a number of|many|various) challenges\b[^.!?]*/gi,
  /\bdespite (these|those|its) challenges\b[^.!?]*/gi,
])

// ── registry ────────────────────────────────────────────────────────────────────────────────────

export const RULES: readonly SlopRule[] = [
  bannedVocabulary,
  emDash,
  negativeParallelism,
  superficialIng,
  vagueAttribution,
  copulaAvoidance,
  fillerPhrases,
  genericConclusion,
  curlyQuotes,
  emojiInHeading,
  emojiAnywhere,
  titleCaseHeading,
  midSentenceBold,
  rhetoricalTropeOpener,
  fauxInsightSetup,
  colonReveal,
  dramaticFragmentation,
  fakeProfoundKicker,
  ruleOfThree,
  oftenEmptyAdverbs,
  falseRanges,
  inlineHeaderVerticalList,
  synonymCycling,
  excessiveHedging,
  sycophanticTone,
  chatbotArtifacts,
  knowledgeCutoffDisclaimer,
  challengesFutureProspects,
  // ENG-245. Registered at HOUSE defaults so `ruleFor` resolves every catalogue id — the invariant
  // this file enforces. A caller with a client's resolved lens constraints passes its own set to
  // `scanText` as overrides; see `lens-constraints-rules.ts`.
  ...LENS_CONSTRAINT_RULES,
]

const RULE_BY_ID = new Map<PatternId, SlopRule>(RULES.map((r) => [r.patternId, r]))

export function ruleFor(id: PatternId): SlopRule {
  const rule = RULE_BY_ID.get(id)
  if (!rule) throw new Error(`no rule implements catalogue pattern ${id}`)
  return rule
}

/**
 * Scan `text` with the given pattern ids (default: every catalogue pattern). Flags come back sorted
 * by start offset. Overlap resolution belongs to the splice, not here — the change record wants to
 * see everything that fired.
 */
export function scanText(
  text: string,
  patternIds: readonly PatternId[] = PATTERN_IDS,
  /**
   * Per-call rule replacements, keyed by pattern id (ENG-245).
   *
   * The four lens-constraint rules need thresholds read from the CLIENT'S lens, and `scan(text)`
   * takes only text. Rather than widen that signature across all 31 rules, a caller holding resolved
   * constraints passes its own built rules here. Absent, the statically registered house-default
   * versions run — so the rules work with or without a lens, and the lens only moves the numbers.
   */
  overrides?: ReadonlyMap<PatternId, SlopRule>,
): SlopFlag[] {
  const flags: SlopFlag[] = []
  for (const id of patternIds) flags.push(...(overrides?.get(id) ?? ruleFor(id)).scan(text))
  return flags.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Every catalogue pattern has a rule and every rule has a catalogue entry. Asserted by test too. */
export function unimplementedPatterns(): PatternId[] {
  return CATALOGUE.filter((p) => !RULE_BY_ID.has(p.id)).map((p) => p.id)
}
