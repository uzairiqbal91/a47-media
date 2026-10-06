import { describe, expect, it } from 'vitest'

import { SOCIAL_HOST_SUFFIXES } from '@/lib/net/social-hosts'

import type {
  MorningCandidate,
  MorningFootageCandidate,
  MorningPack,
} from '../morning-pack'
import { MAX_REJECTED, type MorningPick, type MorningResponse } from '../morning-prompt'
import { UNCHOSEN_WATCH_GATE, UNCHOSEN_WATCH_REASON, validateMorningPlan } from '../morning-validate'
import {
  CAROUSEL_ONLY_SPRINT,
  ITEM_FORMATS,
  MAX_BACKUPS,
  formatPreferencesSchema,
  itemFormatSchema,
} from '../types'

/**
 * ENG-532 — the hard validator's rules, against a hand-built pack.
 *
 * Every case here is a thing a model DID or plausibly will do, and the assertion is about what
 * reaches the plan row afterwards. The validator is pure, so none of this needs a database — which
 * is the whole reason the pack assembly lives in a different module.
 */

function candidate(id: string, over: Partial<MorningCandidate> = {}): MorningCandidate {
  return {
    id,
    title: `Story ${id}`,
    summary: `Summary for ${id}`,
    publisher: 'khaleejtimes',
    url: `https://www.khaleejtimes.com/${id}`,
    tier: 'tier1',
    publishedAt: '2026-09-05T04:00:00.000Z',
    feedArticleId: '11111111-2222-4333-8444-555555555555',
    ...over,
  }
}

function footage(
  id: string,
  over: Partial<MorningFootageCandidate> = {},
): MorningFootageCandidate {
  return {
    id,
    account: 'lovindubai',
    caption: 'Rain on Sheikh Zayed Road',
    postedAt: '2026-09-05T03:00:00.000Z',
    postUrl: 'https://www.instagram.com/p/abc',
    cleared: true,
    ...over,
  }
}

function pack(over: Partial<MorningPack> = {}): MorningPack {
  return {
    routineId: 'routine-1',
    workspaceId: 'ws-1',
    audience: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    candidates: [candidate('c1'), candidate('c2'), candidate('c3'), candidate('c4')],
    leads: [],
    footage: [],
    recentOutput: [],
    recentPicks: [],
    calendar: {
      planDate: '2026-09-07',
      weekday: 'Monday',
      isWeekend: false,
      holidayNote: null,
    },
    guardrails: {
      beat: 'UAE business and daily life',
      bannedBeats: [],
      redLines: [],
      thingsWeNeverDo: [],
      offLimits: [],
      regulated: false,
    },
    scanSummaries: [],
    feedsRead: [],
    unsearchedPlatforms: [],
    candidatesCapped: false,
    maxPieces: 3,
    videoAllowed: true,
    preferClipReel: true,
    feedHealth: { enabled: 2, failing: 0 },
    creditsCharged: 2,
    vendorCalls: 1,
    ...over,
  }
}

function pick(candidateId: string, over: Partial<MorningPick> = {}): MorningPick {
  return {
    candidate_id: candidateId,
    headline: `Headline for ${candidateId}`,
    angle: 'What it means for residents',
    bucket: 'global_footprint',
    format: 'carousel',
    slide_count: 6,
    reason: 'Thousands of people drive that road every day.',
    scores: { p1: 3, p2: 2, p3: 1, p4: 2, p5: 1, p6: 2, p7: 1 },
    risk_flag: false,
    ...over,
  }
}

function response(over: Partial<MorningResponse> = {}): MorningResponse {
  return {
    thin_day: false,
    picks: [pick('c1')],
    backups: [],
    rejected: [],
    parked: [],
    ...over,
  }
}

const ROUTINE = { slot_times: ['13:00', '17:00', '21:00'] }

