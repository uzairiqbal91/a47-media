/**
 * ENG-987 — every figure on a slide or in a caption must come from the sources (or the operator's
 * own words), or the piece is held for a person.
 *
 * Saqib's survey deck (prod `546f49f3`, 1 Oct) headlined "45% of workers use AI their employer never
 * approved". The study said 55% used a tool their employer introduced; the writer took 100 − 55 and
 * gave the result a meaning the study never measured. The prompt already said "ground every claim in
 * the article" — a model told not to invent still invents, so this is a deterministic check after
 * the writer, with ONE targeted rewrite and then a hold.
 *
 * WHAT COUNTS AS "IN THE SOURCES"
 * -------------------------------
 * The pool is the text the claim gate judges against: each stored source's `excerpt` (the SAME
 * `content_outputs.sources` array — one source-selection result for writer, sources and claim gate)
 * plus its title, and the operator's own words (their brief, their earlier messages, their own copy
 * and its supporting research). The written article and the
 * storyboard are NOT in it: both are model output, and a figure one of them invented would launder
 * itself into the pool.
 *
 * A copy figure is supported when a pool figure:
 *   1. has a compatible unit (the same currency; a copy may drop a currency, never turn one into a
 *      percent), AND
 *   2. rounds to it at the precision the copy wrote it (`38%` ← `38.4%`, `1.5bn` ← `1,534 million`;
 *      never `40%` ← `38.4%`, never `RM5.25 million` ← `RM5.25 billion`), AND
 *   3. shares a content word with it — the copy figure's sentence, the sentences either side and its
 *      slide's headline have a meaningful word in common with a pool sentence holding the figure.
 *      Membership alone passed the Saqib deck: one of its other sources happens to say "45% now too
 *      busy to deliver meaningful results". A figure that only coincides with an unrelated number is
 *      still invented. With no words at all (or a script without spaces), membership decides. This
 *      is word overlap, not meaning: a coincidence that shares a word ("employees") still passes.
 *      Measured on 98 staging decks (2 Oct): 5 held, each for a figure computed or converted by the
 *      writer ("$6,290" = 10 × $629, "60 minutes" for "an hour") or absent from the excerpts.
 *      A pool sentence (or line) holding figures and no words of its own takes the words of the
 *      sentences either side: a stat block names its figure on the next line. Asad's "only my
 *      figures" deck (3 Oct) was held on his own "486.3K", set as "486.3K" over "TOP CONTENT VIEWS"
 *      in his message. This also tightens: such a figure used to have no words, so membership alone
 *      passed it; now it must share a word with its neighbours (a label two lines up is not reached).
 *      A sentence in a script without spaces borrows nothing: membership still decides there.
 *
 * WHAT IS NOT CHECKED
 * -------------------
 * - Spelled-out counting words with no percent, currency or scale ("three decisions", "one of").
 * - Whole numbers up to ten with no marker ("5 tips", "Q3", "slide 2 of 6"), ordinals ("21st
 *   century"), fractions and schedules ("24/7"), and numbers in a name ("IC 348", "Covid-19", "G20").
 * - A day of the month written next to a month name ("2 October"), and a clock time ("9:30").
 * - A year (1900–2100, no marker) that is in the pool, or is this year, last year or next year.
 * - The caption's Sources tail and every URL (fact-diff strips them).
 * - Handles and hashtags ("@abc2026", "#Vision2030").
 *
 * The check can observe that a figure came from nowhere; it can never observe that a figure is TRUE
 * (fact-diff's own limits apply: non-English scale words, non-Latin digits). The publish-time claim
 * check is still the gate that judges a claim against its sources.
 *
 * THE RECORD AND THE HOLD
 * -----------------------
 * The result is stored on `carousel_copy.number_check` with the pool's figures, so the gates can
 * re-read the CURRENT copy against the same pool: a render-time copy-fit rewrite (which is how the
 * Saqib headline became the 45% line) or a person's edit is judged as it stands, not as it was saved.
 * `numberCheckHold` is that one reading; the plan's approval stamp, the publish sweep's slot hold and
 * the unattended publisher all ask it. A piece with no record is not held (it predates the check, or
 * had no pool to check against).
 */
import { callOpenRouterWithFinishReason, HAIKU_MODEL } from '@/lib/ai/openrouter'
import { figureMentions, type FigureMention } from '@/lib/content/fact-diff'
import { splitSourcesTail } from '@/lib/social/fit-caption'
import { applyLessonRewrite, rewriteInventions } from '@/lib/learning/lesson-check'
import { isExactCopyDeck } from '@/lib/content/carousel-copy-meaning'
import { readModelJsonObject } from '@/lib/learning/lessons'
import { isAboutBrand, marketingClaimWords } from '@/lib/content/brand-claims'

/** The hold reason, on the record and wherever a piece is held for it. */
export const INVENTED_NUMBERS_HOLD = 'invented_numbers' as const

type CarouselCopy = Record<string, unknown>

export interface PoolFigure {
  /** Absolute magnitude, scale applied. */
  m: number
  /** The number as written, before its scale ("5.25" in "RM5.25bil"). */
  b: number
  /** The scale fact-diff recognised: 1 when none ("RM5.25bil", "Sh244.5B" carry an unknown one). */
  s: number
  /** Currency code or ''. */
  u: string
  /** Written as a percent. */
  p: boolean
  /** Its scale is uncertain: an unknown suffix glued on ("bil", "B"), or a bare "m"/"k" (metres?). */
  x?: boolean
  /** Stemmed content words of every pool sentence this figure appears in (a word-less one: its neighbours'). */
  w: string[]
}

