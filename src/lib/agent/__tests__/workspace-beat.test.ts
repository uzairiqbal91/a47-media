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

import { BEAT_MAX_CHARS, beatFromLensPayload, mergeTypedBeats } from '../workspace-beat'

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

/**
 * ENG-595 — the typed beat and the lens beat are merged, not chosen between.
 *
 * The bug: `client_workspaces.primary_beats` — what a client types in step 1 — was read by the lens,
 * guideline and interview generators and by NOTHING that searches. Measured on production
 * 2026-09-10, Shahroz Personal Branding had typed `["consulting"]` while the trending scan searched
 * "Sales Execution · AI Workflows · Cross-Functional Operations · Management Principles". The client
 * named their beat and was silently ignored.
 *
 * MERGE rather than precedence is Andre's call against that same table: "consulting" alone is a
 * thinner search than the four inferred topics, so letting the chips win would have shipped a
 * REGRESSION wearing the shape of a fix.
 */
describe('mergeTypedBeats (ENG-595)', () => {
  const SHAHROZ_LENS = 'Sales Execution; AI Workflows; Cross-Functional Operations; Management Principles'

  it('leaves the lens beat byte-identical when the client typed nothing', () => {
    // THE SAFETY PROPERTY. Two routines are live; a workspace with no chips must search exactly what
    // it searched before this unit existed, or the unit is a silent change to a paying client.
    expect(mergeTypedBeats([], SHAHROZ_LENS)).toBe(SHAHROZ_LENS)
    expect(mergeTypedBeats(null, SHAHROZ_LENS)).toBe(SHAHROZ_LENS)
    expect(mergeTypedBeats(undefined, SHAHROZ_LENS)).toBe(SHAHROZ_LENS)
  })

  it('keeps BOTH, with the client’s own words leading', () => {
    expect(mergeTypedBeats(['consulting'], SHAHROZ_LENS))
      .toBe(`consulting; ${SHAHROZ_LENS}`)
  })

  it('is the whole beat when the workspace has no lens at all', () => {
    // A47 News (prod) reads `null` from the lens today. Chips alone must still produce a beat,
    // otherwise a client can type their beat and still be searched as generic world news.
    expect(mergeTypedBeats(['UAE tourism', 'aviation'], null)).toBe('UAE tourism; aviation')
  })

  it('returns null when neither source says anything', () => {
    expect(mergeTypedBeats([], null)).toBeNull()
    expect(mergeTypedBeats(['   '], null)).toBeNull()
  })

  it('joins the TOPICS half, never the audience half', () => {
    // "· Readers:" describes who reads the publication. A topic pasted after it reads as a person.
    const withAudience = `${SHAHROZ_LENS} · Readers: founders and operators`
    expect(mergeTypedBeats(['consulting'], withAudience))
      .toBe(`consulting; ${SHAHROZ_LENS} · Readers: founders and operators`)
  })

  it('drops a chip the lens already says, rather than printing it twice', () => {
    expect(mergeTypedBeats(['AI Workflows'], SHAHROZ_LENS)).toBe(SHAHROZ_LENS)
    // Case- and substring-insensitive: the lens states phrases, not matching tokens.
    expect(mergeTypedBeats(['ai workflows', 'consulting'], SHAHROZ_LENS))
      .toBe(`consulting; ${SHAHROZ_LENS}`)
  })

  it('stays inside the beat cap when both sides are long, and never cuts mid-word', () => {
    const chips = Array.from({ length: 12 }, (_, i) => `client typed topic number ${i}`)
    const lens = `${'lens topic phrase; '.repeat(40)} · Readers: a long audience description here`

    const merged = mergeTypedBeats(chips, lens)

    expect(merged).not.toBeNull()
    expect(merged!.length).toBeLessThanOrEqual(BEAT_MAX_CHARS)
    // The audience survives the squeeze — the failure the two separate budgets exist to prevent.
    expect(merged).toContain('· Readers:')
    /**
     * ENG-595 review: this asserted `not.toMatch(/\w-$/)`, which can never fail — the truncation
     * path always appends `…` after stripping trailing punctuation, so a REAL mid-word cut would
     * have passed silently. Assert the property itself: a truncated half ends in the ellipsis.
     */
    const [topicsHalf] = merged!.split(' · Readers: ')
    expect(topicsHalf.endsWith('…') || lens.startsWith(topicsHalf)).toBe(true)
  })

  it('always leaves the lens topics room to say something, whatever the chips spend', () => {
    // The arithmetic invariant that let an unreachable "too little room" guard be deleted:
    // condense caps the chips at TYPED_MAX_CHARS + 1 = 151, so the lens keeps at least
    // 270 - 151 - 2 = 117 characters. Pinned here because the constant it depends on is
    // three lines away from the code that assumes it.
    const chips = ['x'.repeat(400)]
    const merged = mergeTypedBeats(chips, `${'lens topic phrase; '.repeat(30)}`)

    expect(merged).toContain('lens topic phrase')
    expect(merged!.length).toBeLessThanOrEqual(BEAT_MAX_CHARS)
  })
})