describe('validateMorningPlan — what the model said, checked against what we read', () => {
  it('drops a pick naming a candidate that is not in the pack, and says so', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [pick('c1'), pick('c99')] }),
      ROUTINE,
    )

    expect(result.picks).toHaveLength(1)
    expect(result.picks[0].headline).toBe('Headline for c1')
    expect(result.notes.join(' ')).toMatch(/dropped a pick naming candidate "c99", which is not in the pack/)
  })

  it('drops a second pick for a candidate already taken', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [pick('c1'), pick('c1', { headline: 'Same story again' })] }),
      ROUTINE,
    )

    expect(result.picks).toHaveLength(1)
    expect(result.notes.join(' ')).toMatch(/dropped a duplicate pick for candidate c1/)
  })

  it('a candidate on a social host contributes NO source rather than a social one', () => {
    // The host list is imported from production, not retyped: a suffix removed there must make this
    // test fail rather than let a scan lead become a citable source.
    const socialHost = SOCIAL_HOST_SUFFIXES[0]
    const result = validateMorningPlan(
      pack({ candidates: [candidate('c1', { url: `https://${socialHost}/some/thread` })] }),
      response({ picks: [pick('c1')] }),
      ROUTINE,
    )

    expect(result.picks).toHaveLength(1)
    expect(result.picks[0].sources).toEqual([])
  })

  it('keeps a real feed URL as the pick\'s source, with its feed_article_id', () => {
    const result = validateMorningPlan(pack(), response(), ROUTINE)

    expect(result.picks[0].sources).toEqual([
      {
        title: 'Story c1',
        url: 'https://www.khaleejtimes.com/c1',
        publisher: 'khaleejtimes',
        published_at: '2026-09-05T04:00:00.000Z',
        feed_article_id: '11111111-2222-4333-8444-555555555555',
        found_by: ['feed'],
      },
    ])
  })

  it('drops a non-uuid feed_article_id rather than writing it into a uuid column', () => {
    const result = validateMorningPlan(
      pack({ candidates: [candidate('c1', { feedArticleId: 'not-a-uuid' })] }),
      response(),
      ROUTINE,
    )

    expect(result.picks[0].sources[0].feed_article_id).toBeNull()
  })
})

