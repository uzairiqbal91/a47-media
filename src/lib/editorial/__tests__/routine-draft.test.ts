/**
 * ENG-538 — the wizard's state, which is where three of this unit's requirements actually live.
 *
 * "The default path is six taps" is only true if every step opens already answered, and that is a
 * property of {@link draftFromContext}, not of the buttons. "Opening the settings again pre-fills
 * from the saved routine" is the same function on the other branch. And "the review describes what
 * will be saved" is the two serialisers agreeing about one object.
 */
import { describe, it, expect } from 'vitest'

import {
  draftFeedNames,
  draftForStartOver,
  draftFromContext,
  draftSuggestions,
  draftToRequestBody,
  draftToReviewInput,
  followPieces,
  followRecommendation,
  restoreRoutineDraft,
  ROUTINE_DRAFT_MAX_AGE_MS,
  routineDraftFingerprint,
  routineDraftIsDirty,
  serializeRoutineDraft,
  spreadSlots,
  withStoredChecks,
} from '../routine-draft'
import { MAX_PIECES_PER_DAY, ROUTINE_DEFAULTS, offLimitsSchema } from '../types'
import type { RoutineSetupContext } from '../routine-setup'
import { ALL_FEED_SUGGESTIONS } from '@/lib/feed/recommend-feeds'
import type { EditorialRoutineRow } from '@/types/database'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const SUGGESTIONS: RoutineSetupContext['suggestions'] = [
  {
    name: 'Khaleej Times — UAE',
    feedUrl: 'https://kt.example/uae.rss',
    homepageUrl: 'https://kt.example',
    tier: 'tier1',
    jurisdiction: 'UAE',
    note: 'The UAE daily.',
    feedId: null,
    enabled: false,
    recommended: true,
    reason: 'One of the UAE dailies your readers already read.',
    why: 'region',
  },
  {
    name: "What's On Dubai",
    feedUrl: 'https://whatson.example/feed/',
    homepageUrl: 'https://whatson.example',
    tier: 'tier2',
    jurisdiction: 'UAE',
    note: 'Listings and lifestyle.',
    feedId: null,
    enabled: false,
    recommended: false,
    reason: 'Colour, never the lead.',
    why: 'available',
  },
  {
    name: 'BBC News — World',
    feedUrl: 'https://bbc.example/world.xml',
    homepageUrl: 'https://bbc.example',
    tier: 'global',
    jurisdiction: 'GLOBAL',
    note: 'International wire.',
    feedId: null,
    enabled: false,
    recommended: false,
    reason: 'International wire.',
    why: 'available',
  },
]

function context(overrides: Partial<RoutineSetupContext> = {}): RoutineSetupContext {
  return {
    routine: null,
    beat: 'UAE business and fintech · Readers: founders and finance teams',
    primaryBeats: ['UAE business'],
    audience: {
      resolved: { region: 'UAE', label: 'UAE residents', source: 'lens' },
      inferred: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    },
    suggestions: SUGGESTIONS,
    customFeeds: [],
    tier1Publications: [],
    hasGuideline: true,
    ownBannedBeats: [],
    offLimitsExtra: null,
    instagramConnected: true,
    instagramUsername: '@client',
    suggestedTimezone: 'Asia/Dubai',
    history: [],
    watchedAccountChecks: [],
    ...overrides,
  }
}

function routine(overrides: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    client_workspace_id: WS,
    owner_user_id: USER,
    status: 'active',
    timezone: 'Asia/Riyadh',
    // Postgres reads a `time` back WITH seconds. An `<input type="time">` cannot show `08:00:00`,
    // so the pre-fill has to strip them or the edit path asks a question that already has an answer.
    morning_time: '07:15:00',
    deadline_time: '10:45:00',
    slot_times: ['12:00:00', '18:30:00'],
    max_pieces: 4,
    silence_cap: 2,
    deadline_silence_action: 'hold',
    publish_enabled: false,
    platforms: ['instagram'],
    scan_platforms: ['x'],
    format_preferences: { prefer_clip_reel: false },
    off_limits: { war_conflict: false },
    cleared_footage_accounts: [
      {
        platform: 'instagram',
        handle: '@dubaifoodie',
        permission_note: 'written agreement, 12 Aug',
        added_by: USER,
        added_at: '2026-08-12T00:00:00Z',
      },
    ],
    weekend_max_pieces: 0,
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: USER,
    updated_by: USER,
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...overrides,
  } as EditorialRoutineRow
}

