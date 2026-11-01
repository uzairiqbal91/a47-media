/**
 * ENG-538 — the review page's sentences.
 *
 * This is the last screen before a client hands an unattended process their Instagram account, so
 * the assertions here are about what it SAYS, not about how it renders. Each branch of
 * `buildRoutineReview` has a case, because each of them describes a routine that behaves differently
 * and the client's only warning is the sentence.
 */
import { describe, it, expect, vi } from 'vitest'

import {
  buildRoutineReview,
  dailyCreditEstimate,
  displayTime,
  displayTimezone,
  joinPlainList,
  ROUTINE_SETUP_STEP_TITLES,
  slotShortfall,
  type RoutineReviewInput,
  type RoutineReviewSentenceId,
} from '../routine-review'
import { OFF_LIMITS_KEYS, offLimitsSchema, ROUTINE_DEFAULTS } from '../types'

/** The default routine, fully connected and fully set up. Every case below is a delta on this. */
const HAPPY: RoutineReviewInput = {
  status: 'active',
  timezone: ROUTINE_DEFAULTS.timezone,
  morningTime: '08:30:00',
  deadlineTime: '11:00:00',
  slotTimes: ['13:00:00', '17:00:00', '21:00:00'],
  maxPieces: 3,
  weekendMaxPieces: 2,
  silenceCap: 3,
  deadlineSilenceAction: 'publish',
  preferClipReel: true,
  offLimits: offLimitsSchema.parse({}),
  offLimitsExtra: null,
  watchedAccountHandles: [],
  clearedFootageHandles: ['@dubaifoodie'],
  feedNames: ['Khaleej Times — UAE', 'Gulf News', 'The National — UAE'],
  scanPlatforms: ['x', 'reddit'],
  primaryBeats: ['UAE business', 'fintech'],
  audienceLabel: 'UAE residents',
  audienceRegion: 'UAE',
  instagramConnected: true,
  publishEnabled: true,
  hasGuideline: true,
}

function sentence(input: RoutineReviewInput, id: RoutineReviewSentenceId): string | undefined {
  return buildRoutineReview(input).find((line) => line.id === id)?.text
}

function tone(input: RoutineReviewInput, id: RoutineReviewSentenceId): string | undefined {
  return buildRoutineReview(input).find((line) => line.id === id)?.tone
}

describe('the formatters', () => {
  it('drops the seconds Postgres reads a `time` back with', () => {
    expect(displayTime('08:30:00')).toBe('08:30')
    expect(displayTime('8:30')).toBe('08:30')
    expect(displayTime('21:00:00.000000')).toBe('21:00')
  })

  it('leaves a value it cannot parse alone rather than inventing midnight', () => {
    expect(displayTime('not a time')).toBe('not a time')
  })

  it('names the city, because the continent is filing', () => {
    expect(displayTimezone('Asia/Dubai')).toBe('Dubai')
    expect(displayTimezone('America/New_York')).toBe('New York')
    expect(displayTimezone('UTC')).toBe('UTC')
  })

  it('joins a list the way a person says it', () => {
    expect(joinPlainList([])).toBe('')
    expect(joinPlainList(['a'])).toBe('a')
    expect(joinPlainList(['a', 'b'])).toBe('a and b')
    expect(joinPlainList(['a', 'b', 'c'])).toBe('a, b and c')
  })
})

describe('every sentence names a step that exists', () => {
  it('so "Change" is always a jump into the flow rather than a dead end', () => {
    for (const line of buildRoutineReview(HAPPY)) {
      expect(ROUTINE_SETUP_STEP_TITLES[line.step]).toBeTruthy()
    }
  })
})

