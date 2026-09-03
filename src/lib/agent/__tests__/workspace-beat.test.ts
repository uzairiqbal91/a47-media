/**
 * ENG-482 follow-up — reading the beat out of a House Lens payload.
 *
 * ⚠ THE SHAPE IS NOT WHAT THE SEED SUGGESTS. Measured across staging 2026-09-03:
 *
 *   Preview Smoke Test   topics = ["technology","business"]   (26 chars, ARRAY)
 *   Torchlight 10        topics = 1996 chars of markdown      audience = 2172
 *   AK47-powerhouse      topics = 2518                        audience = 2305
 *   happy bear           topics = 1026                        audience = 969
 *
 * The tidy array exists on exactly ONE workspace — the synthetic preview seed. Every real masthead
 * stores a headed markdown analysis. The first cut of this module was built and verified against the
 * seed alone, and on real data produced a fragment cut mid-word at "…regulatory gaps or inaction:
 * draft rev" with the audience truncated away entirely. These tests pin the real shapes.
 */
import { describe, expect, it } from 'vitest'

import { BEAT_MAX_CHARS, beatFromLensPayload } from '../workspace-beat'

/** Abridged from Torchlight 10's actual lens payload. */
const REAL_MARKDOWN = `### Observed patterns
- Dominant focus on infrastructure/logistics gaps in emerging digital economies: cold chain [sample 1], power grid [sample 2], digital finance [sample 3]
- **Recurring frame** of announced capability versus operational reality

### Avoid
- Technology innovation or product launch coverage: no discussion of features, apps, or user interfaces
- Macroeconomic context or policy recommendations`