describe('the FIRST RUN — every step opens already answered', () => {
  const draft = draftFromContext(context())

  it('ticks the papers of record and nothing else, for a business beat', () => {
    // Pre-ticking everything is wrong in the expensive direction: more feeds means the same story
    // from three angles crowding a three-piece day.
    expect(draft.suggestionFeedUrls).toEqual(['https://kt.example/uae.rss'])
  })

  it('ticks exactly what the recommender marked, whatever the tier (ENG-610)', () => {
    // The two beat regexes that used to decide this live in `suggestedTiersForBeat`; the
    // recommender decides now, per brand, and the draft only reads its verdict.
    const marked = SUGGESTIONS.map((s, i) => ({ ...s, recommended: i !== 0 }))
    const wide = draftFromContext(context({ suggestions: marked, beat: 'Dubai dining, travel and world markets' }))
    expect(wide.suggestionFeedUrls).toEqual([SUGGESTIONS[1].feedUrl, SUGGESTIONS[2].feedUrl])
  })

  it('starts with all four topic limits ON', () => {
    expect(draft.offLimits).toEqual(offLimitsSchema.parse({}))
  })

  it('takes the caps, times and slots from ROUTINE_DEFAULTS, so the UI and the DB agree', () => {
    expect(draft.maxPieces).toBe(ROUTINE_DEFAULTS.max_pieces)
    expect(draft.weekendMaxPieces).toBe(ROUTINE_DEFAULTS.weekend_max_pieces)
    expect(draft.morningTime).toBe(ROUTINE_DEFAULTS.morning_time)
    expect(draft.deadlineTime).toBe(ROUTINE_DEFAULTS.deadline_time)
    expect(draft.slotTimes).toEqual([...ROUTINE_DEFAULTS.slot_times])
    expect(draft.preferClipReel).toBe(ROUTINE_DEFAULTS.format_preferences.prefer_clip_reel)
    expect(draft.publishEnabled).toBe(ROUTINE_DEFAULTS.publish_enabled)
  })

  it('uses the publisher’s own timezone when they have set one', () => {
    expect(draftFromContext(context({ suggestedTimezone: 'Asia/Karachi' })).timezone).toBe(
      'Asia/Karachi',
    )
  })

  it('falls back to the routine default when the publisher has no timezone', () => {
    expect(draftFromContext(context({ suggestedTimezone: '' })).timezone).toBe(
      ROUTINE_DEFAULTS.timezone,
    )
  })

  it('carries the workspace’s existing primary beats rather than asking for them again', () => {
    expect(draft.primaryBeats).toEqual(['UAE business'])
  })
})

describe('the EDIT path — pre-filled from the saved routine', () => {
  const ctx = context({
    routine: routine(),
    offLimitsExtra: 'our own funding rounds',
    suggestions: SUGGESTIONS.map((suggestion, index) => ({
      ...suggestion,
      feedId: `feed-${index}`,
      enabled: index === 2,
    })),
    customFeeds: [
      { id: 'custom-on', name: 'Client blog', enabled: true } as never,
      { id: 'custom-off', name: 'Old wire', enabled: false } as never,
    ],
  })
  const draft = draftFromContext(ctx)

  it('takes every answer from the row, not from the defaults', () => {
    expect(draft.timezone).toBe('Asia/Riyadh')
    expect(draft.maxPieces).toBe(4)
    expect(draft.weekendMaxPieces).toBe(0)
    expect(draft.preferClipReel).toBe(false)
  })

  it('strips the seconds Postgres adds, so the time controls can show the stored value', () => {
    expect(draft.morningTime).toBe('07:15')
    expect(draft.deadlineTime).toBe('10:45')
    expect(draft.slotTimes).toEqual(['12:00', '18:30'])
  })

  it('reads a class MISSING from the stored object as off limits, not as allowed', () => {
    // `offLimitsSchema`'s per-key default is `true`, and this is the read that depends on it: an
    // older row written before a class existed must not come back switched off.
    expect(draft.offLimits.war_conflict).toBe(false)
    expect(draft.offLimits.politics_elections).toBe(true)
    expect(draft.offLimits.private_individuals_crime).toBe(true)
  })

  it('pre-fills the free off-limits line from the brand book, or saving would DELETE it', () => {
    expect(draft.offLimitsExtra).toBe('our own funding rounds')
  })

  it('pre-fills the cleared footage accounts with their permission notes', () => {
    expect(draft.clearedFootage).toEqual([
      // ENG-557 — a stored entry that predates the ticks opens with BOTH on, which is what being
      // on this list meant when it was written.
      {
        handle: '@dubaifoodie',
        // ENG-598 — a stored row with no `platform` opens as Instagram, which is what every row
        // written before U4 actually is.
        platform: 'instagram',
        permissionNote: 'written agreement, 12 Aug',
        readForIdeas: true,
        clipsAllowed: true,
        // ENG-1034 — on unless the team switched it off.
        repostVideos: true,
      },
    ])
  })

  it('ticks exactly the feeds that are enabled today', () => {
    expect(draft.suggestionFeedUrls).toEqual(['https://bbc.example/world.xml'])
    expect(draft.customFeedIds).toEqual(['custom-on'])
  })

  it('CARRIES publish_enabled even though no step asks about it', () => {
    // The interview has no publishing switch. Dropping the stored value would silently re-arm
    // publishing for a client who had deliberately stopped it.
    expect(draft.publishEnabled).toBe(false)
    expect(draftToRequestBody(draft).publish_enabled).toBe(false)
  })

  it('ENG-1007 — opens on the saved "if nobody approves" answer and sends it back', () => {
    expect(draft.deadlineSilenceAction).toBe('hold')
    expect(draftToRequestBody(draft).deadline_silence_action).toBe('hold')
    expect(draftToReviewInput(draft, context({ routine: routine() })).deadlineSilenceAction).toBe('hold')
  })

  it('ENG-1007 — a first setup starts on "post it", today\'s behaviour', () => {
    expect(draftFromContext(context()).deadlineSilenceAction).toBe('publish')
    expect(ROUTINE_DEFAULTS.deadline_silence_action).toBe('publish')
  })

  it('survives a stored jsonb shape it cannot parse rather than throwing the screen away', () => {
    const broken = draftFromContext(
      context({ routine: routine({ cleared_footage_accounts: 'not a list' as never }) }),
    )
    expect(broken.clearedFootage).toEqual([])
  })

  it('does NOT lose the whole footage list to one entry with an unreadable stamp', () => {
    // The wholesale-replacement bug: `cleared_footage_accounts` is the one routine column
    // `upsertRoutine` REPLACES rather than merges, so a form that opens with no accounts deletes
    // every §8 licence record on the next save. A strict whole-list parse did exactly that for one
    // legacy `added_by`.
    const draft = draftFromContext(
      context({
        routine: routine({
          cleared_footage_accounts: [
            { platform: 'instagram', handle: '@legacy', permission_note: 'email, 2024', added_by: 'not-a-uuid' },
            { platform: 'instagram', handle: '@fine', permission_note: 'written agreement', added_by: USER },
          ] as never,
        }),
      }),
    )
    expect(draft.clearedFootage.map((account) => account.handle)).toEqual(['@legacy', '@fine'])
  })
})

