import { describe, expect, it } from 'vitest'

import {
  LATEST_WINDOW_DAYS,
  MAX_REQUESTED_WINDOW_DAYS,
  NEWS_DEFAULT_WINDOW_DAYS,
  NOTHING_NEW_PREFIX,
  RECENT_WINDOW_DAYS,
  TODAY_WINDOW_DAYS,
  WEEK_WINDOW_DAYS,
  YEAR_WINDOW_DAYS,
  buildNothingNewMessage,
  clampWindowDays,
  detectRecency,
  effectiveResearchPosture,
  formatDateInTimezone,
  isWiderWindow,
  nextLadderStep,
  nextLadderStepWithin,
  parseNothingNewFinding,
  resolveTimezone,
  resolveWindowDays,
  studioSearchWindowDays,
  unattendedStrictWindowDays,
  windowStartDate,
} from '@/lib/ai/recency-window'

/** A fixed instant for every test — the mapping is a spec, and a spec measured against a live clock
 *  is a spec that changes at midnight. 2026-08-18T04:00Z is 12:00 in Kuala Lumpur. */
const NOW = new Date('2026-08-18T04:00:00.000Z')

const daysFor = (message: string) => detectRecency(message, NOW).requestedDays

describe('detectRecency — the word map (R3, R14 / AE5, AE8)', () => {
  it('maps English time words to their windows', () => {
    expect(daysFor('what happened today')).toBe(TODAY_WINDOW_DAYS)
    expect(daysFor('any breaking news on the floods')).toBe(TODAY_WINDOW_DAYS)
    expect(daysFor('the latest on the DAP convention')).toBe(LATEST_WINDOW_DAYS)
    expect(daysFor('what was just announced')).toBe(LATEST_WINDOW_DAYS)
    expect(daysFor('coverage from this week')).toBe(WEEK_WINDOW_DAYS)
    expect(daysFor('the recent malaysia DAP convention')).toBe(RECENT_WINDOW_DAYS)
    expect(daysFor('what has been happening lately')).toBe(RECENT_WINDOW_DAYS)
  })

  it.each([
    ['ms', 'tulis artikel tentang berita terkini', LATEST_WINDOW_DAYS],
    ['ms', 'apa yang berlaku hari ini', TODAY_WINDOW_DAYS],
    ['ms', 'liputan minggu ini', WEEK_WINDOW_DAYS],
    ['id', 'berita terbaru soal banjir', LATEST_WINDOW_DAYS],
    ['id', 'apa yang terjadi belakangan ini', RECENT_WINDOW_DAYS],
    ['ar', 'اكتب مقالا عن آخر الأخبار', LATEST_WINDOW_DAYS],
    ['ar', 'ماذا حدث اليوم', TODAY_WINDOW_DAYS],
    ['ur', 'تازہ ترین خبریں', LATEST_WINDOW_DAYS],
    ['ur', 'آج کیا ہوا', TODAY_WINDOW_DAYS],
    ['ta', 'சமீபத்திய செய்திகள்', LATEST_WINDOW_DAYS],
    ['ta', 'இன்று என்ன நடந்தது', TODAY_WINDOW_DAYS],
    ['zh', '写一篇关于最新消息的文章', LATEST_WINDOW_DAYS],
    ['zh', '今天发生了什么', TODAY_WINDOW_DAYS],
    ['hi', 'नवीनतम खबरें', LATEST_WINDOW_DAYS],
    ['bn', 'সর্বশেষ খবর', LATEST_WINDOW_DAYS],
    ['fr', 'les dernières nouvelles sur le budget', LATEST_WINDOW_DAYS],
    ['fr', "qu'est-ce qui s'est passé aujourd'hui", TODAY_WINDOW_DAYS],
    ['es', 'lo último sobre las elecciones', LATEST_WINDOW_DAYS],
    ['es', 'qué pasó hoy', TODAY_WINDOW_DAYS],
  ])('AE8 — %s time words bind the same as English: %s', (_lang, message, expected) => {
    expect(daysFor(message)).toBe(expected)
  })

  it('AE5 — an empty message carries no time words at all', () => {
    const detection = detectRecency('', NOW)
    expect(detection.timeWordsPresent).toBe(false)
    expect(detection.requestedDays).toBeNull()
    expect(detection.source).toBe('none')
  })

  it('AE5 — no time words means the posture default: 7 days in news, no window in evergreen', () => {
    const detection = detectRecency('write about the Malaysian palm oil industry', NOW)
    expect(detection.timeWordsPresent).toBe(false)
    expect(resolveWindowDays(detection, 'current_news')).toBe(NEWS_DEFAULT_WINDOW_DAYS)
    expect(resolveWindowDays(detection, 'evergreen')).toBeNull()
  })

  it('a time-word window survives BOTH postures — the operator outranks the workspace default', () => {
    const detection = detectRecency('the latest on this', NOW)
    expect(resolveWindowDays(detection, 'current_news')).toBe(LATEST_WINDOW_DAYS)
    expect(resolveWindowDays(detection, 'evergreen')).toBe(LATEST_WINDOW_DAYS)
  })

  it('does not match a time word inside a longer word', () => {
    expect(detectRecency('the recentre of the building', NOW).timeWordsPresent).toBe(false)
    expect(detectRecency('a todayish feeling', NOW).timeWordsPresent).toBe(false)
  })
})

