import { describe, expect, it } from 'vitest'

import { HELD_REASONS, weeklyReviewWindowSchema, type WeeklyReviewWindow } from '@/lib/editorial/types'

import { bucketLabel, planDateShort, readAudienceLine, readAudienceRegion, readScanLines, readUnreportedStories } from '../today-copy'
import {
  bucketSentence,
  costSentence,
  cumulativeSentence,
  failureSentences,
  formatFallbackSentence,
  gatesSentence,
  heldReasonPhrase,
  heldSentences,
  minutesPhrase,
  riskSentence,
  unreadLead,
  weekHeading,
  whatRanSentence,
} from '../weekly-review-copy'

/**
 * ENG-539 (ENG-529 U8) — the sentences the weekly review says.
 *
 * These are assertions about MEANING, not about wording: that the denominator is stated, that zero
 * unread days does not read the same as nothing going out, that a held reason a client has never
 * seen still renders as something. A test that pinned exact prose would go red on a copy edit and
 * teach the next person to update the string without reading it.
 */

function window(overrides: Partial<WeeklyReviewWindow> = {}): WeeklyReviewWindow {
  return weeklyReviewWindowSchema.parse({ from: '2026-08-31', to: '2026-09-06', ...overrides })
}

describe('the one number, and its denominator', () => {
  it('names the days that WENT OUT, never a bare seven', () => {
    const lead = unreadLead(window({ days_confirmed_by_human: 3, days_confirmed_by_silence: 2, days_planned: 7 }))

    expect(lead.value).toBe('2')
    // The denominator is in the sentence. "2 of 7" is ambiguous — seven calendar days, or seven that
    // produced something? A day the routine never planned did not go out unread.
    expect(lead.caption).toContain('of the 5 days that went out')
    expect(lead.caption).toContain('without anyone looking')
  })

  it('says someone looked at every card, rather than printing a bare 0', () => {
    const lead = unreadLead(window({ days_confirmed_by_human: 5, days_confirmed_by_silence: 0, days_planned: 7 }))

    expect(lead.value).toBe('0')
    // A bare 0 with the same caption would read as "0 days went out", which is the opposite fact.
    expect(lead.caption).toMatch(/answered every card/i)
  })

  it('distinguishes "nothing went out" from "nothing was planned"', () => {
    const nothingWentOut = unreadLead(window({ days_planned: 4 }))
    expect(nothingWentOut.caption).toContain('out of 4 days planned')

    const nothingPlanned = unreadLead(window({ days_planned: 0 }))
    expect(nothingPlanned.caption).toMatch(/planned nothing at all/)
  })

  it('uses singular English for one day', () => {
    const lead = unreadLead(window({ days_confirmed_by_human: 0, days_confirmed_by_silence: 1, days_planned: 1 }))
    expect(lead.caption).toContain('of the 1 day that went out')
  })
})

describe('the cumulative sentence, which is never optional', () => {
  it('names the date the routine started and states the total', () => {
    const sentence = cumulativeSentence(
      window({ days_confirmed_by_human: 12, days_confirmed_by_silence: 9, pieces_published: 61 }),
      '2026-08-10',
    )
    expect(sentence).toContain('10 August 2026')
    expect(sentence).toContain('21 days have gone out')
    expect(sentence).toContain('9 of them went out without anyone looking')
    expect(sentence).toContain('61 pieces have been published')
  })

  it('says how far back it can see when the read was capped', () => {
    const sentence = cumulativeSentence(
      window({ days_confirmed_by_human: 1, days_confirmed_by_silence: 0, pieces_published: 3, truncated: true }),
      '2024-01-01',
    )
    // A cumulative total quietly missing its oldest months is a number the team would spend against.
    expect(sentence).toContain('last two years')
  })

  it('still says the three-week rule when nothing has gone out at all', () => {
    expect(cumulativeSentence(window(), '2026-09-01')).toMatch(/three is the minimum/)
  })
})

describe('what ran', () => {
  it('accounts for every planned day', () => {
    const sentence = whatRanSentence(
      window({
        days_planned: 7,
        days_confirmed_by_human: 3,
        days_confirmed_by_silence: 2,
        days_empty: 1,
        days_failed: 1,
      }),
    )
    expect(sentence).toContain('7 days were planned')
    expect(sentence).toContain('5 went out')
    expect(sentence).toContain('1 had nothing worth posting')
    expect(sentence).toContain('1 morning run broke')
  })

  it('ENG-1007 — a day held because nobody approved it is held, not "went out"', () => {
    const sentence = whatRanSentence(
      window({ days_planned: 2, days_confirmed_by_human: 1, days_held_unapproved: 1 }),
    )
    expect(sentence).toContain('1 went out')
    expect(sentence).toContain('1 was held because nobody approved it')
  })

  it('says plainly that nothing ran, rather than printing seven zeroes', () => {
    expect(whatRanSentence(window())).toMatch(/did not plan a day/)
  })
})