describe('draftFeedNames', () => {
  it('names the suggestions and the custom feeds that are on, in that order', () => {
    const ctx = context({
      customFeeds: [{ id: 'custom-on', name: 'Client blog', enabled: true } as never],
    })
    const draft = {
      ...draftFromContext(ctx),
      suggestionFeedUrls: ['https://kt.example/uae.rss', 'https://bbc.example/world.xml'],
      customFeedIds: ['custom-on'],
    }
    expect(draftFeedNames(draft, ctx)).toEqual([
      'Khaleej Times — UAE',
      'BBC News — World',
      'Client blog',
    ])
  })
})

describe('the review and the save read the SAME object', () => {
  const ctx = context({ routine: routine(), offLimitsExtra: 'our own funding rounds' })
  const draft = draftFromContext(ctx)

  it('so the sentences cannot describe one routine while the save writes another', () => {
    const review = draftToReviewInput(draft, ctx)
    const body = draftToRequestBody(draft)
    expect(review.timezone).toBe(body.timezone)
    expect(review.morningTime).toBe(body.morning_time)
    expect(review.deadlineTime).toBe(body.deadline_time)
    expect(review.slotTimes).toEqual(body.slot_times)
    expect(review.maxPieces).toBe(body.max_pieces)
    expect(review.weekendMaxPieces).toBe(body.weekend_max_pieces)
    expect(review.publishEnabled).toBe(body.publish_enabled)
    expect(review.preferClipReel).toBe(body.prefer_clip_reel)
    expect(review.offLimits).toEqual(body.off_limits)
    expect(review.offLimitsExtra).toBe(body.off_limits_extra)
  })

  it('takes the status from the SAVED routine, so a paused one is not described as running', () => {
    const paused = context({ routine: routine({ status: 'paused' }) })
    expect(draftToReviewInput(draftFromContext(paused), paused).status).toBe('paused')
  })

  it('calls a workspace with no routine active, because it is about to be', () => {
    const fresh = context()
    expect(draftToReviewInput(draftFromContext(fresh), fresh).status).toBe('active')
  })
})

describe('the audience on the draft (ENG-641)', () => {
  it('pre-fills from the RESOLVED audience — the saved answer, else the inference — on both branches', () => {
    const ctx = context({
      audience: {
        resolved: { region: 'UK', label: 'Product people at banks', source: 'routine' },
        inferred: { region: 'MY', label: 'Founders', source: 'timezone' },
      },
    })
    expect(draftFromContext(ctx)).toMatchObject({ audienceLabel: 'Product people at banks', audienceRegion: 'UK' })
    expect(draftFromContext({ ...ctx, routine: routine() })).toMatchObject({ audienceLabel: 'Product people at banks', audienceRegion: 'UK' })
  })

  it('sends both halves on Save, so what the client was shown is what is stored', () => {
    const body = draftToRequestBody({ ...draftFromContext(context()), audienceLabel: 'Traders', audienceRegion: 'US' })
    expect(body).toMatchObject({ audience_label: 'Traders', audience_region: 'US' })
  })

  it('"start again" goes back to the INFERENCE, not the last edit', () => {
    const ctx = context({
      routine: routine(),
      audience: {
        resolved: { region: 'US', label: 'Traders', source: 'routine' },
        inferred: { region: 'UAE', label: 'UAE residents', source: 'lens' },
      },
    })
    expect(draftForStartOver(ctx)).toMatchObject({ audienceLabel: 'UAE residents', audienceRegion: 'UAE' })
  })
})

describe('ENG-1034 — the repost switch is sent only when the person flipped it', () => {
  const base = { handle: '@a', platform: 'instagram' as const, permissionNote: '', readForIdeas: true, clipsAllowed: false }
  it('an untouched switch is left out, so a takedown made after the page loaded stands', () => {
    const draft = { ...draftFromContext(context({ routine: routine() })), clearedFootage: [{ ...base, repostVideos: true }] }
    expect(draftToRequestBody(draft).cleared_footage_accounts).toEqual([expect.not.objectContaining({ repost_videos: expect.anything() })])
  })
  it('a flipped switch is sent', () => {
    const draft = { ...draftFromContext(context({ routine: routine() })), clearedFootage: [{ ...base, repostVideos: false, repostVideosTouched: true }] }
    expect(draftToRequestBody(draft).cleared_footage_accounts).toEqual([expect.objectContaining({ repost_videos: false })])
  })
})