export type NumberCheckStatus = 'passed' | 'repaired' | 'held'

export interface NumberCheckRecord {
  version: 1
  /**
   * passed   — every checked figure is in the pool
   * repaired — the one rewrite removed every figure that was not
   * held     — a figure not in the pool is still on the saved copy; a person decides
   *
   * Describes the copy AS SAVED. A gate never reads this field: it re-reads the current copy
   * through {@link numberCheckHold}.
   */
  status: NumberCheckStatus
  holdReason: typeof INVENTED_NUMBERS_HOLD | null
  checkedAt: string
  /** Figures the writer's copy carried that the pool does not support. */
  initialInvented: string[]
  /** The same, on the copy that saved. */
  invented: string[]
  rewritten: { caption: boolean; slides: number[] } | null
  /** Why the rewrite did not clear it: `rewrite_no_time`, `rewrite_unreachable`, `rewrite_failed`, `rewrite_refused`, `rewrite_incomplete`. */
  failureReason: string | null
  pool: PoolFigure[]
  /** Years a copy may carry without the pool naming them: this year, last year, next year. */
  allowedYears: number[]
  /**
   * ENG-980 — the marketing claim words ("best", "award-winning", "half", "twice", "#1") the pool texts
   * hold, and where the copy may not add one: every sentence of a piece made from the operator's own
   * copy, else every sentence that speaks as or about the brand ("we", "our", its names). Absent on a
   * record made before it: then claim words are not checked.
   */
  claims?: ClaimWordPool
  /** ENG-2325 — the same check, re-run when a person saved the caption. Absent until one did. */
  caption_check?: CaptionNumberCheck
}

/**
 * ENG-2325 — what a caption save's re-run found. Set and kept only by the database (`save_carousel_caption`,
 * `write_carousel_copy`), in the same write as the caption.
 */
export interface CaptionNumberCheck {
  checkedAt: string
  /** Figures (and claim words) on the saved caption the pool does not support. */
  invented: string[]
  /** Those a caption edit added that no person has approved since: see `reviewed_at`. */
  unapproved: string[]
  /**
   * The piece's `reviewed_at` as the edit found it. A later approval by a person writes a new one, so
   * the same value means nobody approved it since. Added by the database under the row's lock; no clock
   * is compared.
   */
  reviewed_at?: string | null
}

export interface ClaimWordPool {
  words: string[]
  /** The brand's names: a sentence naming it is about the brand. */
  names: string[]
  /** Own copy: no sentence may carry a claim word nobody gave. */
  everySentence: boolean
}

/** One unsupported figure on the copy, and where it sits. */
export interface InventedFigure {
  surface: string
  /** `caption`, `slide <n>`, or `picture` (a Graphic's painted words). */
  where: string
  /** The field it sits in: `caption`, a slide field, or `picture`. */
  field: string
}

// ── text ─────────────────────────────────────────────────────────────────────────────────────────

const SLIDE_TEXT_FIELDS = ['eyebrow', 'headline', 'body', 'secondary_body'] as const

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function slidesOf(copy: CarouselCopy): Array<Record<string, unknown>> {
  return Array.isArray(copy.slides) ? (copy.slides as Array<Record<string, unknown>>) : []
}

function contentOf(slide: Record<string, unknown>): Record<string, unknown> {
  return slide.content && typeof slide.content === 'object' ? (slide.content as Record<string, unknown>) : {}
}

/** The Graphic's painted words, which are copy a reader sees. */
function paintedTexts(copy: CarouselCopy): string[] {
  const brief = copy.picture_brief && typeof copy.picture_brief === 'object' ? (copy.picture_brief as Record<string, unknown>) : null
  if (!brief) return []
  const elements = Array.isArray(brief.elements) ? (brief.elements as Array<Record<string, unknown>>) : []
  return [str(brief.headline), ...elements.map((element) => str(element.text))]
}

/** The reader-facing groups of text: the caption without our Sources tail, and each slide. */
interface CopyGroup {
  where: string
  headline: string
  fields: Array<{ name: string; text: string }>
}

function copyGroups(copy: CarouselCopy): CopyGroup[] {
  const groups: CopyGroup[] = [{ where: 'caption', headline: '', fields: [{ name: 'caption', text: splitSourcesTail(str(copy.caption)).body }] }]
  slidesOf(copy).forEach((slide, index) => {
    const content = contentOf(slide)
    groups.push({
      where: `slide ${index + 1}`,
      headline: str(content.headline),
      fields: SLIDE_TEXT_FIELDS.map((name) => ({ name, text: str(content[name]) })),
    })
  })
  const painted = paintedTexts(copy)
  if (painted.some(Boolean)) {
    groups.push({ where: 'picture', headline: painted[0] ?? '', fields: painted.map((text) => ({ name: 'picture', text })) })
  }
  return groups
}