describe('held, failed, and made as something else', () => {
  it('has a clause for every reason the card knows how to say', () => {
    // The card (`today-copy.ts`) and the report must not know different sets of held reasons: a
    // reason added to one and not the other ships as raw database text in a client's report.
    // ENG-1005 — both read `HELD_REASON_COPY`; this pins that every reason has its own clause.
    for (const reason of Object.values(HELD_REASONS)) {
      expect(heldReasonPhrase(reason)).not.toBe(reason)
    }
  })

  it('renders a reason it has never heard of, rather than nothing', () => {
    expect(heldReasonPhrase('some_new_reason')).toBe('some_new_reason')
    const sentences = heldSentences(window({ held_reasons: [{ key: 'some_new_reason', count: 2 }] }))
    expect(sentences[0]).toContain('2 pieces were held because some_new_reason')
  })

  it('prints a failure in the run’s own words', () => {
    const sentences = failureSentences(
      window({ failure_reasons: [{ key: 'Instagram rejected the carousel', count: 2 }] }),
    )
    expect(sentences[0]).toContain('Instagram rejected the carousel')
  })

  it('names the format that was approved and the one that was made', () => {
    const sentence = formatFallbackSentence({
      headline: 'Ports deal explained',
      planned: 'clip_reel',
      delivered: 'carousel',
    })
    expect(sentence).toContain('Ports deal explained')
    expect(sentence).toContain('clip reel')
    expect(sentence).toContain('carousel')
  })

  it('says what became of the risky picks', () => {
    const sentence = riskSentence(
      window({ risk_flagged: { total: 3, published: 1, held: 2, dropped: 0, other: 0 } }),
    )
    expect(sentence).toContain('3 picks were flagged as risky')
    expect(sentence).toContain('1 went out')
    expect(sentence).toContain('2 were held')
  })

  it('says nothing at all when nothing was risky', () => {
    expect(riskSentence(window())).toBeNull()
  })

  it('names the gate in the words the card uses, not its code', () => {
    const sentence = gatesSentence(window({ rejection_gates: [{ key: 'G2', count: 7 }] }))
    expect(sentence).toContain('The sourcing is not strong enough')
    expect(sentence).toContain('7 stories')
  })

  it('prints an unknown gate code rather than an empty sentence', () => {
    expect(gatesSentence(window({ rejection_gates: [{ key: 'G9', count: 1 }] }))).toContain('G9')
  })
})

describe('cost', () => {
  it('reports the week and the total', () => {
    const week = window({ cost: { credits: 12, vendor_usd: 1.2, vendor_calls: 4, ledger_usd: 0.2, ledger_rows: 3, runs_counted: 40, partial: false } })
    const cumulative = window({ cost: { credits: 61, vendor_usd: 8, vendor_calls: 20, ledger_usd: 1, ledger_rows: 12, runs_counted: 200, partial: false } })

    const sentence = costSentence(week, cumulative)
    expect(sentence).toContain('$0.12 of usage')
    expect(sentence).toContain('$1.40')
    expect(sentence).toContain('$9.00')
  })

  it('admits when the total is a floor', () => {
    const week = window({ cost: { credits: 1, vendor_usd: 0.1, vendor_calls: 1, ledger_usd: 0, ledger_rows: 0, runs_counted: 5, partial: false } })
    const cumulative = window({ cost: { credits: 500, vendor_usd: 90, vendor_calls: 900, ledger_usd: 0, ledger_rows: 0, runs_counted: 500, partial: true } })

    expect(costSentence(week, cumulative)).toContain('the true total is higher')
  })

  it('says nothing when there is nothing to say', () => {
    expect(costSentence(window(), window())).toBeNull()
  })
})

describe('small formatters', () => {
  it('reads a duration the way a person would say it', () => {
    expect(minutesPhrase(0.4)).toBe('under a minute')
    expect(minutesPhrase(1)).toBe('about 1 minute')
    expect(minutesPhrase(42)).toBe('about 42 minutes')
    expect(minutesPhrase(120)).toBe('about 2 hours')
    expect(minutesPhrase(200)).toBe('about 3 hours 20 minutes')
    expect(minutesPhrase(null)).toBeNull()
  })

  it('renders the week as a range in the same date style as the history strip', () => {
    // Asserted against `planDateShort` itself rather than against a typed-out string: the strip and
    // the review heading must stay one date style, and pinning the prose here would let one of them
    // move while this test kept agreeing with the old spelling.
    expect(weekHeading('2026-08-31', '2026-09-06')).toBe(
      `${planDateShort('2026-08-31')} – ${planDateShort('2026-09-06')}`,
    )
    expect(weekHeading('2026-08-31', null)).toBe(planDateShort('2026-08-31'))
    expect(weekHeading(null, null)).toBe('Weekly review')
  })
})

