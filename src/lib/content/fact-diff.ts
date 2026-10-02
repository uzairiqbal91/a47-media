import { marked } from 'marked'

/**
 * Fact diff for text transforms (ENG-227, R1–R7, R15, R16).
 *
 * We ship features that rewrite already-published or about-to-be-published text. Each one can move
 * a figure or a name and the piece still reads fine — it reads like an improvement. Two downstream
 * gates assume the facts are the ones we verified: the ENG-90 source-verification class and the
 * ENG-171 claim check. A transform that alters a number breaks both, and nothing between generation
 * and publish notices.
 *
 * This module diffs a transform's INPUT against its OUTPUT and reports what changed. It decides
 * nothing (R1): the caller owns the policy. Today exactly one caller gates, and it gates only on
 * INVENTED numbers — see the route.
 *
 * WHAT IT CAN AND CANNOT SEE
 * --------------------------
 * It sees two texts and nothing else. It can observe that a figure appeared from nowhere; it can
 * never observe that a figure is TRUE. The publish-time claim check remains the gate that judges a
 * body against its sources. This is early warning, and that distinction is load-bearing precisely
 * because the check is cheap enough to invite over-trust (`the domain contract in code` "Fact diff").
 *
 * WHY NORMALIZED COMPARISON, NOT A LITERAL DIFF (R2, R3)
 * -----------------------------------------------------
 * Rewriting reformats figures constantly. `50 per cent` → `50%`, `RM3.06 billion` → `RM3.06bn`,
 * `three sources` → `3 sources` are renderings of one fact, not four facts. A literal string diff
 * reports all of them and refuses good work, so every token folds to a `{ magnitude, unit }` key
 * before comparison. `RM3.06bn` and `RM3.1bn` still differ, which is the case the gate exists for.
 *
 * KNOWN FALSE-POSITIVE CLASSES — declared limits, not defects to fix here
 * ----------------------------------------------------------------------
 *   1. NON-ENGLISH SCALE WORDS (R16). Normalization covers English forms only. `juta`, `ribu`,
 *      `lakh`, and `crore` do not fold, so `3 juta` rewritten as `3 million` reads as one invented
 *      figure. The newsroom publishes Malaysia and Gulf copy, so an operator WILL meet this. The
 *      route's logging is the detector; the operator's override is the escape hatch.
 *   2. IDIOMATIC CARDINALS. R3 requires word-form cardinals through ninety-nine to normalize, and
 *      it does not distinguish a quantity from an idiom — so a rewrite that introduces "one of the
 *      largest" where the passage said "the largest" reports an invented `1`. Narrowing this needs
 *      part-of-speech information the helper does not have. Same detector, same escape hatch.
 *   3. WHITESPACE WORD COUNTING. `countWords`' documented caveat carries over: a script written
 *      without spaces (Chinese, Japanese, Thai) counts as one word, so the length delta understates
 *      it badly. Length is reported and never enforced, so this costs a signal, not a decision.
 *   4. LIST → PROSE REFORMATTING. R15 strips a real list's markers, so rewriting `1. Revenue rose.`
 *      / `2. Costs fell.` as `First, revenue rose. Second, costs fell.` reports `First` and `Second`
 *      as invented. This fires on ordinary "make this a paragraph" work, not only on idioms.
 *
 * KNOWN FALSE-NEGATIVE CLASSES — figures this gate does NOT catch
 * --------------------------------------------------------------
 * Listed separately and deliberately. The list above could be read as saying the invented direction
 * is COMPLETE and only over-eager; it is not, and a gate whose misses are undocumented is the shape
 * that gets over-trusted. Every entry here is a figure that can change while the check reports
 * nothing. The publish-time claim check remains the gate that judges a body against its sources.
 *
 *   A. SEMANTIC KIND IS NOT IN THE KEY. R2 mandates the percent fold, and ordinal forms fold onto
 *      cardinals by design, so `Q3` / `third` / `3` / `3%` all share one key. A rewrite turning
 *      "covers Q3" into "covers 3" — or "3 sources" into "3% growth" — compares equal.
 *   B. LARGE INTEGERS ROUND, AND UNREPRESENTABLE ONES ARE SKIPPED. Magnitudes are IEEE-754
 *      doubles, so two integers above 2^53 that differ in their last digits fold together, and a
 *      digit run too long to be finite at all is dropped from extraction rather than reported.
 *      Newsroom copy does not carry such figures; the alternative is refusing on nonsense input.
 *   C. NON-LATIN NUMERALS. `\d` is ASCII 0-9. Arabic-Indic and other decimal-digit scripts are
 *      invisible to extraction entirely — the Gulf copy this newsroom publishes can carry them.
 *   D. WORD FORMS ABOVE NINETY-NINE. R3's grammar consumes at most two word tokens, so
 *      "two hundred fifty million" parses as two figures rather than one. In the DROPPED direction
 *      that is a missed signal; in the invented direction it produces the false positive of naming
 *      figures the text never asserts.
 *   E. THE BEFORE-TEXT IS THE CALLER'S. The helper compares the two strings it is handed. It cannot
 *      know whether the "before" is really the passage the operator selected, so it measures what a
 *      transform did to a given input — not what a caller chose to submit as that input.
 */

