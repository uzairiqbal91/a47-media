import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'haiku',
  callOpenRouterWithFinishReason: vi.fn(),
}))

import {
  buildClaimWordPool,
  buildNumberPool,
  enforceSourceNumbers,
  figuresAddedSinceApproval,
  inventedFigures,
  INVENTED_NUMBERS_HOLD,
  inventedNumbersSentence,
  numberCheckHold,
  numberCheckWithOperatorWords,
  recheckCaptionNumbers,
  type NumberPoolInput,
} from './source-numbers'

// The Saqib survey deck (prod 546f49f3, 1 Oct): the sentences its three sources actually carry.
const SAQIB_SOURCES = [
  {
    title: 'Workplace AI use is uneven, survey finds',
    excerpt: 'The proportion of employees who use AI in their work rose only slightly from 35% to 38% compared with the previous year. Only 55% of AI users report that the AI tool they use most frequently was officially introduced by their employer.',
  },
  {
    title: 'UK workers spend nearly £1 billion personally for GenAI at work',
    excerpt: 'Connected to this, 62% said their workload has increased significantly over the past two years, with 44% of employees reporting they feel stretched beyond their capabilities, and 45% now too busy to deliver meaningful results.',
  },
]
const YEARS = [2025, 2026, 2027]

function slide(headline: string, body = '', extra: Record<string, unknown> = {}) {
  return { content: { headline, body, ...extra }, copy_policy: {} }
}

function deck(slides: ReturnType<typeof slide>[], caption = 'Set the rules this week.') {
  return { caption, slides }
}

const saqibPool = buildNumberPool({ sources: SAQIB_SOURCES, operatorTexts: [] })

