/**
 * §15 U9 (R4, R5, F3) — the countable limits a client stated in their own §15, read so an operator
 * can confirm them instead of discovering the mismatch a month later.
 *
 * ─── THE PROBLEM THIS EXISTS FOR ───
 *
 * Daman Markets' §15 says sentences stay under 20 words. Their confirmed constraint says 25, and
 * `enforceConstraints` rewrites their prose to satisfy 25 — so the platform actively produces
 * sentences the client's own guidance forbids. Their §15 also caps articles at 800 words; their
 * stored target is 1,570, and until U9 nothing counted the finished piece at all. Both numbers sat
 * live and unnoticed, which is why a warning nobody reads is not the fix: the number has to reach
 * the confirmation an operator actually looks at.
 *
 * ─── WHY THIS READS ALL FOUR §15 FIELDS, WHERE THE JUDGE READS TWO ───
 *
 * R3/KTD14 hold the judge to `red_lines` and `things_we_never_do`, because the other two mix
 * judgement calls with structural guidance and a judge would generate false failures on them. That
 * argument is about EVALUATING prose. This module evaluates nothing: it reads a NUMBER and shows
 * it to a human, who confirms it or does not (F3). R4 says "the countable limits stated in that
 * client's §15 text" — §15, not a subset of it.
 *
 * And the distinction is not academic. MEASURED on production, 2026-08-17: Daman's "Minimum
 * article length is 600 words. Maximum article length is 800 words." lives in
 * `recurring_operational_rules`, and their "do not exceed 20 words per sentence" is in
 * `things_we_always_do`. Scoping this reader to the two strict categories would find neither — and
 * the one client-visible outcome this whole work promises (R19: Daman's articles land inside
 * 600-800 words) would be unreachable.
 *
 * ─── IT NEVER GUESSES ───
 *
 * Every limit needs an explicit SUBJECT (article / sentence / paragraph / bullet), a DIRECTION
 * (a floor or a cap), a NUMBER and a UNIT. A line too vague to carry all four pre-fills nothing —
 * "keep it short" is not a limit, and inventing one would put a number in front of the writer that
 * neither the client nor the operator chose. That is the same rule `deriveConstraintsFromLens`
 * follows and for the same reason: a missed limit costs a pre-fill, a wrong one costs a client's
 * prose.
 */

import {
  PLAUSIBLE_ARTICLE_WORDS,
  PLAUSIBLE_OPENING_SUMMARY_WORDS,
  PLAUSIBLE_PARAGRAPH_SENTENCES,
  PLAUSIBLE_PARAGRAPH_WORDS,
  PLAUSIBLE_SENTENCE_WORDS,
} from '@/lib/lens/writer-constraints'

/** A limit read out of the client's own text, with the sentence it came from. */
export interface GuidelineLimit {
  value: number
  /** The client's own words, so the card can quote them rather than assert a number. */
  line: string
}

export interface GuidelineCountableLimits {
  articleMinWords: GuidelineLimit | null
  articleMaxWords: GuidelineLimit | null
  maxSentenceWords: GuidelineLimit | null
  maxParagraphWords: GuidelineLimit | null
  maxParagraphSentences: GuidelineLimit | null
  openingSummaryMaxWordsPerBullet: GuidelineLimit | null
}

export const EMPTY_GUIDELINE_LIMITS: GuidelineCountableLimits = {
  articleMinWords: null,
  articleMaxWords: null,
  maxSentenceWords: null,
  maxParagraphWords: null,
  maxParagraphSentences: null,
  openingSummaryMaxWordsPerBullet: null,
}

/** The rendered `- **Label:**` bullets this reader takes numbers from — all four §15 fields. */
const SECTION_15_LABELS = [
  /^-\s+\*\*Things we always do[^:]*:\*\*\s*/i,
  /^-\s+\*\*Things we never do[^:]*:\*\*\s*/i,
  /^-\s+\*\*Recurring operational rules[^:]*:\*\*\s*/i,
  /^-\s+\*\*Red lines[^:]*:\*\*\s*/i,
]

/** Every §15 field's value, concatenated. Continuation lines belong to the bullet above them. */
function section15Text(rendered: string): string {
  const lines = rendered.split('\n')
  const out: string[] = []
  let collecting = false
  for (const line of lines) {
    const label = SECTION_15_LABELS.find((re) => re.test(line))
    if (label) {
      collecting = true
      out.push(line.replace(label, ''))
      continue
    }
    if (!collecting) continue
    // A new bullet we do not recognise, or a heading, ends the §15 field we were inside.
    if (/^\s*-\s+\*\*/.test(line) || /^\s*#{1,6}\s/.test(line)) {
      collecting = false
      continue
    }
    out.push(line)
  }
  return out.join('\n')
}

