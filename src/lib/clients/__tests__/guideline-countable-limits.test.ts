/**
 * §15 U9 (R4, R5) — reading a client's own countable limits out of their §15.
 *
 * The fixtures are REAL, copied from production on 2026-08-17. A parser tested only against text
 * written to suit it is a parser tested against nothing: Daman states its article band in
 * `recurring_operational_rules` and its sentence cap in `things_we_always_do`, in phrasings nobody
 * would invent ("Minimum article length is 600 words."), and both are exactly the limits R19 says
 * must be corrected.
 */
import { describe, expect, it } from 'vitest'

import {
  countableLimitsFromGuideline,
  guidelineLimitDisagreements,
} from '@/lib/clients/guideline-countable-limits'

/** Daman Markets' live §15, rendered. Verbatim from the approved guideline version. */
const DAMAN = [
  '## §15 Standing editorial guidance — memory bootstrap',
  '',
  '- **Things we always do:** Every factual claim must be followed by a superscript citation marker (⁽¹⁾, ⁽²⁾).',
  '',
  'Every article opens with a 3-bullet-point summary listing key bullet points in short sentences. Each bullet point should not exceed 28 words.',
  '',
  'Use sentences of varying length to keep content engaging, but do not exceed 20 words per sentence.',
  '- **Things we never do:** Any bullet point in the Article Intro should not exceed 28 words.',
  '',
  'Any paragraph across the article should not exceed 48 words.',
  '',
  'Do not use sentences over 20 words.',
  '',
  'Do not list global events without mentioning their significance or impact to the UAE market.',
  '- **Recurring operational rules:** Do not use overly technical language or jargon.',
  'Keep the content style engaging, and "storytelling" rather than dry and technical.',
  'Minimum article length is 600 words. Maximum article length is 800 words.',
  '- **Red lines (will not cross even for traffic):** Never make price predictions or directional calls.',
].join('\n')

describe('countableLimitsFromGuideline — Daman Markets, the measured instance', () => {
  const limits = countableLimitsFromGuideline(DAMAN)

  it('reads the 600-800 article band, which lives in recurring_operational_rules', () => {
    // The band R19 exists to enforce is in one of the two fields the JUDGE never reads. Scoping
    // this reader to the strict categories would find nothing, and Daman's articles would keep
    // shipping at ~1,570 words against a stated cap of 800.
    expect(limits.articleMinWords?.value).toBe(600)
    expect(limits.articleMaxWords?.value).toBe(800)
    expect(limits.articleMaxWords?.line).toContain('Maximum article length')
  })

  it('reads the 20-word sentence cap', () => {
    expect(limits.maxSentenceWords?.value).toBe(20)
  })

  it('reads the 48-word paragraph cap', () => {
    expect(limits.maxParagraphWords?.value).toBe(48)
  })

  it('reads the 28-word summary-bullet cap, and does NOT read it as a sentence cap', () => {
    // "Any bullet point in the Article Intro should not exceed 28 words" names bullet AND article.
    // The narrowest subject wins, or 28 becomes an article cap and every Daman piece is refused.
    expect(limits.openingSummaryMaxWordsPerBullet?.value).toBe(28)
    expect(limits.maxSentenceWords?.value).not.toBe(28)
    expect(limits.articleMaxWords?.value).not.toBe(28)
  })

  it('reads no limit out of the prose lines', () => {
    expect(limits.maxParagraphSentences).toBeNull()
  })
})