describe('inventedFigures', () => {
  it('passes copy that only uses the sources\' own figures (x matches x)', () => {
    const copy = deck([
      slide('Workplace AI use rose slightly.', 'Among surveyed employees, use rose from 35% a year earlier to 38% in May 2026.'),
      slide('Tool choice', 'Among AI users, 55% said their most-used tool was officially introduced by their employer.'),
    ])
    expect(inventedFigures(copy, saqibPool, YEARS)).toEqual([])
  })

  it('degenerate case: the source text itself, pasted as copy, passes', () => {
    const copy = deck([slide('Survey', SAQIB_SOURCES[0].excerpt), slide('Workload', SAQIB_SOURCES[1].excerpt)], SAQIB_SOURCES[0].excerpt)
    expect(inventedFigures(copy, saqibPool, YEARS)).toEqual([])
  })

  it('catches the Saqib 45%: 100 − 55, and only coincident with an unrelated 45% in another source', () => {
    const copy = deck([
      slide('45% of workers use AI their employer never approved.', '45% of workers use AI their employer never approved. Gaps exist in official tools, training, and rules.', {
        secondary_body: 'The missing guidance sits beside employee-led tool use',
      }),
    ])
    expect(inventedFigures(copy, saqibPool, YEARS)).toEqual([
      { surface: '45%', where: 'slide 1', field: 'headline' },
      { surface: '45%', where: 'slide 1', field: 'body' },
    ])
  })

  it('catches a planted fake figure in the caption', () => {
    const copy = deck([slide('Tool choice', 'Among AI users, 55% said their most-used tool was introduced by their employer.')],
      'Employer-introduced tools now reach 72% of AI users.')
    expect(inventedFigures(copy, saqibPool, YEARS)).toEqual([{ surface: '72%', where: 'caption', field: 'caption' }])
  })

  it('accepts a figure rounded at the precision the copy wrote it, never a different one', () => {
    const pool = buildNumberPool({ sources: [{ excerpt: 'Revenue rose to RM1,534 million, while margins hit 38.4%.' }], operatorTexts: [] })
    expect(inventedFigures(deck([slide('Revenue rose to RM1.5 billion', 'Margins hit 38% as revenue rose.')]), pool, YEARS)).toEqual([])
    expect(inventedFigures(deck([slide('Margins hit 40%', 'Revenue rose and margins hit 40%.')]), pool, YEARS))
      .toEqual([{ surface: '40%', where: 'slide 1', field: 'headline' }, { surface: '40%', where: 'slide 1', field: 'body' }])
  })

  it('reads a pool figure at another scale ("RM5.25bil", "Sh244.5B") but never shrinks "twice" into 0.002', () => {
    const pool = buildNumberPool({
      sources: [{ excerpt: 'Najib also faces a RM5.25bil fine. Vodacom paid Sh244.5 billion for the stake. The dwarfs weigh twice Jupiter\'s mass, 2 times.' }],
      operatorTexts: [],
    })
    expect(inventedFigures(deck([slide('Fine', 'Najib faces a RM5.25 billion fine.'), slide('Stake', 'Vodacom paid Sh244.5B for the stake.')]), pool, YEARS)).toEqual([])
    expect(inventedFigures(deck([slide('Dwarfs', 'The dwarfs weigh 0.002 solar masses.')]), pool, YEARS))
      .toEqual([{ surface: '0.002', where: 'slide 1', field: 'body' }])
  })

  it('never takes one recognised scale for another: million is not billion, and 2% is not 2024', () => {
    const pool = buildNumberPool({ sources: [{ excerpt: 'Najib faces an RM5.25 billion fine. In 2024, the fine was set.' }], operatorTexts: [] })
    expect(inventedFigures(deck([slide('Fine', 'Najib faces an RM5.25 million fine.')]), pool, YEARS))
      .toEqual([{ surface: 'RM5.25 million', where: 'slide 1', field: 'body' }])
    expect(inventedFigures(deck([slide('Fine', 'The fine was set at 2% in 2024.')]), pool, YEARS))
      .toEqual([{ surface: '2%', where: 'slide 1', field: 'body' }])
  })

  it('never reads a source\'s currency figure as the copy\'s percent', () => {
    const pool = buildNumberPool({ sources: [{ excerpt: 'The fund raised $45 million from investors.' }], operatorTexts: [] })
    expect(inventedFigures(deck([slide('Fund', 'The fund grew 45% with investors.')]), pool, YEARS))
      .toEqual([{ surface: '45%', where: 'slide 1', field: 'body' }])
    // A copy that drops the currency restates the figure.
    expect(inventedFigures(deck([slide('Fund', 'The fund raised 45 million from investors.')]), pool, YEARS)).toEqual([])
  })

  it('keeps currencies apart', () => {
    const pool = buildNumberPool({ sources: [{ excerpt: 'The fine is S$15.6 million.' }], operatorTexts: [] })
    expect(inventedFigures(deck([slide('Fine', 'The fine is US$15.6 million.')]), pool, YEARS))
      .toEqual([{ surface: 'US$15.6 million', where: 'slide 1', field: 'body' }])
  })

  it('counts the operator\'s own words as a source', () => {
    const pool = buildNumberPool({ sources: [], operatorTexts: ['Our revenue grew 23% this quarter, use that figure.'] })
    expect(inventedFigures(deck([slide('Revenue grew 23%', 'Revenue grew 23% this quarter.')]), pool, YEARS)).toEqual([])
  })

  it('leaves counting words, small counts, dates, clock times, labels, handles and the Sources tail alone', () => {
    const copy = deck([
      slide('Start with three decisions.', 'List 5 tools. Name one owner on 15 October at 9:30, before Q3.'),
      slide('IC 348 and PRU15', 'Follow @desk2024 and #Vision2030 for updates in 2026.'),
      slide('Open 24/7 in the 21st century', 'Covid-19 changed the G20 agenda.'),
    ], 'Set the rules this week.\n\nSources: Example (https://example.com/2026/12345)')
    expect(inventedFigures(copy, saqibPool, YEARS)).toEqual([])
  })

  it('reads "may" after a number as a verb, not a month — and "25 May" as a date', () => {
    expect(inventedFigures(deck([slide('Jobs at risk', 'Up to 25 may lose jobs at the employer.')]), saqibPool, YEARS))
      .toEqual([{ surface: '25', where: 'slide 1', field: 'body' }])
    expect(inventedFigures(deck([slide('Results', 'Banks reported results on 25 May.')]), saqibPool, YEARS)).toEqual([])
  })

  it('a number with no scale never vouches for one with a scale, unless a scale is uncertain', () => {
    const pool = buildNumberPool({ sources: [{ excerpt: '45 banks failed the stress test. The walkway is 400m long.' }], operatorTexts: [] })
    expect(inventedFigures(deck([slide('Banks', 'Banks lost $45 billion in the stress test.')]), pool, YEARS))
      .toEqual([{ surface: '$45 billion', where: 'slide 1', field: 'body' }])
    // "400m" may be metres: an uncertain scale may match the number as written.
    expect(inventedFigures(deck([slide('Walkway', 'The walkway is 400 metres long.')]), pool, YEARS)).toEqual([])
    // A currency's "m" is millions, never a different scale: "RM5m" is not "RM5 billion".
    const money = buildNumberPool({ sources: [{ excerpt: 'Petronas paid RM5 billion for the stake.' }], operatorTexts: [] })
    expect(inventedFigures(deck([slide('Stake', 'Petronas paid RM5m for the stake.')]), money, YEARS))
      .toEqual([{ surface: 'RM5m', where: 'slide 1', field: 'body' }])
    // The first end of a range takes the range's scale.
    const fine = buildNumberPool({ sources: [{ excerpt: 'The fine is US$12.3 million, or US$15.6 million with interest.' }], operatorTexts: [] })
    expect(inventedFigures(deck([slide('Fine', 'The fine is US$12.3-15.6 million.')]), fine, YEARS)).toEqual([])
  })

  it('reads each repeated number at its own place: "Covid-19, 19 firms" checks the second 19', () => {
    expect(inventedFigures(deck([slide('Firms', 'After Covid-19, 19 firms closed at the employer.')]), saqibPool, YEARS))
      .toEqual([{ surface: '19', where: 'slide 1', field: 'body' }])
  })

  it('holds a year that is neither in the pool nor near today', () => {
    expect(inventedFigures(deck([slide('Since 2019', 'Use has grown since 2019.')]), saqibPool, YEARS))
      .toEqual([{ surface: '2019', where: 'slide 1', field: 'headline' }, { surface: '2019', where: 'slide 1', field: 'body' }])
  })

  it('reads a Graphic\'s painted words', () => {
    const copy = { caption: '', slides: [], picture_brief: { headline: '91% of firms', elements: [{ text: '91% of firms use AI' }] } }
    expect(inventedFigures(copy, saqibPool, YEARS)).toEqual([{ surface: '91%', where: 'picture', field: 'picture' }])
  })
})