// ── report ───────────────────────────────────────────────────────────────────────────────────────

export interface FactDiffReport {
  /**
   * Figures present in the AFTER text with no magnitude/unit match in the BEFORE text — the
   * disqualifying direction (R5). Surface forms, so a refusal can name what it saw (R9).
   */
  inventedNumbers: string[]
  /** Figures present in the BEFORE text with no match in the AFTER text (R5). Reported, never enforced. */
  droppedNumbers: string[]
  /** Capitalized tokens present only in the after text (R6). Reported, never enforced. */
  addedEntities: string[]
  /** Capitalized tokens present only in the before text (R6). Reported, never enforced. */
  droppedEntities: string[]
  /** Whitespace-delimited word count of the before text (R7). */
  wordsBefore: number
  /** Whitespace-delimited word count of the after text (R7). */
  wordsAfter: number
  /**
   * `(after − before) / before` as a whole percentage (R7). Defined for every input: an empty
   * before text has no percentage change to express, so it reports `0` and the two counts carry
   * the information instead — never `Infinity` and never `NaN`.
   */
  wordDeltaPct: number
}

/** A number token folded to the pair that decides equality (R2). */
export interface NormalizedNumber {
  /** The figure's value, with any scale word already applied (`3bn` → 3_000_000_000). */
  magnitude: number
  /**
   * The one dimension kept in the key: an ISO-ish currency code, or `''`.
   *
   * Percent is NOT a unit here. R2 names `50` / `50%` / `50 per cent` as one fold group, so a
   * percent marker is a rendering that normalizes away. Currency is kept because R2's currency
   * group (`RM3.06 billion` / `3.06 billion ringgit`) folds three spellings of the SAME currency
   * and says nothing about folding two different ones.
   */
  unit: string
}

// ── policy tables (module-private per KTD6 — tests assert normalized OUTPUT against independent ──
// ── numeric literals, never against these tables, so mutating a value here reddens a test) ───────

/** English scale words. Non-English forms are the declared R16 gap and are deliberately absent. */
const SCALE_WORDS: Record<string, number> = {
  hundred: 100,
  thousand: 1_000,
  million: 1_000_000,
  billion: 1_000_000_000,
  trillion: 1_000_000_000_000,
}

/**
 * Attached scale abbreviations (`3bn`). Bare `b` and `t` are deliberately absent — they are far
 * more often a stray letter than a scale, and folding them wrong invents a magnitude change.
 */
const SCALE_ABBREVIATIONS: Record<string, number> = {
  k: 1_000,
  m: 1_000_000,
  mn: 1_000_000,
  bn: 1_000_000_000,
  tn: 1_000_000_000_000,
  trn: 1_000_000_000_000,
}

const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
}

const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}