describe('draftToRequestBody', () => {
  it('drops a footage account with no permission note instead of failing the whole interview', () => {
    // The route requires the note. A half-filled row left behind in the form must not be able to
    // fail a completed interview at the last screen.
    const draft = {
      ...draftFromContext(context()),
      clearedFootage: [
        { handle: '@good', permissionNote: 'written agreement', readForIdeas: true, clipsAllowed: true },
        { handle: '@nonote', permissionNote: '  ', readForIdeas: true, clipsAllowed: true },
        { handle: '   ', permissionNote: 'orphan note', readForIdeas: true, clipsAllowed: true },
        // ENG-557 — a watch-only account is VALID with no note. It claims no licence, so there is
        // nothing for a note to record.
        { handle: '@watchonly', permissionNote: '', readForIdeas: true, clipsAllowed: false },
        // Both ticks off claims nothing at all; the row is dropped rather than saved as a handle
        // that does nothing.
        { handle: '@nothing', permissionNote: '', readForIdeas: false, clipsAllowed: false },
      ],
    }
    expect(draftToRequestBody(draft).cleared_footage_accounts).toEqual([
      {
        handle: '@good',
        // ENG-598 — sent explicitly rather than left to the route's default, so a save can never
        // silently re-platform an account the client did not touch.
        platform: 'instagram',
        permission_note: 'written agreement',
        read_for_ideas: true,
        clips_allowed: true,
      },
      {
        handle: '@watchonly',
        platform: 'instagram',
        permission_note: undefined,
        read_for_ideas: true,
        clips_allowed: false,
      },
    ])
  })

  it('never sends added_by or added_at — those are the server’s licence record', () => {
    const draft = draftFromContext(context({ routine: routine() }))
    const accounts = draftToRequestBody(draft).cleared_footage_accounts as Record<string, unknown>[]
    for (const account of accounts) {
      // ENG-557 added the two ticks. `added_by`/`added_at` stay absent — they are the server's
      // licence record, stamped from the verified actor, and a body that could set them proves
      // nothing.
      // ENG-598 — `platform` joins the body. It is the client telling us WHERE to look, not a
      // claim about who authorised something, so unlike the two below it is theirs to send.
      expect(Object.keys(account).sort()).toEqual([
        'clips_allowed',
        'handle',
        'permission_note',
        'platform',
        'read_for_ideas',
      ])
      // Stated separately from the list above so this survives the next field that is added: the
      // property is that these two are ABSENT, not that the key set has a particular length.
      expect(account).not.toHaveProperty('added_by')
      expect(account).not.toHaveProperty('added_at')
    }
  })

  it('sends null rather than an empty string for an untouched free off-limits line', () => {
    const draft = { ...draftFromContext(context()), offLimitsExtra: '   ' }
    expect(draftToRequestBody(draft).off_limits_extra).toBeNull()
  })
})

/**
 * ENG-560 — "start setup again".
 *
 * The first two cases are the whole reason this function exists rather than a call to
 * `draftFromContext` with a null routine. That version returns `clearedFootage: []`, and because
 * `cleared_footage_accounts` is replaced WHOLESALE on save, the first save after a reset would have
 * deleted every recorded Instagram permission — silently, from a client who only meant to redo
 * their answers.
 */
describe('draftForStartOver', () => {
  it('ENG-1007 — KEEPS "don\'t post it": a reset must not quietly re-grant unattended posting', () => {
    expect(draftForStartOver(context({ routine: routine({ deadline_silence_action: 'hold' }) })).deadlineSilenceAction).toBe('hold')
    expect(draftForStartOver(context()).deadlineSilenceAction).toBe('publish')
  })

  it('KEEPS the cleared footage accounts — they are a licence record, not a preference', () => {
    const ctx = context({
      routine: routine({
        cleared_footage_accounts: [
          { handle: '@a47news', permission_note: 'DM from the owner, 4 Sept' },
        ],
      }),
    })

    // The two ENG-557 ticks come with it. They are part of the same licence record — whether we may
    // read the account for ideas and whether we may cut clips from it are both permissions the
    // client granted, and a reset that kept the handle while dropping them would quietly re-grant
    // one and revoke the other.
    expect(draftForStartOver(ctx).clearedFootage).toEqual([
      {
        handle: '@a47news',
        // ENG-598 — the platform survives a "start setup again" too. It is part of the same record:
        // a reset that kept the handle and dropped the platform would move the account to whichever
        // platform the default names, where the same handle may belong to somebody else entirely.
        platform: 'instagram',
        permissionNote: 'DM from the owner, 4 Sept',
        readForIdeas: true,
        clipsAllowed: true,
        repostVideos: true,
      },
    ])
  })

  it('KEEPS feeds the client added by hand, which the defaults cannot re-suggest', () => {
    const ctx = context({
      routine: routine({}),
      customFeeds: [
        { id: 'custom-1', enabled: true, source_slug: 'zawya-com', name: 'Zawya' },
      ] as RoutineSetupContext['customFeeds'],
    })

    expect(draftForStartOver(ctx).customFeedIds).toEqual(['custom-1'])
  })

  it('RESETS the answers the interview actually asks', () => {
    const ctx = context({
      routine: routine({
        max_pieces: 9,
        deadline_time: '15:00:00',
        off_limits: {
          war_conflict: false,
          politics_elections: false,
          religion_beyond_practical: false,
          private_individuals_crime: false,
        },
      }),
    })

    const draft = draftForStartOver(ctx)

    expect(draft.maxPieces).toBe(ROUTINE_DEFAULTS.max_pieces)
    expect(draft.deadlineTime).toBe(ROUTINE_DEFAULTS.deadline_time)
    // Back to all four off limits, which is what the default means for this column.
    expect(draft.offLimits).toEqual(offLimitsSchema.parse({}))
  })

  it('RESETS the beat — the stale beat is the case the button exists for', () => {
    // Review finding: `primaryBeats` is read from the CONTEXT in both branches of
    // `draftFromContext`, so `{ ...context, routine: null }` carried it straight through. The
    // confirm dialog says every answer goes back to its default and names two exceptions; this was
    // a silent third.
    const ctx = context({ routine: routine(), primaryBeats: ['UAE business', 'fintech'] })

    expect(draftFromContext(ctx).primaryBeats).toEqual(['UAE business', 'fintech'])
    expect(draftForStartOver(ctx).primaryBeats).toEqual([])
  })

  it('RESETS the off-limits free text for the same reason', () => {
    const ctx = context({ routine: routine(), offLimitsExtra: 'nothing about our funding' })

    expect(draftFromContext(ctx).offLimitsExtra).toBe('nothing about our funding')
    expect(draftForStartOver(ctx).offLimitsExtra).toBe('')
  })

  it('is not the same thing as the edit draft — otherwise it would reset nothing', () => {
    const ctx = context({ routine: routine({ max_pieces: 9 }) })

    expect(draftFromContext(ctx).maxPieces).toBe(9)
    expect(draftForStartOver(ctx).maxPieces).toBe(ROUTINE_DEFAULTS.max_pieces)
  })
})