describe('beatFromLensPayload', () => {
  it('reads the array shape the synthetic seed stores', () => {
    expect(beatFromLensPayload({ topics_covered: ['technology', 'business'] }))
      .toBe('technology, business')
  })

  it('reads the plain string shape an interview answer stores', () => {
    expect(beatFromLensPayload({ topics_covered: 'UAE banking and fintech regulation' }))
      .toBe('UAE banking and fintech regulation')
  })

  it('condenses the markdown analysis a real masthead stores', () => {
    const beat = beatFromLensPayload({ topics_covered: REAL_MARKDOWN })!

    expect(beat).toContain('infrastructure/logistics gaps in emerging digital economies')
    // Markdown furniture and provenance markers are not part of a search subject.
    expect(beat).not.toContain('###')
    expect(beat).not.toContain('[sample')
    expect(beat).not.toContain('**')
    // Stripping "[sample 1]" must not leave "cold chain , power grid".
    expect(beat).not.toMatch(/\s+,/)
  })

  /**
   * THE DANGEROUS ONE. A lens's later sections say what the masthead REFUSES to run. Letting that
   * text into the beat would steer a scan toward precisely the coverage the client rejects.
   */
  it('stops at the "Avoid" section rather than searching for what the client refuses to cover', () => {
    const beat = beatFromLensPayload({ topics_covered: REAL_MARKDOWN })!

    expect(beat).not.toMatch(/avoid/i)
    expect(beat).not.toContain('product launch')
    expect(beat).not.toContain('user interfaces')
  })

  it('never cuts mid-word', () => {
    const long = `- ${'infrastructure gaps in emerging digital economies '.repeat(40)}`
    const beat = beatFromLensPayload({ topics_covered: long })!

    expect(beat.length).toBeLessThanOrEqual(BEAT_MAX_CHARS)
    expect(beat.endsWith('…')).toBe(true)
    // The character before the ellipsis ends a whole word, not a severed one.
    expect(beat.replace(/…$/, '')).toMatch(/[a-z]$/i)
  })

  /**
   * `target_audience` does NOT reliably hold a noun phrase — on real workspaces it holds reading
   * level guidance — so the join is labelled rather than grammatical.
   */
  it('labels the audience instead of assuming it reads as "for <someone>"', () => {
    const beat = beatFromLensPayload({
      topics_covered: ['technology', 'business'],
      target_audience: 'Assumes reader familiarity with infrastructure concepts',
    })!

    expect(beat).toBe(
      'technology, business · Readers: Assumes reader familiarity with infrastructure concepts',
    )
    expect(beat).not.toContain('— for Assumes')
  })

  it('keeps both halves within budget instead of letting topics eat the whole cap', () => {
    const beat = beatFromLensPayload({
      topics_covered: 'a'.repeat(2_000),
      target_audience: 'b'.repeat(2_000),
    })!

    expect(beat.length).toBeLessThanOrEqual(BEAT_MAX_CHARS)
    // The audience survived — the bug was that it never did.
    expect(beat).toContain('Readers:')
    expect(beat).toContain('b')
  })

  /**
   * ⚠ THE PRODUCTION SHAPE. `card_summary` is a plain string on staging and an OBJECT on production
   * — a third distinct shape after the topics array and the markdown prose. Verified against
   * Daman Markets (prod), A47 News (prod), berita ks and A47 News AI Socials, all four of which
   * carry the object.
   */
  describe('card_summary as an object (production)', () => {
    const DAMAN = {
      card_summary: {
        tone: 'Accessible',
        topics: ['Geopolitical Risk', 'Oil Markets', 'Inflation Transmission', 'GCC Macro Policy'],
        summary: 'An economist walking through a model, in simple language.',
        audience: 'UAE and GCC-based traders, brokers, and economic advisors',
      },
    }

    it('uses the structured topic list as the beat', () => {
      expect(beatFromLensPayload(DAMAN)).toBe(
        'Geopolitical Risk, Oil Markets, Inflation Transmission, GCC Macro Policy'
        + ' · Readers: UAE and GCC-based traders, brokers, and economic advisors',
      )
    })

    /**
     * The reason to prefer it over the prose, beyond tidiness: `topics_covered` states a masthead's
     * REFUSALS in running text with no heading to stop at — berita ks says "Three topic categories
     * are explicitly avoided: religion, racial issues, and royalty-related matters". A structured
     * topic list cannot carry that hazard, so a scan can never be steered by it.
     */
    it('cannot pick up refusals stated in the prose', () => {
      const beat = beatFromLensPayload({
        card_summary: {
          topics: ['Malaysian Government', 'Political Parties'],
          audience: 'General Malaysian public',
        },
        topics_covered:
          'Covers government operations. Three topic categories are explicitly avoided: religion,'
          + ' racial issues, and royalty-related matters.',
      })!

      expect(beat).toContain('Malaysian Government')
      expect(beat).not.toMatch(/avoided|religion|royalty/i)
    })

    it('falls back to the card summary when the card carries no topics', () => {
      expect(beatFromLensPayload({
        card_summary: { summary: 'A daily brief on Gulf banking.', audience: 'Bankers' },
      })).toBe('A daily brief on Gulf banking. · Readers: Bankers')
    })

    it('ignores an empty or useless card and uses the prose instead', () => {
      expect(beatFromLensPayload({
        card_summary: { tone: 'Neutral' },
        topics_covered: ['technology', 'business'],
      })).toBe('technology, business')
    })

    it('is not confused by card_summary arriving as an array', () => {
      expect(beatFromLensPayload({
        card_summary: ['nonsense'],
        topics_covered: ['technology', 'business'],
      })).toBe('technology, business')
    })
  })

  it('prefers an authored card_summary when the lens has one', () => {
    const beat = beatFromLensPayload({
      card_summary: 'A daily brief on Gulf banking regulation.',
      topics_covered: REAL_MARKDOWN,
    })!

    expect(beat).toContain('A daily brief on Gulf banking regulation.')
    expect(beat).not.toContain('infrastructure/logistics')
  })

  it('ignores a card_summary too long to be a summary', () => {
    const beat = beatFromLensPayload({
      card_summary: 'x'.repeat(1_000),
      topics_covered: ['technology', 'business'],
    })!

    expect(beat).toBe('technology, business')
  })

  /**
   * An audience is not a beat. A workspace that said who it writes for but never what it covers has
   * not declared a beat, and steering from the audience alone reproduces the vagueness this removes.
   */
  it('returns null when the workspace never said what it covers', () => {
    expect(beatFromLensPayload({ target_audience: 'Engineers' })).toBeNull()
    expect(beatFromLensPayload({ topics_covered: [] })).toBeNull()
    expect(beatFromLensPayload({ topics_covered: '   ' })).toBeNull()
    expect(beatFromLensPayload({ topics_covered: '### Avoid\n- everything' })).toBeNull()
    expect(beatFromLensPayload({})).toBeNull()
    expect(beatFromLensPayload(null)).toBeNull()
    expect(beatFromLensPayload(undefined)).toBeNull()
  })

  it('ignores non-string members rather than rendering them', () => {
    expect(beatFromLensPayload({ topics_covered: ['tech', 42, null, 'business'] }))
      .toBe('tech, business')
  })
})
