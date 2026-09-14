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
  draftToRequestBody,
  draftToReviewInput,
  restoreRoutineDraft,
  ROUTINE_DRAFT_MAX_AGE_MS,
  routineDraftFingerprint,
  routineDraftIsDirty,
  serializeRoutineDraft,
  suggestedTiersForBeat,
} from '../routine-draft'
import { ROUTINE_DEFAULTS, offLimitsSchema } from '../types'
import type { RoutineSetupContext } from '../routine-setup'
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

describe('suggestedTiersForBeat', () => {
  it('adds the lifestyle group only when the beat argues for it', () => {
    expect(suggestedTiersForBeat('UAE business and fintech').tier2).toBe(false)
    expect(suggestedTiersForBeat('Dubai dining and travel').tier2).toBe(true)
  })

  it('adds the international wires only when the beat argues for them', () => {
    expect(suggestedTiersForBeat('UAE retail').global).toBe(false)
    expect(suggestedTiersForBeat('global markets and cross-border trade').global).toBe(true)
  })

  it('answers no to both for a workspace with no beat at all', () => {
    expect(suggestedTiersForBeat(null)).toEqual({ tier2: false, global: false })
  })
})

describe('the FIRST RUN — every step opens already answered', () => {
  const draft = draftFromContext(context())

  it('ticks the papers of record and nothing else, for a business beat', () => {
    // Pre-ticking everything is wrong in the expensive direction: more feeds means the same story
    // from three angles crowding a three-piece day.
    expect(draft.suggestionFeedUrls).toEqual(['https://kt.example/uae.rss'])
  })

  it('ticks the lifestyle and global groups when the beat asks for them', () => {
    const wide = draftFromContext(context({ beat: 'Dubai dining, travel and world markets' }))
    expect(wide.suggestionFeedUrls).toHaveLength(3)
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