/** Ordinal word forms (R2's "ordinal forms" fold). `third quarter` and `Q3` both land on 3. */
const ORDINAL_WORDS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9,
  tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15,
  sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30,
  fortieth: 40, fiftieth: 50, sixtieth: 60, seventieth: 70, eightieth: 80, ninetieth: 90,
}

/**
 * Currency spellings folded to one key each: symbol, code, and word form.
 *
 * `riyal` maps to `SAR` even though Qatar's currency shares the word. That fold makes two different
 * currencies compare EQUAL, which is the false-NEGATIVE direction — a missed report rather than a
 * refused rewrite. Splitting them would refuse `QAR 3bn` → `3bn riyals`, which is correct copy.
 */
const CURRENCY_CODES: Record<string, string> = {
  rm: 'MYR', myr: 'MYR', ringgit: 'MYR',
  $: 'USD', 'us$': 'USD', usd: 'USD', dollar: 'USD', dollars: 'USD',
  '€': 'EUR', eur: 'EUR', euro: 'EUR', euros: 'EUR',
  '£': 'GBP', gbp: 'GBP', pound: 'GBP', pounds: 'GBP',
  '¥': 'JPY', jpy: 'JPY', yen: 'JPY',
  cny: 'CNY', rmb: 'CNY', yuan: 'CNY', renminbi: 'CNY',
  aed: 'AED', dh: 'AED', dhs: 'AED', dirham: 'AED', dirhams: 'AED',
  sar: 'SAR', sr: 'SAR', riyal: 'SAR', riyals: 'SAR',
  qar: 'QAR', kwd: 'KWD', bhd: 'BHD', omr: 'OMR',
  inr: 'INR', '₹': 'INR', rs: 'INR', rupee: 'INR', rupees: 'INR',
  pkr: 'PKR',
  sgd: 'SGD', 's$': 'SGD',
  idr: 'IDR', rp: 'IDR', rupiah: 'IDR',
  thb: 'THB', '฿': 'THB', baht: 'THB',
  krw: 'KRW', '₩': 'KRW', won: 'KRW',
  aud: 'AUD', 'a$': 'AUD',
  cad: 'CAD', 'c$': 'CAD',
  hkd: 'HKD', 'hk$': 'HKD',
}

/**
 * Capitalized words that are not names. Broader than the prior art's list because entity matching
 * is now position-INDEPENDENT (R4): sentence-initial capitals used to be invisible to the matcher,
 * and admitting them means admitting every sentence opener with them.
 */
const ENTITY_STOP_WORDS = new Set([
  'The', 'A', 'An', 'This', 'That', 'These', 'Those', 'It', 'Its', 'In', 'On', 'At', 'For', 'And',
  'But', 'Or', 'If', 'When', 'While', 'With', 'From', 'By', 'To', 'As', 'We', 'You', 'They', 'He',
  'She', 'His', 'Her', 'Their', 'Our', 'What', 'Why', 'How', 'Not', 'No', 'So', 'Here', 'There',
  'Now', 'Then', 'Your', 'After', 'Before', 'Between', 'During', 'Since', 'Until', 'Because',
  'Although', 'Though', 'However', 'Meanwhile', 'Still', 'Yet', 'Both', 'Each', 'Every', 'Some',
  'Many', 'Most', 'More', 'Less', 'Other', 'Another', 'Such', 'Only', 'Also', 'Even', 'Once',
  'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Last', 'Next', 'Over', 'Under', 'About',
  'Across', 'Among', 'Against', 'Within', 'Without', 'Through', 'Where', 'Which', 'Who', 'Whose',
  'Can', 'Will', 'Would', 'Should', 'Could', 'May', 'Might', 'Must', 'Have', 'Has', 'Had',
  'Are', 'Was', 'Were', 'Been', 'Being', 'Does', 'Did', 'Doing',
])