describe('mergeTypedBeats — chip dedupe matches whole words (ENG-595)', () => {
  it('does not eat a short chip that merely appears INSIDE a lens word', () => {
    // Measured against MENA Fintech's real lens: the chip "AI" was silently dropped because the
    // lens says "…platform raises total funding…". Two-letter chips are exactly the ones clients
    // type, so a substring match loses the chip that matters most.
    const lens = 'Funding announcements dominate: platform raises total funding to over US$140m'
    expect(mergeTypedBeats(['AI'], lens)).toBe(`AI; ${lens}`)
  })

  it('still drops a chip the lens genuinely states, in any case', () => {
    expect(mergeTypedBeats(['Cricket'], 'Heavy cricket focus across the season'))
      .toBe('Heavy cricket focus across the season')
  })

  it('matches a multi-word chip across the punctuation the lens happens to use', () => {
    // "Football (Soccer)" and "football, soccer" are the same beat written two ways.
    expect(mergeTypedBeats(['Football (Soccer)'], 'Coverage of football soccer and hockey'))
      .toBe('Coverage of football soccer and hockey')
  })
})

describe('mergeTypedBeats — dedupe works in any script (ENG-595)', () => {
  it('tells two different Arabic beats apart', () => {
    // The first cut normalised with `[^a-z0-9]`, which collapsed EVERY non-Latin chip to the empty
    // string. On a GCC masthead "اقتصاد" (economy) and "رياضة" (sport) were then the same token, so
    // neither could ever be matched against an Arabic lens. A47's own beat is UAE coverage; this is
    // the newsroom's own language, not an exotic edge case.
    const lens = 'اقتصاد الإمارات and UAE markets'
    expect(mergeTypedBeats(['اقتصاد'], lens)).toBe(lens)        // already covered → dropped
    expect(mergeTypedBeats(['رياضة'], lens)).toBe(`رياضة; ${lens}`) // a different beat → kept
  })

})

/**
 * ENG-595 code review — three defects that all came from one reuse: running `condense`, a markdown
 * DOCUMENT reducer, over the client's chips and over an already-rendered lens beat. Each was
 * verified by running the code, and each silently destroyed the thing this unit exists to protect.
 */
describe('mergeTypedBeats — chips are labels, not markdown (ENG-595)', () => {
  const LENS = 'Sales Execution; AI Workflows; Cross-Functional Operations'

  it('does not let a leading "#" delete the entire typed beat', () => {
    // `condense` joined the chips into one line, saw `#`, read it as a heading and skipped it —
    // so BOTH chips vanished and the client's beat was silently ignored. Positional and invisible:
    // ['consulting','#crypto'] worked fine, ['#crypto','consulting'] lost everything.
    expect(mergeTypedBeats(['#crypto', 'consulting'], LENS)).toBe(`#crypto; consulting; ${LENS}`)
    expect(mergeTypedBeats(['#crypto'], null)).toBe('#crypto')
  })

  it('does not let a chip whose words look like an "Avoid" heading delete the beat', () => {
    // NEGATIVE_HEADING matches /avoid|exclude|never|…/, so a chip like "#NeverSettle" took the same
    // path as a lens's "### Avoid" section and removed everything after it.
    expect(mergeTypedBeats(['#NeverSettle'], null)).toBe('#NeverSettle')
  })

  it('never lets the chips ERASE the lens half', () => {
    // The regression the merge was chosen over precedence to avoid, reintroduced by re-condensing
    // an already-rendered beat: this returned just "consulting", dropping the lens entirely.
    const markdownish = '### Global markets and geopolitics'
    expect(mergeTypedBeats(['consulting'], markdownish)).toContain('Global markets and geopolitics')
  })

  it('keeps a chip whose only match is in the part of the lens that gets truncated away', () => {
    // Deduping against the FULL lens and truncating afterwards deleted the chip outright: dropped
    // as "already said", then the lens's own mention cut off by the budget. Nothing said it.
    const lens = `${'a'.repeat(255)} fintech`
    const merged = mergeTypedBeats(['fintech', 'consulting'], lens)
    expect(merged).toContain('fintech')
  })

  it('shapes chips the writer did not shape — the other write path does not normalise', () => {
    // `/api/clients/[workspaceId]` PATCH writes primary_beats with a bare trim: no cap, no tag
    // strip, no whitespace collapse. A staff-written chip can carry newlines.
    expect(mergeTypedBeats(['crypto\nand defi'], null)).toBe('crypto and defi')
  })

  it('drops a chip that carries no letters or digits in any script', () => {
    // "!!!" and a bare emoji survived dedupe (they normalise to nothing, so the haystack can never
    // contain them) and were emitted verbatim at the FRONT of the model's search subject.
    expect(mergeTypedBeats(['!!!'], LENS)).toBe(LENS)
    expect(mergeTypedBeats(['🏏'], 'Heavy cricket focus')).toBe('Heavy cricket focus')
  })

  it('ignores a non-string that slipped past the type', () => {
    // `String(chip)` used to coerce, injecting a literal "123" into the workspace's search subject.
    expect(mergeTypedBeats([123 as unknown as string, 'ok'], LENS)).toBe(`ok; ${LENS}`)
  })

  it('never exceeds the beat cap, whatever the caller passes as a lens', () => {
    // The audience half is copied verbatim from an input this signature accepts as any string.
    const merged = mergeTypedBeats(['a', 'b'], `topics · Readers: ${'r'.repeat(900)}`)
    expect(merged!.length).toBeLessThanOrEqual(BEAT_MAX_CHARS)
  })
})