describe('validateMorningPlan — video, footage and licensing', () => {
  it('downgrades a clip_reel with no footage candidate, and flags the risk', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [pick('c1', { format: 'clip_reel' })] }),
      ROUTINE,
    )

    expect(result.picks[0].format).toBe('carousel')
    expect(result.picks[0].risk_flag).toBe(true)
    expect(result.picks[0].risk_note).toMatch(/no licensed clip was available/)
    expect(result.notes.join(' ')).toMatch(/clip_reel with no footage candidate — downgraded/)
  })

  it('downgrades a clip_reel whose footage is from an UNCLEARED account, and records unlicensed', () => {
    const result = validateMorningPlan(
      pack({ footage: [footage('f1', { cleared: false })] }),
      response({ picks: [pick('c1', { format: 'clip_reel', footage_candidate_id: 'f1' })] }),
      ROUTINE,
    )

    expect(result.picks[0].format).toBe('carousel')
    // "we have a clip" and "we may use this clip" are different facts, and the second is recorded.
    expect(result.picks[0].material.footage?.status).toBe('unlicensed')
    expect(result.picks[0].material.footage?.source_account).toBe('lovindubai')
    expect(result.picks[0].risk_note).toMatch(/not on the cleared-footage list/)
  })

  it('keeps a clip_reel backed by a CLEARED account, as a candidate', () => {
    const result = validateMorningPlan(
      pack({ footage: [footage('f1')] }),
      response({ picks: [pick('c1', { format: 'clip_reel', footage_candidate_id: 'f1' })] }),
      ROUTINE,
    )

    if (CAROUSEL_ONLY_SPRINT) {
      // ENG-603 — a valid, cleared reel is EXACTLY what the sprint gate is about. It is the last
      // rule in the chain precisely so this case reaches it rather than being caught by a reason
      // that would be untrue for this client.
      expect(result.picks[0].format).toBe('carousel')
      expect(result.picks[0].risk_note).toMatch(/carousels only at the moment/)
      // The clip is released with it — a carousel carries no footage, and a credit line for a clip
      // nothing will use is a claim about a licence we are not exercising.
      expect(result.picks[0].material.footage?.status).toBe('none')
      expect(result.picks[0].material.footage?.credit_line).toBeNull()
    } else {
      expect(result.picks[0].format).toBe('clip_reel')
      expect(result.picks[0].material.footage?.status).toBe('candidate')
      expect(result.picks[0].material.footage?.credit_line).toBe('Clip: @lovindubai')
      expect(result.picks[0].risk_flag).toBe(false)
    }
  })

  it('downgrades a reel when the client has reels switched OFF, even with a cleared clip', () => {
    // ⚠ THE GUARANTEE, not the ask. `prefer_clip_reel` shipped as a prompt sentence only, while
    // `videoAllowed` has always had both a sentence AND this downgrade. A model that proposed a
    // reel anyway — the ladder still recommends the format, and here it has a cleared clip to name
    // — would have had it composited and published to a client whose settings screen promised
    // "everything is made as a carousel, even where footage is available".
    const result = validateMorningPlan(
      pack({ preferClipReel: false, footage: [footage('f1')] }),
      response({ picks: [pick('c1', { format: 'clip_reel', footage_candidate_id: 'f1' })] }),
      ROUTINE,
    )

    expect(result.picks[0].format).toBe('carousel')
    expect(result.picks[0].risk_flag).toBe(true)
    expect(result.picks[0].risk_note).toMatch(/switched off/i)
    expect(result.notes.join(' ')).toMatch(/reels switched off/i)
  })

  it('leaves a video_brief alone when reels are off — a different format, not this switch', () => {
    // The OFF branch is about `clip_reel`. A video brief is a human hand-off; silencing it here
    // would be one switch quietly disabling a second feature, which is the shape being fixed.
    const result = validateMorningPlan(
      pack({ preferClipReel: true, footage: [footage('f1')] }),
      response({ picks: [pick('c1', { format: 'video_brief' })] }),
      ROUTINE,
    )
    // ⚠ The claim under test is that the REELS switch does not touch a video brief — so when the
    // sprint gate is on, assert it was the GATE that downgraded it, not `preferClipReel`.
    if (CAROUSEL_ONLY_SPRINT) {
      expect(result.picks[0].risk_note).toMatch(/carousels only at the moment/)
      expect(result.picks[0].risk_note).not.toMatch(/reels switched off/)
    } else {
      expect(result.picks[0].format).toBe('video_brief')
    }
  })

  it('allows at most ONE video in the day and carousels the rest', () => {
    const result = validateMorningPlan(
      pack({ footage: [footage('f1'), footage('f2')] }),
      response({
        picks: [
          pick('c1', { format: 'clip_reel', footage_candidate_id: 'f1' }),
          pick('c2', { format: 'clip_reel', footage_candidate_id: 'f2' }),
          pick('c3', { format: 'video_brief' }),
        ],
      }),
      ROUTINE,
    )

    if (CAROUSEL_ONLY_SPRINT) {
      // Every one becomes a carousel, so the one-video-slot rule has nothing to ration. The rule
      // itself is untouched and returns with the formats.
      expect(result.picks.map((item) => item.format)).toEqual(['carousel', 'carousel', 'carousel'])
    } else {
      expect(result.picks.map((item) => item.format)).toEqual(['clip_reel', 'carousel', 'carousel'])
      expect(result.notes.join(' ')).toMatch(/the day has one video slot/)
    }
  })

  it('a downgraded reel does not consume the day\'s one video slot', () => {
    // The first pick names no clip, so it becomes a carousel — and the SECOND, which does have a
    // licensed clip, must still get the video slot. Ordering the video cap before the downgrades
    // would silently spend the slot on a piece that is no longer a video.
    const result = validateMorningPlan(
      pack({ footage: [footage('f2')] }),
      response({
        picks: [
          pick('c1', { format: 'clip_reel' }),
          pick('c2', { format: 'clip_reel', footage_candidate_id: 'f2' }),
        ],
      }),
      ROUTINE,
    )

    expect(result.picks.map((item) => item.format)).toEqual(
      CAROUSEL_ONLY_SPRINT ? ['carousel', 'carousel'] : ['carousel', 'clip_reel'],
    )
  })
})