describe('the default, fully connected routine', () => {
  const review = buildRoutineReview(HAPPY)

  it('says nothing is stopped', () => {
    expect(review.find((line) => line.id === 'paused')).toBeUndefined()
  })

  it('names the beats, the publications and the scan', () => {
    // ENG-596 — "You cover X" read as a REPLACEMENT for the beat when it is an ADDITION. Seen on
    // THR in production: one typed chip, and the review said "You cover streaming wars." while the
    // searched beat was "streaming wars; Film & TV Business, Box Office, …". The last screen before
    // a client commits is the one place the summary has to be true.
    expect(sentence(HAPPY, 'beat')).toBe(
      'I will weigh UAE business and fintech alongside the beat I already know from your brand voice.',
    )
    // ENG-1025 — the watch list leads; the publications are the safety net, named as such.
    expect(sentence(HAPPY, 'reading')).toBe(
      'Each morning I will read the accounts you watch, check X and Reddit for what is trending, and only pick a story a major news outlet, or two other reputable ones, has reported; Khaleej Times — UAE, Gulf News and The National — UAE are my safety net when your accounts are quiet.',
    )
  })

  it('names the clock in the client’s own city', () => {
    expect(sentence(HAPPY, 'clock')).toBe(
      'The card lands at 08:30 Dubai time and you have until 11:00 to change anything.',
    )
  })

  it('spells out what silence does, with the risky-pick narrowing', () => {
    const text = sentence(HAPPY, 'silence') ?? ''
    expect(text).toMatch(/If nobody answers by 11:00/)
    expect(text).toMatch(/goes out as it stands/)
    expect(text).toMatch(/flagged as risky, which waits for you/)
  })

  it('names the posting slots', () => {
    expect(sentence(HAPPY, 'posting')).toBe('Posting to Instagram at 13:00, 17:00 and 21:00.')
  })

  it('names every topic class that is off limits', () => {
    const text = sentence(HAPPY, 'off_limits') ?? ''
    expect(text).toMatch(/^I will not touch /)
    expect(text).toMatch(/war and active conflict/)
    expect(text).toMatch(/politics and elections/)
    expect(text).toMatch(/religion beyond the practical/)
    expect(text).toMatch(/naming private people in crime or court stories/)
  })

  it('has no warnings at all', () => {
    expect(review.filter((line) => line.tone === 'warn')).toEqual([])
  })
})

describe('the routine is stopped', () => {
  it('says so FIRST, because a paused routine that reads like a running one is the whole problem', () => {
    const review = buildRoutineReview({ ...HAPPY, status: 'paused' })
    expect(review[0].id).toBe('paused')
    expect(review[0].tone).toBe('warn')
    expect(review[0].text).toMatch(/paused/)
  })

  it('says an archived routine cannot be restarted rather than inviting a retry', () => {
    const review = buildRoutineReview({ ...HAPPY, status: 'archived' })
    expect(review[0].text).toMatch(/archived and cannot be restarted/)
    expect(review[0].text).toMatch(/will not bring it back/)
  })
})

describe('the beat', () => {
  it('does not claim the client has no beat when they simply typed no chips', () => {
    // A workspace with a Master Lens has a beat whether or not anybody filled in this column.
    const text = sentence({ ...HAPPY, primaryBeats: [] }, 'beat') ?? ''
    expect(text).toMatch(/work from your brand voice/)
    expect(tone({ ...HAPPY, primaryBeats: [] }, 'beat')).toBe('note')
  })
})

describe('who it writes for (ENG-641)', () => {
  it('says the audience and the region in one line, on step 1', () => {
    expect(sentence(HAPPY, 'audience')).toBe('I write for UAE residents, in the UAE.')
    expect(sentence({ ...HAPPY, audienceLabel: 'Product people at banks and fintechs', audienceRegion: 'UK' }, 'audience')).toBe(
      'I write for Product people at banks and fintechs, in the UK.',
    )
    expect(sentence({ ...HAPPY, audienceLabel: 'A general audience', audienceRegion: 'GLOBAL' }, 'audience')).toBe('I write for A general audience, worldwide.')
    // A label the resolver trimmed with an ellipsis reads as a sentence, not a fragment with dots.
    expect(sentence({ ...HAPPY, audienceLabel: 'Professionals, marketers…', audienceRegion: 'US' }, 'audience')).toBe('I write for Professionals, marketers, in the US.')
  })
})

describe('what it reads', () => {
  it('⚠ ENG-1025 — zero publications is no longer a warning: the watch list leads and the feeds are hidden', () => {
    const input = { ...HAPPY, feedNames: [] }
    const text = sentence(input, 'reading') ?? ''
    expect(text).toBe('Each morning I will read the accounts you watch, check X and Reddit for what is trending, and only pick a story a major news outlet, or two other reputable ones, has reported.')
    expect(tone(input, 'reading')).toBe('note')
  })

  it('drops the scan clause when no platform is switched on', () => {
    const text = sentence({ ...HAPPY, scanPlatforms: [] }, 'reading') ?? ''
    expect(text).not.toMatch(/trending/)
    expect(text).toMatch(/Khaleej Times — UAE, Gulf News and The National — UAE are my safety net/)
  })
})