/**
 * An ordered list needs at least this many items before its markers count as structure (R15).
 *
 * This is the fail-open control, and it is NOT a stylistic threshold. `2025. A record year for
 * takaful.` is, in isolation, a perfectly valid CommonMark ordered list starting at 2025 — the
 * parser says so (verified against marked 17). CommonMark only disambiguates it by CONTEXT: a list
 * may interrupt a paragraph solely when it starts at 1. Our input is a SELECTION, a fragment cut
 * out of a document, so that context is exactly what is missing.
 *
 * With the ambiguity unresolvable from the text alone, the tie-break has to run in the safe
 * direction. One item is not a sequence; treating it as a list would strip the very figure the gate
 * exists to catch (AE17). Requiring corroboration — a second item — costs only this: a single-item
 * ordered list that is RENUMBERED between before and after reports its marker. That is a flaggable
 * false positive with an override, versus a silent miss.
 *
 * ITEM COUNT ALONE IS NOT ENOUGH, and the original framing of "costs only this" was wrong in the
 * dangerous direction. `2025. A record year\n2026. Growth continued` is TWO items, so counting
 * corroborated it as structure and stripped both years — a silent miss of exactly the invented
 * figures this gate exists to catch. The second corroboration below closes that.
 */
const MIN_ORDERED_LIST_ITEMS = 2

/**
 * …and its first marker must be a plausible list ordinal, not a year.
 *
 * `marked` hands us the discriminator directly: the list token carries `start`, which is 2025 for
 * `2025. …`, 1 for `1. / 2.`, and 3 for a list that legitimately begins mid-sequence. A real
 * numbered list in a selected passage starts at a small ordinal; a pair of years does not. 99 is
 * generous for a fragment cut out of a document — well above any list a rewritable passage holds,
 * and far below a year.
 *
 * A list above this bound falls to the SAME fail-open branch as an uncorroborated one: its markers
 * stay in the prose and get compared. The cost is the declared false positive (a high-numbered list
 * renumbered between before and after reports its markers); the alternative is the silent miss.
 */
const MAX_STRUCTURAL_LIST_START = 99

// ── markdown structure (R15 / KTD4) ──────────────────────────────────────────────────────────────

/** The shape of `marked.lexer` output this module reads. Narrower than marked's own union by design. */
interface LexToken {
  /** Optional because a TABLE CELL carries none — see `LexCell`. Absent lands on `collect`'s default arm. */
  type?: string
  raw?: string
  text?: string
  tokens?: LexToken[]
  items?: LexToken[]
  ordered?: boolean
  /** The first marker's value: 2025 for `2025. …`, 1 for `1. / 2.`. See MAX_STRUCTURAL_LIST_START. */
  start?: number
  header?: LexCell[]
  rows?: LexCell[][]
}

/**
 * A table cell. Deliberately NOT a `LexToken`: marked's `Tokens.TableCell` has no `type` field at
 * all, so declaring one here would hand a future maintainer a field that is always `undefined`.
 * Only `text` is ever read off a cell.
 */
interface LexCell {
  text?: string
}

/**
 * A URL is a locator, not a figure. `…/2025/takaful-record` carries digits that are not claims, and
 * a rewrite that re-links a source would otherwise read as inventing them.
 *
 * The run STOPS at a quote or angle bracket rather than at whitespace. `\S+` ran straight through
 * the closing quote of an HTML href and swallowed the link's own visible label:
 * `<a href="https://example.com/source">2025</a>` lost the `2025` a reader plainly sees, so an
 * invented year wearing a link passed the gate clean. A URL never contains an unescaped `"`, `'`,
 * `<` or `>`, so stopping there costs nothing and keeps the label in the prose.
 */