describe('ENG-2325 — the check re-run when a person saves the caption', () => {
  const APPROVED = '2026-11-24T08:00:00+00:00'
  const OK = 'Only 55% of AI users had their tool introduced by their employer.'
  const NEW_FIGURE = 'A striking 91% of firms changed course.'
  const copyWith = (caption: string, captionCheck?: unknown) => ({
    ...deck([slide('Set the rules')], caption),
    number_check: { version: 1, pool: saqibPool, allowedYears: YEARS, ...(captionCheck ? { caption_check: captionCheck } : {}) },
  })
  /** What the database does with the result: the caption, and the check with the approval it found. */
  const saved = (copy: ReturnType<typeof copyWith>, caption: string, reviewedAt: string | null) =>
    copyWith(caption, { ...recheckCaptionNumbers(copy, caption, reviewedAt), reviewed_at: reviewedAt })

  it('a figure the edit added holds until a person approves it; a figure the sources hold never does', () => {
    const edited = saved(copyWith(OK), NEW_FIGURE, APPROVED)
    expect(edited.number_check).toMatchObject({ caption_check: { invented: ['91%'], unapproved: ['91%'] } })
    expect(figuresAddedSinceApproval(edited, APPROVED)).toEqual([{ surface: '91%', where: 'caption', field: 'caption' }])
    // Approved again: a new reviewed_at. The same moment written another way is not a new one.
    expect(figuresAddedSinceApproval(edited, '2026-11-24T09:00:00+00:00')).toEqual([])
    expect(figuresAddedSinceApproval(edited, '2026-11-24T08:00:00.000Z')).toHaveLength(1)
    expect(figuresAddedSinceApproval(saved(copyWith(NEW_FIGURE), OK, APPROVED), APPROVED)).toEqual([])
  })

  it('taking the figure out lifts the hold', () => {
    const edited = saved(copyWith(OK), NEW_FIGURE, APPROVED)
    const removed = saved(edited, OK, APPROVED)
    expect(removed.number_check).toMatchObject({ caption_check: { invented: [], unapproved: [] } })
    expect(figuresAddedSinceApproval(removed, APPROVED)).toEqual([])
    expect(numberCheckHold(removed)).toEqual([])
  })

  it('a second edit keeps holding a figure nobody approved, and never holds one the approver saw', () => {
    const twice = saved(saved(copyWith(OK), NEW_FIGURE, APPROVED), `${NEW_FIGURE} More words.`, APPROVED)
    expect(figuresAddedSinceApproval(twice, APPROVED)).toHaveLength(1)
    // It was on the caption when the person approved: not new.
    const seen = saved(copyWith(NEW_FIGURE), `${NEW_FIGURE} More words.`, APPROVED)
    expect(seen.number_check).toMatchObject({ caption_check: { invented: ['91%'], unapproved: [] } })
    expect(figuresAddedSinceApproval(seen, APPROVED)).toEqual([])
    // Approved after the first edit, then edited again: that approval answered for it.
    const later = '2026-11-24T10:00:00+00:00'
    const afterApproval = saved(saved(copyWith(OK), NEW_FIGURE, APPROVED), `${NEW_FIGURE} More words.`, later)
    expect(figuresAddedSinceApproval(afterApproval, later)).toEqual([])
  })

  it('is read on the current copy and pool: a figure the operator gave since is backed', () => {
    const edited = saved(copyWith(OK), NEW_FIGURE, APPROVED)
    const backed = { ...edited, number_check: { ...edited.number_check, pool: [...saqibPool, ...buildNumberPool({ sources: [], operatorTexts: ['91% of firms changed course.'] })] } }
    expect(figuresAddedSinceApproval(backed, APPROVED)).toEqual([])
  })

  it('nothing to check against, or junk: no check, no hold', () => {
    expect(recheckCaptionNumbers(deck([slide('x')]), NEW_FIGURE, APPROVED)).toBeNull()
    expect(recheckCaptionNumbers(null, NEW_FIGURE, null)).toBeNull()
    expect(figuresAddedSinceApproval(copyWith(NEW_FIGURE), APPROVED)).toEqual([])
    expect(figuresAddedSinceApproval(copyWith(NEW_FIGURE, { unapproved: 'x' }), APPROVED)).toEqual([])
  })
})