/** Handles, hashtags and clock times carry digits that are not figures. */
function withoutNonFigures(text: string): string {
  return text
    .replace(/[@#][\p{L}\p{N}_]+/gu, ' ')
    // "24/7", "1/3": a schedule or a fraction, never a statistic the sources must hold.
    .replace(/(?<![\d.,])\d+\/\d+(?![\d%])/g, ' ')
    .replace(/(?<![\d.,])\d{1,2}:\d{2}(?:\s?[ap]\.?m\.?)?(?![\d%])/gi, ' ')
    .replace(/(?<![\d.,])\d{1,2}\s?[ap]\.?m\b\.?/gi, ' ')
}

/** Sentences: split after . ! ? … and at line breaks. A decimal point never ends one. */
function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
}

const STOP_WORDS = new Set([
  // function words
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those', 'than', 'then', 'into', 'onto', 'over', 'under',
  'about', 'after', 'before', 'between', 'during', 'since', 'until', 'while', 'when', 'where', 'which', 'who', 'whom',
  'whose', 'what', 'why', 'how', 'its', 'their', 'theirs', 'them', 'they', 'there', 'here', 'our', 'ours', 'your',
  'yours', 'his', 'her', 'hers', 'she', 'him', 'you', 'are', 'was', 'were', 'been', 'being', 'have', 'has', 'had',
  'does', 'did', 'doing', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'not', 'nor',
  'but', 'yet', 'also', 'just', 'only', 'even', 'more', 'most', 'less', 'least', 'much', 'many', 'some', 'any', 'all',
  'each', 'every', 'both', 'either', 'neither', 'other', 'another', 'such', 'same', 'very', 'too', 'now', 'out',
  'off', 'per', 'via', 'among', 'amid', 'across', 'against', 'within', 'without', 'through', 'toward', 'towards',
  'upon', 'around', 'because', 'although', 'though', 'however', 'still', 'again', 'once', 'nearly', 'almost', 'around',
  'roughly', 'about', 'some', 'whether', 'own',
  // figure words: never a claim's subject
  'cent', 'percent', 'percentage', 'pct', 'point', 'points', 'hundred', 'thousand', 'million', 'billion', 'trillion',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'half', 'quarter', 'third',
  // time words: present around any figure
  'year', 'month', 'week', 'day', 'today', 'yesterday', 'tomorrow', 'annual', 'annually', 'earlier', 'later', 'last',
  'next', 'previous', 'recent', 'recently', 'january', 'february', 'march', 'april', 'june', 'july', 'august',
  'september', 'october', 'november', 'december',
  // attribution words: around any figure in any source
  'source', 'study', 'report', 'survey', 'data', 'according', 'said', 'say', 'says', 'found', 'show', 'shows',
  'new', 'latest',
])

const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

function stem(word: string): string {
  let w = word.toLowerCase().replace(/['’]s$/u, '').replace(/['’]/gu, '')
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3)
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2)
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  return w
}

/**
 * The meaningful words of a sentence, stemmed. Empty for a script written without spaces, where a
 * "word" would be the whole sentence — membership alone decides there.
 */
