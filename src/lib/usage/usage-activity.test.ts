import { describe, expect, it } from 'vitest'
import {
  activityCostLabel,
  activityTitle,
  formatWeekShare,
  parseChargeRef,
  sumCharge,
  usageActivityCsv,
  usageCategory,
  type UsageActivityItem,
  type UsageChargeRow,
} from './usage-activity'

function charge(over: Partial<UsageChargeRow> = {}): UsageChargeRow {
  return {
    ref: 'mr:1', created_at: '2026-10-24T08:00:00Z', period_start: '2026-10-20T00:00:00Z',
    weekly_cents: 0, extra_cents: 0, returned_weekly: 0, expired_weekly: 0, returned_extra: 0, ...over,
  }
}

function item(over: Partial<UsageActivityItem> = {}): UsageActivityItem {
  return {
    id: 'mr:1', at: '2026-10-24T08:00:00Z', kind: 'job', category: 'video', title: 'Seedance 2.5 video', detail: '5s @ 480p',
    weeklyCents: 0, extraCents: 0, unsplitCents: 0, returnedInFull: false, resultHref: null, ledgerId: 'l1', hasRequestDetails: true, ...over,
  }
}

describe('usageCategory', () => {
  it('trusts the media request kind, then reads the description', () => {
    expect(usageCategory('anything', 'video')).toBe('video')
    expect(usageCategory('AI Image generation: 1 image(s)', 'image')).toBe('image')
    expect(usageCategory('Seedance 2.5 video — 4s @ 480p — 146 cents of usage')).toBe('video')
    expect(usageCategory('AI Voice — 17 characters (qwen3-tts-flash/Andre)')).toBe('voice')
    expect(usageCategory('Music generation')).toBe('music')
    expect(usageCategory('Sound Scene generation')).toBe('music')
    expect(usageCategory('Video Enhance — 27 cents held, settled to the exact cost')).toBe('prompt')
    expect(usageCategory('Power Studio prompt chat — anthropic/claude-opus-4')).toBe('prompt')
    expect(usageCategory('Temporary Seedream layer decomposition reservation')).toBe('image')
    expect(usageCategory('Something new')).toBe('other')
  })

  it('files Mission Control work under Mission Control even when it names a reel or carousel', () => {
    expect(usageCategory('Carousel (Mission Control)')).toBe('agent')
    expect(usageCategory('Style-matched reel (make_reel), up to 1 video page')).toBe('agent')
    expect(usageCategory('Research a topic (Mission Control)')).toBe('agent')
  })
})

describe('activityTitle', () => {
  it('drops amounts, internal model ids, tool names and hold wording', () => {
    expect(activityTitle('Seedance 2.5 video — 4s @ 480p — 146 cents of usage', 'Usage')).toEqual({ title: 'Seedance 2.5 video', detail: '4s @ 480p' })
    expect(activityTitle('AI Voice — 17 characters (qwen3-tts-flash/Andre)', 'Usage')).toEqual({ title: 'AI Voice', detail: '17 characters' })
    expect(activityTitle('Style-matched reel (make_reel), up to 1 video page', 'Usage').title).toBe('Style-matched reel, up to 1 video page')
    expect(activityTitle('Video Enhance — 27 cents held, settled to the exact cost', 'Usage')).toEqual({ title: 'Video Enhance', detail: null })
    expect(activityTitle('Temporary Seedream layer decomposition reservation', 'Usage').title).toBe('Seedream layer decomposition')
    expect(activityTitle('AI Image generation: 1 image(s)', 'Usage')).toEqual({ title: 'AI image', detail: null })
    expect(activityTitle('AI Image generation: 4 image(s)', 'Usage')).toEqual({ title: 'AI image', detail: '4 images' })
    expect(activityTitle(null, 'Usage')).toEqual({ title: 'Usage', detail: null })
    // Only bracketed amounts and "N cents of usage" go: the conversion note keeps its words.
    expect(activityTitle('Switch to usage: 30 credits became $4.50 of extra usage', 'Usage').title).toBe('Switch to usage: 30 credits became $4.50 of extra usage')
    expect(activityTitle('Showcase rerun — seedance-2-5 1080p 30s (5539 credits)', 'Usage').detail).toBe('seedance-2-5 1080p 30s')
  })
})

describe('sumCharge', () => {
  it('nets holds and returns per bucket across every week the ref touched', () => {
    const total = sumCharge([
      charge({ weekly_cents: 60, extra_cents: 40, returned_weekly: 10, returned_extra: 15, created_at: '2026-10-24T08:00:00Z' }),
      charge({ weekly_cents: 20, expired_weekly: 5, created_at: '2026-10-23T08:00:00Z' }),
    ])
    expect(total).toEqual({ at: '2026-10-23T08:00:00Z', weeklyCents: 65, extraCents: 25, heldCents: 120 })
  })
})