function stripUrls(text: string): string {
  return text.replace(/(?:https?:\/\/|www\.)[^\s"'<>]+/gi, ' ')
}

/**
 * The text a reader would see, with markdown STRUCTURE removed (R15).
 *
 * Structure is decided by list membership through the parser, never by line position (KTD4): a
 * regex keyed on "digits then a period at the start of a line" removes `2025.` from
 * `2025. A record year` — fail-open in exactly the direction that matters.
 *
 * A lexer failure degrades to the raw text rather than to an empty extraction: reporting nothing is
 * the fail-open answer, and the caller's own catch turns an outright throw into a visible warning.
 */
function extractProse(text: string): string {
  let tokens: LexToken[]
  try {
    tokens = marked.lexer(text) as unknown as LexToken[]
  } catch {
    return stripUrls(text)
  }
  const out: string[] = []
  collect(tokens, out)
  return stripUrls(out.join('\n'))
}

function collect(tokens: LexToken[] | undefined, out: string[]): void {
  if (!tokens) return
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'hr':
      // A link-reference definition is a URL with a label; neither is prose.
      case 'def':
        break
      case 'heading':
        // `text` excludes the `#` markers — the R15 heading-marker exclusion, for free.
        out.push(token.text ?? '')
        break
      case 'list': {
        const items = token.items ?? []
        // BOTH corroborations for an ordered list: enough items to be a sequence, AND a first
        // marker small enough to be an ordinal rather than a year. Either one alone is a silent
        // miss — see MIN_ORDERED_LIST_ITEMS / MAX_STRUCTURAL_LIST_START.
        const structural =
          !token.ordered ||
          (items.length >= MIN_ORDERED_LIST_ITEMS && (token.start ?? 1) <= MAX_STRUCTURAL_LIST_START)
        for (const item of items) {
          if (structural) {
            // `item.tokens` is the content BENEATH the marker, so `1.` / `3)` never reach
            // extraction — reformatting prose into a list, or renumbering one that began
            // mid-sequence, reports nothing (AE11, AE12, AE16). Nested lists recurse and are
            // re-judged on their own item count.
            collect(item.tokens, out)
          } else {
            // Not corroborated as a list — keep the marker's digits as prose (AE17).
            out.push(item.raw ?? item.text ?? '')
          }
        }
        break
      }
      case 'table':
        for (const cell of token.header ?? []) out.push(cell.text ?? '')
        for (const row of token.rows ?? []) for (const cell of row) out.push(cell.text ?? '')
        break
      case 'blockquote':
      case 'list_item':
        collect(token.tokens, out)
        break
      default:
        // Paragraphs, plain text, code, and inline HTML: `text` is the inline markdown source, and
        // taking it whole (rather than recursing) keeps every token counted exactly once.
        out.push(token.text ?? token.raw ?? '')
    }
  }
}

// ── number extraction + normalization (R2, R3, R4) ───────────────────────────────────────────────

const CURRENCY_PREFIX = 'US\\$|S\\$|A\\$|C\\$|HK\\$|RM|MYR|USD|SGD|AUD|CAD|HKD|AED|Dhs|Dh|SAR|SR|QAR|KWD|BHD|OMR|INR|PKR|IDR|Rp|THB|KRW|JPY|CNY|RMB|EUR|GBP|Rs|\\$|€|£|¥|₹|฿|₩'
const CURRENCY_WORD = 'ringgit|dollars|dollar|euros|euro|pounds|pound|yen|yuan|renminbi|rupees|rupee|rupiah|riyals|riyal|dirhams|dirham|baht|won'
const SCALE_WORD_ALT = Object.keys(SCALE_WORDS).join('|')
const SCALE_ABBR_ALT = Object.keys(SCALE_ABBREVIATIONS).sort((a, b) => b.length - a.length).join('|')
const PERCENT_ALT = '%|per\\s?cent|percent|pct'
const WORD_NUMBER_ALT = Object.keys({ ...ONES, ...TENS, ...ORDINAL_WORDS })
  .sort((a, b) => b.length - a.length)
  .join('|')