describe('numberCheckHold', () => {
  it('re-reads the CURRENT copy against the stored pool: a figure added after the save holds', () => {
    const record = { version: 1, pool: saqibPool, allowedYears: YEARS }
    const clean = { ...deck([slide('Tool choice', 'Among AI users, 55% said their most-used tool was introduced by their employer.')]), number_check: record }
    expect(numberCheckHold(clean)).toEqual([])
    const edited = { ...deck([slide('45% of workers use AI their employer never approved.')]), number_check: record }
    expect(numberCheckHold(edited)).toEqual([{ surface: '45%', where: 'slide 1', field: 'headline' }])
  })

  it('reads a record written before the pool kept scales (no b / s / p) as unscaled figures', () => {
    const legacy = { version: 1, pool: [{ m: 55, u: '', w: ['employer', 'introduc', 'tool', 'user'] }], allowedYears: YEARS }
    const copy = { ...deck([slide('Tool choice', 'Among AI users, 55% said their most-used tool was introduced by their employer.')]), number_check: legacy }
    expect(numberCheckHold(copy)).toEqual([])
  })

  it('keeps a legacy record\'s cross-scale match ("RM5.25bil" backs "RM5.25 billion")', () => {
    const legacy = { version: 1, pool: [{ m: 5.25, u: 'MYR', w: ['fine', 'najib'] }], allowedYears: YEARS }
    expect(numberCheckHold({ ...deck([slide('Fine', 'Najib faces an RM5.25 billion fine.')]), number_check: legacy })).toEqual([])
  })

  it('is null for a copy with no record — silence is not a hold', () => {
    expect(numberCheckHold(deck([slide('45% of workers')]))).toBeNull()
    expect(numberCheckHold(null)).toBeNull()
  })
})