describe('countableLimitsFromGuideline — it never guesses', () => {
  const from = (value: string) => countableLimitsFromGuideline(`- **Recurring operational rules:** ${value}`)

  it('pre-fills both bounds from "Articles run 600-800 words"', () => {
    const limits = from('Articles run 600-800 words.')
    expect(limits.articleMinWords?.value).toBe(600)
    expect(limits.articleMaxWords?.value).toBe(800)
  })

  it('pre-fills neither bound from "keep it short"', () => {
    const limits = from('Keep it short and readable.')
    expect(limits.articleMinWords).toBeNull()
    expect(limits.articleMaxWords).toBeNull()
  })

  it('does NOT read "Headlines are 3-8 words" as an article band', () => {
    // The exact false positive that once became an 8-word sentence cap. 3 and 8 are outside the
    // article plausibility band, so the range is left alone rather than clamped into one.
    const limits = from('Headlines are 3-8 words.')
    expect(limits.articleMinWords).toBeNull()
    expect(limits.articleMaxWords).toBeNull()
    expect(limits.maxSentenceWords).toBeNull()
  })

  it('does NOT read a number with no direction as a limit', () => {
    expect(from('Articles usually come in around 700 words.').articleMaxWords).toBeNull()
  })

  it('does NOT read a number with no subject as a limit', () => {
    expect(from('Never cite more than one anonymous source.').articleMaxWords).toBeNull()
    expect(from('Do not exceed 20.').maxSentenceWords).toBeNull()
  })

  it('reads a floor and a cap as different things', () => {
    expect(from('Minimum article length is 600 words.').articleMinWords?.value).toBe(600)
    expect(from('Minimum article length is 600 words.').articleMaxWords).toBeNull()
    expect(from('Articles must not exceed 800 words.').articleMaxWords?.value).toBe(800)
    expect(from('Articles must not exceed 800 words.').articleMinWords).toBeNull()
  })

  it('reads a paragraph SENTENCE cap distinctly from a paragraph WORD cap', () => {
    expect(from('No paragraph exceeds 3 sentences.').maxParagraphSentences?.value).toBe(3)
    expect(from('No paragraph exceeds 3 sentences.').maxParagraphWords).toBeNull()
  })

  it('keeps the FIRST statement when a client restates the same limit', () => {
    // Daman states the 20-word sentence cap in two §15 fields. Last-write-wins on a disagreement
    // would silently pick one; keeping the first and showing it to the operator does not.
    const limits = countableLimitsFromGuideline([
      '- **Things we always do:** Do not exceed 20 words per sentence.',
      '- **Things we never do:** Do not use sentences over 25 words.',
    ].join('\n'))
    expect(limits.maxSentenceWords?.value).toBe(20)
  })

  it('reads nothing at all from an absent or §15-less document', () => {
    expect(countableLimitsFromGuideline(null).articleMaxWords).toBeNull()
    expect(countableLimitsFromGuideline('## §9 Sourcing\n\n- **Minimum sources:** 2').articleMaxWords).toBeNull()
  })
})

describe('guidelineLimitDisagreements — surfaces, never resolves (R5)', () => {
  const limits = countableLimitsFromGuideline(DAMAN)

  it("reports Daman's two live mismatches, quoting the client's own line", () => {
    const found = guidelineLimitDisagreements(limits, {
      maxSentenceWords: 25,
      articleMaxWords: 1570,
      maxParagraphWords: 48,
    })
    expect(found.map((d) => d.field).sort()).toEqual(['articleMaxWords', 'maxSentenceWords'])
    const sentence = found.find((d) => d.field === 'maxSentenceWords')!
    expect(sentence.stated).toBe(20)
    expect(sentence.confirmed).toBe(25)
    expect(sentence.line).toContain('20 words')
  })

  it('reports nothing when the confirmed value agrees', () => {
    expect(guidelineLimitDisagreements(limits, { maxSentenceWords: 20 })).toEqual([])
  })

  it('reports nothing for a field nobody has confirmed — there is nothing to disagree with', () => {
    expect(guidelineLimitDisagreements(limits, { maxSentenceWords: null })).toEqual([])
    expect(guidelineLimitDisagreements(limits, {})).toEqual([])
  })

  it('reports nothing for a field the §15 does not state', () => {
    expect(guidelineLimitDisagreements(countableLimitsFromGuideline(''), { maxSentenceWords: 25 })).toEqual([])
  })
})