describe('the review names each watched account’s platform (ENG-598)', () => {
  /**
   * Found on production while browser-testing U4. The review sentence read
   * *"I will read @variety, @deadline and @varietymagazine for ideas"* — a flat list with no way to
   * tell which service each belongs to. For a client watching the SAME handle on both platforms it
   * would have rendered the same word twice.
   *
   * `@variety` is Variety magazine on Instagram and an unrelated individual with seven followers on
   * TikTok (measured 2026-09-10), so this is not cosmetic: the two entries are different accounts.
   */
  const watched = (handle: string, platform: 'instagram' | 'tiktok') => ({
    handle,
    platform,
    permissionNote: '',
    readForIdeas: true,
    clipsAllowed: false,
  })

  it('distinguishes the same handle on two platforms', () => {
    const draft = {
      ...draftFromContext(context()),
      clearedFootage: [watched('@variety', 'instagram'), watched('@variety', 'tiktok')],
    }
    const review = draftToReviewInput(draft, context())
    expect(review.watchedAccountHandles).toEqual([
      '@variety on Instagram',
      '@variety on TikTok',
    ])
    // The failure this guards is two identical strings, which reads as a duplicate or a typo.
    expect(new Set(review.watchedAccountHandles).size).toBe(2)
  })

  it('names Instagram explicitly for a row that predates the platform field', () => {
    // A stored row with no platform is Instagram; saying nothing would make it the odd one out in a
    // list where the others are labelled.
    const legacy = { handle: '@old', permissionNote: '', readForIdeas: true, clipsAllowed: false }
    const draft = { ...draftFromContext(context()), clearedFootage: [legacy] }
    expect(draftToReviewInput(draft, context()).watchedAccountHandles).toEqual(['@old on Instagram'])
  })
})

describe('the posting times follow the pieces (ENG-645)', () => {
  it('spreadSlots spaces the times evenly from the first to the last, to the nearest five minutes', () => {
    expect(spreadSlots(3, '13:00', '21:00')).toEqual(['13:00', '17:00', '21:00'])
    expect(spreadSlots(5, '13:00', '21:00')).toEqual(['13:00', '15:00', '17:00', '19:00', '21:00'])
    // 480 minutes over nine gaps is 53.3 — rounded to the five, never to the second.
    expect(spreadSlots(10, '13:00', '21:00')).toEqual(['13:00', '13:55', '14:45', '15:40', '16:35', '17:25', '18:20', '19:15', '20:05', '21:00'])
    expect(spreadSlots(1, '13:00', '21:00')).toEqual(['13:00'])
    // A window of no width repeats the time; a last earlier than the first is read as no width.
    expect(spreadSlots(3, '19:00', '19:00')).toEqual(['19:00', '19:00', '19:00'])
    expect(spreadSlots(2, '21:00', '13:00')).toEqual(['21:00', '21:00'])
    // Seconds from Postgres are fine; garbage falls back to the defaults, never to midnight.
    expect(spreadSlots(2, '19:00:00', '21:00:00')).toEqual(['19:00', '21:00'])
    expect(spreadSlots(2, 'noon', '')).toEqual(['13:00', '21:00'])
  })

  it('⚠ grows the slot list to one per piece when the number of pieces RISES past it, and only then', () => {
    const before = { ...draftFromContext(context()), maxPieces: 3, slotTimes: ['13:00', '17:00', '21:00'] }

    const up = followPieces(before, { ...before, maxPieces: 5 })
    expect(up.slotTimes).toEqual(['13:00', '15:00', '17:00', '19:00', '21:00'])

    // Down keeps every slot: more posting times than pieces is allowed.
    const down = followPieces(up, { ...up, maxPieces: 2 })
    expect(down.slotTimes).toEqual(up.slotTimes)

    // A slot removed by hand at 5 pieces is NOT put back — the review names the shortfall instead.
    const removed = followPieces(up, { ...up, slotTimes: up.slotTimes.slice(0, 4) })
    expect(removed.slotTimes).toHaveLength(4)

    // Enough slots already: an unrelated change to the pieces touches nothing.
    const plenty = { ...before, maxPieces: 2 }
    expect(followPieces(plenty, { ...plenty, maxPieces: 3 }).slotTimes).toEqual(before.slotTimes)

    // Fintech Futures' real row: two slots 19:00–21:00 and ten pieces spreads inside that window,
    // never ahead of the first slot (which already respects the answer-by time).
    const ff = { ...before, maxPieces: 2, slotTimes: ['19:00', '21:00'] }
    const ten = followPieces(ff, { ...ff, maxPieces: MAX_PIECES_PER_DAY })
    expect(ten.slotTimes).toHaveLength(MAX_PIECES_PER_DAY)
    expect(ten.slotTimes[0]).toBe('19:00')
    expect(ten.slotTimes[MAX_PIECES_PER_DAY - 1]).toBe('21:00')
  })

  it('a stale draft above the ceiling is not restored', () => {
    const NOW = new Date('2026-09-14T10:00:00.000Z')
    const ctx = context()
    const baseline = draftFromContext(ctx)
    const stored = JSON.parse(JSON.stringify(serializeRoutineDraft({ ...baseline, maxPieces: MAX_PIECES_PER_DAY + 1 }, ctx, NOW))) as unknown
    expect(restoreRoutineDraft(stored, ctx, baseline, new Date(NOW.getTime() + 60_000))).toBeNull()
  })
})