describe('detectRecency — precedence (R3)', () => {
  it('a parsed explicit phrase beats the word map', () => {
    const detection = detectRecency('recent developments since 2024', NOW)
    expect(detection.source).toBe('explicit_phrase')
    // "recent" alone would have been 30 days; the phrase is far wider and it wins on specificity.
    expect(detection.requestedDays).toBeGreaterThan(RECENT_WINDOW_DAYS)
  })

  it('among word-map matches the WIDEST wins', () => {
    const detection = detectRecency("today's take on the latest saga", NOW)
    expect(detection.source).toBe('word_map')
    expect(detection.requestedDays).toBe(LATEST_WINDOW_DAYS)
  })

  it('parses relative spans in hours, days, weeks and months', () => {
    expect(daysFor('anything in the last 48 hours')).toBe(2)
    expect(daysFor('coverage from the past 10 days')).toBe(10)
    expect(daysFor('the last 2 weeks')).toBe(14)
    expect(daysFor('over the last 3 months')).toBe(90)
  })

  it('"since August" resolves to the most recent August that has already started', () => {
    // NOW is 18 August 2026 at 04:00Z, so the phrase means 1 August 2026 — 17.2 days back, and the
    // span is rounded UP so the window covers the whole of the day the operator named.
    expect(daysFor('developments since August')).toBe(18)
  })

  it('parses an ISO date after "since"', () => {
    expect(daysFor('everything since 2026-08-01')).toBe(18)
  })
})

describe('the ladder and the clamp (R4, R5)', () => {
  it('a step advances to the next rung STRICTLY larger than the current window', () => {
    expect(nextLadderStep(LATEST_WINDOW_DAYS)).toBe(WEEK_WINDOW_DAYS)
    expect(nextLadderStep(WEEK_WINDOW_DAYS)).toBe(RECENT_WINDOW_DAYS)
    expect(nextLadderStep(RECENT_WINDOW_DAYS)).toBe(YEAR_WINDOW_DAYS)
    expect(nextLadderStep(YEAR_WINDOW_DAYS)).toBeNull()
  })

  it('the ladder is exhausted once the window is unbounded', () => {
    expect(nextLadderStep(null)).toBeUndefined()
  })

  it('a window between rungs steps to the first rung above it, not to the rung it sits in', () => {
    expect(nextLadderStep(10)).toBe(RECENT_WINDOW_DAYS)
    expect(nextLadderStep(400)).toBeNull()
  })

  it('unbounded is the WIDEST window, not a missing one', () => {
    expect(isWiderWindow(null, YEAR_WINDOW_DAYS)).toBe(true)
    expect(isWiderWindow(YEAR_WINDOW_DAYS, null)).toBe(false)
    expect(isWiderWindow(null, null)).toBe(false)
  })

  it('R4 — the clamp widens and never narrows', () => {
    expect(clampWindowDays(RECENT_WINDOW_DAYS, 'week')).toBe(RECENT_WINDOW_DAYS)
    expect(clampWindowDays(LATEST_WINDOW_DAYS, 'month')).toBe(RECENT_WINDOW_DAYS)
    expect(clampWindowDays(LATEST_WINDOW_DAYS, 'year')).toBe(YEAR_WINDOW_DAYS)
    expect(clampWindowDays(LATEST_WINDOW_DAYS, 'all')).toBeNull()
  })

  it('an omitted or unknown widen token leaves the server window exactly as it was', () => {
    expect(clampWindowDays(LATEST_WINDOW_DAYS)).toBe(LATEST_WINDOW_DAYS)
    expect(clampWindowDays(LATEST_WINDOW_DAYS, null)).toBe(LATEST_WINDOW_DAYS)
    expect(clampWindowDays(LATEST_WINDOW_DAYS, 'decade' as never)).toBe(LATEST_WINDOW_DAYS)
  })

  it('widening an already-unbounded window is a no-op, not a narrowing', () => {
    expect(clampWindowDays(null, 'week')).toBeNull()
  })
})