/**
 * A digit-led figure with everything attached to it: currency either side, scale, percent, ordinal.
 *
 * THE BOUNDARY SITS ON THE SIGN, NOT THE FIGURE (ENG-250 review F1). This regex used to open with
 * a whole-match `(?<![A-Za-z0-9])`, documented as keeping `PRU15` out ("a digit welded to letters
 * is part of a name", the old AE6 reading). That reading was reversed on review evidence: the same
 * boundary blinded the diff to every LETTER-GLUED figure — `FY2026`, `AUD5m`, `MYR500m` — so
 * `FY2026` → `FY2031` compared EQUAL, a changed year reported as nothing. A glued digit run now
 * parses as a figure (its `(?<!\d)` only refuses a start mid-number); the cost is the PRU15 shape
 * re-entering the figure space (`15` extracted from a product name), which errs toward a REPORTED
 * false positive — and the entity arm still tracks the name itself. The sign keeps the strict
 * alphanumeric boundary, which is what a range needs — see below.
 *
 * Trailing sentence punctuation is never consumed, so `… in 2025.` and a mid-sentence `2025`
 * produce the same token (AE5, R4).
 *
 * THE SIGN IS PART OF THE FIGURE. Without it `-5%` and `5%` folded to the same key, so a rewrite
 * turning a loss into a gain — about the largest single-word fact change a financial passage can
 * carry — compared EQUAL and reported nothing at all: not invented, not even dropped.
 *
 * BOTH minus spellings, ASCII `-` and U+2212 `−` (ENG-250/KTD16). The sign group used to be
 * `[-+]` only, which was sign-blind one spelling over: a model that renders the minus as U+2212 —
 * models do — produced `−5%`, whose magnitude parsed as +5, so `−5%` → `5%` compared EQUAL (the
 * missed flip) and `−5%` → `-5%` reported a phantom invented/dropped pair (the false alarm). Both
 * spellings now fold to one negative magnitude.
 *
 * It is captured tightly on purpose. No space is allowed between the sign and the figure, so a dash
 * used as punctuation (`revenue — 5% up`) is not read as a minus, and the sign's own lookbehind
 * means a hyphen with a digit or letter before it (`2024-2025`, `mid-2025`, a `5-10` range) never
 * reads as a sign — those keep parsing as separate unsigned figures, which is correct.
 */
const DIGIT_NUMBER_RE = new RegExp(
  // The currency code keeps its own letter boundary: with the whole-match lookbehind gone, `Rs`
  // (case-insensitive) matched the TAIL of "covers" and `covers 3` parsed as `Rs 3` — an invented
  // INR figure out of an ordinary verb. A code glued after letters is a word tail, not a currency.
  `(?:(?<![A-Za-z0-9])([-+−]))?(?:(?<![A-Za-z])(${CURRENCY_PREFIX})\\s?)?` +
    '(?<!\\d)(\\d[\\d,]*(?:\\.\\d+)?)' +
    '(?:(?:st|nd|rd|th)(?![A-Za-z]))?' +
    `(?:\\s(${SCALE_WORD_ALT})(?![A-Za-z])|(${SCALE_ABBR_ALT})(?![A-Za-z]))?` +
    `(?:\\s?(?:${PERCENT_ALT})(?![A-Za-z]))?` +
    `(?:\\s(${CURRENCY_WORD})(?![A-Za-z]))?`,
  'gi',
)

/** A spelled-out figure: `three sources`, `twenty-five per cent`, `three billion`, `third quarter`. */
const WORD_NUMBER_RE = new RegExp(
  `(?<![A-Za-z0-9])((?:${WORD_NUMBER_ALT})(?:[\\s-](?:${WORD_NUMBER_ALT}))?)(?![A-Za-z])` +
    `(?:\\s(${SCALE_WORD_ALT})(?![A-Za-z]))?` +
    `(?:\\s?(?:${PERCENT_ALT})(?![A-Za-z]))?` +
    `(?:\\s(${CURRENCY_WORD})(?![A-Za-z]))?`,
  'gi',
)

/** Quarter shorthand. `Q3` folds onto the same magnitude as `third quarter` (AE14). */
const QUARTER_RE = /(?<![A-Za-z0-9])Q([1-4])(?![A-Za-z0-9])/g