describe('the unsaved draft survives leaving the page (ENG-639)', () => {
  /**
   * Found 2026-09-14: a beat set on step 1 and a closed tab left `primary_beats = []` and no
   * routine row. The browser keeps a stamped copy; these pin what comes back and what does not.
   */
  const NOW = new Date('2026-09-14T10:00:00.000Z')

  it('round-trips the answers, laid over the baseline', () => {
    const ctx = context()
    const baseline = draftFromContext(ctx)
    const edited = { ...baseline, primaryBeats: ['football and the Premier League'], maxPieces: 2 }

    const stored = JSON.parse(JSON.stringify(serializeRoutineDraft(edited, ctx, NOW))) as unknown
    const restored = restoreRoutineDraft(stored, ctx, baseline, new Date(NOW.getTime() + 60_000))

    expect(restored?.primaryBeats).toEqual(['football and the Premier League'])
    expect(restored?.maxPieces).toBe(2)
    expect(restored?.slotTimes).toEqual(baseline.slotTimes)
    expect(routineDraftIsDirty(restored!, baseline)).toBe(true)
  })

  it('⚠ is dropped when the routine was saved since — a stale draft must not overwrite a newer save', () => {
    const before = context({ routine: routine({ updated_at: '2026-09-14T09:00:00.000Z' }) })
    const stored = serializeRoutineDraft({ ...draftFromContext(before), maxPieces: 4 }, before, NOW)

    const after = context({ routine: routine({ updated_at: '2026-09-14T09:30:00.000Z' }) })
    expect(restoreRoutineDraft(stored, after, draftFromContext(after), NOW)).toBeNull()
    // And the first Save changes the fingerprint from "no routine" to the row.
    expect(routineDraftFingerprint(context())).toBe('no-routine')
    expect(routineDraftFingerprint(before)).not.toBe(routineDraftFingerprint(after))
  })

  it('expires', () => {
    const ctx = context()
    const stored = serializeRoutineDraft({ ...draftFromContext(ctx), maxPieces: 4 }, ctx, NOW)
    const later = new Date(NOW.getTime() + ROUTINE_DRAFT_MAX_AGE_MS + 1)
    expect(restoreRoutineDraft(stored, ctx, draftFromContext(ctx), later)).toBeNull()
  })

  it('drops a feed the workspace no longer offers rather than sending it', () => {
    const ctx = context()
    const baseline = draftFromContext(ctx)
    const stored = serializeRoutineDraft(
      {
        ...baseline,
        suggestionFeedUrls: ['https://kt.example/uae.rss', 'https://gone.example/feed'],
        customFeedIds: ['feed-that-was-deleted'],
      },
      ctx,
      NOW,
    )
    const restored = restoreRoutineDraft(stored, ctx, baseline, NOW)
    expect(restored?.suggestionFeedUrls).toEqual(['https://kt.example/uae.rss'])
    expect(restored?.customFeedIds).toEqual([])
  })

  it('a missing field falls back; a present-but-unreadable one drops the copy; so does garbage', () => {
    const ctx = context()
    const baseline = draftFromContext(ctx)
    const stored = serializeRoutineDraft({ ...baseline, primaryBeats: ['fintech'] }, ctx, NOW) as unknown as {
      draft: Record<string, unknown>
    }
    // A field the copy lacks falls back to the baseline for that field.
    delete stored.draft.slotTimes
    expect(restoreRoutineDraft(stored, ctx, baseline, NOW)?.slotTimes).toEqual(baseline.slotTimes)
    expect(restoreRoutineDraft(stored, ctx, baseline, NOW)?.primaryBeats).toEqual(['fintech'])
    // A field that is present and unreadable drops the copy: a value we cannot read is not laid
    // over a real default, and the page opens as it would have with nothing stored.
    stored.draft.morningTime = 'half past eight'
    expect(restoreRoutineDraft(stored, ctx, baseline, NOW)).toBeNull()

    expect(restoreRoutineDraft(null, ctx, baseline, NOW)).toBeNull()
    expect(restoreRoutineDraft('not json', ctx, baseline, NOW)).toBeNull()
    expect(restoreRoutineDraft({ v: 99, fingerprint: 'no-routine', savedAt: NOW.toISOString(), draft: {} }, ctx, baseline, NOW)).toBeNull()
  })

  it('a copy with nothing changed is not "resumed"', () => {
    const ctx = context()
    const baseline = draftFromContext(ctx)
    const restored = restoreRoutineDraft(serializeRoutineDraft(baseline, ctx, NOW), ctx, baseline, NOW)
    expect(restored).not.toBeNull()
    expect(routineDraftIsDirty(restored!, baseline)).toBe(false)
  })
})