describe('timezone day boundaries (R14 / AE8)', () => {
  it('AE8 — "today" resolves its floor in the workspace zone, not UTC', () => {
    // 00:30 on 18 August in Kuala Lumpur is still 17 August, 16:30, in UTC.
    const midnightish = new Date('2026-08-17T16:30:00.000Z')
    expect(windowStartDate(TODAY_WINDOW_DAYS, 'Asia/Kuala_Lumpur', midnightish)).toBe('2026-08-17')
    expect(windowStartDate(TODAY_WINDOW_DAYS, 'UTC', midnightish)).toBe('2026-08-16')
  })

  it('an unbounded window produces no date floor at all', () => {
    expect(windowStartDate(null, 'Asia/Kuala_Lumpur', NOW)).toBeNull()
  })

  it('a missing or invalid timezone falls back to UTC', () => {
    expect(resolveTimezone(null)).toBe('UTC')
    expect(resolveTimezone('')).toBe('UTC')
    expect(resolveTimezone('Mars/Olympus_Mons')).toBe('UTC')
    expect(resolveTimezone('Asia/Kuala_Lumpur')).toBe('Asia/Kuala_Lumpur')
    expect(formatDateInTimezone(NOW, 'Mars/Olympus_Mons')).toBe('2026-08-18')
  })

  it('renders the date as YYYY-MM-DD in the requested zone', () => {
    expect(formatDateInTimezone(new Date('2026-01-01T20:00:00.000Z'), 'Asia/Kuala_Lumpur')).toBe('2026-01-02')
    expect(formatDateInTimezone(new Date('2026-01-01T20:00:00.000Z'), 'America/New_York')).toBe('2026-01-01')
  })
})

describe('posture forcing and the Studio box (R13, R16 / AE7, AE9)', () => {
  it('AE7 — time words force news mode over an evergreen workspace default', () => {
    const withWords = detectRecency('the latest on the budget', NOW)
    expect(withWords.timeWordsPresent).toBe(true)
    expect(effectiveResearchPosture(withWords, 'evergreen')).toBe('current_news')
  })

  it('a message with no time words leaves the resolved posture alone', () => {
    const without = detectRecency('write an explainer on palm oil', NOW)
    expect(without.timeWordsPresent).toBe(false)
    expect(effectiveResearchPosture(without, 'evergreen')).toBe('evergreen')
    expect(effectiveResearchPosture(without, 'current_news')).toBe('current_news')
  })

  it('AE9 — the Studio box binds time words and applies NO default window without them', () => {
    expect(studioSearchWindowDays('latest Malaysia news', NOW)).toBe(LATEST_WINDOW_DAYS)
    expect(studioSearchWindowDays('Malaysia palm oil industry history', NOW)).toBeNull()
  })
})

