import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'haiku',
  callOpenRouterWithFinishReason: vi.fn(),
}))

import {
  buildClaimWordPool,
  buildNumberPool,
  enforceSourceNumbers,
  inventedFigures,
  INVENTED_NUMBERS_HOLD,
  inventedNumbersSentence,
  numberCheckHold,
  numberCheckWithOperatorWords,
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