describe('enforceSourceNumbers', () => {
  const pool: NumberPoolInput = { sources: SAQIB_SOURCES, operatorTexts: [] }
  const planted = () => deck([
    slide('Tool choice', 'Among AI users, 55% said their most-used tool was introduced by their employer.'),
    slide('Unapproved tools', '45% of workers use AI their employer never approved, and that gap is growing fast.'),
  ])

  it('passes clean copy with no model call', async () => {
    const rewrite = vi.fn()
    const result = await enforceSourceNumbers({ carouselCopy: deck([slide('Tool choice', 'Among AI users, 55% said their most-used tool was introduced by their employer.')]), pool, rewrite })
    expect(rewrite).not.toHaveBeenCalled()
    expect(result?.record.status).toBe('passed')
    expect(result?.record.holdReason).toBeNull()
    expect(numberCheckHold(result?.carouselCopy)).toEqual([])
  })

  it('one targeted rewrite that removes the figure repairs the copy', async () => {
    const rewrite = vi.fn().mockResolvedValue({ slides: [{ n: 2, body: 'Many workers use AI their employer never approved.' }] })
    const result = await enforceSourceNumbers({ carouselCopy: planted(), pool, rewrite })
    expect(rewrite).toHaveBeenCalledTimes(1)
    expect(rewrite.mock.calls[0][1]).toEqual([{ surface: '45%', where: 'slide 2', field: 'body' }])
    expect(result?.record).toMatchObject({ status: 'repaired', holdReason: null, initialInvented: ['45%'], invented: [] })
    expect(numberCheckHold(result?.carouselCopy)).toEqual([])
  })

  it('holds the piece when the rewrite leaves the figure in place', async () => {
    const rewrite = vi.fn().mockResolvedValue({ slides: [{ n: 2, body: '45% of workers use AI their employer never approved.' }] })
    const result = await enforceSourceNumbers({ carouselCopy: planted(), pool, rewrite })
    expect(result?.record).toMatchObject({ status: 'held', holdReason: INVENTED_NUMBERS_HOLD, invented: ['45%'], failureReason: 'rewrite_incomplete' })
    expect(numberCheckHold(result?.carouselCopy)).toEqual([{ surface: '45%', where: 'slide 2', field: 'body' }])
  })

  it('refuses a rewrite that swaps in a different made-up figure or a new name, and holds', async () => {
    const rewrite = vi.fn().mockResolvedValue({ slides: [{ n: 2, body: '30% of workers in Malaysia use unapproved AI.' }] })
    const result = await enforceSourceNumbers({ carouselCopy: planted(), pool, rewrite })
    expect(result?.record).toMatchObject({ status: 'held', failureReason: 'rewrite_refused', invented: ['45%'] })
    expect(JSON.stringify(result?.carouselCopy)).not.toContain('Malaysia')
  })

  it('holds without a rewrite when the seam has no time left, and when the model fails', async () => {
    const rewrite = vi.fn()
    const noTime = await enforceSourceNumbers({ carouselCopy: planted(), pool, rewrite, now: () => 1_000, deadlineAt: 5_000 })
    expect(rewrite).not.toHaveBeenCalled()
    expect(noTime?.record).toMatchObject({ status: 'held', failureReason: 'rewrite_no_time' })
    const failed = await enforceSourceNumbers({ carouselCopy: planted(), pool, rewrite: vi.fn().mockResolvedValue('failed') })
    expect(failed?.record).toMatchObject({ status: 'held', failureReason: 'rewrite_failed' })
  })

  it('holds without a model call when the figure sits where the rewrite cannot reach', async () => {
    const rewrite = vi.fn()
    const copy = deck([slide('Tool choice', 'Among AI users, 55% said their most-used tool was introduced by their employer.', { secondary_body: '45% of workers never got approval.' })])
    const result = await enforceSourceNumbers({ carouselCopy: copy, pool, rewrite })
    expect(rewrite).not.toHaveBeenCalled()
    expect(result?.record).toMatchObject({ status: 'held', failureReason: 'rewrite_unreachable', invented: ['45%'] })
  })

  it('pays for no rewrite when any figure sits where it cannot reach, even beside one it could', async () => {
    const rewrite = vi.fn()
    const copy = deck([slide('Unapproved tools', '72% of workers use unapproved tools.', { secondary_body: '72% of workers use unapproved tools.' })])
    const result = await enforceSourceNumbers({ carouselCopy: copy, pool, rewrite })
    expect(rewrite).not.toHaveBeenCalled()
    expect(result?.record).toMatchObject({ status: 'held', failureReason: 'rewrite_unreachable' })
  })

  it('returns null when there is nothing to check against', async () => {
    expect(await enforceSourceNumbers({ carouselCopy: planted(), pool: { sources: [{ excerpt: '' }], operatorTexts: [] } })).toBeNull()
    // A citation-only source (a title, no excerpt) is too little to call a figure invented.
    expect(await enforceSourceNumbers({ carouselCopy: planted(), pool: { sources: [{ title: 'Example story' }], operatorTexts: ['Make a deck'] } })).toBeNull()
    // With no sources at all, the operator's own words are the pool.
    const ownCopy = await enforceSourceNumbers({ carouselCopy: planted(), pool: { sources: [], operatorTexts: ['55% of AI users said their tool was introduced by their employer.'] }, rewrite: vi.fn().mockResolvedValue({}) })
    expect(ownCopy?.record).toMatchObject({ status: 'held', invented: ['45%'] })
  })
})

describe('ENG-975 — an exact-copy deck: figures are checked and recorded, never rewritten', () => {
  const exact = (slides: ReturnType<typeof slide>[]) => ({ ...deck(slides), copy_meaning: { version: 1, totalSlides: slides.length, exactCopy: true } })
  const operatorLine = '45% of workers use AI their employer never approved, and that gap is growing fast.'

  it('the operator\'s own figures are in the pool, so their deck passes', async () => {
    const rewrite = vi.fn()
    const result = await enforceSourceNumbers({
      carouselCopy: exact([slide('Unapproved tools', operatorLine)]),
      pool: { sources: [], operatorTexts: [operatorLine] },
      rewrite,
    })
    expect(rewrite).not.toHaveBeenCalled()
    expect(result?.record.status).toBe('passed')
  })

  it('a figure outside the pool is held for the reviewer with no rewrite asked for', async () => {
    const rewrite = vi.fn()
    const copy = exact([slide('Unapproved tools', operatorLine)])
    const result = await enforceSourceNumbers({ carouselCopy: copy, pool: { sources: SAQIB_SOURCES.slice(0, 1), operatorTexts: [] }, rewrite })
    expect(rewrite).not.toHaveBeenCalled()
    expect(result?.record).toMatchObject({ status: 'held', failureReason: 'exact_copy', invented: ['45%'] })
    expect(result?.carouselCopy.slides).toEqual(copy.slides)
  })
})