/**
 * ENG-610 — step 2 follows the DRAFT. These run the real recommender over the real pool, on the
 * Fintech Futures shape (UK, a fintech lens beat, no brand-book publications), because a fixture
 * spelled the way a reader guesses would check nothing here.
 */
describe('draftSuggestions — the list step 2 shows for this draft', () => {
  const pool = (name: string) => {
    const found = ALL_FEED_SUGGESTIONS.find((s) => s.name === name)
    if (!found) throw new Error(`not in the pool: ${name}`)
    return found
  }
  const GUARDIAN_PL = pool('The Guardian (Premier League)').feedUrl
  const FINEXTRA = pool('Finextra').feedUrl
  const KHALEEJ = pool('Khaleej Times — UAE').feedUrl

  function fintechFutures(overrides: Partial<RoutineSetupContext> = {}): RoutineSetupContext {
    // What the server would have listed for the saved state: the recommendation, nothing held yet.
    const base = context({
      beat: 'Payments; Banking licences; Stablecoins · Readers: Mid-career product and strategy professionals at banks and fintechs',
      primaryBeats: ['fintech and digital banking'],
      audience: {
        resolved: { region: 'UK', label: 'Product people at banks', source: 'guideline' },
        inferred: { region: 'UK', label: 'Product people at banks', source: 'guideline' },
      },
      suggestions: [],
      ...overrides,
    })
    const draft = draftFromContext(base)
    return { ...base, suggestions: draftSuggestions(draft, base) }
  }

  it('⚠ typing "football and the Premier League" on step 1 brings The Guardian\'s Premier League feed, ticked, before any save', () => {
    const ctx = fintechFutures()
    const before = draftFromContext(ctx)
    expect(draftSuggestions(before, ctx).map((s) => s.name)).not.toContain('The Guardian (Premier League)')
    expect(before.suggestionFeedUrls).toContain(FINEXTRA)

    const after = followRecommendation(before, { ...before, primaryBeats: [...before.primaryBeats, 'football and the Premier League'] }, ctx)
    const shown = draftSuggestions(after, ctx)
    const pl = shown.find((s) => s.feedUrl === GUARDIAN_PL)
    expect(pl?.recommended).toBe(true)
    expect(pl?.reason).toBe('Covers football — your beat.')
    expect(pl?.feedId).toBeNull()
    expect(after.suggestionFeedUrls).toContain(GUARDIAN_PL)
    // The recommended ones come first, and nothing the server listed has gone missing.
    expect(shown.findIndex((s) => s.recommended)).toBe(0)
    for (const listed of ctx.suggestions) expect(shown.some((s) => s.feedUrl === listed.feedUrl), listed.name).toBe(true)
  })

  it('changing the region moves the ticks with it, and never lists the UAE set for a UK brand', () => {
    const ctx = fintechFutures()
    const before = draftFromContext(ctx)
    const after = followRecommendation(before, { ...before, audienceRegion: 'US' }, ctx)
    const recommended = draftSuggestions(after, ctx).filter((s) => s.recommended).map((s) => s.name)
    expect(recommended).toContain('NPR (News)')
    expect(recommended).not.toContain('BBC News (UK)')
    expect(after.suggestionFeedUrls).not.toContain(pool('BBC News (UK)').feedUrl)
    expect(draftSuggestions(before, ctx).map((s) => s.feedUrl)).not.toContain(KHALEEJ)
  })

  it('a feed the workspace holds switched on stays ticked when the recommendation moves away from it', () => {
    const base = fintechFutures()
    const ctx = { ...base, suggestions: base.suggestions.map((s) => (s.feedUrl === pool('BBC News (UK)').feedUrl ? { ...s, feedId: 'row-bbc-uk', enabled: true } : s)) }
    const before = draftFromContext(ctx)
    const after = followRecommendation(before, { ...before, audienceRegion: 'US' }, ctx)
    expect(after.suggestionFeedUrls).toContain(pool('BBC News (UK)').feedUrl)
  })

  it('the client\'s own tick and untick survive a beat change', () => {
    const ctx = fintechFutures()
    const before = draftFromContext(ctx)
    const cnbc = pool('CNBC (Top news)').feedUrl
    const handEdited = { ...before, suggestionFeedUrls: [...before.suggestionFeedUrls.filter((u) => u !== FINEXTRA), cnbc] }
    const after = followRecommendation(handEdited, { ...handEdited, primaryBeats: [...handEdited.primaryBeats, 'football and the Premier League'] }, ctx)
    expect(after.suggestionFeedUrls).toContain(cnbc)
    expect(after.suggestionFeedUrls).not.toContain(FINEXTRA)
  })

  it('a change to any other field leaves the ticks alone', () => {
    const ctx = fintechFutures()
    const before = draftFromContext(ctx)
    const after = followRecommendation(before, { ...before, maxPieces: 1, offLimitsExtra: 'no crypto' }, ctx)
    expect(after.suggestionFeedUrls).toEqual(before.suggestionFeedUrls)
  })

  it('the review names a feed the beat brought in, and a restored draft keeps it', () => {
    const ctx = fintechFutures()
    const before = draftFromContext(ctx)
    const after = followRecommendation(before, { ...before, primaryBeats: [...before.primaryBeats, 'football and the Premier League'] }, ctx)
    expect(draftFeedNames(after, ctx)).toContain('The Guardian (Premier League)')
    const stored = serializeRoutineDraft(after, ctx, new Date())
    expect(restoreRoutineDraft(stored, ctx, before, new Date())?.suggestionFeedUrls).toContain(GUARDIAN_PL)
  })

  it('"start setup again" ticks the recommendation for no chips and the brand book\'s region', () => {
    const ctx = fintechFutures({ routine: routine() })
    const fresh = draftForStartOver(ctx)
    expect(fresh.primaryBeats).toEqual([])
    expect(fresh.suggestionFeedUrls).toContain(FINEXTRA)
    expect(fresh.suggestionFeedUrls).not.toContain(GUARDIAN_PL)
  })
})