export function contentWords(sentence: string): Set<string> {
  if (NO_SPACE_SCRIPT.test(sentence)) return new Set()
  const words = new Set<string>()
  for (const match of sentence.matchAll(/\p{L}[\p{L}\p{M}'’]*/gu)) {
    const lower = match[0].toLowerCase()
    if (lower.length < 3 || STOP_WORDS.has(lower)) continue
    const stemmed = stem(lower)
    if (stemmed.length >= 3 && !STOP_WORDS.has(stemmed)) words.add(stemmed)
  }
  return words
}

/**
 * Do two stemmed words name the same thing? Equal, or one is the start of the other and the shorter
 * has five letters or more ("declin" / "decline", "introduc" / "introduction"). "employer" and
 * "employee" stay different words.
 */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  return shorter.length >= 5 && longer.startsWith(shorter)
}

function sharesWord(words: readonly string[], context: ReadonlySet<string>): boolean {
  for (const word of words) {
    if (context.has(word)) return true
    for (const other of context) if (sameWord(word, other)) return true
  }
  return false
}

// ── figures ──────────────────────────────────────────────────────────────────────────────────────

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const DAY_AFTER_MONTH = new RegExp(`\\b(?:${MONTHS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi')
// Without "may": "25 may lose their jobs" is a verb, and its figure is checked.
const MONTHS_NOT_MAY = MONTHS.replace('|may|', '|')
const DAY_BEFORE_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS_NOT_MAY})\\b`, 'gi')

// "25 May" — the month, capitalised (the case-insensitive form above leaves "may" out).
const DAY_BEFORE_MAY = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?May\b/g

/** Day-of-month numbers written beside a month name in this sentence. */
function dayOfMonthSurfaces(sentence: string): Set<string> {
  const days = new Set<string>()
  for (const re of [DAY_AFTER_MONTH, DAY_BEFORE_MONTH, DAY_BEFORE_MAY]) {
    re.lastIndex = 0
    for (const match of sentence.matchAll(re)) {
      const day = Number(match[1])
      if (day >= 1 && day <= 31) days.add(String(day))
    }
  }
  return days
}

function hasMarker(figure: FigureMention): boolean {
  return figure.percent || figure.unit !== '' || figure.scale !== 1 || figure.decimals > 0
}

function isYear(figure: FigureMention): boolean {
  return figure.kind === 'digit' && !hasMarker(figure) && Number.isInteger(figure.base)
    && figure.base >= 1900 && figure.base <= 2100 && /^\d{4}$/.test(figure.surface.replace(/,+$/, ''))
}

/**
 * A number that is part of a name: "IC 348", "PRU15", "F-35", "COVID-19", "Covid-19", "G20" — an
 * all-capitals word before it, or a capitalised word glued to it.
 */
function isLabelNumber(figure: PlacedFigure, sentence: string): boolean {
  if (figure.kind !== 'digit' || hasMarker(figure)) return false
  const at = figure.at
  if (at <= 0) return false
  const before = sentence.slice(Math.max(0, at - 16), at)
  return /(?:^|[^\p{L}])\p{Lu}{2,}[\s-]?$/u.test(before) || /\p{Lu}\p{Ll}*-?$/u.test(before)
}

/** "21st century", "3rd party": an ordinal with no figure marker is a count, not a statistic. */
function isOrdinal(figure: FigureMention): boolean {
  return figure.kind === 'digit' && !hasMarker(figure) && /\d(?:st|nd|rd|th)$/i.test(figure.surface)
}

/** Is this a figure the check reads? Counting words, small counts and dates are not. */
/** A mention with where it sits in its sentence, and whether its scale is uncertain. */
interface PlacedFigure extends FigureMention {
  at: number
  looseScale: boolean
}

/**
 * The sentence's figures, each at its own position (a repeated number is two mentions), with
 * `looseScale` when a letter fact-diff does not read is glued on ("RM5.25bil", "Sh244.5B"), it opens
 * a range whose scale is written once ("US$12.3–15.6 million"), or the scale is a bare "m"/"k" with
 * no currency or percent ("400m" may be metres; "RM5m" is millions).
 */
function placedFigures(sentence: string): PlacedFigure[] {
  let from = 0
  return figureMentions(sentence).map((figure) => {
    const found = sentence.indexOf(figure.surface, from)
    const at = found === -1 ? sentence.indexOf(figure.surface) : found
    if (found !== -1) from = found + figure.surface.length
    const after = at === -1 ? '' : sentence.slice(at + figure.surface.length, at + figure.surface.length + 3)
    // A letter glued on, or the first end of a range whose scale is written once ("US$12.3–15.6 million").
    const looseScale = (figure.scale === 1 && /^(?:\p{L}|[-–]\s?\d)/u.test(after))
      || (figure.unit === '' && !figure.percent && /\d\s?[mk]$/i.test(figure.surface))
    return { ...figure, at, looseScale }
  })
}

function isCheckedFigure(figure: PlacedFigure, sentence: string): boolean {
  if (figure.kind === 'quarter') return false
  if (figure.kind === 'word' && !hasMarker(figure)) return false
  if (figure.kind === 'digit' && !hasMarker(figure) && Number.isInteger(figure.base) && Math.abs(figure.base) <= 10) return false
  if (figure.kind === 'digit' && !hasMarker(figure) && dayOfMonthSurfaces(sentence).has(String(figure.base))) return false
  if (isLabelNumber(figure, sentence) || isOrdinal(figure)) return false
  return true
}

/** Does `value` round to the copy figure's written number at the precision it was written with? */
function roundsToBase(value: number, figure: FigureMention): boolean {
  const factor = 10 ** figure.decimals
  const target = Math.abs(figure.base)
  const rounded = Math.round(Math.abs(value) * factor) / factor
  return Math.abs(rounded - target) <= 1e-9 * Math.max(1, target)
}

/**
 * The same figure? Its magnitude, at the copy's precision ("RM1.5 billion" ← "RM1,534 million") —
 * or, when one side's scale is uncertain ("RM5.25bil", "Sh244.5B", "400m" read as million), the
 * number as written on both sides. Two scales both recognised and different are
 * never the same figure: "RM5.25 million" is not "RM5.25 billion", and "2%" is not 2024.
 */
function sameFigure(entry: PoolFigure, figure: PlacedFigure): boolean {
  if (roundsToBase(entry.m / figure.scale, figure)) return true
  // Only where one side's scale is uncertain: "45 banks" never vouches for "$45 billion".
  return (entry.x === true || figure.looseScale) && entry.s !== figure.scale && roundsToBase(entry.b, figure)
}

/**
 * Units agree when they are equal, or when the side without a currency is not a percent: a copy
 * that drops "RM" restates the figure, but "45%" is never the source's "$45 million".
 */
function unitsCompatible(entry: PoolFigure, figure: FigureMention): boolean {
  if (entry.u === figure.unit) return true
  if (figure.unit === '') return !figure.percent
  return entry.u === '' && !entry.p
}

// ── the pool ─────────────────────────────────────────────────────────────────────────────────────

export interface NumberPoolInput {
  /** The stored sources — the SAME array as `content_outputs.sources`. Their excerpts and titles. */
  sources: ReadonlyArray<{ excerpt?: string | null; title?: string | null }>
  /** The operator's own words: brief, earlier messages, planned headline, own copy, its research. */
  operatorTexts: ReadonlyArray<string | null | undefined>
  /** ENG-980 — the brand's names, and whether the piece is the operator's own copy (`ClaimWordPool`). */
  brandNames?: readonly string[]
  ownCopy?: boolean
}

/** Every figure in the pool texts, with the words of each sentence it appears in (or, alone on its line, of its neighbours). */
export function buildNumberPool(input: NumberPoolInput): PoolFigure[] {
  const texts = [
    ...input.sources.flatMap((source) => [str(source.excerpt), str(source.title)]),
    ...input.operatorTexts.map(str),
  ].filter((text) => text.trim().length > 0)
  const byKey = new Map<string, Omit<PoolFigure, 'w'> & { w: Set<string> }>()
  for (const text of texts) {
    const sentences = sentencesOf(withoutNonFigures(text))
    for (const [index, sentence] of sentences.entries()) {
      const figures = placedFigures(sentence)
      if (figures.length === 0) continue
      // A figure in a sentence with no words of its own ("486.3K" over "TOP CONTENT VIEWS") is named
      // by its neighbours. Never in a script without spaces, where membership decides.
      const own = contentWords(sentence)
      const words = own.size > 0 || NO_SPACE_SCRIPT.test(sentence)
        ? own
        : contentWords(`${sentences[index - 1] ?? ''}\n${sentences[index + 1] ?? ''}`)
      for (const figure of figures) {
        const m = Math.abs(figure.magnitude)
        const b = Math.abs(figure.base)
        const key = `${m}|${b}|${figure.scale}|${figure.unit}|${figure.percent}|${figure.looseScale}`
        const entry = byKey.get(key) ?? {
          m, b, s: figure.scale, u: figure.unit, p: figure.percent, ...(figure.looseScale ? { x: true } : {}), w: new Set<string>(),
        }
        for (const word of words) entry.w.add(word)
        byKey.set(key, entry)
      }
    }
  }
  return [...byKey.values()].map((entry) => ({ ...entry, w: [...entry.w].sort() }))
}

/** ENG-980 — the marketing claim words the pool texts hold (sources and the operator's own words). */
export function buildClaimWordPool(input: NumberPoolInput): ClaimWordPool {
  const words = new Set<string>()
  for (const text of [...input.sources.flatMap((source) => [str(source.excerpt), str(source.title)]), ...input.operatorTexts.map(str)]) {
    for (const word of marketingClaimWords(text)) words.add(word)
  }
  return {
    words: [...words].sort(),
    names: (input.brandNames ?? []).filter((name) => name.trim()).slice(0, 5),
    everySentence: input.ownCopy === true,
  }
}

/**
 * Does the pool hold enough to call a figure invented? A source's excerpt, or — for a piece with no
 * sources at all (the operator's own copy) — the operator's words. Sources we hold only as titles
 * (citation-only legacy rows) cannot be read, so their piece is not checked.
 */
export function poolHasText(input: NumberPoolInput): boolean {
  if (input.sources.some((source) => str(source.excerpt).trim())) return true
  return input.sources.length === 0 && input.operatorTexts.some((text) => str(text).trim())
}

/** This year, last year and next year, by the clock the check runs on. */
export function allowedYearsAt(now: Date): number[] {
  const year = now.getUTCFullYear()
  return [year - 1, year, year + 1]
}

// ── the check ────────────────────────────────────────────────────────────────────────────────────

/**
 * Every figure on the copy (caption, slide text, a Graphic's painted words) the pool does not
 * support. Pure. Empty when every checked figure is supported.
 */
export function inventedFigures(
  copy: unknown,
  pool: readonly PoolFigure[],
  allowedYears: readonly number[],
  claims?: ClaimWordPool | null,
): InventedFigure[] {
  const record = copy && typeof copy === 'object' ? (copy as CarouselCopy) : {}
  const found: InventedFigure[] = []
  const seen = new Set<string>()
  for (const group of copyGroups(record)) {
    for (const field of group.fields) {
      const sentences = sentencesOf(withoutNonFigures(field.text))
      for (const [index, sentence] of sentences.entries()) {
        // The figure's sentence, the sentences either side of it (copy states a figure and names its
        // subject one sentence apart: "Malaysian GDP grew 82%. Worker wages grew 43%.") and its
        // slide's headline. Never the slide's other fields or the whole caption, or a word anywhere
        // near would vouch for any figure. No words at all: membership decides.
        const context = contentWords([sentences[index - 1] ?? '', sentence, sentences[index + 1] ?? '', group.headline].join('\n'))
        for (const figure of placedFigures(sentence)) {
          if (!isCheckedFigure(figure, sentence)) continue
          if (figureSupported(figure, context, pool, allowedYears)) continue
          const key = `${group.where}|${field.name}|${figure.surface}`
          if (seen.has(key)) continue
          seen.add(key)
          found.push({ surface: figure.surface, where: group.where, field: field.name })
        }
        // ENG-980 — a marketing claim word ("award-winning", "best", "twice") nobody gave: invented
        // like a figure. Checked where the brand speaks, or anywhere in the operator's own copy.
        if (claims && (claims.everySentence || isAboutBrand(sentence, claims.names))) {
          for (const word of marketingClaimWords(sentence)) {
            if (claims.words.includes(word)) continue
            const key = `${group.where}|${field.name}|${word}`
            if (seen.has(key)) continue
            seen.add(key)
            found.push({ surface: word, where: group.where, field: field.name })
          }
        }
      }
    }
  }
  return found
}

function figureSupported(
  figure: PlacedFigure,
  context: ReadonlySet<string>,
  pool: readonly PoolFigure[],
  allowedYears: readonly number[],
): boolean {
  const candidates = pool.filter((entry) => unitsCompatible(entry, figure) && sameFigure(entry, figure))
  // A year is a date, not a claim: it needs no shared words, and this year and its neighbours are
  // always allowed ("in May 2026" over a source that says "in May").
  if (isYear(figure)) return candidates.length > 0 || allowedYears.includes(figure.base)
  if (candidates.length === 0) return false
  if (context.size === 0) return true
  return candidates.some((entry) => entry.w.length === 0 || sharesWord(entry.w, context))
}

function surfaces(found: readonly InventedFigure[]): string[] {
  return [...new Set(found.map((figure) => figure.surface))]
}

/**
 * THE hold rule, for every gate: the figures on the CURRENT copy that its stored pool does not
 * support. Null when the copy carries no number check (made before it, or with nothing to check
 * against) — silence is neither a pass nor a hold. An empty array is a pass.
 */
export function numberCheckHold(carouselCopy: unknown): InventedFigure[] | null {
  const stored = storedNumberCheck(carouselCopy)
  return stored ? inventedFigures(carouselCopy, stored.pool, stored.allowedYears, stored.claims) : null
}

/** The copy's stored number check, its pool read leniently; null when it carries none. */
function storedNumberCheck(carouselCopy: unknown): {
  record: Record<string, unknown>
  pool: PoolFigure[]
  allowedYears: number[]
  claims: ClaimWordPool | null
} | null {
  if (!carouselCopy || typeof carouselCopy !== 'object') return null
  const record = (carouselCopy as { number_check?: unknown }).number_check
  if (!record || typeof record !== 'object') return null
  const { pool, allowedYears } = record as { pool?: unknown; allowedYears?: unknown }
  if (!Array.isArray(pool)) return null
  // Read leniently: a record without `b` / `s` / `p` / `x` reads them as an unscaled figure.
  const figures = pool
    .filter((entry): entry is PoolFigure => Boolean(entry) && typeof entry === 'object'
      && typeof (entry as PoolFigure).m === 'number' && typeof (entry as PoolFigure).u === 'string'
      && Array.isArray((entry as PoolFigure).w))
    .map((entry) => ({
      ...entry,
      b: typeof entry.b === 'number' ? entry.b : entry.m,
      s: typeof entry.s === 'number' ? entry.s : 1,
      p: entry.p === true,
      // A record from before `s` matched across scales freely; keep that looseness for it.
      x: entry.x === true || typeof entry.s !== 'number',
    }))
  const years = Array.isArray(allowedYears) ? allowedYears.filter((year): year is number => typeof year === 'number') : []
  return { record: record as Record<string, unknown>, pool: figures, allowedYears: years, claims: readClaimWordPool((record as { claims?: unknown }).claims) }
}

/** The stored claim-word pool, read leniently (`carousel_copy` is edited from the browser); null when absent. */
function readClaimWordPool(raw: unknown): ClaimWordPool | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (!Array.isArray(record.words)) return null
  const strings = (value: unknown, max: number) => (Array.isArray(value) ? value : [])
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.slice(0, 120))
    .slice(0, max)
  return { words: strings(record.words, 100), names: strings(record.names, 5), everySentence: record.everySentence === true }
}