describe('ENG-976 — a slide added in chat is held to the same number check', () => {
  const sources = [{ title: 'Survey', excerpt: 'Only 55% of AI users report that the tool was introduced by their employer.' }]
  const copy = (body: string) => ({
    caption: 'AI at work.',
    slides: [{ position: 1, content: { headline: 'AI at work', body: 'Only 55% of AI users say their employer introduced the tool.' } }, { position: 2, content: { headline: 'Next steps', body } }],
    number_check: { version: 1, status: 'passed', pool: buildNumberPool({ sources, operatorTexts: [] }), allowedYears: [2025, 2026, 2027] },
  })

  it('a figure in the operator\'s own words passes, and joins the stored pool the gates re-read', () => {
    const next = copy('Our own survey found 72% of managers want training.')
    const without = numberCheckWithOperatorWords(next, [])
    expect(without?.invented.map((figure) => [figure.surface, figure.where])).toEqual([['72%', 'slide 2']])
    const checked = numberCheckWithOperatorWords(next, ['Add a slide: our own survey found 72% of managers want training.'])
    expect(checked?.invented).toEqual([])
    expect(checked?.record).toMatchObject({ status: 'passed', holdReason: null, invented: [] })
    // The gate reads the stored record: with it saved, the added slide passes there too.
    expect(numberCheckHold({ ...next, number_check: checked!.record })).toEqual([])
  })

  it('a figure in neither the sources nor the operator\'s words is found on the added slide', () => {
    const checked = numberCheckWithOperatorWords(copy('Managers now spend 9.5 hours a week on it.'), ['add a slide about the hours managers spend'])
    expect(checked?.invented.map((figure) => figure.where)).toEqual(['slide 2'])
    expect(checked?.record).toMatchObject({ status: 'held', holdReason: INVENTED_NUMBERS_HOLD })
  })

  it('a copy with no number check stays unchecked, as the piece itself was', () => {
    expect(numberCheckWithOperatorWords({ slides: [] }, ['72%'])).toBeNull()
  })
})

describe('ENG-980 — a marketing claim or number nobody gave is invented: one rewrite, then held', () => {
  const coffeePool = { sources: [], operatorTexts: ['say we make the best coffee in Dubai', 'We make the best coffee in Dubai.'], brandNames: ['Torchlight 10', 'Torchlight'], ownCopy: true }

  it('the operator\'s own "best" passes; an added "award-winning" is caught', () => {
    const claims = buildClaimWordPool(coffeePool)
    expect(claims).toEqual({ words: ['best'], names: ['Torchlight 10', 'Torchlight'], everySentence: true })
    const pool = buildNumberPool(coffeePool)
    expect(inventedFigures(deck([slide('We make the best coffee in Dubai.')]), pool, YEARS, claims)).toEqual([])
    expect(inventedFigures(deck([slide('Our award-winning coffee', 'We make the best coffee in Dubai.')]), pool, YEARS, claims))
      .toEqual([{ surface: 'award-winning', where: 'slide 1', field: 'headline' }])
  })

  it('"half" in their words becomes "60%" (or "50%") on the copy: caught', () => {
    const input = { sources: [], operatorTexts: ['Our app cuts reporting time in half.'], ownCopy: true }
    const claims = buildClaimWordPool(input)
    const pool = buildNumberPool(input)
    expect(inventedFigures(deck([slide('Our app cuts reporting time in half.')]), pool, YEARS, claims)).toEqual([])
    expect(inventedFigures(deck([slide('Reporting, faster', 'Our app cuts reporting time by 60%.')]), pool, YEARS, claims).map((found) => found.surface))
      .toEqual(['60%'])
    expect(inventedFigures(deck([slide('Our app is twice as fast.')]), pool, YEARS, claims).map((found) => found.surface)).toEqual(['twice'])
  })

  it('a news deck: only sentences where the brand speaks are read for claim words', () => {
    const input = { sources: SAQIB_SOURCES, operatorTexts: [], brandNames: ['Torchlight 10'] }
    const claims = buildClaimWordPool(input)
    expect(claims.everySentence).toBe(false)
    const pool = buildNumberPool(input)
    expect(inventedFigures(deck([slide('The biggest shift in workplace AI', 'Use rose from 35% to 38%.')]), pool, YEARS, claims)).toEqual([])
    expect(inventedFigures(deck([slide('Torchlight 10 is the best AI desk.')]), pool, YEARS, claims).map((found) => found.surface)).toEqual(['best'])
  })

  it('the hold reads the stored claim pool; a record made before it checks no claim words', async () => {
    const rewrite = vi.fn(async () => ({}))
    const result = await enforceSourceNumbers({ carouselCopy: deck([slide('Our award-winning coffee', 'We make the best coffee in Dubai.')]), pool: coffeePool, rewrite })
    expect(result?.record.status).toBe('held')
    expect(result?.record.invented).toEqual(['award-winning'])
    expect(numberCheckHold(result!.carouselCopy)?.map((found) => found.surface)).toEqual(['award-winning'])
    const legacy = { ...result!.carouselCopy, number_check: { ...result!.record, claims: undefined } }
    expect(numberCheckHold(legacy)).toEqual([])
  })

  it('the person reading a held piece is told a claim, not a figure', () => {
    expect(inventedNumbersSentence([{ surface: 'award-winning', where: 'slide 1', field: 'headline' }]))
      .toBe('A claim on it is not in its sources: "award-winning".')
    expect(inventedNumbersSentence([{ surface: '60%', where: 'slide 1', field: 'headline' }]))
      .toBe('A figure on it is not in its sources: "60%".')
  })
})