describe('validateMorningPlan — regulated workspaces cannot publish video', () => {
  it('downgrades a clip_reel on a regulated workspace even with licensed footage', () => {
    const result = validateMorningPlan(
      pack({ videoAllowed: false, footage: [footage('f1')] }),
      response({ picks: [pick('c1', { format: 'clip_reel', footage_candidate_id: 'f1' })] }),
      ROUTINE,
    )

    expect(result.picks[0].format).toBe('carousel')
    expect(result.picks[0].risk_flag).toBe(true)
    expect(result.picks[0].risk_note).toMatch(/video is not available for regulated workspaces/)
    expect(result.notes.join(' ')).toMatch(/on a regulated workspace — downgraded/)
  })

  it('downgrades a video_brief on a regulated workspace too', () => {
    const result = validateMorningPlan(
      pack({ videoAllowed: false }),
      response({ picks: [pick('c1', { format: 'video_brief' })] }),
      ROUTINE,
    )

    expect(result.picks[0].format).toBe('carousel')
    expect(result.picks[0].risk_note).toMatch(/video is not available for regulated workspaces/)
  })

  it('leaves carousels and single cards alone on a regulated workspace', () => {
    const result = validateMorningPlan(
      pack({ videoAllowed: false }),
      response({
        picks: [pick('c1', { format: 'carousel' }), pick('c2', { format: 'single_card', format_reason: 'One fuel price.' })],
      }),
      ROUTINE,
    )

    expect(result.picks.map((item) => item.format)).toEqual(['carousel', 'single_card'])
    expect(result.picks.every((item) => item.risk_flag === false)).toBe(true)
  })
})

describe('validateMorningPlan — caps', () => {
  it('truncates to the day\'s cap', () => {
    const result = validateMorningPlan(
      pack({ maxPieces: 2 }),
      response({ picks: [pick('c1'), pick('c2'), pick('c3')] }),
      ROUTINE,
    )

    expect(result.picks).toHaveLength(2)
    expect(result.notes.join(' ')).toMatch(/dropped 1 pick\(s\) over the day's cap of 2/)
  })

  it('the weekend cap is whatever the pack carries — a dropped pick does not cost a real one', () => {
    // `maxPiecesForDay` already resolved the weekend number into `pack.maxPieces`, so there is one
    // cap here. The hallucinated id is dropped BEFORE the cap, so both real picks survive a cap of 2.
    const result = validateMorningPlan(
      pack({ maxPieces: 2, calendar: { ...pack().calendar, isWeekend: true } }),
      response({ picks: [pick('c1'), pick('c98'), pick('c2')] }),
      ROUTINE,
    )

    expect(result.picks.map((item) => item.headline)).toEqual([
      'Headline for c1',
      'Headline for c2',
    ])
  })

  it('caps backups at MAX_BACKUPS, whatever that number currently is', () => {
    // ENG-555 raised the target from 2 to 5. Asserted against the constant rather than a literal:
    // this test read `toHaveLength(2)` and would have gone green again at any new hardcoded number,
    // including one that disagreed with what the prompt asks the model for.
    const ids = Array.from({ length: MAX_BACKUPS + 3 }, (_, i) => `b${i}`)
    const result = validateMorningPlan(
      pack({ candidates: ids.map((id) => candidate(id)) }),
      response({ picks: [], backups: ids.map((id) => pick(id)) }),
      ROUTINE,
    )

    expect(result.backups).toHaveLength(MAX_BACKUPS)
  })

  it('offers every safe backup when there are fewer than MAX_BACKUPS — it is a target, not a floor', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [], backups: [pick('c2'), pick('c3')] }),
      ROUTINE,
    )

    expect(result.backups).toHaveLength(2)
  })

  it('NEVER PUBLISHES a story the run also rejected — the pick case is the dangerous one', () => {
    // Review finding: the first version of this guard covered backups only. A backup needs a human
    // tap; a PICK goes out on silence, so a story the run refused at G4 could publish to a client's
    // account while the same story sat under "Passed over" saying it failed brand safety.
    const result = validateMorningPlan(
      pack(),
      response({
        picks: [pick('c1'), pick('c2')],
        backups: [],
        rejected: [{ candidate_id: 'c2', gate: 'G4', reason: 'names a private family' }],
      }),
      ROUTINE,
    )

    expect(result.picks.map((p) => p.headline)).toEqual(['Headline for c1'])
    expect(result.notes.join(' ')).toMatch(/dropped a pick the run also rejected at G4/)
  })

  it('NEVER offers a swap into a story the run also rejected', () => {
    // The safety contract of ENG-555. `picks` and `backups` share a `seen` set so one candidate
    // cannot be both, but `rejected` is a separate array that consults nothing — so a model that
    // contradicted itself produced a backup AND a rejection for one story, and the card offered a
    // one-tap swap into something it had refused on brand safety. Fails closed: rejection wins.
    const result = validateMorningPlan(
      pack(),
      response({
        picks: [pick('c1')],
        backups: [pick('c2'), pick('c3')],
        rejected: [{ candidate_id: 'c2', gate: 'G4', reason: 'names a private family' }],
      }),
      ROUTINE,
    )

    expect(result.backups.map((b) => b.headline)).toEqual(['Headline for c3'])
    // A rejection carries the CANDIDATE's title, not the headline the model wrote for the pick it
    // is no longer going to be.
    expect(result.rejected.map((r) => r.headline)).toContain('Story c2')
    expect(result.notes.join(' ')).toMatch(/dropped a backup the run also rejected at G4/)
  })

  it('clamps slide_count into the renderer\'s range and defaults a carousel to six', () => {
    const result = validateMorningPlan(
      pack(),
      response({
        picks: [
          pick('c1', { slide_count: 99 }),
          pick('c2', { slide_count: undefined }),
          pick('c3', { slide_count: 1 }),
        ],
      }),
      ROUTINE,
    )

    // ENG-1024 — a carousel's floor is 5: anything asked below it is lifted, never kept.
    expect(result.picks.map((item) => item.slide_count)).toEqual([10, 6, 5])
  })
})