describe('parseChargeRef', () => {
  it('splits media request refs from dedupe refs of any prefix', () => {
    expect(parseChargeRef('mr:abc')).toEqual({ mediaRequestId: 'abc', dedupeId: null })
    expect(parseChargeRef('se:def')).toEqual({ mediaRequestId: null, dedupeId: 'def' })
    expect(parseChargeRef('nonsense')).toEqual({ mediaRequestId: null, dedupeId: null })
  })
})

describe('costs — the week as a share, never dollars (ENG-1637)', () => {
  it('formats a share of the week', () => {
    expect(formatWeekShare(68, 375)).toBe('18% of week')
    expect(formatWeekShare(2, 375)).toBe('<1% of week')
    expect(formatWeekShare(0, 375)).toBeNull()
    expect(formatWeekShare(50, 0)).toBeNull()
  })

  it('labels weekly, extra, split, returned, added and unlimited rows', () => {
    expect(activityCostLabel(item({ weeklyCents: 68 }), 375)).toBe('18% of week')
    expect(activityCostLabel(item({ extraCents: 101 }), 375)).toBe('$1.01 extra usage')
    expect(activityCostLabel(item({ weeklyCents: 30, extraCents: 101 }), 375)).toBe('8% of week + $1.01 extra usage')
    expect(activityCostLabel(item({ returnedInFull: true }), 375)).toBe('Returned in full')
    expect(activityCostLabel(item({ kind: 'added', extraCents: 10000 }), 375)).toBe('+$100.00 extra usage')
    expect(activityCostLabel(item({ kind: 'added', extraCents: -500 }), 375)).toBe('−$5.00 extra usage')
    expect(activityCostLabel(item({ unsplitCents: 53 }), 375)).toBe('Not charged (unlimited)')
  })

  it('never writes the weekly part in dollars, on the page or in the CSV', () => {
    const rows = [item({ weeklyCents: 68 }), item({ id: 'mr:2', weeklyCents: 30, extraCents: 101 })]
    for (const row of rows) expect(activityCostLabel(row, 375)).not.toMatch(/\$0\.(68|30)/)
    const csv = usageActivityCsv(rows, 375)
    expect(csv).not.toMatch(/\$0\.(68|30)/)
    expect(csv.split('\n')[0]).toBe('Date,Type,Item,Details,Share of week,Extra usage,Note')
    expect(csv).toContain('Videos,Seedance 2.5 video,5s @ 480p,18% of week,,')
    expect(csv).toContain('8% of week,$1.01,')
  })

  it('quotes CSV cells that hold commas or quotes', () => {
    expect(usageActivityCsv([item({ title: 'Reel, "short"' })], 375)).toContain('"Reel, ""short"""')
  })
})

describe('activity cursor', () => {
  it('round-trips a row and refuses anything else', async () => {
    const { decodeActivityCursor, encodeActivityCursor } = await import('./load-usage-activity')
    const row = { created_at: '2026-10-07T16:27:53.674141+00:00', id: '11111111-1111-4111-8111-111111111111' }
    expect(decodeActivityCursor(encodeActivityCursor(row))).toEqual({ at: row.created_at, id: row.id })
    for (const bad of ['', 'nope', '2026-10-07T16:27:53Z', '2026-10-07T16:27:53Z~not-a-uuid', 'x~11111111-1111-4111-8111-111111111111', `${row.created_at}~${row.id}~extra`]) {
      expect(decodeActivityCursor(bad)).toBeNull()
    }
  })
})

describe('review fixes (ENG-1637)', () => {
  it('rounds a share down like the week bar, and scales an overfull split bar', async () => {
    const { formatWeekShare, splitBarWidths } = await import('./usage-activity')
    expect(formatWeekShare(149, 375)).toBe('39% of week')
    expect(splitBarWidths([300, 150], 375)).toEqual([expect.closeTo(66.67, 1), expect.closeTo(33.33, 1)])
    expect(splitBarWidths([75, 75], 375)).toEqual([20, 20])
  })

  it('says "weekly usage" when there is no current limit to measure against', () => {
    expect(activityCostLabel(item({ weeklyCents: 68 }), null)).toBe('weekly usage')
    expect(activityCostLabel(item({ weeklyCents: 68, extraCents: 50 }), 0)).toBe('weekly usage + $0.50 extra usage')
  })

  it('keeps spreadsheet formulas out of the CSV', () => {
    const csv = usageActivityCsv([item({ title: '=HYPERLINK("x")', kind: 'added', extraCents: 500 })], 375)
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(csv).toContain(",'+$5.00,")
  })

  it('refuses a cursor whose time could break the filter', async () => {
    const { decodeActivityCursor } = await import('./load-usage-activity')
    expect(decodeActivityCursor('2026-10-24"~11111111-1111-4111-8111-111111111111')).toBeNull()
    expect(decodeActivityCursor('2026-10-24T08:00:00.000Z~11111111-1111-4111-8111-111111111111')).not.toBeNull()
    expect(decodeActivityCursor('2026-10-07 16:27:53.674141+00~11111111-1111-4111-8111-111111111111')).not.toBeNull()
  })
})