describe('how much', () => {
  it('names the weekend cap only when it differs from the weekday one', () => {
    expect(sentence({ ...HAPPY, weekendMaxPieces: 2 }, 'volume')).toMatch(/up to 2 at weekends/)
    expect(sentence({ ...HAPPY, maxPieces: 2, weekendMaxPieces: 2 }, 'volume')).not.toMatch(
      /weekend/,
    )
  })

  it('says "nothing at weekends" rather than "up to 0"', () => {
    expect(sentence({ ...HAPPY, weekendMaxPieces: 0 }, 'volume')).toMatch(/nothing at weekends/)
  })

  it('says "piece" for one and "pieces" for more', () => {
    expect(sentence({ ...HAPPY, maxPieces: 1, weekendMaxPieces: 1 }, 'volume')).toMatch(
      /up to 1 piece a day/,
    )
    expect(sentence(HAPPY, 'volume')).toMatch(/up to 3 pieces a day/)
  })

  it('says what happens with the clip-reel preference on and off', () => {
    // ENG-1032 — reels are promised only where they are switched on (opt-in until ENG-1039).
    vi.stubEnv('NEXT_PUBLIC_CLIP_REELS_ON', '1')
    // ENG-1032 — reels are made now, so ON promises them, and says the finished video is watched first.
    expect(sentence({ ...HAPPY, preferClipReel: true }, 'volume')).toMatch(/branded reel; you watch each one before it posts/)
    expect(sentence({ ...HAPPY, preferClipReel: false }, 'volume')).toMatch(
      /make everything as a carousel/,
    )
    vi.unstubAllEnvs()
    expect(sentence({ ...HAPPY, preferClipReel: true }, 'volume')).not.toMatch(/reel/)
  })
})

describe('what silence does', () => {
  it('names the cap when fewer pieces go out unanswered than are proposed', () => {
    expect(sentence({ ...HAPPY, maxPieces: 4, silenceCap: 3 }, 'silence')).toMatch(
      /At most 3 pieces go out that way/,
    )
  })

  it('says nothing goes out unanswered when the cap is zero', () => {
    expect(sentence({ ...HAPPY, silenceCap: 0 }, 'silence')).toMatch(/Nothing goes out unanswered/)
  })

  it('adds no cap clause when the cap cannot bite', () => {
    expect(sentence({ ...HAPPY, maxPieces: 3, silenceCap: 3 }, 'silence')).not.toMatch(/At most/)
  })

  it('ENG-1007 — "don\'t post it" says nothing goes out, with no "goes out as it stands" promise', () => {
    const line = sentence({ ...HAPPY, deadlineSilenceAction: 'hold' }, 'silence')
    expect(line).toMatch(/nothing goes out/)
    expect(line).toMatch(/none is posted without approval/)
    expect(line).not.toMatch(/goes out as it stands/)
  })
})

describe('one posting time per piece (ENG-645)', () => {
  it('⚠ names the shortfall, in the words the Save button and the route use', () => {
    const short = slotShortfall(10, ['19:00:00', '21:00:00'])
    expect(short).toMatchObject({ asked: 10, have: 2, missing: 8 })
    expect(short?.sentence).toBe('You asked for 10 pieces a day but gave 2 posting times. Add 8 more, or ask for fewer pieces.')
    expect(slotShortfall(1, [])?.sentence).toBe('You asked for 1 piece a day but gave 0 posting times. Add 1 more, or ask for fewer pieces.')
    // Enough, or more than enough, is not a shortfall.
    expect(slotShortfall(3, ['13:00', '17:00', '21:00'])).toBeNull()
    expect(slotShortfall(2, ['13:00', '17:00', '21:00'])).toBeNull()
  })

  it('is a warning on the review, on the step where the times are set, and absent when the day is covered', () => {
    const input = { ...HAPPY, maxPieces: 5 }
    expect(sentence(input, 'slot_shortfall')).toMatch(/You asked for 5 pieces a day but gave 3 posting times\. Add 2 more/)
    expect(tone(input, 'slot_shortfall')).toBe('warn')
    expect(buildRoutineReview(input).find((line) => line.id === 'slot_shortfall')?.step).toBe(6)
    expect(sentence(HAPPY, 'slot_shortfall')).toBeUndefined()
  })
})

describe('what a day costs (ENG-645)', () => {
  it('prices a day from the price list in usage cents: a six-slide carousel a piece and one trend scan per platform (ENG-1142)', () => {
    // A carousel piece is 65¢ + 23¢ a slide (203¢ at six slides, ENG-1808); a trend scan 10¢.
    expect(dailyCreditEstimate(3, ['x', 'reddit'])).toBe(3 * 203 + 2 * 10)
    expect(dailyCreditEstimate(10, ['x', 'reddit'])).toBe(10 * 203 + 2 * 10)
    expect(dailyCreditEstimate(1, [])).toBe(203)
    expect(dailyCreditEstimate(0, ['x'])).toBe(10)
    // ENG-1369 (Andre, 20 Oct: no price change) — Instagram and TikTok are inside the morning's price.
    expect(dailyCreditEstimate(3, ['x', 'reddit', 'instagram', 'tiktok'])).toBe(3 * 203 + 2 * 10)
  })
})