describe('validateMorningPlan — ENG-1024 single cards are rare and say why', () => {
  it('a single card with a reason stays a 2-slide card and carries the reason on its card', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [pick('c1', { format: 'single_card', slide_count: 6, format_reason: 'It is one official fuel price.' })] }),
      ROUTINE,
    )
    expect(result.picks[0].format).toBe('single_card')
    expect(result.picks[0].slide_count).toBe(2)
    expect(result.picks[0].reason).toMatch(/Single card: It is one official fuel price\.$/)
  })

  it('a single card with no reason stays a single card — never stretched to five — and the card says so', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [pick('c1', { format: 'single_card', slide_count: 2 })], backups: [pick('c2', { format: 'single_card', format_reason: '  ' })] }),
      ROUTINE,
    )
    expect(result.picks[0].format).toBe('single_card')
    expect(result.picks[0].slide_count).toBe(2)
    expect(result.picks[0].reason).toMatch(/Single card: the plan gave no reason why one card is enough\.$/)
    expect(result.backups[0].format).toBe('single_card')
    expect(result.notes.join(' ')).toMatch(/single_card with no format_reason/)
  })

  it('a long format_reason never fails the answer; the card keeps the first 400 characters', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [pick('c1', { format: 'single_card', format_reason: 'x'.repeat(1500) })] }),
      ROUTINE,
    )
    expect(result.picks[0].reason.endsWith(`Single card: ${'x'.repeat(400)}`)).toBe(true)
  })
})

describe('validateMorningPlan — slot times', () => {
  it('assigns slots in order, with the utility bucket first', () => {
    const result = validateMorningPlan(
      pack(),
      response({
        picks: [
          pick('c1', { bucket: 'local_flavor' }),
          pick('c2', { bucket: 'daily_brief' }),
          pick('c3', { bucket: 'gcc_hustle' }),
        ],
      }),
      ROUTINE,
    )

    const slots = Object.fromEntries(result.picks.map((item) => [item.bucket, item.slot_time]))
    // Service information goes out early (§2.3); the rest keep their proposed order behind it.
    expect(slots.daily_brief).toBe('13:00')
    expect(slots.local_flavor).toBe('17:00')
    expect(slots.gcc_hustle).toBe('21:00')
  })

  it('leaves a pick with no slot when the routine has fewer slots than picks', () => {
    const result = validateMorningPlan(
      pack(),
      response({ picks: [pick('c1'), pick('c2'), pick('c3')] }),
      { slot_times: ['13:00'] },
    )

    expect(result.picks.filter((item) => item.slot_time === null)).toHaveLength(2)
    expect(result.notes.join(' ')).toMatch(/2 pick\(s\) have no slot time/)
  })
})