/**
 * ENG-1008 — found on Andre's 1 Oct demo: every saved account on A47 social posts showed "Not
 * checked", though all ten had a stored `readable` check from 23 Sept and the morning read 10 of 10.
 * The tick lived only in the browser for the sitting it was earned in.
 */
describe('a saved watched account keeps its check result after a reload (ENG-1008)', () => {
  const ACCOUNTS = [
    { platform: 'instagram', handle: '@lovindubai', read_for_ideas: true, clips_allowed: false, added_by: USER, added_at: '2026-09-23T05:27:25.407Z' },
    { platform: 'instagram', handle: '@timeoutdubai', read_for_ideas: true, clips_allowed: false, added_by: USER, added_at: '2026-09-23T05:27:25.407Z' },
    { platform: 'instagram', handle: '@neverchecked', read_for_ideas: true, clips_allowed: false, added_by: USER, added_at: '2026-09-23T05:27:25.407Z' },
    { platform: 'tiktok', handle: '@lovindubai', read_for_ideas: true, clips_allowed: false, added_by: USER, added_at: '2026-09-23T05:27:25.407Z' },
  ]
  // Shaped as `listStoredWatchedAccountChecks` returns them: Postgres' own timestamp spelling, and
  // weeks old — far past the ten-minute cache that used to be the only reader of this table.
  const CHECKS: RoutineSetupContext['watchedAccountChecks'] = [
    { platform: 'instagram', handle: '@lovindubai', status: 'readable', checkedAt: '2026-10-01T11:22:25.936+00:00' },
    { platform: 'instagram', handle: '@timeoutdubai', status: 'private', checkedAt: '2026-09-23T05:11:05.738+00:00' },
    // A handle checked but never added (a typo the check refused) matches nothing on the list.
    { platform: 'instagram', handle: '@timeoutdubaie', status: 'not_found', checkedAt: '2026-09-23T05:10:04.408+00:00' },
  ]
  const saved = () =>
    context({
      routine: routine({ cleared_footage_accounts: ACCOUNTS as never }),
      watchedAccountChecks: CHECKS,
    })

  it('opens a saved account that checked out as Checked, with when', () => {
    const footage = draftFromContext(saved()).clearedFootage
    expect(footage.find((a) => a.handle === '@lovindubai' && a.platform === 'instagram')?.lastCheck).toEqual({
      status: 'readable',
      checkedAt: '2026-10-01T11:22:25.936+00:00',
    })
  })

  it('opens an account whose last check failed as failed, not ticked', () => {
    const footage = draftFromContext(saved()).clearedFootage
    expect(footage.find((a) => a.handle === '@timeoutdubai')?.lastCheck?.status).toBe('private')
  })

  it('leaves an account with no stored check, or the same handle on another platform, unchecked', () => {
    const footage = draftFromContext(saved()).clearedFootage
    expect(footage.find((a) => a.handle === '@neverchecked')?.lastCheck).toBeUndefined()
    // `@lovindubai` on TikTok is a different account; the Instagram check says nothing about it.
    expect(footage.find((a) => a.handle === '@lovindubai' && a.platform === 'tiktok')?.lastCheck).toBeUndefined()
  })

  it('matches however the handle was spelled', () => {
    const footage = withStoredChecks(
      [{ handle: 'LovinDubai', platform: 'instagram', permissionNote: '', readForIdeas: true, clipsAllowed: false }],
      [{ platform: 'instagram', handle: '@lovindubai', status: 'readable', checkedAt: '2026-09-23T00:00:00Z' }],
    )
    expect(footage[0]!.lastCheck).toEqual({ status: 'readable', checkedAt: '2026-09-23T00:00:00Z' })
  })

  it('a restored unsaved draft gets the checks back too — the restore never trusts a stored copy of them', () => {
    const NOW = new Date('2026-10-02T10:00:00.000Z')
    const ctx = saved()
    const baseline = draftFromContext(ctx)
    const stored = JSON.parse(JSON.stringify(serializeRoutineDraft({ ...baseline, maxPieces: 2 }, ctx, NOW))) as unknown
    const restored = restoreRoutineDraft(stored, ctx, baseline, NOW)
    expect(restored?.clearedFootage.find((a) => a.handle === '@lovindubai' && a.platform === 'instagram')?.lastCheck?.status).toBe('readable')
    expect(restored?.clearedFootage.find((a) => a.handle === '@timeoutdubai')?.lastCheck?.status).toBe('private')
    // Hydrating both sides the same way keeps an untouched list from reading as unsaved work.
    const untouched = restoreRoutineDraft(serializeRoutineDraft(baseline, ctx, NOW), ctx, baseline, NOW)
    expect(routineDraftIsDirty(untouched!, baseline)).toBe(false)
  })

  it('is never sent to the server in the save', () => {
    const body = draftToRequestBody(draftFromContext(saved()))
    expect(JSON.stringify(body)).not.toContain('lastCheck')
  })
})