describe('ENG-987 fix-up — the operator\'s own figures are never held as invented', () => {
  // Asad's "only my figures" request, word for word (prod task 2d2b8a82, 2 Oct). Its stat blocks put
  // each figure on a line of its own above its label ("486.3K" / "TOP CONTENT VIEWS").
  const ASAD = `The operator's request:
Create a 4-SLIDE INSTAGRAM CAROUSEL for A47 News Network using ONLY the information, copy, statistics and numbers contained in the attached A47 Social Growth Report.

CRITICAL SOURCE RESTRICTION:
The attached A47 report is the ONLY source of truth.

DO NOT:
- Conduct external research
- Browse the web
- Search for additional information
- Add outside context
- Add facts from your own knowledge
- Invent statistics
- Estimate missing numbers
- Add new claims
- Fact-check or replace the report's figures with external figures

Use the report exactly as the source and keep its terminology and framing.

FORMAT:
Instagram Carousel
1080 × 1350
4 slides

REPORTING PERIOD:
8 JUNE — 30 SEPTEMBER 2026

Use the official A47 logo/brand assets provided in the attached brand materials. Keep branding consistent across all four slides.

========================================
SLIDE 1 — HERO
========================================

A47
SOCIAL GROWTH

8 JUNE — 30 SEPTEMBER 2026

1.24M
REPORTED CROSS-PLATFORM VIEWS

327
CONTENT PIECES SHIPPED

Keep 1.24M as the dominant visual element.

Do not change:
“REPORTED CROSS-PLATFORM VIEWS”

Do NOT call these “unique views”.

========================================
SLIDE 2 — AUDIENCE + CONTENT
========================================

87.9K
TOTAL SOCIAL FOLLOWERS

As of 30 September 2026

Directly underneath 87.9K, show small recognizable platform icons/symbols for:

Instagram · Facebook · TikTok · YouTube · X

Do NOT show individual follower counts.

Then show:

327
CONTENT PIECES SHIPPED

196 CAROUSELS · 131 REELS

Important:
The total is 327.
Do NOT use 321.

Make the relationship visually clear:

327 Total Pieces
196 Carousels
131 Reels

========================================
SLIDE 3 — PERFORMANCE
========================================

486.3K
TOP CONTENT VIEWS

Cybercab — Instagram

Then show the second metric separately:

+3,428%
INSTAGRAM ENGAGEMENT GROWTH

vs. pre-strategy period

IMPORTANT:
Keep 486.3K and +3,428% visually separate.

Do NOT imply that +3,428% belongs to the Cybercab post.

Do NOT add any other statistics.

========================================
SLIDE 4 — THE TAKEAWAY
========================================

Do NOT repeat the entire KPI list.

Instead, create a concise executive closing slide using only information already established in the report.

Headline:

WHAT CHANGED

Then use these three short sections:

REACH EXPANDED

1.24M reported cross-platform views

AUDIENCE SCALE

87.9K total social followers

CONTENT SCALED

327 pieces shipped
196 Carousels · 131 Reels

Then finish with:

SHORT-FORM VIDEO EMERGED AS THE STRONGEST GROWTH DRIVER

Keep this as the final visual takeaway.

Do not add any new statistics or claims.

========================================
DESIGN DIRECTION
========================================

Create a consistent A47 editorial/news visual system across all four slides.

Style:
- Premium
- Bold
- Minimal
- Modern
- Editorial
- High-impact
- Boardroom-quality
- Instagram-native

Use:
- Strong typographic hierarchy
- Large numerical treatment
- Clean grid
- Plenty of negative space
- Consistent margins
- Consistent typography
- Consistent A47 branding

Use the official A47 logo consistently but subtly.

Do not overcrowd the slides.

The numbers should be readable immediately on a mobile screen.

Avoid:
- Excessive text
- Long paragraphs
- Unnecessary charts
- Decorative clutter
- Generic stock visuals
- External images
- External facts

========================================
FINAL COPY CHECK
========================================

Before finalizing, verify these exact figures:

1.24M
REPORTED CROSS-PLATFORM VIEWS

87.9K
TOTAL SOCIAL FOLLOWERS

327
CONTENT PIECES SHIPPED

196 CAROUSELS · 131 REELS

486.3K
TOP CONTENT VIEWS
Cybercab — Instagram

+3,428%
INSTAGRAM ENGAGEMENT GROWTH
vs. pre-strategy period

Do not alter, round, reinterpret or replace these figures.

FINAL RESTRICTION:
NO EXTERNAL RESEARCH.
NO WEB SEARCH.
NO OUTSIDE INFORMATION.
NO NEW STATISTICS.
NO INVENTED DATA.

Build the entire carousel strictly from the attached A47 report.`
  // The copy staging piece ee76780e saved from it (3 Oct), which was held on "486.3K".
  const asadDeck = (extra: ReturnType<typeof slide>[] = []) => deck([
    slide('A47\nSOCIAL GROWTH\n8 JUNE — 30 SEPTEMBER 2026\n1.24M\nREPORTED CROSS-PLATFORM VIEWS\n327\nCONTENT PIECES SHIPPED'),
    slide('87.9K', 'TOTAL SOCIAL FOLLOWERS\nAs of 30 September 2026\nInstagram · Facebook · TikTok · YouTube · X\n\n327\nCONTENT PIECES SHIPPED\n196 CAROUSELS · 131 REELS'),
    slide('486.3K', 'TOP CONTENT VIEWS\nCybercab — Instagram\n\n+3,428%\nINSTAGRAM ENGAGEMENT GROWTH\nvs. pre-strategy period'),
    slide('WHAT CHANGED', 'REACH EXPANDED\n1.24M reported cross-platform views\n\nAUDIENCE SCALE\n87.9K total social followers\n\nCONTENT SCALED\n327 pieces shipped\n196 Carousels · 131 Reels\n\nSHORT-FORM VIDEO EMERGED AS THE STRONGEST GROWTH DRIVER'),
    ...extra,
  ], 'A47 SOCIAL GROWTH\n\n8 JUNE — 30 SEPTEMBER 2026\n\n1.24M reported cross-platform views. 87.9K total social followers as of 30 September 2026. 327 content pieces shipped: 196 Carousels · 131 Reels.\n\nCybercab — Instagram recorded 486.3K top content views. Instagram engagement growth was +3,428% vs. pre-strategy period.\n\nSHORT-FORM VIDEO EMERGED AS THE STRONGEST GROWTH DRIVER')
  const input: NumberPoolInput = { sources: [], operatorTexts: [ASAD], brandNames: ['Torchlight 10'], ownCopy: true }

  it('the stored deck passes: "486.3K" in the caption is his, though no word sits beside it in his message', () => {
    expect(inventedFigures(asadDeck(), buildNumberPool(input), YEARS, buildClaimWordPool(input))).toEqual([])
  })

  it('every figure of his passes where the slides name it — 1.24M, 327, 87.9K, 196/131, 486.3K, +3,428%, 321', () => {
    const pool = buildNumberPool(input)
    for (const line of [
      'Reported cross-platform views hit 1.24M.', '327 content pieces shipped.', 'Total social followers reached 87.9K.',
      'That split was 196 carousels and 131 reels.', 'Top content views: 486.3K.',
      'Instagram engagement grew +3,428%.', 'Do not use 321.',
    ]) {
      expect(inventedFigures(deck([slide('Growth', line)]), pool, YEARS), line).toEqual([])
    }
  })

  it('a planted figure he never gave is still held, and so is his own figure under a label it never had', () => {
    const pool = buildNumberPool(input)
    const found = inventedFigures(asadDeck([slide('Watch time', 'Watch time rose to 512.7K hours, up 64%.')]), pool, YEARS)
    expect(found.map((figure) => figure.surface)).toEqual(['512.7K', '64%'])
    // The shared-word rule still stands: his "486.3K" (top content views) does not vouch for revenue.
    expect(inventedFigures(deck([slide('Revenue', 'Revenue reached 486.3K dollars.')]), pool, YEARS).map((figure) => figure.surface)).toEqual(['486.3K dollars'])
  })

  it('a word-less line takes only its neighbours\' words, never the whole text: the Saqib 45% stays caught', () => {
    const pool = buildNumberPool({ sources: [{ excerpt: `Workload\n45%\nnow too busy to deliver meaningful results\n\n${SAQIB_SOURCES[0].excerpt}` }], operatorTexts: [] })
    const copy = deck([slide('45% of workers use AI their employer never approved.')])
    expect(inventedFigures(copy, pool, YEARS).map((figure) => figure.surface)).toEqual(['45%'])
    expect(inventedFigures(deck([slide('Busy teams', '45% are too busy to deliver results.')]), pool, YEARS)).toEqual([])
  })

  it('a figure in a script without spaces borrows no words: membership decides, as before', () => {
    const pool = buildNumberPool({ sources: [], operatorTexts: ['Key highlights\n粉丝增长了45%\nPlease keep the tone premium'] })
    expect(inventedFigures(deck([slide('Growth', 'Followers grew 45%.')]), pool, YEARS)).toEqual([])
  })

  it('the run holds nothing, and the gates re-reading the stored pool agree', async () => {
    const rewrite = vi.fn()
    const result = await enforceSourceNumbers({ carouselCopy: asadDeck(), pool: input, rewrite })
    expect(rewrite).not.toHaveBeenCalled()
    expect(result?.record).toMatchObject({ status: 'passed', holdReason: null, invented: [] })
    expect(numberCheckHold(result!.carouselCopy)).toEqual([])
  })
})