describe('validateMorningPlan — thin days and the passed-over list', () => {
  it('honours a model-declared thin day and still keeps its rejections', () => {
    const result = validateMorningPlan(
      pack(),
      response({
        thin_day: true,
        thin_day_reason: 'Everything today was PR.',
        picks: [pick('c1')],
        rejected: [{ candidate_id: 'c2', gate: 'G1', reason: 'Sponsored feature.' }],
      }),
      ROUTINE,
    )

    expect(result.thinDay).toBe(true)
    expect(result.picks).toEqual([])
    expect(result.thinDayReason).toBe('Everything today was PR.')
    expect(result.rejected).toHaveLength(1)
    expect(result.rejected[0].rejection_gate).toBe('G1')
  })

  it('⚠ translates our gate and score labels out of the model\'s prose, and leaves the gate CODE alone (ENG-608)', () => {
    /**
     * Saqib, a live client, read "P5+P6 under 3" on 09-13; THR's card read "fail G2
     * source-strength" on 09-11. The sentence is the product — it keeps every other word. The
     * `rejection_gate` code is load-bearing (the PASSED OVER chip is derived from it) and is not
     * prose, so it is untouched.
     */
    const result = validateMorningPlan(
      pack(),
      response({
        thin_day: true,
        thin_day_reason: 'Only vendor stories survive, and they fail the weekend bar (P5+P6 under 3).',
        picks: [],
        rejected: [
          { candidate_id: 'c2', gate: 'G2', reason: 'Social repost only — fails G2 source-strength.' },
          { candidate_id: 'c3', gate: 'G1', reason: 'Scores P1:0 P2:0 P3:2 P4:2 P5:0 P6:0 P7:0 = 4, below the bar.' },
        ],
      }),
      ROUTINE,
    )

    expect(result.thinDayReason).toBe('Only vendor stories survive, and they fail the weekend bar (season plus saveability under 3).')
    expect(result.rejected[0].rejection_gate).toBe('G2')
    expect(result.rejected[0].rejection_reason).toBe('Social repost only — fails the sourcing test.')
    expect(result.rejected[0].reason).toBe('Social repost only — fails the sourcing test.')
    expect(result.rejected[1].rejection_reason).toBe(
      'Scores resident impact:0 buzz:0 diaspora relevance:2 depth:2 season:0 saveability:0 brand fit:0 = 4, below the bar.',
    )
  })

  it('reports a thin day when every pick was dropped', () => {
    const result = validateMorningPlan(pack(), response({ picks: [pick('c98')] }), ROUTINE)

    expect(result.thinDay).toBe(true)
    expect(result.thinDayReason).toMatch(/could be turned into a piece we would stand behind/)
  })

  it('drops a rejection naming a candidate we never had, and caps the list at eight', () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      candidate_id: 'c1',
      gate: 'G3' as const,
      reason: `stale ${index}`,
    }))
    const result = validateMorningPlan(
      pack(),
      response({
        rejected: [{ candidate_id: 'c77', gate: 'G2', reason: 'never existed' }, ...many],
      }),
      ROUTINE,
    )

    expect(result.rejected).toHaveLength(8)
    expect(result.notes.join(' ')).toMatch(/dropped a rejection naming candidate "c77"/)
  })

  it('carries a parked story\'s target day onto the item', () => {
    const result = validateMorningPlan(
      pack(),
      response({
        parked: [{ candidate_id: 'c2', target_day: 'Saturday', reason: 'Better as a weekend guide.' }],
      }),
      ROUTINE,
    )

    expect(result.parked).toHaveLength(1)
    expect(result.parked[0].angle).toBe('Target day: Saturday')
  })
})

describe('validateMorningPlan — scores', () => {
  it('totals P1..P7 rather than trusting a total the model wrote', () => {
    const result = validateMorningPlan(
      pack(),
      response({
        picks: [pick('c1', { scores: { p1: 3, p2: 3, p3: 2, p4: 1, p5: 0, p6: 2, p7: 1 } })],
      }),
      ROUTINE,
    )

    expect(result.picks[0].scores?.total).toBe(12)
  })
})