describe('ENG-848 — the operator-window ladder ceiling', () => {
  it('"latest"-type words, no older ask → one month; a wider ask is its own ceiling', async () => {
    const { operatorWindowLadderCeiling, OPERATOR_WINDOW_LADDER_CEILING_DAYS } = await import('../recency-window')
    expect(OPERATOR_WINDOW_LADDER_CEILING_DAYS).toBe(30)
    expect(operatorWindowLadderCeiling({ timeWordsPresent: true, requestedDays: 2, olderCoverageAsked: false })).toBe(30)
    expect(operatorWindowLadderCeiling({ timeWordsPresent: true, requestedDays: 7, olderCoverageAsked: false })).toBe(30)
    expect(operatorWindowLadderCeiling({ timeWordsPresent: true, requestedDays: 365, olderCoverageAsked: false })).toBe(365)
  })

  it('an explicit background ask is uncapped, and no time words is unchanged (no ceiling)', async () => {
    const { operatorWindowLadderCeiling } = await import('../recency-window')
    expect(operatorWindowLadderCeiling({ timeWordsPresent: true, requestedDays: 2, olderCoverageAsked: true })).toBeNull()
    expect(operatorWindowLadderCeiling({ timeWordsPresent: false, requestedDays: 7, olderCoverageAsked: false })).toBeNull()
    expect(operatorWindowLadderCeiling({ timeWordsPresent: false, requestedDays: null, olderCoverageAsked: false })).toBeNull()
  })

  it('nextLadderStepWithin stops at the ceiling and never passes it', async () => {
    const { nextLadderStepWithin } = await import('../recency-window')
    expect(nextLadderStepWithin(2, 30)).toBe(7)
    expect(nextLadderStepWithin(7, 30)).toBe(30)
    expect(nextLadderStepWithin(30, 30)).toBeUndefined()
    expect(nextLadderStepWithin(10, 20)).toBe(20) // a rung past the ceiling becomes the ceiling
    expect(nextLadderStepWithin(30, null)).toBe(365) // uncapped: unchanged
    expect(nextLadderStepWithin(365, undefined)).toBeNull()
  })
})

describe('ENG-991 — the strict window of a scheduled run', () => {
  const run = { unattended: true, olderCoverageAsked: false, pinsLinks: false }

  it('is the resolved window itself for an unattended run', () => {
    expect(unattendedStrictWindowDays({ ...run, requestedDays: 1 })).toBe(1)
    expect(unattendedStrictWindowDays({ ...run, requestedDays: 7 })).toBe(7)
  })

  it('is not strict for chat, no window, an older-coverage ask, or a call pinning the instruction\'s links', () => {
    expect(unattendedStrictWindowDays({ ...run, unattended: false, requestedDays: 1 })).toBeNull()
    expect(unattendedStrictWindowDays({ ...run, requestedDays: null })).toBeNull()
    expect(unattendedStrictWindowDays({ ...run, requestedDays: 2, olderCoverageAsked: true })).toBeNull()
    expect(unattendedStrictWindowDays({ ...run, requestedDays: 1, pinsLinks: true })).toBeNull()
  })

  it('a strict ceiling stops the ladder before its first rung', () => {
    expect(nextLadderStepWithin(1, 1)).toBeUndefined()
    expect(nextLadderStepWithin(7, 7)).toBeUndefined()
  })

  it('the "nothing new" message round-trips its finding and never offers a wider window', () => {
    const message = buildNothingNewMessage({ topic: 'MENA  fintech\nnews', days: 1, newestSourceDate: null })
    expect(message.startsWith(NOTHING_NEW_PREFIX)).toBe(true)
    expect(parseNothingNewFinding(message)).toBe('Nothing on "MENA fintech news" published in the last 24 hours could be verified.')
    expect(message).not.toContain('widen_search')
    expect(buildNothingNewMessage({ topic: 't', days: 7, newestSourceDate: 'Mon, 28 Sep 2026' })).toContain('in the last 7 days')
    expect(parseNothingNewFinding('I searched going back 30 days')).toBeNull()
    expect(parseNothingNewFinding(undefined)).toBeNull()
  })
})

describe('detectRecency — a span past a decade is history, not a window (ENG-1021)', () => {
  it('ignores "since <year>" more than ten years back', () => {
    const detection = detectRecency('UAE reach first Gulf Cup final against Saudi Arabia since 1996', NOW)
    expect(detection).toEqual({ timeWordsPresent: false, requestedDays: null, matchedPhrase: null, source: 'none' })
  })

  it('ignores a relative span past the cap too', () => {
    expect(daysFor('how the league changed over the last 20 years')).toBeNull()
  })

  it('falls through to the word map when the old year sits beside a real time word', () => {
    expect(daysFor('the latest on their first final since 1996')).toBe(LATEST_WINDOW_DAYS)
  })

  it('keeps every span up to the cap', () => {
    expect(daysFor('everything since 2020')).toBeGreaterThan(YEAR_WINDOW_DAYS)
    expect(daysFor('everything since 2020')).toBeLessThanOrEqual(MAX_REQUESTED_WINDOW_DAYS)
    expect(daysFor('in the last 10 years')).toBe(MAX_REQUESTED_WINDOW_DAYS)
    expect(daysFor(`in the last ${MAX_REQUESTED_WINDOW_DAYS + 1} days`)).toBeNull()
  })
})
