/**
 * ENG-988 — the cover never says more than the facts. Asad's Air Canada deck (A47 social posts,
 * 1 Oct 2026, prod run 599e8c36) put "Air Canada won't fly to Dubai until after March 2027" on the
 * cover over a slide about its Toronto–Dubai flights.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import { carouselCoverHeadlineRule, isCarouselMeaningReason, prepareCarouselDeckCopy } from '@/lib/content/carousel-copy-fit'
import type { CarouselCopyMeaningPolicy } from '@/lib/content/carousel-copy-meaning'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { coverScopeAfterRender, coverScopeClosed, coverScopeGaps, coverScopeInventions, numberedItemSlides, promisedListCount, routesIn } from '@/lib/content/cover-scope'
import { copyPolicyNotes } from '@/components/workspace/ContentDetailPanel'

// The stored Air Canada deck (prod content_outputs 819b07dc), slides 2–4.
const AIR_CANADA_BODY = [
  "Pushed back\nAir Canada had expected to restart its Toronto–Dubai flights in mid-January 2027. The cancellation period now runs through the end of March. That's a longer wait if you're planning that route.",
  "April?\nAir Canada’s Dubai cancellations end in March 2027, but the airline hasn’t announced a firm restart date after that. So if you’re planning an April trip, don’t treat the end of the cancellation period as a confirmed return.",
  'Check your booking\nFlying with Air Canada to or from Dubai? Check your booking, flight status and the airline’s travel updates as conditions change. Save this or send it to your travel partner.',
]
const AIR_CANADA_COVER = "Air Canada won't fly to Dubai until after March 2027. Check your booking now."

describe('coverScopeGaps — routes', () => {
  it('flags the Air Canada cover: it names Dubai, the slides limit it to Toronto–Dubai', () => {
    expect(coverScopeGaps(AIR_CANADA_COVER, AIR_CANADA_BODY)).toEqual([{ kind: 'route', detail: 'Toronto–Dubai', ends: ['Toronto', 'Dubai'] }])
  })

  it('passes a cover that names the route (the degenerate case: a cover that matches its slides)', () => {
    expect(coverScopeGaps('Air Canada pushes Toronto–Dubai flights back to April 2027', AIR_CANADA_BODY)).toEqual([])
    expect(coverScopeGaps('Air Canada delays its Toronto to Dubai return until April', AIR_CANADA_BODY)).toEqual([])
  })

  it('passes a cover that names neither end: it is about something else', () => {
    expect(coverScopeGaps('Air Canada delays a restart to April 2027', AIR_CANADA_BODY)).toEqual([])
  })

  it('passes a broader cover when the slides run two routes through the place', () => {
    const body = ['Air Canada has cut its Toronto–Dubai flights and its Vancouver–Dubai service until April.']
    expect(coverScopeGaps('Air Canada pauses Dubai flights until April', body)).toEqual([])
  })

  it('passes a cover that names its own route, whatever other route a slide compares it with (prod 31b87862)', () => {
    const body = ["Comfort Class starts at Dh39 one-way. That's cheaper than the Abu Dhabi-Fujairah route, which starts at Dh55."]
    expect(coverScopeGaps('Dubai to Abu Dhabi by train: Dh39, 57 minutes', body)).toEqual([])
  })

  it('reads "from X to Y" and "between X and Y" only after a travel word', () => {
    expect(routesIn('Flights from Toronto to Dubai are cancelled.')).toEqual([{ from: 'Toronto', to: 'Dubai', label: 'Toronto–Dubai' }])
    expect(routesIn('The airline operates nonstop between Kuala Lumpur and Abu Dhabi.')).toEqual([{ from: 'Kuala Lumpur', to: 'Abu Dhabi', label: 'Kuala Lumpur–Abu Dhabi' }])
    expect(routesIn('Prices rose from Dubai to Abu Dhabi.')).toEqual([])
  })

  it('never reads a range of months or days as a route', () => {
    expect(routesIn('Flights from January to March are cancelled.')).toEqual([])
    expect(routesIn('The Monday–Friday service is cut.')).toEqual([])
  })

  it('does not read a route out of the article: an unrelated route there never narrows the cover', () => {
    expect(coverScopeGaps('Air Canada pauses Dubai flights until April', ['Air Canada will update travellers.'], 'Emirates still flies its Dubai–London route.')).toEqual([])
  })

  it('needs a transport word after "X–Y" or "X to Y"', () => {
    expect(routesIn('The US–China talks resumed.')).toEqual([])
    expect(routesIn('the Dubai–Muscat bus restarts')).toEqual([{ from: 'Dubai', to: 'Muscat', label: 'Dubai–Muscat' }])
  })
})

describe('coverScopeGaps — quantifiers', () => {
  it('flags "all" on the cover when the slides and article never say it of the same thing', () => {
    expect(coverScopeGaps('Air Canada cancels all Dubai flights until April', ['Air Canada cut its Toronto service to the city until April.'], 'Air Canada delayed the restart.'))
      .toEqual([{ kind: 'universal', detail: 'all Dubai flights' }])
  })

  it('passes "all" when the article says it of the same thing', () => {
    expect(coverScopeGaps('Air Canada cancels all Dubai flights until April', ['The airline delayed the restart.'], 'Air Canada has cancelled all of its flights to Dubai until April.')).toEqual([])
  })

  it('a quantifier elsewhere in the article does not license the cover', () => {
    expect(coverScopeGaps('Every Dubai flight is cancelled', ['The airline delayed its Toronto service.'], 'All affected passengers will be offered a refund by the carrier in the coming weeks.'))
      .toEqual([{ kind: 'universal', detail: 'Every Dubai flight' }])
  })

  it('ignores idioms and compounds that claim no scope', () => {
    const body = ['Stokes is back for the second Test.']
    expect(coverScopeGaps('England recall all-rounder Stokes for the second Test', body)).toEqual([])
    expect(coverScopeGaps('Gold hits an all-time high after the Fed decision', body)).toEqual([])
    expect(coverScopeGaps('Everything you need to know about the new visa', body)).toEqual([])
    expect(coverScopeGaps('A whole new way to pay your fines', body)).toEqual([])
    expect(coverScopeGaps('The deal is all but done', body)).toEqual([])
  })

  it('ignores rhetoric, times, counts and a negated quantifier (false flags on 800 production decks)', () => {
    const body = ['Shares rose on the news.']
    expect(coverScopeGaps("Everyone's talking about AI. Almost nobody's using it right.", body)).toEqual([])
    expect(coverScopeGaps('Fog hits every morning through Thursday', body)).toEqual([])
    expect(coverScopeGaps('Three failures in five days. All three were credentials.', body)).toEqual([])
    expect(coverScopeGaps('A software issue is affecting certain 737 MAX aircraft, not the whole fleet', body)).toEqual([])
    expect(coverScopeGaps('Spider-Man reaches $2.33B worldwide', body)).toEqual([])
  })

  it('counts "all" in "suspension of all…" and "in all…": those are scope, not idioms (review round 1)', () => {
    const body = ['The airline paused its Toronto service.']
    expect(coverScopeGaps('Air Canada announces suspension of all Dubai flights', body).map((gap) => gap.kind)).toEqual(['universal'])
    expect(coverScopeGaps('Airline halts flights in all Gulf states', body).map((gap) => gap.kind)).toEqual(['universal'])
  })

  it('an accurate cover with a verb after the noun passes (review round 2)', () => {
    expect(coverScopeGaps('All Dubai flights suspended', ['The airline gave no date.'], 'Air Canada suspends all Dubai flights.')).toEqual([])
    expect(coverScopeGaps('All schools close Monday', ['Parents were told on Friday.'], 'All schools in Dubai will close on Monday.')).toEqual([])
    expect(coverScopeGaps('All UAE banks raise rates', ['The move follows the Fed.'], 'All UAE banks raised their rates.')).toEqual([])
  })

  it('Title Case and ALL-CAPS covers are read like sentence case; names do not stand in for the noun (review round 3)', () => {
    const body = ['The airline paused its Toronto service.']
    const article = 'Air Canada said all affected passengers were contacted.'
    for (const headline of ['All Dubai flights suspended', 'All Dubai Flights Suspended', 'ALL DUBAI FLIGHTS SUSPENDED']) {
      expect(coverScopeGaps(headline, body, article).map((gap) => gap.kind)).toEqual(['universal'])
    }
    expect(coverScopeGaps('Every Air Canada Dubai flight cancelled', body, article).map((gap) => gap.kind)).toEqual(['universal'])
  })

  it('support must quantify the same thing, not a word nearby (review round 1)', () => {
    expect(coverScopeGaps('Air Canada cuts all Dubai flights', ['The airline paused its Toronto service.'], 'Air Canada cancels all bookings for Toronto.').map((gap) => gap.kind)).toEqual(['universal'])
    expect(coverScopeGaps('All passengers safe after diversion', ['Everyone on board was safe.'], 'Every one of the passengers was accounted for, and each passenger was rebooked.')).toEqual([])
  })

  it('reads the HEADLINE: a route named only in the cover body leaves the headline broad (review round 1)', () => {
    expect(coverScopeGaps("Air Canada won't fly to Dubai until April", AIR_CANADA_BODY)).toEqual([{ kind: 'route', detail: 'Toronto–Dubai', ends: ['Toronto', 'Dubai'] }])
  })

  it('a headline that is not about travel is not narrowed to a route a slide mentions (review round 1)', () => {
    expect(coverScopeGaps('Dubai airport hits record passenger traffic', ['Growth was strongest on the Dubai–London corridor.'])).toEqual([])
  })

  it('a listed pair shares its noun: two routes through the place, no gap (review round 1)', () => {
    expect(coverScopeGaps('Air Canada pauses Dubai flights', ['It has cut its Toronto–Dubai, Montreal–Dubai flights until April.'])).toEqual([])
  })

  it('runs only when there are other slides to compare with', () => {
    expect(coverScopeGaps('Air Canada cancels all Dubai flights', [])).toEqual([])
  })
})

describe('coverScopeClosed — what counts as narrowed (review round 1)', () => {
  const gaps = coverScopeGaps(AIR_CANADA_COVER, AIR_CANADA_BODY)

  it('closed only when the headline names both ends of the route', () => {
    expect(coverScopeClosed('Air Canada suspends Toronto–Dubai flights through March 2027', gaps, AIR_CANADA_BODY)).toBe(true)
  })

  it('a headline that drops the place is broader, not narrower', () => {
    expect(coverScopeClosed('Air Canada suspends flights until 2027', gaps, AIR_CANADA_BODY)).toBe(false)
  })

  it('a headline that pairs the place with the wrong end is not narrowed', () => {
    expect(coverScopeClosed('Air Canada cuts Vancouver–Dubai flights', gaps, AIR_CANADA_BODY)).toBe(false)
    expect(coverScopeClosed('Air Canada cuts flights from Vancouver to Dubai', gaps, AIR_CANADA_BODY)).toBe(false)
  })
})

describe('coverScopeAfterRender — the layered render re-reads the cover it ships (review rounds 1–2)', () => {
  const NARROWED = 'Air Canada suspends Toronto–Dubai flights through March 2027'
  const narrowed = { status: 'narrowed', gaps: ['Toronto–Dubai'], routes: [['Toronto', 'Dubai']], headline: NARROWED, before: AIR_CANADA_COVER }

  it('a render that dropped the route turns "narrowed" into the note', () => {
    expect(coverScopeAfterRender(narrowed, "Air Canada won't fly to Dubai", AIR_CANADA_BODY, ''))
      .toEqual({ record: { ...narrowed, status: 'unresolved', headline: "Air Canada won't fly to Dubai" }, broad: true })
  })

  it('a re-read that finds a new route keeps its ends with the stored ones (review round 3)', () => {
    const unresolved = { status: 'unresolved', gaps: ['all Dubai flights'], headline: 'Air Canada cancels all Dubai flights' }
    expect(coverScopeAfterRender(unresolved, "Air Canada won't fly to Dubai", AIR_CANADA_BODY, '')?.record.routes).toEqual([['Toronto', 'Dubai']])
  })

  it('a render that dropped BOTH ends (no place left to find a gap in) is broad too', () => {
    expect(coverScopeAfterRender(narrowed, 'Air Canada pauses flights', AIR_CANADA_BODY, '')?.broad).toBe(true)
  })

  it('a cover the render did not change keeps its record, whatever the fitted slides now say', () => {
    const unresolved = { status: 'unresolved', gaps: ['Toronto–Dubai'], routes: [['Toronto', 'Dubai']], headline: AIR_CANADA_COVER }
    expect(coverScopeAfterRender(unresolved, AIR_CANADA_COVER, ['Pushed back\nAir Canada had expected to restart in January.'], ''))
      .toEqual({ record: unresolved, broad: true })
    expect(coverScopeAfterRender(narrowed, NARROWED, AIR_CANADA_BODY, '')).toEqual({ record: narrowed, broad: false })
  })

  it('a render that shortened a narrowed cover but kept the route stays narrowed; nothing recorded stays nothing', () => {
    expect(coverScopeAfterRender(narrowed, 'Air Canada suspends Toronto–Dubai flights', AIR_CANADA_BODY, ''))
      .toEqual({ record: { ...narrowed, headline: 'Air Canada suspends Toronto–Dubai flights' }, broad: false })
    expect(coverScopeAfterRender(undefined, "Air Canada won't fly to Dubai", AIR_CANADA_BODY, '')).toBeNull()
  })
})

describe('coverScopeInventions', () => {
  it('lets a rewrite move a name from a slide onto the cover', () => {
    expect(coverScopeInventions('Air Canada delays Toronto–Dubai return to April 2027', `${AIR_CANADA_COVER}\n${AIR_CANADA_BODY.join('\n')}`)).toEqual([])
  })

  it('names a place or number no slide or the article has', () => {
    expect(coverScopeInventions('Air Canada delays Vancouver–Dubai return to May 2028', `${AIR_CANADA_COVER}\n${AIR_CANADA_BODY.join('\n')}`))
      .toEqual(['2028', 'Vancouver', 'May'])
  })

  it('names a number word no slide or the article has (review round 1)', () => {
    expect(coverScopeInventions('Air Canada cuts three Dubai routes', AIR_CANADA_BODY.join('\n'))).toEqual(['three'])
  })
})

describe('the writer is told before it writes', () => {
  it('the cover rule says the cover is never broader than the story', () => {
    const rule = carouselCoverHeadlineRule({ headline: { presence: 'required', minWords: 4, maxWords: 12 } } as never)
    expect(rule).toContain('never broader than the story')
    expect(rule).toContain('"all" or "every" only when the article does')
  })

  it('cover_overgeneralises is a review note, never a reason to block', () => {
    expect(isCarouselMeaningReason('cover_overgeneralises')).toBe(true)
  })
})

// ── The deck pass ────────────────────────────────────────────────────────────────────────────────

const BODY = 'Air Canada had expected to restart its Toronto–Dubai flights in mid-January 2027, but the cancellation period now runs through the end of March.'
const SOURCES = [
  { headline: "Air Canada won't fly to Dubai until after March 2027", body: 'Travellers holding bookings for the winter season should check the status of their tickets with the airline now.' },
  { headline: 'Restart pushed back to the spring', body: BODY },
  { headline: 'No firm date announced yet', body: 'The airline has not announced a firm date for flights to return after the cancellation period ends in March 2027.' },
  { headline: 'Check your booking before you travel', body: 'Anyone flying with Air Canada should check the booking, the flight status and the airline travel updates before any trip.' },
]
const meaning: CarouselCopyMeaningPolicy = { totalSlides: 4, painted: true }
const base = {
  profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
  articleTitle: 'Air Canada extends Dubai flight cancellations',
  articleSummary: 'Air Canada has extended the suspension of its Toronto–Dubai flights through the end of March 2027.',
  meaning,
}
const currentHeadline = (prompt: string) => /Current headline: (.*)/.exec(prompt)?.[1]?.trim() ?? ''
const currentBody = (prompt: string) => /Current body: (.*)/.exec(prompt)?.[1]?.trim() ?? ''

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test'
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  delete process.env.OPENROUTER_API_KEY
  openRouterMock.mockReset()
  vi.restoreAllMocks()
})

describe('prepareCarouselDeckCopy — the cover is scoped to its slides', () => {
  it('narrows the Air Canada cover to the Toronto–Dubai route and records it', async () => {
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => {
      if (!prompt.includes('cover_overgeneralises')) throw new Error('only the scope rewrite should run')
      expect(prompt).toContain('limit it to the Toronto–Dubai route')
      expect(prompt).toContain(BODY)
      return JSON.stringify({
        headline: 'Air Canada pushes its Toronto–Dubai flights back past March 2027',
        body: currentBody(prompt),
        highlightPhrase: 'Toronto–Dubai flights',
      })
    })

    const prepared = await prepareCarouselDeckCopy({ ...base, sources: SOURCES })

    expect(openRouterMock).toHaveBeenCalledTimes(1)
    expect(prepared[0].fitted.headline).toBe('Air Canada pushes its Toronto–Dubai flights back past March 2027')
    expect(prepared[0].coverScope).toEqual({
      status: 'narrowed',
      gaps: ['Toronto–Dubai'],
      routes: [['Toronto', 'Dubai']],
      headline: 'Air Canada pushes its Toronto–Dubai flights back past March 2027',
      before: SOURCES[0].headline,
    })
    expect(prepared[0].reasons).not.toContain('cover_overgeneralises')
    expect(prepared[0].status).toBe('pass')
    expect(prepared.slice(1).every((slide) => slide.coverScope === undefined)).toBe(true)
  })

  it('passes a cover that already names the route untouched — no model call', async () => {
    const sources = [{ ...SOURCES[0], headline: 'Air Canada pushes its Toronto–Dubai flights back past March 2027' }, ...SOURCES.slice(1)]

    const prepared = await prepareCarouselDeckCopy({ ...base, sources })

    expect(openRouterMock).not.toHaveBeenCalled()
    expect(prepared[0].fitted.headline).toBe(sources[0].headline)
    expect(prepared[0].coverScope).toBeUndefined()
  })

  it('refuses a rewrite that names a route no slide has, tells the next attempt why, then keeps the cover with a note', async () => {
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => JSON.stringify({
      headline: prompt.includes('previous rewrite of this slide was rejected')
        ? currentHeadline(prompt)
        : 'Air Canada pushes its Vancouver–Toronto–Dubai flights back past March 2027',
      body: currentBody(prompt),
      highlightPhrase: '',
    }))

    const prepared = await prepareCarouselDeckCopy({ ...base, sources: SOURCES })

    expect(openRouterMock).toHaveBeenCalledTimes(2)
    const second = openRouterMock.mock.calls[1][1] as string
    expect(second).toContain('it named what no slide or the article says: Vancouver')
    expect(prepared[0].fitted.headline).toBe(SOURCES[0].headline)
    expect(prepared[0].coverScope).toEqual({ status: 'unresolved', gaps: ['Toronto–Dubai'], routes: [['Toronto', 'Dubai']], headline: SOURCES[0].headline })
    expect(prepared[0].meaningNotes).toContain('cover_overgeneralises')
    expect(prepared[0].attemptedReasons).toContain('cover_overgeneralises')
    // A meaning note: the cover still ships.
    expect(prepared[0].status).toBe('pass')
  })

  it('refuses a rewrite that drops the place (broader, not narrower) and clears an earlier refusal first (review round 1)', async () => {
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => JSON.stringify({
      headline: 'Air Canada suspends its flights until after March 2027',
      body: currentBody(prompt),
      highlightPhrase: '',
    }))

    const prepared = await prepareCarouselDeckCopy({ ...base, sources: SOURCES })

    const prompts = openRouterMock.mock.calls.map(([, prompt]) => prompt as string)
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).not.toContain('previous rewrite of this slide was rejected')
    expect(prompts[1]).toContain('it must name the Toronto–Dubai route')
    expect(prepared[0].fitted.headline).toBe(SOURCES[0].headline)
    expect(prepared[0].coverScope?.status).toBe('unresolved')
  })

  it("never rewrites the operator's own cover headline", async () => {
    const prepared = await prepareCarouselDeckCopy({
      ...base,
      sources: SOURCES,
      meaning: { ...meaning, operatorCopy: `${SOURCES[0].headline}. ${SOURCES[0].body}` },
    })

    expect(openRouterMock.mock.calls.some(([, prompt]) => String(prompt).includes('cover_overgeneralises'))).toBe(false)
    expect(prepared[0].coverScope).toBeUndefined()
  })

  it('does not run on a non-English deck', async () => {
    await prepareCarouselDeckCopy({ ...base, sources: SOURCES, meaning: { ...meaning, language: 'ms' } })
    expect(openRouterMock.mock.calls.some(([, prompt]) => String(prompt).includes('cover_overgeneralises'))).toBe(false)
  })
})

describe('the reviewer sees it', () => {
  it('names the narrowed scope and the unresolved note', () => {
    expect(copyPolicyNotes({ cover_scope: { status: 'narrowed', gaps: ['Toronto–Dubai'] } }))
      .toContain('The cover was narrowed to match the story (Toronto–Dubai).')
    expect(copyPolicyNotes({ meaning_notes: ['cover_overgeneralises'] })[0]).toMatch(/^The cover may say more than the story/)
  })
})

// ENG-1277 — the DHA deck (A47 social posts, 11 Oct 2026): "10 tips" on the cover, eight numbered tips.
const DHA_COVER = 'Dubai Health Authority shares 10 tips for mental health'
const DHA_BODY = [
  'Check in with yourself\nAsk yourself how you feel today.',
  ...[
    'Check in with yourself', 'Make time for self-care', 'Take screen breaks', 'Spend time outdoors',
    'Set healthy boundaries', 'Move your body regularly', 'Connect with others', 'Create a calm space',
  ].map((tip, index) => `${index + 1}. ${tip}\nDHA recommends it as an everyday step for mental health.`),
  'Save this for another day\nKeep it handy when you need it.',
].slice(1)

describe('coverScopeGaps — a promised list count (ENG-1277)', () => {
  it('flags the DHA cover: it promises 10 tips, the slides number 8', () => {
    expect(coverScopeGaps(DHA_COVER, DHA_BODY)).toEqual([{ kind: 'count', detail: '10 tips', shown: 8 }])
  })

  it('reads digits, number words, words between the count and the noun, and the shown share of a longer list', () => {
    expect(promisedListCount('Five mental health tips from DHA')).toBe(5)
    expect(promisedListCount('8 of DHA’s 10 mental health tips')).toBe(8)
    expect(promisedListCount('8 of the 10 tips DHA shared')).toBe(8)
    expect(promisedListCount('Dubai Safari Park opens its eighth season')).toBeNull()
    expect(promisedListCount('Al Ain engineer wins $1 million after 11 years of trying')).toBeNull()
  })

  it('passes a cover whose count matches the slides, or that names the share it shows', () => {
    expect(coverScopeGaps('Dubai Health Authority shares 8 tips for mental health', DHA_BODY)).toEqual([])
    expect(coverScopeGaps('8 of the Dubai Health Authority’s 10 mental health tips', DHA_BODY)).toEqual([])
    expect(coverScopeGaps('Dubai Health Authority shares its mental health tips', DHA_BODY)).toEqual([])
  })

  it('reads nothing when the slides do not number their items', () => {
    const body = ['Check in with yourself\nAsk yourself how you feel today.', 'Take screen breaks\nStep away from the screen.']
    expect(numberedItemSlides(body)).toBe(0)
    expect(coverScopeGaps(DHA_COVER, body)).toEqual([])
  })
})

describe('prepareCarouselDeckCopy — the cover count matches its numbered slides (ENG-1277)', () => {
  const tips = ['Check in with yourself', 'Take regular screen breaks', 'Spend time outdoors']
  const sources = [
    { headline: 'Dubai Health Authority shares 5 tips for mental health', body: 'For World Mental Health Day, the Dubai Health Authority shared everyday steps for looking after yourself.' },
    ...tips.map((tip, index) => ({ headline: `${index + 1}. ${tip}`, body: 'The Dubai Health Authority recommends this as one of its everyday steps to support your mental health.' })),
  ]
  const dha = {
    ...base,
    meaning: { totalSlides: 4, painted: true } satisfies CarouselCopyMeaningPolicy,
    articleTitle: 'DHA shares mental health tips',
    articleSummary: 'The Dubai Health Authority shared five tips for mental health on World Mental Health Day.',
  }

  it('rewrites "5 tips" over three numbered tips to the count the slides show, and records it', async () => {
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => {
      if (!prompt.includes('cover_overgeneralises')) throw new Error('only the scope rewrite should run')
      expect(prompt).toContain('The cover promises "5 tips" but the slides show 3')
      return JSON.stringify({ headline: 'Dubai Health Authority shares 3 of its 5 mental health tips', body: currentBody(prompt), highlightPhrase: 'mental health tips' })
    })

    const prepared = await prepareCarouselDeckCopy({ ...dha, sources })

    expect(prepared[0].fitted.headline).toBe('Dubai Health Authority shares 3 of its 5 mental health tips')
    expect(prepared[0].coverScope).toMatchObject({ status: 'narrowed', gaps: ['5 tips'] })
    expect(prepared[0].reasons).not.toContain('cover_overgeneralises')
  })

  it('passes a cover whose count already matches — no model call', async () => {
    const matching = [{ ...sources[0], headline: 'Dubai Health Authority shares 3 tips for mental health' }, ...sources.slice(1)]

    const prepared = await prepareCarouselDeckCopy({ ...dha, sources: matching })

    expect(openRouterMock).not.toHaveBeenCalled()
    expect(prepared[0].coverScope).toBeUndefined()
  })
})