describe('⚠ carousel-only is a GATE, not a removal (ENG-603 / U9)', () => {
  it('no video format survives, whatever the client set or the model proposed', () => {
    /**
     * Andre, 2026-09-10: *"we'll focus on carousel output only. Even if they put in any preferences
     * for reels, it would just be for show."*
     *
     * The strongest case in one assertion: reels PREFERRED, a cleared clip available, an
     * unregulated workspace — everything a reel needs — and it still comes out a carousel.
     */
    if (!CAROUSEL_ONLY_SPRINT) return

    const result = validateMorningPlan(
      pack({ preferClipReel: true, videoAllowed: true, footage: [footage('f1')] }),
      response({
        picks: [
          pick('c1', { format: 'clip_reel', footage_candidate_id: 'f1' }),
          pick('c2', { format: 'video_brief' }),
        ],
      }),
      ROUTINE,
    )

    expect(result.picks.every((item) => item.format === 'carousel')).toBe(true)
  })

  it('⚠ nothing is DELETED — the formats still parse and the preference still stores', () => {
    /**
     * "No code is deleted — this is a gate, not a removal. Reels return in a later sprint."
     *
     * So the enum keeps both members and the schema keeps accepting them. If a later change strips
     * them instead of gating them, this fails — and a stored routine with `prefer_clip_reel` would
     * stop parsing, which is the client's own setting silently lost.
     */
    expect(ITEM_FORMATS).toContain('clip_reel')
    expect(ITEM_FORMATS).toContain('video_brief')
    expect(itemFormatSchema.safeParse('clip_reel').success).toBe(true)
    expect(itemFormatSchema.safeParse('video_brief').success).toBe(true)
    expect(formatPreferencesSchema.parse({ prefer_clip_reel: true }).prefer_clip_reel).toBe(true)
  })

  it('says WHY in the client’s words, and not with another rule’s reason', () => {
    if (!CAROUSEL_ONLY_SPRINT) return

    const result = validateMorningPlan(
      pack({ preferClipReel: true, videoAllowed: true, footage: [footage('f1')] }),
      response({ picks: [pick('c1', { format: 'clip_reel', footage_candidate_id: 'f1' })] }),
      ROUTINE,
    )

    const note = result.picks[0].risk_note ?? ''
    expect(note).toMatch(/carousels only at the moment/)
    // ⚠ Not borrowed from a neighbouring rule. Telling this client their clip was unlicensed, or
    // that they had reels switched off, would be false — they have a cleared clip and reels on.
    expect(note).not.toMatch(/unlicensed|not on the cleared-footage list|reels switched off|regulated/)
  })
})

/**
 * ENG-999 — andre-trungphan, 2026-10-01 11:00: the plan's only source was an FT article, the
 * scheduled run was told to research "exactly these and no others", the FT refused the reader, and
 * the piece died. The pack now leaves such stories out; this is the guarantee for a pack that
 * did not.
 */
describe('validateMorningPlan — a source we cannot open is never planned (ENG-999)', () => {
  const ft = candidate('c2', {
    title: 'US backs down from fuel export ban threat',
    publisher: 'Financial Times',
    url: 'https://www.ft.com/content/97200b07-755c-40ce-a50b-b51666bd4b7e',
  })

  it('drops a pick whose only source is a paywalled article, and keeps the readable picks as they were', () => {
    const readableOnly = validateMorningPlan(pack(), response({ picks: [pick('c1'), pick('c3')] }), ROUTINE)
    const result = validateMorningPlan(
      pack({ candidates: [candidate('c1'), ft, candidate('c3')] }),
      response({ picks: [pick('c1'), pick('c2'), pick('c3')] }),
      ROUTINE,
    )

    expect(result.picks.map((p) => p.headline)).toEqual(['Headline for c1', 'Headline for c3'])
    expect(result.picks.flatMap((p) => p.sources.map((s) => s.url))).not.toContain(ft.url)
    // Readable picks are byte-for-byte what they would have been without the FT story in the pack.
    expect(result.picks).toEqual(readableOnly.picks)
    expect(result.notes.join(' ')).toMatch(
      /dropped a pick sourced only from Financial Times, whose articles we cannot open: "Headline for c2"/,
    )
  })

  it('drops a backup the same way — a backup can be swapped in and then made', () => {
    const result = validateMorningPlan(
      pack({ candidates: [candidate('c1'), ft] }),
      response({ picks: [pick('c1')], backups: [pick('c2')] }),
      ROUTINE,
    )

    expect(result.backups).toEqual([])
    expect(result.notes.join(' ')).toMatch(/dropped a backup sourced only from Financial Times/)
  })

  it('does not drop a publisher the second reader opens (Bloomberg)', () => {
    const result = validateMorningPlan(
      pack({
        candidates: [candidate('c1', { url: 'https://www.bloomberg.com/news/articles/2026-10-01/markets-wrap' })],
      }),
      response(),
      ROUTINE,
    )

    expect(result.picks).toHaveLength(1)
  })

  it('a day whose every pick was unreadable is a thin day, not a plan of nothing', () => {
    const result = validateMorningPlan(pack({ candidates: [ft] }), response({ picks: [pick('c2')] }), ROUTINE)

    expect(result.picks).toEqual([])
    expect(result.thinDay).toBe(true)
  })
})