describe('where it goes', () => {
  it('warns that nothing will post when Instagram is not connected', () => {
    const input = { ...HAPPY, instagramConnected: false }
    expect(sentence(input, 'posting')).toMatch(/Nothing will post until Instagram is connected/)
    // And says what DOES still happen, so the client does not read it as "the routine is broken".
    expect(sentence(input, 'posting')).toMatch(/the plan still runs/)
    expect(tone(input, 'posting')).toBe('warn')
  })

  it('says publishing is off without warning, because that is a decision, not a gap', () => {
    const input = { ...HAPPY, publishEnabled: false }
    expect(sentence(input, 'posting')).toMatch(/I will not post anything myself/)
    expect(tone(input, 'posting')).toBe('note')
  })

  it('prefers the publishing-off sentence over the no-Instagram one', () => {
    // Both are true; only one is the reason. "You turned posting off" is what the client did.
    const input = { ...HAPPY, publishEnabled: false, instagramConnected: false }
    expect(sentence(input, 'posting')).toMatch(/I will not post anything myself/)
  })
})

describe('off limits', () => {
  const allOff = offLimitsSchema.parse(
    Object.fromEntries(OFF_LIMITS_KEYS.map((key) => [key, false])),
  )

  it('warns when the client has switched off all four', () => {
    const input = { ...HAPPY, offLimits: allOff }
    expect(sentence(input, 'off_limits')).toMatch(/switched off all four topic limits/)
    expect(tone(input, 'off_limits')).toBe('warn')
  })

  it('names only the classes that are on', () => {
    const input = {
      ...HAPPY,
      offLimits: offLimitsSchema.parse({ war_conflict: true, politics_elections: false, religion_beyond_practical: false, private_individuals_crime: false }),
    }
    const text = sentence(input, 'off_limits') ?? ''
    expect(text).toBe('I will not touch war and active conflict.')
  })

  it('quotes the free line back', () => {
    const input = { ...HAPPY, offLimitsExtra: 'our own funding rounds' }
    expect(sentence(input, 'off_limits_extra')).toBe(
      'You have also asked me never to cover: our own funding rounds',
    )
  })

  it('says nothing about a free line that is only whitespace', () => {
    expect(sentence({ ...HAPPY, offLimitsExtra: '   ' }, 'off_limits_extra')).toBeUndefined()
  })

  it('says the rules also reach the writer when there is a brand book', () => {
    expect(sentence(HAPPY, 'guideline_mirror')).toMatch(/also go into your brand book/)
    expect(tone(HAPPY, 'guideline_mirror')).toBe('note')
  })

  it('WARNS that the writer will not see them when there is no brand book', () => {
    const input = { ...HAPPY, hasGuideline: false }
    expect(sentence(input, 'guideline_mirror')).toMatch(/no brand book yet/)
    expect(sentence(input, 'guideline_mirror')).toMatch(/planner will apply them; the writer will not/)
    expect(tone(input, 'guideline_mirror')).toBe('warn')
  })

  it('says nothing about the brand book when there is nothing to mirror into it', () => {
    // "Your brand book has no extra rules" is not news. "The rules you just wrote reach nobody" is.
    const input = { ...HAPPY, offLimits: allOff, offLimitsExtra: null, hasGuideline: false }
    expect(sentence(input, 'guideline_mirror')).toBeUndefined()
  })

  it('still mentions the brand book when only the free line is set', () => {
    const input = { ...HAPPY, offLimits: allOff, offLimitsExtra: 'our funding rounds' }
    expect(sentence(input, 'guideline_mirror')).toBeDefined()
  })
})

describe('footage', () => {
  it('names the cleared accounts and what happens to everything else', () => {
    const text = sentence(HAPPY, 'footage') ?? ''
    expect(text).toMatch(/@dubaifoodie/)
    expect(text).toMatch(/repost videos from/)
    expect(text).toMatch(/credited in the caption/)
  })

  it('says what happens when no account is cleared', () => {
    const text = sentence({ ...HAPPY, clearedFootageHandles: [] }, 'footage') ?? ''
    expect(text).toMatch(/No account on your watch list is set to have its videos reposted/)
  })
})