/**
 * ENG-976 — slides added to a deck in chat: the operator's words for them join the stored pool (their
 * own figures are theirs to state), and the check is re-run on the copy with the slides in. Returns
 * the record to store and every figure the pool still does not support. Null when the copy carries no
 * number check (made before it, or with nothing to check against): then, as for the piece itself,
 * nothing is checked.
 */
export function numberCheckWithOperatorWords(
  carouselCopy: CarouselCopy,
  operatorTexts: ReadonlyArray<string | null | undefined>,
  now: Date = new Date(),
): { record: NumberCheckRecord; invented: InventedFigure[] } | null {
  const stored = storedNumberCheck(carouselCopy)
  if (!stored) return null
  const pool = [...stored.pool, ...buildNumberPool({ sources: [], operatorTexts })]
  const claims = stored.claims
    ? { ...stored.claims, words: [...new Set([...stored.claims.words, ...buildClaimWordPool({ sources: [], operatorTexts }).words])].sort() }
    : null
  const invented = inventedFigures(carouselCopy, pool, stored.allowedYears, claims)
  const previous = stored.record as Partial<NumberCheckRecord>
  const status: NumberCheckStatus = invented.length > 0 ? 'held' : previous.status === 'repaired' ? 'repaired' : 'passed'
  return {
    invented,
    record: {
      version: 1,
      status,
      holdReason: status === 'held' ? INVENTED_NUMBERS_HOLD : null,
      checkedAt: now.toISOString(),
      initialInvented: Array.isArray(previous.initialInvented) ? previous.initialInvented : [],
      invented: surfaces(invented),
      rewritten: previous.rewritten ?? null,
      failureReason: status === 'held' ? previous.failureReason ?? null : null,
      pool,
      allowedYears: stored.allowedYears,
      ...(claims ? { claims } : {}),
    },
  }
}