/** Sum a hyphenated or spaced word form: `twenty-five` → 25, `twenty-fifth` → 25, `three` → 3. */
function wordFormValue(phrase: string): number | null {
  let total = 0
  let seen = false
  for (const part of phrase.toLowerCase().split(/[\s-]+/)) {
    const value = ONES[part] ?? TENS[part] ?? ORDINAL_WORDS[part]
    if (value === undefined) return null
    total += value
    seen = true
  }
  return seen ? total : null
}

function currencyCode(raw: string | undefined): string {
  if (!raw) return ''
  return CURRENCY_CODES[raw.toLowerCase().trim()] ?? ''
}

/** One extracted mention: what the text said, and what it means. */
interface NumberMention extends NormalizedNumber {
  /** Verbatim, so a refusal names the figure the operator can find in the text (R9). */
  surface: string
}

/**
 * ENG-987 — a mention with the parts a source-number check needs to compare a ROUNDED figure: the
 * number as written (`1.5` in `1.5bn`), its scale (`1e9`), how many decimals it was written with,
 * and whether it carried a marker (percent, currency, scale) that makes it a statistic rather than
 * a count.
 */
export interface FigureMention extends NumberMention {
  /** The written number before scale and sign: `1.5` for `-1.5bn`, `3` for `three million`. */
  base: number
  /** `1` unless a scale word or abbreviation followed the number. */
  scale: number
  /** Digits written after the decimal point; `0` for a whole number or a word form. */
  decimals: number
  percent: boolean
  kind: 'digit' | 'word' | 'quarter'
}

const PERCENT_SURFACE_RE = new RegExp(`(?:${PERCENT_ALT})(?![A-Za-z])`, 'i')

function mentionsIn(prose: string): FigureMention[] {
  const mentions: FigureMention[] = []

  DIGIT_NUMBER_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = DIGIT_NUMBER_RE.exec(prose)) !== null) {
    const [surface, sign, prefix, digits, scaleWord, scaleAbbr, currencyWord] = m
    const base = Number(digits.replace(/,/g, ''))
    // A run too long for a double is skipped rather than reported as NaN — a deliberate, tested
    // decision, and declared as false-negative class B. Surfacing it instead would refuse on
    // degenerate input; skipping it makes an absurd figure invisible. Both are wrong somewhere,
    // and this one is wrong only where the input is already nonsense.
    if (!Number.isFinite(base)) continue
    const scale =
      (scaleWord ? SCALE_WORDS[scaleWord.toLowerCase()] : undefined) ??
      (scaleAbbr ? SCALE_ABBREVIATIONS[scaleAbbr.toLowerCase()] : undefined) ??
      1
    mentions.push({
      surface: surface.trim(),
      // Both minus spellings are negative — see DIGIT_NUMBER_RE's sign note (ENG-250/KTD16).
      magnitude: (sign === '-' || sign === '−' ? -1 : 1) * base * scale,
      unit: currencyCode(prefix) || currencyCode(currencyWord),
      base,
      scale,
      decimals: digits.includes('.') ? digits.length - digits.indexOf('.') - 1 : 0,
      percent: PERCENT_SURFACE_RE.test(surface),
      kind: 'digit',
    })
  }

  WORD_NUMBER_RE.lastIndex = 0
  while ((m = WORD_NUMBER_RE.exec(prose)) !== null) {
    const [surface, words, scaleWord, currencyWord] = m
    const base = wordFormValue(words)
    if (base === null) continue
    const scale = scaleWord ? SCALE_WORDS[scaleWord.toLowerCase()] : 1
    mentions.push({
      surface: surface.trim(),
      magnitude: base * scale,
      unit: currencyCode(currencyWord),
      base,
      scale,
      decimals: 0,
      percent: PERCENT_SURFACE_RE.test(surface),
      kind: 'word',
    })
  }

  QUARTER_RE.lastIndex = 0
  while ((m = QUARTER_RE.exec(prose)) !== null) {
    mentions.push({
      surface: m[0], magnitude: Number(m[1]), unit: '', base: Number(m[1]), scale: 1, decimals: 0, percent: false, kind: 'quarter',
    })
  }

  return mentions
}