describe('bucket labels follow the region the plan was made under (ENG-642)', () => {
  it('the UAE reads the labels it always has; a London desk reads "Business & money" for the same code', () => {
    expect(bucketLabel('gcc_hustle')).toBe('GCC hustle')
    expect(bucketLabel('gcc_hustle', null)).toBe('GCC hustle')
    expect(bucketLabel('gcc_hustle', 'UAE')).toBe('GCC hustle')
    expect(bucketLabel('gcc_hustle', 'UK')).toBe('Business & money')
    expect(bucketLabel('daily_brief', 'US')).toBe('Daily brief')
    // A code nobody has heard of still renders, whatever the region.
    expect(bucketLabel('something_new', 'UK')).toBe('something new')
  })

  it('the weekly review labels by the region recorded on its window, not the routine', () => {
    const uk = window({ pieces_planned: 4, by_bucket: [{ key: 'gcc_hustle', planned: 3, published: 2 }, { key: 'daily_brief', planned: 1, published: 1 }], audience_region: 'UK' })
    expect(bucketSentence(uk)).toBe('Most of it was Business & money — 3 of 4.')
    const older = window({ pieces_planned: 4, by_bucket: [{ key: 'gcc_hustle', planned: 4, published: 2 }] })
    expect(bucketSentence(older)).toBe('Everything was GCC hustle.')
  })

  it('reads the region off a plan context, and says who the morning was judged for', () => {
    expect(readAudienceRegion({ audience_region: 'UK' })).toBe('UK')
    expect(readAudienceRegion({ audience_region: 'MARS' })).toBeNull()
    expect(readAudienceRegion({})).toBeNull()
    expect(readAudienceLine({ audience_region: 'UK', audience_label: 'Mid-career product and strategy professionals at banks and fintechs', audience_source: 'guideline' }))
      .toBe('Judged for Mid-career product and strategy professionals at banks and fintechs, in the UK — from your brand book.')
    expect(readAudienceLine({ audience_region: 'UAE', audience_label: 'UAE residents', audience_source: 'routine' })).toBe('Judged for UAE residents, in the UAE — as you set it on step 1.')
    expect(readAudienceLine({ audience_region: 'GLOBAL', audience_label: '', audience_source: 'none' })).toBe('Judged for the readers, worldwide.')
    expect(readAudienceLine({})).toBeNull()
  })
})

describe('the web line on the receipt, and a story the press has (ENG-643)', () => {
  it('says what was searched and confirmed, and a failed search is a failure — never "nothing trending"', () => {
    const ok = readScanLines({ scan_summaries: [{ platform: 'web', platform_label: 'The web', status: 'ok', topics_found: 1, note: 'searched 3 watch-list stories; 1 confirmed by a publication you read; 1 reported elsewhere' }] })
    expect(ok).toEqual(['The web: searched 3 watch-list stories; 1 confirmed by a publication you read; 1 reported elsewhere.'])
    const none = readScanLines({ scan_summaries: [{ platform: 'web', platform_label: 'The web', status: 'ok', topics_found: 0, note: 'searched 2 watch-list stories; 0 confirmed by a publication you read' }] })
    expect(none[0]).not.toMatch(/nothing trending/)
    expect(none[0]).toBe('The web: searched 2 watch-list stories; 0 confirmed by a publication you read.')
    const failed = readScanLines({ scan_summaries: [{ platform: 'web', platform_label: 'The web', status: 'error: the search was unavailable', topics_found: 0, note: '2 watch-list stories could not be searched' }] })
    expect(failed).toEqual(['The web: could not be searched — 2 watch-list stories could not be searched.'])
  })

  it('a story reported by an outlet the client does not read carries the outlet and a safe link', () => {
    const [story] = readUnreportedStories({ unreported_social: [{ title: 'Hedge funds open offices in Greece', accounts: ['@bloombergbusiness'], firstBy: '@bloombergbusiness', topEngagement: 12400, postUrl: 'https://instagram.com/p/x', firstPostedAt: null, reportedBy: { publisher: 'Reuters', url: 'https://www.reuters.com/x', publishedAt: null } }] })
    expect(story.reportedBy).toEqual({ publisher: 'Reuters', url: 'https://www.reuters.com/x' })
    const [unsafe] = readUnreportedStories({ unreported_social: [{ title: 'x', accounts: ['@a'], firstBy: '@a', topEngagement: null, postUrl: '', firstPostedAt: null, reportedBy: { publisher: 'Reuters', url: 'javascript:alert(1)' } }] })
    expect(unsafe.reportedBy).toBeNull()
  })
})