function captionCheck(stored: ReturnType<typeof storedNumberCheck>): CaptionNumberCheck | null {
  const raw = stored?.record.caption_check
  if (!raw || typeof raw !== 'object') return null
  const { unapproved, reviewed_at } = raw as Partial<CaptionNumberCheck>
  if (!Array.isArray(unapproved)) return null
  return { ...(raw as CaptionNumberCheck), unapproved: unapproved.filter((figure): figure is string => typeof figure === 'string'), reviewed_at: typeof reviewed_at === 'string' ? reviewed_at : null }
}

function sameMoment(a: string | null | undefined, b: string | null | undefined): boolean {
  return a && b ? Date.parse(a) === Date.parse(b) : !a && !b
}

/**
 * ENG-2325 — the number check, re-run on a caption a person is saving over `copy`'s. No model call: the
 * pool is stored on the copy. Null when the copy carries no number check (then, as everywhere, nothing
 * is checked). A figure the old caption already carried is not new: whoever approved it saw it.
 */
export function recheckCaptionNumbers(copy: unknown, nextCaption: string, reviewedAt: string | null, now: Date = new Date()): CaptionNumberCheck | null {
  const stored = storedNumberCheck(copy)
  if (!stored) return null
  const found = (caption: unknown) => surfaces(inventedFigures({ caption }, stored.pool, stored.allowedYears, stored.claims))
  const invented = found(nextCaption)
  const before = found((copy as CarouselCopy).caption)
  const previous = captionCheck(stored)
  const stillUnapproved = previous && sameMoment(previous.reviewed_at, reviewedAt) ? previous.unapproved : []
  return {
    checkedAt: now.toISOString(),
    invented,
    unapproved: invented.filter((figure) => !before.includes(figure) || stillUnapproved.includes(figure)),
  }
}