// ── ENG-1025 follow-up (6 Oct): on A47 News's first social-first morning two rejected watch-list
// stories were saved with `material: {}` and read as feed rejections, and the third fell to the
// 8-rejection cap. A watch-list story is now always on the card, tagged, whatever the model said.

describe('ENG-1025 follow-up — watch-list rejections keep their tag and are never capped away', () => {
  const watch = (id: string) => candidate(id, {
    origin: 'watch_list',
    agreement: { accounts: ['@lovindubai', '@gulfbuzz'], firstBy: '@gulfbuzz', topEngagement: 2_247, postUrl: 'https://www.instagram.com/p/x' },
  } as Partial<MorningCandidate>)

  it('a rejected watch-list story is tagged watch_list, with the accounts that posted it', () => {
    const plan = validateMorningPlan(
      pack({ candidates: [candidate('c1'), watch('w1')] }),
      response({ rejected: [{ candidate_id: 'w1', gate: 'G4', reason: 'War is off-limits.' }] }),
      {},
    )
    expect(plan.rejected[0]).toMatchObject({
      rejection_gate: 'G4',
      material: { story_from: 'watch_list', watch_list: { accounts: ['@lovindubai', '@gulfbuzz'], top_engagement: 2_247 } },
    })
  })

  it('a feed rejection is tagged feeds', () => {
    const plan = validateMorningPlan(pack(), response({ rejected: [{ candidate_id: 'c2', gate: 'G0', reason: 'Off beat.' }] }), {})
    expect(plan.rejected[0].material).toMatchObject({ story_from: 'feeds' })
  })

  it('a watch-list story the model never mentioned is recorded as considered, not chosen', () => {
    const plan = validateMorningPlan(pack({ candidates: [candidate('c1'), watch('w1')] }), response(), {})
    expect(plan.rejected).toHaveLength(1)
    expect(plan.rejected[0]).toMatchObject({
      headline: 'Story w1',
      rejection_gate: UNCHOSEN_WATCH_GATE,
      rejection_reason: UNCHOSEN_WATCH_REASON,
      material: { story_from: 'watch_list' },
    })
  })

  it('a picked or backed-up watch-list story is not ALSO recorded as unchosen', () => {
    const plan = validateMorningPlan(
      pack({ candidates: [candidate('c1'), watch('w1'), watch('w2')] }),
      response({ picks: [pick('w1')], backups: [pick('w2')] }),
      {},
    )
    expect(plan.rejected).toEqual([])
  })

  it('the 8-rejection cap trims feed rejections, never a watch-list one', () => {
    const feeds = Array.from({ length: MAX_REJECTED + 2 }, (_, i) => candidate(`f${i}`))
    const plan = validateMorningPlan(
      pack({ candidates: [candidate('c1'), ...feeds, watch('w1')] }),
      response({
        rejected: [
          ...feeds.map((c) => ({ candidate_id: c.id, gate: 'G6' as const, reason: 'Thin.' })),
          { candidate_id: 'w1', gate: 'G0' as const, reason: 'Off beat.' },
        ],
      }),
      {},
    )
    expect(plan.rejected).toHaveLength(MAX_REJECTED)
    expect(plan.rejected.some((item) => item.headline === 'Story w1')).toBe(true)
  })

  it('a parked watch-list story keeps its tag too', () => {
    const plan = validateMorningPlan(
      pack({ candidates: [candidate('c1'), watch('w1')] }),
      response({ parked: [{ candidate_id: 'w1', target_day: 'Saturday', reason: 'Weekend piece.' }] }),
      {},
    )
    expect(plan.parked[0].material).toMatchObject({ story_from: 'watch_list' })
  })
})