/**
 * ENG-987 — every figure a reader would see in `text`, with the same normalisation the diff uses
 * (markdown structure and URLs removed first). Pure; never throws.
 */
export function figureMentions(text: string): FigureMention[] {
  return mentionsIn(extractProse(text))
}

/**
 * Fold one figure to the pair that decides equality (R2, R3).
 *
 * Exported for the normalization tests, which assert against independent numeric literals — the
 * point of KTD6. `expect(norm('3bn')).toBe(norm('3,000,000,000'))` compares two outputs of the same
 * function and stays green whether or not either is right.
 *
 * @returns `null` when the string carries no figure at all.
 */
export function normalizeNumberToken(token: string): NormalizedNumber | null {
  const found = mentionsIn(token)
  if (found.length === 0) return null
  return { magnitude: found[0].magnitude, unit: found[0].unit }
}

/**
 * Matching is by key and by MEMBERSHIP, never by position or count (R4). A token that appears once
 * in each text is never reported, wherever it sits in its sentence — and a figure repeated three
 * times is still one fact.
 */
function keyedMentions(prose: string): Map<string, string> {
  const byKey = new Map<string, string>()
  for (const mention of mentionsIn(prose)) {
    const key = `${mention.magnitude}|${mention.unit}`
    if (!byKey.has(key)) byKey.set(key, mention.surface)
  }
  return byKey
}

// ── entities + length (R6, R7) ───────────────────────────────────────────────────────────────────

/**
 * Capitalized tokens, matched position-INDEPENDENTLY (R4).
 *
 * The prior art used a lookbehind for a preceding lowercase letter or comma, which matched only
 * MID-SENTENCE capitals — so `PRU15` opening one text and closing the other was reported as both
 * invented and dropped, and two people spent real time disproving it. Digits are kept inside the
 * token so `PRU15` is one name rather than a name plus a figure.
 */
function entitiesIn(prose: string): Set<string> {
  const found = new Set<string>()
  for (const match of prose.match(/\b[A-Z][A-Za-z0-9]{2,}\b/g) ?? []) {
    if (!ENTITY_STOP_WORDS.has(match)) found.add(match)
  }
  return found
}

/**
 * Whitespace-delimited word count, matching `countWords` in `src/lib/ai/ai-voice-models.ts` and
 * carrying its caveat: a script written without spaces counts as one word. Nothing is enforced on
 * length, so the caveat costs a signal rather than a decision.
 */
function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

// ── the diff ─────────────────────────────────────────────────────────────────────────────────────

function onlyIn(a: Map<string, string>, b: Map<string, string>): string[] {
  return Array.from(a.keys())
    .filter((key) => !b.has(key))
    .map((key) => a.get(key) as string)
}

function setDifference(a: Set<string>, b: Set<string>): string[] {
  return Array.from(a).filter((value) => !b.has(value))
}

/**
 * Diff a transform's input against its output (R1).
 *
 * Always returns a report — never null-on-clean. The caller records the non-gating signals whether
 * or not it refuses, so a null-on-clean shape would leave it nothing to record (KTD1). Pure: no
 * I/O, no model call, no clock.
 */
export function factDiff(before: string, after: string): FactDiffReport {
  const beforeProse = extractProse(before)
  const afterProse = extractProse(after)

  const beforeNumbers = keyedMentions(beforeProse)
  const afterNumbers = keyedMentions(afterProse)
  const beforeEntities = entitiesIn(beforeProse)
  const afterEntities = entitiesIn(afterProse)

  const wordsBefore = countWords(before)
  const wordsAfter = countWords(after)

  return {
    inventedNumbers: onlyIn(afterNumbers, beforeNumbers),
    droppedNumbers: onlyIn(beforeNumbers, afterNumbers),
    addedEntities: setDifference(afterEntities, beforeEntities),
    droppedEntities: setDifference(beforeEntities, afterEntities),
    wordsBefore,
    wordsAfter,
    wordDeltaPct: wordsBefore === 0 ? 0 : Math.round(((wordsAfter - wordsBefore) / wordsBefore) * 100),
  }
}