/**
 * ENG-2325 — figures a caption edit added after the approval at `reviewedAt`, still on the CURRENT copy
 * and still not in its pool. That approval never saw them, so it does not answer for them.
 */
export function figuresAddedSinceApproval(carouselCopy: unknown, reviewedAt: string | null): InventedFigure[] {
  const check = captionCheck(storedNumberCheck(carouselCopy))
  if (!check || !sameMoment(check.reviewed_at, reviewedAt)) return []
  return (numberCheckHold(carouselCopy) ?? []).filter((figure) => figure.where === 'caption' && check.unapproved.includes(figure.surface))
}

/** The sentence a person reads for a held piece. */
export function inventedNumbersSentence(found: readonly InventedFigure[]): string {
  const named = surfaces(found).slice(0, 3).map((surface) => `"${surface}"`).join(', ')
  // ENG-980 — a claim word ("award-winning") is named as a claim, never as a figure.
  const figures = found.every((figure) => /\d/.test(figure.surface))
  return found.length === 1
    ? `A ${figures ? 'figure' : 'claim'} on it is not in its sources: ${named}.`
    : `Some ${figures ? 'figures' : 'figures or claims'} on it are not in its sources: ${named}${surfaces(found).length > 3 ? ' and more' : ''}.`
}

// ── the one rewrite ──────────────────────────────────────────────────────────────────────────────

const REWRITE_TIMEOUT_MS = 15_000
const MIN_REWRITE_MS = 5_000
/** Left for the lesson check that runs after this one on the same seam clock: its judge and rewrite. */
const RESERVE_FOR_LATER_CHECKS_MS = 25_000

const REWRITE_SYSTEM = `You remove figures and marketing claim words ("best", "award-winning", "twice", "#1") from a social media post that its sources and its author never gave.

For each listed figure or claim word, rewrite ONLY the field that contains it so it is gone:
- Say the same point in words without that number or claim, or cut the clause that carries it.
- Never compute a figure (no subtracting from 100, adding, averaging or converting), never round one differently, and never add any other number, name, date, place or claim.
- Keep every other figure, name and fact exactly as written.
- Keep each field complete prose that reads naturally. A field may get shorter, never longer.
- No hashtags, emojis or Sources list.

Return ONLY JSON: {"caption": "<the full new caption, only if you changed it>", "slides": [{"n": 1, "headline": "<full new headline>", "body": "<full new body>"}]}. Include only what you changed; {} when you cannot remove a figure that way.`

function renderForModel(copy: CarouselCopy): string {
  const slides = slidesOf(copy).map((slide, index) => {
    const content = contentOf(slide)
    const lines = [`SLIDE ${index + 1}`]
    for (const field of ['headline', 'body'] as const) {
      const value = str(content[field]).trim()
      if (value) lines.push(`${field[0].toUpperCase()}${field.slice(1)}: ${value}`)
    }
    return lines.join('\n')
  })
  return `CAPTION:\n${str(copy.caption) || '(none)'}\n\n${slides.join('\n\n')}`
}

async function askRewrite(copy: CarouselCopy, found: readonly InventedFigure[], timeout: number): Promise<Record<string, unknown> | null | 'failed'> {
  try {
    const list = found.map((figure, index) => `${index + 1}. ${JSON.stringify(figure.surface)} (${figure.where})`).join('\n')
    const completion = await callOpenRouterWithFinishReason(
      REWRITE_SYSTEM,
      `FIGURES AND CLAIMS NOT IN THE SOURCES:\n${list}\n\nTEXT:\n${renderForModel(copy)}`,
      {
        model: HAIKU_MODEL,
        temperature: 0,
        maxTokens: 4000,
        timeout,
        maxRetries: 1, // ONE attempt: `maxRetries` counts attempts
        responseFormat: { type: 'json_object' },
        tag: 'content.source-numbers-rewrite',
      },
    )
    if (completion.finishReason !== 'stop') return 'failed'
    return readModelJsonObject(completion.content)
  } catch (err) {
    console.error('[source-numbers] rewrite failed:', err instanceof Error ? err.message : err)
    return 'failed'
  }
}