/**
 * Sentences, roughly. A client writes several limits in one paragraph ("Minimum article length is
 * 600 words. Maximum article length is 800 words.") and each has to be read on its own, or the
 * second one's subject would be matched against the first one's number.
 */
function statements(text: string): string[] {
  return text
    .split(/\n|(?<=[.;!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

type Subject = 'article' | 'sentence' | 'paragraph' | 'bullet'

/**
 * The number and the noun attached to it — the UNIT, which is never the subject.
 *
 * "No paragraph exceeds 3 sentences" is a limit ON PARAGRAPHS, measured IN sentences. Reading the
 * subject off the whole statement makes it a sentence limit of 3 words, which is unsatisfiable and
 * would refuse every article this client ever writes. So the measured quantity is removed before
 * the subject is looked for.
 */
const MEASURED_QUANTITY =
  /(?<!\d)\d{1,5}(?:\s*(?:-|–|—|to)\s*\d{1,5})?\s*[- ]?(?:words?|sentences?|characters?|chars?|lines?)\b/gi

/**
 * WHICH thing the limit is about. Order matters: the NARROWEST subject named in the statement wins,
 * because "Any bullet point in the Article Intro should not exceed 28 words" names both and is
 * about the bullet. A statement naming none is not a limit this reader will guess at.
 */
function subjectOf(statement: string): Subject | null {
  const s = statement.replace(MEASURED_QUANTITY, ' ').toLowerCase()
  if (/\bbullet|summary point|key point\b/.test(s)) return 'bullet'
  if (/\bsentence/.test(s)) return 'sentence'
  if (/\bparagraph/.test(s)) return 'paragraph'
  if (/\barticle|\bpiece\b|\bstory\b|\bpost\b|\bword count\b/.test(s)) return 'article'
  return null
}

const CAP_CUE =
  /\b(?:under|over|below|above|beyond|exceed(?:s|ing)?|longer than|more than|no more than|at most|up to|maximum(?: of)?|max|cap(?:ped)? at|limit(?:ed)? to|within|not exceed|shorter than|less than|fewer than)\b/i
const FLOOR_CUE = /\b(?:at least|no fewer than|no less than|minimum(?: of)?|min\b|longer than|more than)\b/i
/** Cues that ONLY ever mean a floor. `more than` is ambiguous, so it is not here. */
const FLOOR_ONLY_CUE = /\b(?:at least|no fewer than|no less than|minimum(?: of)?|min)\b/i

const WORD_UNIT = /\bwords?\b/i
const SENTENCE_UNIT = /\bsentences?\b/i

const PLAUSIBILITY: Record<string, { min: number; max: number }> = {
  articleWords: PLAUSIBLE_ARTICLE_WORDS,
  sentenceWords: PLAUSIBLE_SENTENCE_WORDS,
  paragraphWords: PLAUSIBLE_PARAGRAPH_WORDS,
  paragraphSentences: PLAUSIBLE_PARAGRAPH_SENTENCES,
  bulletWords: PLAUSIBLE_OPENING_SUMMARY_WORDS,
}

function inBand(value: number, key: keyof typeof PLAUSIBILITY): boolean {
  const band = PLAUSIBILITY[key]!
  return Number.isInteger(value) && value >= band.min && value <= band.max
}

function set(
  limits: GuidelineCountableLimits,
  field: keyof GuidelineCountableLimits,
  value: number,
  line: string,
): void {
  // FIRST statement wins. A client who restates the same cap in two fields (Daman states the
  // 20-word sentence rule in both `things_we_always_do` and `things_we_never_do`) must not have
  // the later copy silently override the earlier — and if the two DISAGREE, an arbitrary
  // last-write-wins is worse than showing the operator the first one and letting them look.
  if (limits[field] === null) limits[field] = { value, line }
}

/**
 * Read every countable limit a client stated in their §15.
 *
 * Never throws; a document it cannot read yields {@link EMPTY_GUIDELINE_LIMITS}, which pre-fills
 * nothing and leaves the operator exactly where they were.
 */
export function countableLimitsFromGuideline(
  renderedGuideline: string | null | undefined,
): GuidelineCountableLimits {
  const limits: GuidelineCountableLimits = { ...EMPTY_GUIDELINE_LIMITS }
  if (!renderedGuideline) return limits

  for (const statement of statements(section15Text(renderedGuideline))) {
    const subject = subjectOf(statement)

    // ── A stated RANGE ("Articles run 600-800 words") is a floor and a cap at once. ──
    const range = /(\d{1,5})\s*(?:-|–|—|to)\s*(\d{1,5})\s*[- ]?(words?|sentences?)\b/i.exec(statement)
    if (range) {
      const low = Number(range[1])
      const high = Number(range[2])
      const isWords = /word/i.test(range[3]!)
      // A range with no narrower subject named, in WORDS, whose bounds are both article-plausible,
      // is an article band. "Headlines are 3-8 words" fails the band and is left alone — that exact
      // false positive once became an 8-word sentence cap.
      if (isWords && (subject === 'article' || subject === null)
        && inBand(low, 'articleWords') && inBand(high, 'articleWords') && low <= high) {
        set(limits, 'articleMinWords', low, statement)
        set(limits, 'articleMaxWords', high, statement)
        continue
      }
      if (subject === 'sentence' && isWords && inBand(high, 'sentenceWords')) {
        set(limits, 'maxSentenceWords', high, statement)
        continue
      }
      if (subject === 'paragraph') {
        if (isWords && inBand(high, 'paragraphWords')) set(limits, 'maxParagraphWords', high, statement)
        else if (!isWords && inBand(high, 'paragraphSentences')) set(limits, 'maxParagraphSentences', high, statement)
        continue
      }
      if (subject === 'bullet' && isWords && inBand(high, 'bulletWords')) {
        set(limits, 'openingSummaryMaxWordsPerBullet', high, statement)
        continue
      }
      continue
    }

    if (subject === null) continue

    const number = /(?<!\d)(\d{1,5})(?!\d)/.exec(statement)
    if (!number) continue
    const value = Number(number[1])
    const isWords = WORD_UNIT.test(statement)
    const isSentences = SENTENCE_UNIT.test(statement) && !isWords

    const floorOnly = FLOOR_ONLY_CUE.test(statement)
    const isCap = !floorOnly && CAP_CUE.test(statement)
    // A "minimum/maximum … is N" phrasing carries its direction in the noun, not a comparative.
    const isFloor = floorOnly || FLOOR_CUE.test(statement)
    if (!isCap && !isFloor) continue

    if (subject === 'article' && isWords) {
      if (!inBand(value, 'articleWords')) continue
      if (floorOnly) set(limits, 'articleMinWords', value, statement)
      else if (isCap) set(limits, 'articleMaxWords', value, statement)
      continue
    }
    if (subject === 'sentence' && isWords && isCap && inBand(value, 'sentenceWords')) {
      set(limits, 'maxSentenceWords', value, statement)
      continue
    }
    if (subject === 'paragraph' && isCap) {
      if (isWords && inBand(value, 'paragraphWords')) set(limits, 'maxParagraphWords', value, statement)
      else if (isSentences && inBand(value, 'paragraphSentences')) set(limits, 'maxParagraphSentences', value, statement)
      continue
    }
    if (subject === 'bullet' && isWords && isCap && inBand(value, 'bulletWords')) {
      set(limits, 'openingSummaryMaxWordsPerBullet', value, statement)
    }
  }

  return limits
}

/** One field where the confirmed number and the client's own text do not agree (R5). */
export interface GuidelineLimitDisagreement {
  field: keyof GuidelineCountableLimits
  /** A short operator-facing name for the field. */
  label: string
  /** What the client's §15 says. */
  stated: number
  /** What is currently confirmed. */
  confirmed: number
  /** The client's own sentence, so the operator decides while looking at what they wrote. */
  line: string
}

const DISAGREEMENT_LABELS: Record<keyof GuidelineCountableLimits, string> = {
  articleMinWords: 'Article minimum words',
  articleMaxWords: 'Article maximum words',
  maxSentenceWords: 'Max words per sentence',
  maxParagraphWords: 'Max words per paragraph',
  maxParagraphSentences: 'Max sentences per paragraph',
  openingSummaryMaxWordsPerBullet: 'Max words per summary bullet',
}

/**
 * Which confirmed numbers disagree with the client's own §15 (R5, F3).
 *
 * SURFACES the disagreement; resolves nothing. Neither side is overwritten — the operator confirms
 * one value while looking at what the client wrote, and that is the whole of the decision. An
 * unconfirmed field (null) is not a disagreement: there is nothing to disagree with.
 */
export function guidelineLimitDisagreements(
  stated: GuidelineCountableLimits,
  confirmed: Partial<Record<keyof GuidelineCountableLimits, number | null | undefined>>,
): GuidelineLimitDisagreement[] {
  const out: GuidelineLimitDisagreement[] = []
  for (const field of Object.keys(DISAGREEMENT_LABELS) as Array<keyof GuidelineCountableLimits>) {
    const statedLimit = stated[field]
    const confirmedValue = confirmed[field]
    if (!statedLimit) continue
    if (typeof confirmedValue !== 'number') continue
    if (confirmedValue === statedLimit.value) continue
    out.push({
      field,
      label: DISAGREEMENT_LABELS[field],
      stated: statedLimit.value,
      confirmed: confirmedValue,
      line: statedLimit.line,
    })
  }
  return out
}