export interface EnforceSourceNumbersParams {
  carouselCopy: CarouselCopy
  pool: NumberPoolInput
  /** The carousel seam's clock, shared with the lesson check that runs after this. */
  deadlineAt?: number
  now?: () => number
  /** The model call, injectable for tests. */
  rewrite?: typeof askRewrite
}

/**
 * Check the finished copy; on an unsupported figure, ONE targeted rewrite; still there → held.
 * Returns null when there is nothing to check against (no source text and no operator words).
 * Never throws: a rewrite that fails or cannot run leaves the writer's copy and holds it.
 */
export async function enforceSourceNumbers(
  params: EnforceSourceNumbersParams,
): Promise<{ carouselCopy: CarouselCopy; record: NumberCheckRecord } | null> {
  if (!poolHasText(params.pool)) return null
  const now = params.now ?? Date.now
  const pool = buildNumberPool(params.pool)
  const claims = buildClaimWordPool(params.pool)
  const allowedYears = allowedYearsAt(new Date(now()))
  const original = params.carouselCopy
  const initial = inventedFigures(original, pool, allowedYears, claims)
  const finish = (
    copy: CarouselCopy,
    remaining: InventedFigure[],
    extra: { rewritten?: NumberCheckRecord['rewritten']; failureReason?: string | null } = {},
  ) => {
    const status: NumberCheckStatus = remaining.length > 0 ? 'held' : initial.length > 0 ? 'repaired' : 'passed'
    const record: NumberCheckRecord = {
      version: 1,
      status,
      holdReason: status === 'held' ? INVENTED_NUMBERS_HOLD : null,
      checkedAt: new Date(now()).toISOString(),
      initialInvented: surfaces(initial),
      invented: surfaces(remaining),
      rewritten: extra.rewritten ?? null,
      failureReason: extra.failureReason ?? null,
      pool,
      allowedYears,
      claims,
    }
    return { carouselCopy: { ...copy, number_check: record }, record }
  }
  if (initial.length === 0) return finish(original, [])
  // ENG-975 — the operator asked for their copy exactly as written: a figure is recorded and held for
  // their reviewer, never rewritten (their own figures are in the pool, so theirs pass).
  if (isExactCopyDeck(original)) return finish(original, initial, { failureReason: 'exact_copy' })

  // The rewrite reaches the caption and a slide's headline and body only (`applyLessonRewrite`); a
  // Graphic's painted words not at all. With a figure anywhere else the piece is held whatever the
  // rewrite does, so no call is paid for.
  const isGraphic = Boolean(original.picture_brief && typeof original.picture_brief === 'object')
  const unreachable = initial.some((figure) => figure.field !== 'caption'
    && (isGraphic || (figure.field !== 'headline' && figure.field !== 'body')))
  if (unreachable) return finish(original, initial, { failureReason: 'rewrite_unreachable' })

  const left = (params.deadlineAt ?? Number.POSITIVE_INFINITY) - now() - 1_000 - RESERVE_FOR_LATER_CHECKS_MS
  const timeout = Math.min(REWRITE_TIMEOUT_MS, left)
  if (timeout < MIN_REWRITE_MS) return finish(original, initial, { failureReason: 'rewrite_no_time' })

  const reply = await (params.rewrite ?? askRewrite)(original, initial, timeout)
  if (reply === 'failed') return finish(original, initial, { failureReason: 'rewrite_failed' })
  const applied = reply ? applyLessonRewrite(original, reply, { allowSlides: !isGraphic }) : null
  if (!applied || (!applied.caption && applied.slides.length === 0)) {
    return finish(original, initial, { failureReason: 'rewrite_refused' })
  }
  // The rewrite may only take away: a number or a name the copy never had refuses it whole.
  const added = rewriteInventions(original, applied.copy)
  if (added.length > 0) {
    console.warn('[source-numbers] rewrite refused: it added words the copy never had', { added: added.slice(0, 10) })
    return finish(original, initial, { failureReason: 'rewrite_refused' })
  }
  const remaining = inventedFigures(applied.copy, pool, allowedYears, claims)
  return finish(applied.copy, remaining, {
    rewritten: { caption: applied.caption, slides: applied.slides },
    failureReason: remaining.length > 0 ? 'rewrite_incomplete' : null,
  })
}

/**
 * The texts of the operator's own words a run carries, for {@link NumberPoolInput.operatorTexts}.
 * Not the morning plan's `plannedHeadline`: the morning agent wrote it (model output), and its
 * figures reach the pool through the sources it came from.
 */
export function operatorNumberTexts(input: {
  brief?: string
  context?: string
  operatorCopy?: string
  supportingResearch?: string
}): string[] {
  return [input.brief, input.context, input.operatorCopy, input.supportingResearch]
    .filter((text): text is string => typeof text === 'string' && text.trim().length > 0)
}
