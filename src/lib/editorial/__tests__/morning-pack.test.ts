import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sourcesForCandidate } from '../morning-validate'

import type { EditorialRoutineRow } from '@/types/database'
import type { OriginatedCandidate } from '../social-origin'
import { planScanSummarySchema } from '../types'
import { TREND_SCAN_CREDITS } from '@/lib/editorial/types'

const listWorkspaceFeeds = vi.fn()
const listFeedArticlesForWorkspace = vi.fn()
const scanTrendingForWorkspace = vi.fn()
const loadWorkspaceBeat = vi.fn()
const loadApprovedEditorialGuideline = vi.fn()
const loadBrandIdentity = vi.fn()
const isRegulatedWorkspace = vi.fn()

vi.mock('@/lib/feed/workspace-feeds', () => ({
  listWorkspaceFeeds: (...args: unknown[]) => listWorkspaceFeeds(...args),
  listFeedArticlesForWorkspace: (...args: unknown[]) => listFeedArticlesForWorkspace(...args),
}))
vi.mock('@/lib/agent/scan-trending-service', () => ({
  scanTrendingForWorkspace: (...args: unknown[]) => scanTrendingForWorkspace(...args),
}))
vi.mock('@/lib/agent/workspace-beat-loader', () => ({
  loadWorkspaceBeat: (...args: unknown[]) => loadWorkspaceBeat(...args),
}))
vi.mock('@/lib/brand/brand-identity', () => ({
  loadApprovedEditorialGuideline: (...args: unknown[]) => loadApprovedEditorialGuideline(...args),
  loadBrandIdentity: (...args: unknown[]) => loadBrandIdentity(...args),
}))
vi.mock('@/lib/ingest/instagram-account-posts', () => ({
  listRecentPostsForAccount: vi.fn(async () => []),
  // ENG-599 — the morning path moved to the OUTCOME-returning reader so it can tell an
  // account it could not read from one that was quiet.
  readRecentPostsForAccount: vi.fn(async () => ({ status: 'nothing_in_window', posts: [] })),
}))
vi.mock('@/lib/clip-reel/fetch-instagram-clip', async (importOriginal) => ({
  // The clearance predicate is REAL: these tests are partly about whether `cleared` answers the
  // routine's current list, and mocking it would make that assertion meaningless.
  ...(await importOriginal<typeof import('@/lib/clip-reel/fetch-instagram-clip')>()),
  listRecentReelsForAccount: vi.fn(),
}))
vi.mock('@/lib/compliance/regulated', () => ({
  isRegulatedWorkspace: (...args: unknown[]) => isRegulatedWorkspace(...args),
}))
// The two small judges beside the watched-account read. Defaults are their fail-open answers —
// keep everything, match nothing — which is also what the real ones do here with no model key.
const filterStoriesToBeat = vi.fn()
const matchStoriesToPack = vi.fn()
// Partial: the judges are replaced, everything else in the two modules stays real.
vi.mock('../watched-story-beat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../watched-story-beat')>()),
  filterStoriesToBeat: (...args: unknown[]) => filterStoriesToBeat(...args),
}))
vi.mock('../watched-story-match', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../watched-story-match')>()),
  matchStoriesToPack: (...args: unknown[]) => matchStoriesToPack(...args),
}))
// ENG-1025 — the "is this news?" screen keeps everything here (its fail-open answer), so these tests
// are about what the pack does with the stories, not about the screen.
// The second search engine is a paid call: never reached from these tests, key or no key.
vi.mock('../second-search', () => ({
  exaWebSearch: vi.fn(async () => ({ sources: null, status: 'unavailable' })),
}))
vi.mock('../watch-list-news-screen', () => ({
  screenWatchListForNews: vi.fn(async (stories: unknown[]) => ({ kept: [...stories], droppedCount: 0, failedOpen: false })),
}))
// The web search behind the watch-list corroboration. Mocked at the module so the 2,700-line
// research module never loads here; a test that wants a result injects `deps.search`.
// ENG-1070 — the AI same-event check never calls a real model here; tests that need it pass io.sameStory.
vi.mock('../same-story-judge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../same-story-judge')>()),
  aiSameStoryJudge: () => async () => new Map(),
}))
vi.mock('@/lib/ai/research-topic', () => ({
  tavilySearchWithStatus: vi.fn(async () => ({ sources: null, status: 'empty' })),
}))

const { assessPackThinness, expandOffLimits } = await import('../morning-pack')
const { assembleMorningPack, CORROBORATION_SKIP_AFTER_MS, loadFootageCandidates } = await import('../morning-pack-loader')
const { listRecentReelsForAccount } = await import('@/lib/clip-reel/fetch-instagram-clip')
const { listRecentPostsForAccount, readRecentPostsForAccount } = await import('@/lib/ingest/instagram-account-posts')
const { MAX_FOOTAGE_ACCOUNTS } = await import('../morning-pack')
const { WATCHED_ACCOUNTS_READ_PER_MORNING } = await import('../morning-pack')
const { MAX_CANDIDATES } = await import('../morning-pack')
const { OFF_LIMITS_KEYS } = await import('../types')

/**
 * ENG-532 — the morning pack.
 *
 * The collaborators are mocked at the module boundary rather than driven through a fake database,
 * because what this module DOES is compose their answers: map articles to candidates, turn scan
 * results into leads, count feed health, mark the calendar, expand the off-limits toggles. Each of
 * those collaborators has its own tests; none of them is re-tested here.
 */

const NOW = new Date('2026-09-07T04:35:00.000Z') // 08:35 Monday in Dubai

function routine(over: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: 'routine-1',
    client_workspace_id: 'ws-1',
    owner_user_id: 'owner-1',
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00:00', '17:00:00', '21:00:00'],
    max_pieces: 3,
    silence_cap: 3,
    deadline_silence_action: 'publish',
    publish_enabled: true,
    platforms: ['instagram'],
    scan_platforms: ['x', 'reddit'],
    format_preferences: { prefer_clip_reel: true },
    off_limits: {},
    cleared_footage_accounts: [],
    weekend_max_pieces: 2,
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: null,
    updated_by: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...over,
  } as EditorialRoutineRow
}

/**
 * The tables the pack reads directly; everything else is a mocked module.
 *
 * ⚠ The chain must answer every builder method the pack actually calls, and it is `await`-able at
 * the end of ANY of them — `listStoryDismissals` and `listOpenLeads` finish on `.eq()` and `.gte()`
 * rather than on `.limit()`. A chain that only resolves at `.limit()` throws
 * "…is not a function" the moment a new read is added, which is what ENG-606 hit.
 */
function stubClient(
  rows: {
    content_outputs?: unknown[]
    daily_plan_items?: unknown[]
    watched_story_dismissals?: unknown[]
    watched_story_leads?: unknown[]
    daily_plans?: unknown[]
  } = {},
) {
  const table = (name: keyof typeof rows) => {
    const result = { data: rows[name] ?? [], error: null }
    const chain = {
      select: () => chain,
      eq: () => chain,
      gte: () => chain,
      lt: () => chain,
      is: () => chain,
      in: () => chain,
      order: () => chain,
      limit: async () => result,
      insert: async () => ({ error: null }),
      update: () => chain,
      // Awaiting the builder itself is how the Supabase client is used when there is no terminal
      // method — `.eq(...)` and `.gte(...)` are the last links in two of these reads.
      then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
    }
    return chain
  }
  return { from: (name: string) => table(name as 'content_outputs') } as never
}

function scanOk(topics: number, over: Record<string, unknown> = {}) {
  return {
    ok: true,
    charged: true,
    result: {
      status: 'found',
      platform: 'x',
      platform_label: 'X',
      window_hours: 48,
      window_enforced: true,
      subject_scanned: 'UAE business',
      topics: Array.from({ length: topics }, (_, index) => ({
        rank: index + 1,
        topic: `topic ${index + 1}`,
        why_trending: 'people are posting about it',
        traction: 'hundreds of replies',
        discussion_links: ['https://x.com/someone/status/1'],
      })),
      ...over,
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  listWorkspaceFeeds.mockResolvedValue([
    { source_slug: 'khaleejtimes', tier: 'tier1', enabled: true, last_fetch_status: 'ok: 12 items' },
    { source_slug: 'gulfnews', tier: 'tier1', enabled: true, last_fetch_status: 'ok: 8 items' },
  ])
  listFeedArticlesForWorkspace.mockResolvedValue([])
  scanTrendingForWorkspace.mockResolvedValue(scanOk(0, { status: 'nothing_found', topics: [] }))
  loadWorkspaceBeat.mockResolvedValue('UAE business and daily life')
  loadApprovedEditorialGuideline.mockResolvedValue({ outcome: 'none', guideline: null })
  loadBrandIdentity.mockResolvedValue({
    lensPayload: { card_summary: { audience: 'South Asian and multi-national expats in UAE', summary: '', topics: '[]' } },
    editorialGuidelineResult: { outcome: 'none', guideline: null },
  })
  isRegulatedWorkspace.mockResolvedValue(false)
  filterStoriesToBeat.mockImplementation(async (stories: unknown[]) => ({ kept: [...stories], droppedCount: 0, failedOpen: false }))
  matchStoriesToPack.mockResolvedValue({ matched: new Map(), failedOpen: false })
})

describe('assembleMorningPack', () => {
  it('maps feed articles to numbered candidates, keeping the tier and the feed article id', async () => {
    listFeedArticlesForWorkspace.mockResolvedValue([
      {
        id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        source: 'khaleejtimes',
        source_url: 'https://www.khaleejtimes.com/one',
        title: 'Fuel prices for September',
        summary: 'x'.repeat(500),
        published_at: '2026-09-07T02:00:00.000Z',
        credibility: 0.9,
        tier: 'tier1',
      },
    ])

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

    expect(pack.candidates).toHaveLength(1)
    expect(pack.candidates[0].id).toBe('c1')
    expect(pack.candidates[0].tier).toBe('tier1')
    expect(pack.candidates[0].feedArticleId).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
    // A 500-character summary would crowd out three other candidates in one prompt.
    expect(pack.candidates[0].summary).toHaveLength(300)
  })

  it('drops an article with no URL — it could never be a source', async () => {
    listFeedArticlesForWorkspace.mockResolvedValue([
      { id: 'a', source: 'kt', source_url: null, title: 'No link', summary: '', published_at: null, credibility: 0.8, tier: 'tier1' },
      { id: 'b', source: 'kt', source_url: 'https://kt.com/b', title: null, summary: '', published_at: null, credibility: 0.8, tier: 'tier1' },
    ])

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

    expect(pack.candidates).toEqual([])
  })

  it('scans each configured platform once, keyed on the plan and attempt', async () => {
    scanTrendingForWorkspace.mockResolvedValue(scanOk(2))

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 2,
    })

    expect(scanTrendingForWorkspace).toHaveBeenCalledTimes(2)
    expect(scanTrendingForWorkspace.mock.calls.map((call) => call[1].platform)).toEqual(['x', 'reddit'])
    // The routine's OWNER pays; there is no acting human in a cron.
    expect(scanTrendingForWorkspace.mock.calls[0][1].publisherUserId).toBe('owner-1')
    // No subject: the workspace's own beat is the subject of a morning scan.
    expect(scanTrendingForWorkspace.mock.calls[0][1].subject).toBeNull()
    expect(scanTrendingForWorkspace.mock.calls[0][1].idempotencyKey).toBe(
      'editorial-morning:plan-1:2:x',
    )
    expect(pack.leads).toHaveLength(4)
    expect(pack.creditsCharged).toBe(2 * TREND_SCAN_CREDITS)
  })

  it('ENG-1072 — a refresh charges its scans under its own key and offers no feed article', async () => {
    scanTrendingForWorkspace.mockResolvedValue(scanOk(1))
    listFeedArticlesForWorkspace.mockResolvedValue([
      { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', source: 'kt', source_url: 'https://www.khaleejtimes.com/one', title: 'Fuel prices for September', summary: 'x', published_at: '2026-09-07T02:00:00.000Z', credibility: 0.9, tier: 'tier1' },
    ])

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
      refresh: { since: new Date(NOW.getTime() - 3 * 3_600_000), key: '2026-09-07T12:00:00.000Z' },
    })

    expect(scanTrendingForWorkspace.mock.calls[0][1].idempotencyKey).toBe(
      'editorial-refresh:plan-1:2026-09-07T12:00:00.000Z:x',
    )
    // The morning offered the feeds' articles; a refresh offers only what the watch list posted since.
    expect(pack.candidates).toEqual([])
  })

  it('ENG-1369 — the morning scans Instagram and TikTok in its own price, with the routine\'s region; a refresh (charged a scan each) scans X and Reddit only', async () => {
    scanTrendingForWorkspace.mockResolvedValue(scanOk(5))
    const four = { ...routine(), scan_platforms: ['x', 'reddit', 'instagram', 'tiktok'], audience_region: 'MY' }
    const pack = await assembleMorningPack(stubClient(), { routine: four, planDate: '2026-09-07', now: NOW, planId: 'plan-1', attempt: 1 })
    expect(scanTrendingForWorkspace.mock.calls.map((call) => [call[1].platform, call[1].includedInMorningRun, call[1].region]).sort()).toEqual([
      ['instagram', true, 'MY'], ['reddit', true, 'MY'], ['tiktok', true, 'MY'], ['x', true, 'MY'],
    ])
    // Review of ENG-1369 — Instagram and TikTok offer their strongest 3 each (the planner's chatter block is short),
    // and the leads keep the routine's order though those two run side by side.
    expect(pack.leads.map((lead) => lead.platform)).toEqual([...Array(5).fill('x'), ...Array(5).fill('reddit'), ...Array(3).fill('instagram'), ...Array(3).fill('tiktok')])
    scanTrendingForWorkspace.mockClear()
    await assembleMorningPack(stubClient(), { routine: four, planDate: '2026-09-07', now: NOW, planId: 'plan-1', attempt: 1, refresh: { since: new Date(NOW.getTime() - 3 * 3_600_000), key: 'k' } })
    expect(scanTrendingForWorkspace.mock.calls.map((call) => call[1].platform)).toEqual(['x', 'reddit'])
  })

  it('a failed scan is recorded and the morning continues', async () => {
    scanTrendingForWorkspace
      .mockResolvedValueOnce({ ok: false, reason: 'scan_failed', message: 'boom', charged: true, refunded: true })
      .mockResolvedValueOnce(scanOk(1))

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

    expect(pack.scanSummaries[0]).toMatchObject({ platform: 'x', status: 'error:scan_failed' })
    expect(pack.leads).toHaveLength(1)
    // The failed scan refunded, so it did not cost anything.
    expect(pack.creditsCharged).toBe(TREND_SCAN_CREDITS)
  })

  it('marks a public holiday and the weekend from the routine\'s own zone', async () => {
    const weekend = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-12-02',
      // 08:35 Saturday in Dubai.
      now: new Date('2026-12-05T04:35:00.000Z'),
      planId: 'plan-1',
      attempt: 1,
    })

    expect(weekend.calendar.isWeekend).toBe(true)
    expect(weekend.calendar.weekday).toBe('Saturday')
    expect(weekend.calendar.holidayNote).toBe('National Day')
    // The weekend cap, resolved once, so the validator has one number to apply.
    expect(weekend.maxPieces).toBe(2)
  })

  it('counts feed health from the enabled feeds\' last fetch status', async () => {
    listWorkspaceFeeds.mockResolvedValue([
      { source_slug: 'a', tier: 'tier1', enabled: true, last_fetch_status: 'failed' },
      { source_slug: 'b', tier: 'tier1', enabled: true, last_fetch_status: 'ok: 3 items' },
      { source_slug: 'c', tier: 'tier1', enabled: false, last_fetch_status: 'failed' },
    ])

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

    expect(pack.feedHealth).toEqual({ enabled: 2, failing: 1 })
  })

  it('reads the guideline\'s banned beats, red lines and never-dos', async () => {
    loadApprovedEditorialGuideline.mockResolvedValue({
      outcome: 'resolved',
      guideline: {
        versionId: 'v1',
        markdown: '',
        payload: {
          sections: {
            section_3: { fields: { 'section_3.banned_beats': { value: ['crypto shilling'] } } },
            section_15: {
              fields: {
                'section_15.red_lines': { value: 'no gambling\nno tobacco' },
                'section_15.things_we_never_do': { value: 'never quote a rival\'s interview' },
              },
            },
          },
        },
      },
    })

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

    expect(pack.guardrails.bannedBeats).toEqual(['crypto shilling'])
    expect(pack.guardrails.redLines).toEqual(['no gambling', 'no tobacco'])
    expect(pack.guardrails.thingsWeNeverDo).toEqual(['never quote a rival\'s interview'])
  })

  it('a regulated workspace cannot publish video', async () => {
    isRegulatedWorkspace.mockResolvedValue(true)

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

    expect(pack.videoAllowed).toBe(false)
    expect(pack.guardrails.regulated).toBe(true)
  })

  it('carries the client’s reel preference ONTO the pack, both ways', async () => {
    // ⚠ THE SEAM, not the reader. `prefersClipReel` had unit tests and the prompt had unit tests,
    // and hardcoding `preferClipReel: false` in the loader — which IS the bug that shipped — passed
    // every one of them. A field read in one file and rendered in another is only wired if
    // something asserts the journey between them.
    const wants = await assembleMorningPack(stubClient(), {
      routine: routine({ format_preferences: { prefer_clip_reel: true } }),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })
    expect(wants.preferClipReel).toBe(true)

    const doesNot = await assembleMorningPack(stubClient(), {
      routine: routine({ format_preferences: { prefer_clip_reel: false } }),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })
    expect(doesNot.preferClipReel).toBe(false)
  })

  it('a FAILED compliance read is treated as regulated, never as unregulated', async () => {
    // Guessing the other way proposes a video the publish gate refuses hours later, with the fetch
    // and the compose already paid for.
    isRegulatedWorkspace.mockRejectedValue(new Error('compliance table unreachable'))

    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

    expect(pack.videoAllowed).toBe(false)
  })

  it('reads recent output and recent picks for the repeat gate', async () => {
    const pack = await assembleMorningPack(
      stubClient({
        content_outputs: [{ content: { title: 'Gold prices today' } }, { content: { title: 'Gold prices today' } }],
        daily_plan_items: [{ headline: 'Rain warning for Dubai' }],
      }),
      { routine: routine(), planDate: '2026-09-07', now: NOW, planId: 'plan-1', attempt: 1 },
    )

    // De-duplicated: the same title published twice is one thing not to repeat.
    expect(pack.recentOutput).toEqual(['Gold prices today'])
    expect(pack.recentPicks).toEqual(['Rain warning for Dubai'])
  })
})

describe('loadFootageCandidates — the ENG-535 seam, wired by ENG-557', () => {
  beforeEach(() => {
    vi.mocked(listRecentReelsForAccount).mockReset()
    vi.mocked(listRecentReelsForAccount).mockResolvedValue([])
  })

  const reel = (postUrl: string, caption = 'A reel about the fuel price') => ({
    postUrl,
    caption,
    postedAt: '2026-09-07T04:00:00.000Z',
    videoUrl: 'https://scontent.cdninstagram.com/v/x.mp4',
    ownerHandle: '@lovindubai',
    durationSeconds: 20,
  })

  const account = (handle: string, over: Record<string, unknown> = {}) => ({
    platform: 'instagram' as const,
    handle,
    read_for_ideas: true,
    clips_allowed: true,
    repost_videos: true,
    ...over,
  })

  it('ACTUALLY CALLS the fetcher — the stub returned [] for every clip reel ever proposed', async () => {
    vi.mocked(listRecentReelsForAccount).mockResolvedValue([reel('https://instagram.com/reel/a')])

    const candidates = await loadFootageCandidates(stubClient(), {
      routine: routine({ cleared_footage_accounts: [account('@lovindubai')] } as never),
      accounts: [account('@lovindubai')],
    })

    expect(listRecentReelsForAccount).toHaveBeenCalledWith(
      expect.objectContaining({ handle: '@lovindubai' }),
    )
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      postUrl: 'https://instagram.com/reel/a',
      account: 'lovindubai',
      cleared: true,
    })
  })

  it('does NOT poll an account we only watch for ideas', async () => {
    // Fetching it would spend an Apify run producing candidates the clearance gate refuses anyway.
    const accounts = [account('@watched', { clips_allowed: false })]
    const candidates = await loadFootageCandidates(stubClient(), {
      routine: routine({ cleared_footage_accounts: accounts } as never),
      accounts,
    })

    expect(listRecentReelsForAccount).not.toHaveBeenCalled()
    expect(candidates).toEqual([])
  })

  it('polls at most MAX_FOOTAGE_ACCOUNTS handles — a longer list is a slower morning', async () => {
    const accounts = Array.from({ length: MAX_FOOTAGE_ACCOUNTS + 3 }, (_, i) => account(`@a${i}`))
    await loadFootageCandidates(stubClient(), {
      routine: routine({ cleared_footage_accounts: accounts } as never),
      accounts,
    })

    expect(vi.mocked(listRecentReelsForAccount).mock.calls).toHaveLength(MAX_FOOTAGE_ACCOUNTS)
  })

  it('one dead handle costs its own candidates and nothing else', async () => {
    vi.mocked(listRecentReelsForAccount).mockImplementation(async ({ handle }) => {
      if (handle === '@dead') throw new Error('actor run failed')
      return [reel('https://instagram.com/reel/live')]
    })
    const accounts = [account('@dead'), account('@alive')]

    const candidates = await loadFootageCandidates(stubClient(), {
      routine: routine({ cleared_footage_accounts: accounts } as never),
      accounts,
    })

    expect(candidates).toHaveLength(1)
    expect(candidates[0].postUrl).toBe('https://instagram.com/reel/live')
  })

  it('marks a candidate UNCLEARED when the routine no longer licenses its account', async () => {
    // `cleared` is what `morning-validate.ts` reads to decide whether a clip_reel may stand, so it
    // must answer the routine's CURRENT list rather than the loop that fetched it.
    vi.mocked(listRecentReelsForAccount).mockResolvedValue([reel('https://instagram.com/reel/b')])

    const candidates = await loadFootageCandidates(stubClient(), {
      routine: routine({ cleared_footage_accounts: [] } as never),
      accounts: [account('@lovindubai')],
    })

    expect(candidates[0].cleared).toBe(false)
  })

  it('returns nothing when no account is licensed at all', async () => {
    const candidates = await loadFootageCandidates(stubClient(), {
      routine: routine(),
      accounts: [],
    })

    expect(listRecentReelsForAccount).not.toHaveBeenCalled()
    expect(candidates).toEqual([])
  })
})


/**
 * ENG-558 — the accounts a client watches, as leads on the morning card.
 *
 * The property that carries the most weight is the NEGATIVE one: a competitor's post must never be
 * capable of becoming a pick's SOURCE.
 *
 * ⚠ ENG-601 (U7) MOVED WHERE THAT GUARANTEE LIVES, deliberately. It used to rest on SHAPE — a
 * `MorningLead` has no id the validator accepts, so it could not be named in `candidate_id` at all.
 * U7 makes a social story a candidate on purpose, because Andre asked for a story only the watch
 * list has to be SHOWN and marked rather than silently dropped: "you cannot tell nothing happened
 * from nothing checked out".
 *
 * So the guarantee now rests on `sourcesForCandidate`, which returns `[]` for every host on
 * `SOCIAL_HOST_SUFFIXES` — instagram.com and tiktok.com included, verified rather than assumed
 * (that list has twice been found missing a host it should have had).
 *
 * What changed: a social story CAN now be proposed. What did not: it can never be cited, and
 * without a source it cannot be published. These tests assert the surviving property against the
 * real validator rather than trusting the prompt to ask nicely.
 */
describe('watched accounts can be proposed, and can never be cited', () => {
  const post = (over: Record<string, unknown> = {}) => ({
    account: '@rival',
    ownerConfirmed: true,
    caption: 'Everyone is talking about the new fuel price',
    postUrl: 'https://instagram.com/p/abc',
    postedAt: '2026-09-07T04:00:00.000Z',
    postType: 'Sidecar',
    engagement: 240,
    // ENG-577 split the halves out of `engagement`; the morning card still reads only the sum, so
    // these carry the split that produces it rather than a pair nobody added up.
    likes: 650,
    comments: 40,
    // ENG-598 — `views` joined the shape so ENG-599's "100 likes OR 5,000 views" bar has both
    // halves. Null is honest for a Sidecar: a still image reports no view count.
    views: null,
    ...over,
  })

  const watchAccount = (handle: string, over: Record<string, unknown> = {}) => ({
    platform: 'instagram' as const,
    handle,
    read_for_ideas: true,
    clips_allowed: false,
    repost_videos: true,
    ...over,
  })

  beforeEach(() => {
    vi.mocked(readRecentPostsForAccount).mockReset()
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'nothing_in_window', posts: [] } as never)
  })

  it('reads a watched account and renders its post as a lead', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'ok', posts: [post()] } as never)
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: [watchAccount('@rival')] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    const lead = pack.leads.find((l) => l.platform === 'instagram_watch')
    expect(lead).toBeDefined()
    expect(lead!.topic).toContain('new fuel price')
    expect(lead!.whyTrending).toContain('@rival')
    expect(lead!.traction).toContain('240')
  })

  it('a watched post carries NOTHING the validator would take as a source', async () => {
    // The whole safety property. `MorningCandidate` has an `id` and a `url`; a lead has neither, so
    // there is no way to name one in `candidate_id` and have it resolve.
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'ok', posts: [post()] } as never)
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: [watchAccount('@rival')] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    const lead = pack.leads.find((l) => l.platform === 'instagram_watch')!
    expect(lead).not.toHaveProperty('id')
    expect(lead).not.toHaveProperty('url')
    expect(lead).not.toHaveProperty('feedArticleId')

    /**
     * ⚠ ENG-601 — a social story MAY now appear in the candidate list, by design. What it may never
     * do is contribute a source. Asserted against the real `sourcesForCandidate` rather than by
     * checking it is absent from the list, because absence stopped being the mechanism.
     *
     * If this ever fails, a watched post has become citable and the epic's central safety property
     * is gone.
     */
    for (const candidate of pack.candidates) {
      if (candidate.url.includes('instagram.com') || candidate.url.includes('tiktok.com')) {
        expect(sourcesForCandidate(candidate)).toEqual([])
      }
    }
  })

  it('does NOT read an account ticked only for clips', async () => {
    await assembleMorningPack(stubClient(), {
      routine: routine({
        cleared_footage_accounts: [watchAccount('@clipsonly', { read_for_ideas: false, clips_allowed: true })],
      } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(readRecentPostsForAccount).not.toHaveBeenCalled()
  })

  it('reads an account that predates the ticks — it defaults to readable', async () => {
    await assembleMorningPack(stubClient(), {
      routine: routine({
        cleared_footage_accounts: [{ platform: 'instagram', handle: '@legacy', permission_note: 'DM' }],
      } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(readRecentPostsForAccount).toHaveBeenCalledWith(
      // Andre, 6 Oct 2026: EVERY post of the last 24 hours, up to the per-account ceiling.
      expect.objectContaining({ handle: '@legacy', windowHours: 24, limit: 150, maxPosts: 150, maxChargeUsd: 0.4 }),
      // Every run is billed to the routine's owner: there is no acting human in a cron.
      expect.objectContaining({ workspaceId: 'ws-1' }),
    )
  })

  it('polls at most WATCHED_ACCOUNTS_READ_PER_MORNING — a longer list is a slower morning', async () => {
    const many = Array.from({ length: WATCHED_ACCOUNTS_READ_PER_MORNING + 4 }, (_, i) => watchAccount(`@w${i}`))
    await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: many } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(vi.mocked(readRecentPostsForAccount).mock.calls).toHaveLength(WATCHED_ACCOUNTS_READ_PER_MORNING)
  })

  it('records what it read in the scan summaries, so the card can say so', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'ok', posts: [post()] } as never)
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: [watchAccount('@rival')] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(pack.scanSummaries).toContainEqual(
      expect.objectContaining({ platform: 'instagram_watch', status: 'found', topics_found: 1 }),
    )
  })

  it('says no_accounts rather than nothing_found when the client watches nobody', async () => {
    // "We looked and they posted nothing" and "you have not asked us to watch anyone" are different
    // facts, and the second one has an action attached to it.
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: [] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(pack.scanSummaries).toContainEqual(
      expect.objectContaining({ platform: 'instagram_watch', status: 'no_accounts' }),
    )
    expect(readRecentPostsForAccount).not.toHaveBeenCalled()
  })

  it('does NOT say no_accounts when the accounts exist but are ticked clips-only', async () => {
    // `no_accounts` means "add some". Telling a client who added five accounts to add accounts
    // sends them to fix a list that is already right — ENG-557 created this split deliberately.
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({
        cleared_footage_accounts: [
          watchAccount('@clipsonly', { read_for_ideas: false, clips_allowed: true }),
        ],
      } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(pack.scanSummaries).toContainEqual(
      expect.objectContaining({ platform: 'instagram_watch', status: 'not_read_for_ideas' }),
    )
  })

  it('does NOT report OUR unreadable column as the client\'s setup gap', async () => {
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: { not: 'a list' } } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(pack.scanSummaries).toContainEqual(
      expect.objectContaining({ platform: 'instagram_watch', status: 'accounts_unreadable' }),
    )
    expect(readRecentPostsForAccount).not.toHaveBeenCalled()
  })

  it('de-duplicates one collab that comes back from two watched accounts', async () => {
    // Now that a post is credited to the account that OWNS it, a collab between two watched
    // accounts is the same post returned twice. `postUrl` is what makes them one lead — which is
    // what that hard parse requirement is FOR.
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'ok', posts: [post({ account: '@collab' })] } as never)
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({
        cleared_footage_accounts: [watchAccount('@one'), watchAccount('@two')],
      } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(pack.leads.filter((l) => l.platform === 'instagram_watch')).toHaveLength(1)
  })

  it('counts vendor calls it MADE, not summaries it filed', async () => {
    // `scanSummaries.length` was the count, and the watched step files a summary whether it made
    // five Apify runs or none — so every run's recorded `vendor_calls` was wrong either way.
    const none = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: [], scan_platforms: [] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })
    expect(none.scanSummaries.length).toBe(1)
    expect(none.vendorCalls).toBe(0)

    const two = await assembleMorningPack(stubClient(), {
      routine: routine({
        cleared_footage_accounts: [watchAccount('@one'), watchAccount('@two')],
        scan_platforms: [],
      } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })
    expect(two.vendorCalls).toBe(2)
  })

  it('says "is where this surfaced" when the row never named an owner', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'ok', posts: [
      post({ account: '@rival', ownerConfirmed: false }),
    ] } as never)
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: [watchAccount('@rival')] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    const lead = pack.leads.find((l) => l.platform === 'instagram_watch')!
    expect(lead.whyTrending).not.toContain('posted this')
    expect(lead.whyTrending).toContain('surfaced')
  })

  it('a watched lead does NOT make a broken-feeds morning look like a quiet one', async () => {
    // A pick must BE a candidate, so a pack of leads and no candidates is one the model cannot
    // answer. Counting leads here would have spent a completion and told the client their news was
    // quiet on the exact mornings our own ingestion was down.
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ cleared_footage_accounts: [watchAccount('@rival')] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'ok', posts: [post()] } as never)

    const thin = assessPackThinness({
      ...pack,
      candidates: [],
      leads: [
        { platform: 'instagram_watch', rank: 1, topic: 'x', whyTrending: 'y', traction: 'z' },
      ],
      feedHealth: { enabled: 3, failing: 3 },
    })
    expect(thin.thin).toBe(true)
    expect(thin.reason).toBe('feeds_unreadable')
  })
})

describe('the research receipt — ENG-556', () => {
  it('records the platform LABEL, because the card cannot import the spec', async () => {
    // `scan-trending.ts` reaches OpenRouter and `node:crypto`, so a client component title-cased
    // the platform key instead and produced "Tiktok" and "Linkedin" beside the correct labels.
    scanTrendingForWorkspace.mockResolvedValue(scanOk(2, { platform: 'reddit', platform_label: 'Reddit' }))
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    for (const summary of pack.scanSummaries) {
      expect(summary.platform_label).toBeTruthy()
    }
  })

  it('records a label even when the scan ERRORED and returned no result', async () => {
    scanTrendingForWorkspace.mockResolvedValue({ ok: false, reason: 'no_credits', message: 'out of credits' })
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ scan_platforms: ['x'] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(pack.scanSummaries[0]).toMatchObject({ platform: 'x', platform_label: 'X' })
  })

  it('does not send a client to a setting that has no screen', async () => {
    // `scan_platforms` is editable nowhere in the product; the chat is the only door. A receipt
    // whose purpose is honest explanation must not point at a control that does not exist.
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ scan_platforms: ['x'] } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    const reddit = pack.unsearchedPlatforms.find((entry) => entry.platform === 'reddit')!
    expect(reddit.reason).toMatch(/ask in the chat/)
    expect(reddit.reason).not.toMatch(/settings/)
  })

  it('measures the ceiling on the RAW read, not on the filtered candidate list', async () => {
    // `candidates` drops rows with no url or title. Deriving the cap there would let the card name
    // a count as "its ceiling" that sits several below the actual ceiling.
    listFeedArticlesForWorkspace.mockResolvedValue(
      Array.from({ length: MAX_CANDIDATES }, (_, i) => ({
        id: `a${i}`,
        source: 'gulfnews',
        // Every third row is unusable, so `candidates.length` lands well under the cap.
        source_url: i % 3 === 0 ? null : `https://gulfnews.com/${i}`,
        title: `story ${i}`,
        summary: '',
        published_at: '2026-09-07T02:00:00.000Z',
        tier: 'tier1',
      })),
    )
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: new Date('2026-09-07T04:30:00.000Z'),
    })

    expect(pack.candidates.length).toBeLessThan(MAX_CANDIDATES)
    expect(pack.candidatesCapped).toBe(true)
  })
})

/**
 * ENG-999 — the morning never plans a story whose article we cannot open.
 *
 * andre-trungphan, 2026-10-01: the plan's only source was an FT article, the scheduled run was told
 * to research exactly that URL, the FT refused the reader and the piece died. The FT story is left
 * out of the pick list; the same story from a paper we can read is the candidate that gets made.
 */
describe('stories we cannot open never reach the model — ENG-999', () => {
  const FT_URL = 'https://www.ft.com/content/97200b07-755c-40ce-a50b-b51666bd4b7e'
  const ftArticle = {
    id: 'f1f1f1f1-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    source: 'ft-com-rss-home-international',
    source_url: FT_URL,
    title: 'US backs down from fuel export ban threat as G7 agrees to release 100mn barrels',
    summary: 'Washington steps back after allies agree a coordinated release of oil reserves',
    published_at: '2026-09-07T02:00:00.000Z',
    tier: 'tier1',
  }
  const guardianArticle = {
    id: 'a2a2a2a2-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    source: 'theguardian-com-business-rss',
    source_url: 'https://www.theguardian.com/business/2026/sep/07/g7-oil-reserves-release',
    title: 'G7 agrees to release 100mn barrels as US drops fuel export ban threat',
    summary: 'Coordinated release of oil reserves follows US climbdown on fuel export ban',
    published_at: '2026-09-07T01:30:00.000Z',
    tier: 'tier1',
  }
  const run = () =>
    assembleMorningPack(stubClient(), {
      routine: routine(),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: NOW,
    })

  beforeEach(() => {
    listWorkspaceFeeds.mockResolvedValue([
      { name: 'Financial Times', source_slug: 'ft-com-rss-home-international', tier: 'tier1', enabled: true, last_fetch_status: 'ok: 11 items' },
      { name: 'The Guardian', source_slug: 'theguardian-com-business-rss', tier: 'tier1', enabled: true, last_fetch_status: 'ok: 30 items' },
    ])
  })

  it('leaves the FT story out and keeps the readable paper\'s report of the same story, unchanged', async () => {
    listFeedArticlesForWorkspace.mockResolvedValue([ftArticle, guardianArticle])
    const pack = await run()

    expect(pack.candidates.map((c) => c.url)).toEqual([guardianArticle.source_url])
    // Exactly the candidate it would have been with no FT feed at all: id, url, publisher.
    expect(pack.candidates[0]).toMatchObject({ id: 'c2', publisher: 'The Guardian', feedArticleId: guardianArticle.id })
    expect(sourcesForCandidate(pack.candidates[0])[0].url).toBe(guardianArticle.source_url)
    expect(pack.unreadableLeftOut).toBe(1)
  })

  it('still counts the FT feed as read, and says how many of its stories could not be opened', async () => {
    listFeedArticlesForWorkspace.mockResolvedValue([ftArticle, guardianArticle])
    const pack = await run()

    expect(pack.feedsRead).toEqual([
      { name: 'Financial Times', slug: 'ft-com-rss-home-international', articles: 1, status: 'ok: 11 items', unreadableArticles: 1 },
      { name: 'The Guardian', slug: 'theguardian-com-business-rss', articles: 1, status: 'ok: 30 items' },
    ])
  })

  it('a morning of only FT stories is thin, and says why — not that the news was quiet', async () => {
    listFeedArticlesForWorkspace.mockResolvedValue([ftArticle])
    const pack = await run()

    expect(pack.candidates).toEqual([])
    const verdict = assessPackThinness(pack)
    expect(verdict.thin).toBe(true)
    expect(verdict.sentence).toMatch(/^1 story came in, but it was from a publication whose articles we cannot open/)
    expect(verdict.sentence).not.toMatch(/quiet day/)
  })

  it('a watched story\'s credit lands on the readable copy, not on the FT copy that is left out', async () => {
    // Review finding: filtered AFTER the matchers, the first match (the FT copy) took the agreement
    // and was then thrown away, so the Guardian copy shipped with no credit.
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status: 'ok',
      posts: [{
        account: '@oilwatch',
        ownerConfirmed: true,
        caption: 'G7 agrees to release 100mn barrels of oil reserves as US drops fuel export ban threat',
        postUrl: 'https://instagram.com/p/g7oil',
        postedAt: '2026-09-07T00:30:00.000Z',
        postType: 'Sidecar',
        engagement: 900,
        likes: 800,
        comments: 100,
        views: null,
      }],
    } as never)
    listFeedArticlesForWorkspace.mockResolvedValue([ftArticle, guardianArticle])
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({
        cleared_footage_accounts: [{ platform: 'instagram', handle: '@oilwatch', read_for_ideas: true, clips_allowed: false }],
      } as never),
      planDate: '2026-09-07',
      planId: 'p1',
      attempt: 1,
      now: NOW,
    })

    expect(pack.candidates.map((c) => c.url)).toEqual([guardianArticle.source_url])
    expect((pack.candidates[0] as OriginatedCandidate).agreement?.accounts).toEqual(['@oilwatch'])
    expect(pack.unreportedSocial ?? []).toEqual([])
  })

  it('a morning with nothing left out reads exactly as before', async () => {
    listFeedArticlesForWorkspace.mockResolvedValue([guardianArticle])
    const pack = await run()

    expect(pack.unreadableLeftOut).toBe(0)
    expect(pack.feedsRead.every((feed) => !('unreadableArticles' in feed))).toBe(true)
  })
})

describe('expandOffLimits', () => {
  it('expands every enabled class into the playbook\'s own G4 wording', () => {
    const lines = expandOffLimits({
      war_conflict: true,
      politics_elections: false,
      religion_beyond_practical: false,
      private_individuals_crime: true,
    })

    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/No war or conflict coverage/)
    expect(lines[1]).toMatch(/No named private individuals/)
  })

  it('an EMPTY object means all four are off limits, never none', () => {
    expect(expandOffLimits({})).toHaveLength(OFF_LIMITS_KEYS.length)
  })

  it('an unreadable value falls back to all four rather than to silence', () => {
    expect(expandOffLimits('not an object')).toHaveLength(OFF_LIMITS_KEYS.length)
    expect(expandOffLimits(null)).toHaveLength(OFF_LIMITS_KEYS.length)
  })
})

describe('assessPackThinness — three different screens, not one', () => {
  const base = {
    routineId: 'r',
    workspaceId: 'w',
    audience: { region: 'UAE' as const, label: 'UAE residents', source: 'lens' as const },
    candidates: [],
    leads: [],
    footage: [],
    recentOutput: [],
    recentPicks: [],
    calendar: { planDate: '2026-09-07', weekday: 'Monday', isWeekend: false, holidayNote: null },
    guardrails: { beat: null, bannedBeats: [], redLines: [], thingsWeNeverDo: [], offLimits: [], regulated: false },
    scanSummaries: [],
    feedsRead: [],
    unsearchedPlatforms: [],
    candidatesCapped: false,
    maxPieces: 3,
    videoAllowed: true,
    preferClipReel: false,
    creditsCharged: 0,
    vendorCalls: 0,
  }

  it('is not thin when there are candidates', () => {
    expect(
      assessPackThinness({ ...base, candidates: [{} as never], feedHealth: { enabled: 2, failing: 0 } }),
    ).toMatchObject({ thin: false })
  })

  it('IS thin when there are leads but no candidates — the model cannot answer that', () => {
    // Reversed by ENG-558. A pick must BE a candidate — `morning-validate.ts` accepts no other id —
    // so a pack of leads and no candidates is one the model has nothing to pick from. Counting
    // leads was survivable while only the trending scan produced them; watched accounts post most
    // mornings, so it would have turned nearly every broken-feeds day into a paid completion and
    // told the client their news was quiet while our own ingestion was down.
    expect(
      assessPackThinness({ ...base, leads: [{} as never], feedHealth: { enabled: 2, failing: 2 } }),
    ).toMatchObject({ thin: true, reason: 'feeds_unreadable' })
  })

  it('says NO FEEDS when the workspace has not set any up', () => {
    const verdict = assessPackThinness({ ...base, feedHealth: { enabled: 0, failing: 0 } })
    expect(verdict.reason).toBe('no_feeds')
    expect(verdict.sentence).toMatch(/No news sources are switched on/)
  })

  it('says OUR PROBLEM when every enabled feed last failed', () => {
    const verdict = assessPackThinness({ ...base, feedHealth: { enabled: 3, failing: 3 } })
    expect(verdict.reason).toBe('feeds_unreadable')
    // Reporting our outage as an editorial judgement is the failure this branch exists to prevent.
    expect(verdict.sentence).toMatch(/a problem on our side, not a quiet news day/)
  })

  it('says NOTHING MET THE BAR when the feeds were fine and empty', () => {
    const verdict = assessPackThinness({ ...base, feedHealth: { enabled: 3, failing: 1 } })
    expect(verdict.reason).toBe('nothing_worth_posting')
    expect(verdict.sentence).toMatch(/A quiet day is a real outcome/)
    // Byte-for-byte the sentence every quiet day has carried since launch, when nothing is waiting.
    expect(verdict.sentence).toBe(
      'Your sources were read and nothing published in the last 48 hours cleared the bar for a '
        + 'post today. A quiet day is a real outcome — nothing was padded to fill the slots.',
    )
  })

  /**
   * ENG-611 — the fourth state. Found on THR 2026-09-11: three trades added at step 2 sat at
   * `last_fetch_status: null` (never opened), which is not "failing", so the verdict fell through
   * to "your sources were read and nothing cleared the bar" — about feeds nobody had opened.
   */
  const feed = (name: string, status: string | null) => ({ name, slug: name.toLowerCase(), articles: 0, status })

  it('⚠ says NOT YET READ when every enabled feed has never been opened — and never claims a read', () => {
    const verdict = assessPackThinness({
      ...base,
      feedHealth: { enabled: 3, failing: 0 },
      feedsRead: [feed('Variety', null), feed('Deadline', null), feed('THR', null)],
    })
    expect(verdict.reason).toBe('feeds_not_yet_read')
    expect(verdict.sentence).toBe(
      'Your 3 news sources were added too recently to have been read yet. The next read is within '
        + "30 minutes; tomorrow's card will have stories in it.",
    )
    expect(verdict.sentence).not.toMatch(/were read and/)
  })

  it('a single feed reads in the singular', () => {
    const verdict = assessPackThinness({
      ...base,
      feedHealth: { enabled: 1, failing: 0 },
      feedsRead: [feed('Variety', null)],
    })
    expect(verdict.sentence).toMatch(/^Your 1 news source was added too recently/)
  })

  it('never-fetched does NOT count as failing: waiting plus an outage is still a wait, said honestly', () => {
    // Two just added, one broken. Nothing has been read OK, so it is not "nothing met the bar";
    // and it is not "none could be read" either — two of them have simply not been opened.
    const verdict = assessPackThinness({
      ...base,
      feedHealth: { enabled: 3, failing: 1 },
      feedsRead: [feed('Variety', null), feed('Deadline', null), feed('THR', 'failed: 403')],
    })
    expect(verdict.reason).toBe('feeds_not_yet_read')
    expect(verdict.sentence).toBe(
      '2 of your 3 news sources were added too recently to have been read yet, and the other 1 '
        + 'could not be read. The next read is within 30 minutes.',
    )
  })

  it('a feed read and EMPTY ("ok: 0 items") is not waiting — that is a quiet day', () => {
    const verdict = assessPackThinness({
      ...base,
      feedHealth: { enabled: 2, failing: 0 },
      feedsRead: [feed('Variety', 'ok: 0 items'), feed('Deadline', 'ok: 0 items')],
    })
    expect(verdict.reason).toBe('nothing_worth_posting')
    expect(verdict.sentence).toMatch(/^Your sources were read/)
  })

  it('a quiet day with one feed still waiting counts the read ones and names the waiting one', () => {
    const verdict = assessPackThinness({
      ...base,
      feedHealth: { enabled: 4, failing: 0 },
      feedsRead: [
        feed('Finextra', 'ok: 20 items'),
        feed('BBC Business', 'ok: 12 items'),
        feed('WSJ Markets', 'ok: 20 items'),
        feed('The Guardian — Premier League', null),
      ],
    })
    expect(verdict.reason).toBe('nothing_worth_posting')
    expect(verdict.sentence).toBe(
      '3 of your 4 news sources were read and nothing published in the last 48 hours cleared the '
        + 'bar for a post today. The Guardian — Premier League was added too recently to have been '
        + 'read yet — the next read is within 30 minutes. A quiet day is a real outcome — nothing '
        + 'was padded to fill the slots.',
    )
  })

  it('the three original states are untouched by the fourth', () => {
    expect(assessPackThinness({ ...base, feedHealth: { enabled: 0, failing: 0 } }).reason).toBe('no_feeds')
    expect(
      assessPackThinness({ ...base, feedHealth: { enabled: 2, failing: 2 }, feedsRead: [feed('A', 'failed'), feed('B', 'failed')] }).reason,
    ).toBe('feeds_unreadable')
    expect(assessPackThinness({ ...base, feedHealth: { enabled: 2, failing: 0 }, feedsRead: [feed('A', 'ok: 3 items'), feed('B', 'ok: 1 items')] }).reason).toBe('nothing_worth_posting')
  })
})

/**
 * ENG-561 — reading a preference that was only ever written.
 *
 * `prefer_clip_reel` is a client-set jsonb field, so it arrives with every shape a jsonb column can
 * take: absent, null, a partial object, or something a migration left behind. The interesting case
 * is the LAST one, and its direction is not symmetrical — see {@link prefersClipReel}.
 */
describe('prefersClipReel', () => {
  it('reads the client’s answer when the column says one', async () => {
    const { prefersClipReel } = await import('../morning-pack')
    expect(prefersClipReel(routine({ format_preferences: { prefer_clip_reel: true } }))).toBe(true)
    expect(prefersClipReel(routine({ format_preferences: { prefer_clip_reel: false } }))).toBe(false)
  })

  it('takes the schema default when the column has never been written', async () => {
    const { prefersClipReel } = await import('../morning-pack')
    expect(prefersClipReel(routine({ format_preferences: {} }))).toBe(true)
    expect(prefersClipReel(routine({ format_preferences: null }))).toBe(true)
  })

  it('keeps an explicit false when a SIBLING field is corrupt', async () => {
    // ⚠ The regression this reader was rewritten for. Parsing the whole object meant one bad
    // sibling threw away a readable `prefer_clip_reel: false` and flipped it to the default TRUE —
    // and `routine-store.ts` merges `{...stored, ...incoming}` on save, so a junk key set once
    // persists forever. The client had explicitly turned reels OFF; they would have been published
    // one, with the clip cleared and the validator passing it.
    const { prefersClipReel } = await import('../morning-pack')
    const corruptSibling = routine({
      format_preferences: { prefer_clip_reel: false, max_carousel_slides: 'five' } as never,
    })
    expect(prefersClipReel(corruptSibling)).toBe(false)
  })

  it('falls back to the DEFAULT, not to false, when the column is unreadable', async () => {
    const { prefersClipReel } = await import('../morning-pack')
    // Guessing "no reels" would silently restore the bug this field exists to end: a preference
    // that is set, displayed and ignored. Guessing "yes" at worst proposes a reel the validator
    // downgrades for want of a licensed clip — a recorded outcome the client can read on the card.
    const unreadable = routine({ format_preferences: 'not an object' as never })
    expect(prefersClipReel(unreadable)).toBe(true)
  })
})

describe('a candidate names the publication, not the feed slug (ENG-613)', () => {
  /**
   * Found on production 2026-09-11, on every workspace. A candidate's `publisher` was
   * `feed_articles.source` — the SLUG — so every SOURCES chip read `gulfnews-com-stories-rss`, and
   * The National's read `thenationalnews-com-arc-outboundfeeds-rss-category-aca8169e`.
   *
   * The 09-11 fix resolved the name for ONE renderer (the head-start credit) and left the chip, the
   * prompt block and the reel's source name reading the slug. The name is now resolved where the
   * candidate is built, so these assert the CANDIDATE — the one place every reader draws from.
   *
   * Asserted through the real pack because the mapping only exists there: `resolveLeads` and the
   * validator see a candidate and know nothing about feeds, which is why the bug survived their
   * own unit tests.
   */
  const feedRow = (over: Record<string, unknown>) => ({
    tier: 'tier1',
    enabled: true,
    last_fetch_status: 'ok: 8 items',
    ...over,
  })
  const articleRow = (over: Record<string, unknown>) => ({
    id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    source: 'gulfnews-com-stories-rss',
    source_url: 'https://gulfnews.com/one',
    title: 'Jenny Slate joins Dylan O’Brien in Hulu comedy pilot Lex',
    summary: 'The pilot has cast Jenny Slate as the female lead opposite Dylan O’Brien, the studio confirmed.',
    published_at: '2026-09-07T02:00:00.000Z',
    credibility: 0.9,
    tier: 'tier1',
    ...over,
  })
  const packOf = (client: unknown) =>
    assembleMorningPack(client as never, {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
    })

  it('⚠ the candidate carries the feed NAME the client typed at setup', async () => {
    listWorkspaceFeeds.mockResolvedValue([
      feedRow({ source_slug: 'gulfnews-com-stories-rss', name: 'Gulf News' }),
      feedRow({
        source_slug: 'thenationalnews-com-arc-outboundfeeds-rss-category-aca8169e',
        name: 'The National — UAE',
      }),
    ])
    listFeedArticlesForWorkspace.mockResolvedValue([
      articleRow({}),
      articleRow({
        id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        source: 'thenationalnews-com-arc-outboundfeeds-rss-category-aca8169e',
        source_url: 'https://thenationalnews.com/two',
        title: 'Petrol prices to rise across the UAE in October',
      }),
    ])

    const pack = await packOf(stubClient())

    expect(pack.candidates.map((candidate) => candidate.publisher)).toEqual([
      'Gulf News',
      'The National — UAE',
    ])
    // And the validator's `sources[].publisher` — what the chip renders — inherits it.
    expect(sourcesForCandidate(pack.candidates[0])[0].publisher).toBe('Gulf News')
  })

  it('names a feed the client has since DISABLED — its articles are still in the window', async () => {
    listWorkspaceFeeds.mockResolvedValue([
      feedRow({ source_slug: 'gulfnews-com-stories-rss', name: 'Gulf News', enabled: false }),
    ])
    listFeedArticlesForWorkspace.mockResolvedValue([articleRow({})])

    const pack = await packOf(stubClient())
    expect(pack.candidates[0].publisher).toBe('Gulf News')
  })

  it('falls back to the slug, never to "unknown", when no feed row matches', async () => {
    // An ugly name beats an unattributed source: the chip can still be traced to a feed.
    listWorkspaceFeeds.mockResolvedValue([])
    listFeedArticlesForWorkspace.mockResolvedValue([articleRow({ source: 'orphan-feed-rss' })])

    const pack = await packOf(stubClient())
    expect(pack.candidates[0].publisher).toBe('orphan-feed-rss')
  })

  it('⚠ the head-start credit still names the publication (the 09-11 fix, without its special case)', async () => {
    listWorkspaceFeeds.mockResolvedValue([
      feedRow({ source_slug: 'gulfnews-com-stories-rss', name: 'Gulf News' }),
    ])
    listFeedArticlesForWorkspace.mockResolvedValue([articleRow({})])
    const { headStartLine } = await import('@/components/workspace/today/today-copy')

    const pack = await packOf(
      stubClient({
        watched_story_leads: [
          {
            id: 'lead-1',
            title: 'Jenny Slate has been tapped as the female lead opposite Dylan O’Brien in the Hulu comedy pilot ‘Lex’',
            post_url: 'https://www.instagram.com/p/DAbc123/',
            accounts: ['@deadline'],
            first_posted_at: '2026-09-05T02:00:00.000Z',
            first_seen_at: '2026-09-05T04:30:00.000Z',
          },
        ],
      }),
    )

    const credited = pack.candidates.find((candidate) => candidate.headStart)
    expect(credited?.headStart?.publisher).toBe('Gulf News')
    expect(headStartLine(credited!.headStart!)).toBe('@deadline had this 2 days before Gulf News.')
  })
})

describe('an unreadable account records WHY, for whoever has to diagnose it (ENG-607)', () => {
  it('⚠ the reason survives the schema, which strips what it does not declare', () => {
    /**
     * Two real causes sat in Vercel runtime logs for days because the plan recorded only WHICH
     * account failed:
     *
     *   [instagram-account-posts] run did not succeed { handle: 'variety', status: 'TIMED-OUT' }
     *   [tiktok-account-posts] listing failed { error: 'This Actor requires full access…' }
     *
     * `planScanSummarySchema` is a plain `z.object`, which STRIPS unknown keys rather than failing
     * on them — so a field added to the producer and not to the schema is written to nothing and
     * reported by nothing, silently. This asserts the declaration, not just the producer.
     */
    const parsed = planScanSummarySchema.parse({
      platform: 'instagram_watch',
      platform_label: 'Watched accounts',
      status: 'found',
      topics_found: 3,
      note: 'read 2 of 3 watched account(s); 1 could not be read (@variety)',
      unreadable: [
        { handle: '@variety', platform: 'instagram', status: 'unavailable', detail: 'the read did not complete (TIMED-OUT)' },
      ],
    })

    expect(parsed.unreadable).toHaveLength(1)
    expect(parsed.unreadable?.[0].detail).toContain('TIMED-OUT')
  })

  it('accepts a missing detail — an indeterminate run may have none', () => {
    const parsed = planScanSummarySchema.parse({
      platform: 'instagram_watch',
      status: 'found',
      unreadable: [{ handle: '@a', platform: 'tiktok', status: 'indeterminate', detail: null }],
    })
    expect(parsed.unreadable?.[0].detail).toBeNull()
  })

  it('stays absent when every account read', () => {
    const parsed = planScanSummarySchema.parse({ platform: 'instagram_watch', status: 'found' })
    expect(parsed.unreadable).toBeUndefined()
  })
})

describe('assembleMorningPack — the brand audience (ENG-642)', () => {
  it('reads the lens once, with the never-approved alert OFF, and carries the inference on the pack', async () => {
    const pack = await assembleMorningPack(stubClient(), { routine: routine(), planDate: '2026-09-14', now: NOW, planId: 'plan-1', attempt: 1 })
    expect(pack.audience).toEqual({ region: 'UAE', label: 'South Asian and multi-national expats in UAE', source: 'lens' })
    expect(loadBrandIdentity).toHaveBeenCalledTimes(1)
    expect(loadBrandIdentity.mock.calls[0][2]).toMatchObject({ withImageBranding: false, suppressGuidelineApprovalAlert: true })
  })

  it('the saved answer on the routine wins over the inference', async () => {
    const pack = await assembleMorningPack(stubClient(), {
      routine: routine({ audience_region: 'UK', audience_label: 'UK and global fintech professionals' } as Partial<EditorialRoutineRow>),
      planDate: '2026-09-14', now: NOW, planId: 'plan-1', attempt: 1,
    })
    expect(pack.audience).toEqual({ region: 'UK', label: 'UK and global fintech professionals', source: 'routine' })
  })

  it('⚠ a failed brand read falls back to the time zone and never throws — Asia/Dubai stays the UAE rulebook', async () => {
    loadBrandIdentity.mockRejectedValue(new Error('brand store down'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const pack = await assembleMorningPack(stubClient(), { routine: routine({ timezone: 'Asia/Dubai' }), planDate: '2026-09-14', now: NOW, planId: 'plan-1', attempt: 1 })
    expect(pack.audience).toEqual({ region: 'UAE', label: 'Readers in the UAE', source: 'timezone' })
    expect(errors).toHaveBeenCalledWith('[morning-pack] brand audience read failed; falling back to the time zone', expect.objectContaining({ workspaceId: 'ws-1' }))
    errors.mockRestore()
  })
})

describe('a watch-list story the pack already carries, matched by meaning (ENG-643 step 1)', () => {
  const NOW = new Date('2026-09-14T16:40:00.000Z')
  const derbyPost = (caption: string, postedAt: string) => ({
    account: '@premierleague',
    ownerConfirmed: true,
    caption,
    postUrl: `https://instagram.com/p/${caption.slice(0, 5)}`,
    postedAt,
    postType: 'Video',
    engagement: 390_000,
    likes: 380_000,
    comments: 10_000,
    views: 2_000_000,
  })
  const guardian = {
    id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    source: 'theguardian-com-football-premierleague-rss',
    source_url: 'https://www.theguardian.com/football/live/derby',
    title: 'Manchester United 0-1 Manchester City: Premier League – as it happened',
    summary: 'Haaland wins it.',
    published_at: '2026-09-14T16:30:00.000Z',
    credibility: 0.9,
    tier: 'tier1',
  }
  const watching = () => routine({ cleared_footage_accounts: [{ platform: 'instagram', handle: '@premierleague', read_for_ideas: true, clips_allowed: false }] } as never)

  beforeEach(() => {
    listWorkspaceFeeds.mockResolvedValue([{ source_slug: guardian.source, name: 'The Guardian (Premier League)', tier: 'tier1', enabled: true, last_fetch_status: 'ok: 20 items' }])
    listFeedArticlesForWorkspace.mockResolvedValue([guardian])
    vi.mocked(readRecentPostsForAccount).mockReset()
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status: 'ok',
      posts: [derbyPost('The moment that won the derby 🤩🩵', '2026-09-14T14:10:00.000Z')],
    } as never)
  })

  it('⚠ the derby resolves as reported: the candidate carries the evidence line and the head start, and the story leaves the watch list', async () => {
    matchStoriesToPack.mockResolvedValue({ matched: new Map([[0, 'c1']]), failedOpen: false })
    const pack = await assembleMorningPack(stubClient(), { routine: watching(), planDate: '2026-09-14', planId: 'p1', attempt: 1, now: NOW })

    expect(pack.unreportedSocial).toEqual([])
    expect(pack.storiesMatchedByMeaning).toBe(1)
    const match = pack.candidates.find((c) => c.id === 'c1') as OriginatedCandidate
    expect(match.agreement).toMatchObject({ accounts: ['@premierleague'], firstBy: '@premierleague', topEngagement: 390_000 })
    // Posted 14:10, the article at 16:30: two whole hours before The Guardian.
    expect(match.headStart).toEqual({ accounts: ['@premierleague'], firstBy: '@premierleague', hours: 2, publisher: 'The Guardian (Premier League)' })
    // The judge saw the story the word match left, and the pack.
    expect(matchStoriesToPack.mock.calls[0][0]).toHaveLength(1)
    expect(matchStoriesToPack.mock.calls[0][1]).toHaveLength(1)
    expect(pack.scanSummaries.find((s) => s.platform === 'instagram_watch')?.note).toMatch(/1 story\(ies\) matched a story the press had/)
  })

  it('a match only counts for a story the beat judge KEPT', async () => {
    filterStoriesToBeat.mockResolvedValue({ kept: [], droppedCount: 1, failedOpen: false })
    matchStoriesToPack.mockResolvedValue({ matched: new Map([[0, 'c1']]), failedOpen: false })
    const pack = await assembleMorningPack(stubClient(), { routine: watching(), planDate: '2026-09-14', planId: 'p1', attempt: 1, now: NOW })
    expect(pack.storiesMatchedByMeaning).toBe(0)
    expect(pack.candidates[0]).not.toHaveProperty('agreement')
    expect(pack.candidates[0]).not.toHaveProperty('headStart')
  })

  it('the article predating the post earns no head start — the line, not a zero', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status: 'ok',
      posts: [derbyPost('The moment that won the derby 🤩🩵', '2026-09-14T16:35:00.000Z')],
    } as never)
    matchStoriesToPack.mockResolvedValue({ matched: new Map([[0, 'c1']]), failedOpen: false })
    const pack = await assembleMorningPack(stubClient(), { routine: watching(), planDate: '2026-09-14', planId: 'p1', attempt: 1, now: NOW })
    const match = pack.candidates.find((c) => c.id === 'c1') as OriginatedCandidate
    expect(match.agreement).toBeDefined()
    expect(match).not.toHaveProperty('headStart')
    expect(pack.unreportedSocial).toEqual([])
  })

  it('the judge failing open changes nothing: the story stays on the watch list, the pack has no credit', async () => {
    matchStoriesToPack.mockResolvedValue({ matched: new Map(), failedOpen: true })
    const pack = await assembleMorningPack(stubClient(), { routine: watching(), planDate: '2026-09-14', planId: 'p1', attempt: 1, now: NOW })
    expect(pack.unreportedSocial).toHaveLength(1)
    expect(pack.storiesMatchedByMeaning).toBe(0)
    expect(pack.candidates[0]).not.toHaveProperty('agreement')
  })
})

describe('a watch-list story the web proves (ENG-643 step 2)', () => {
  const NOW = new Date('2026-09-14T14:20:00.000Z')
  const bloombergPost = {
    account: '@bloombergbusiness',
    ownerConfirmed: true,
    caption: "Some of the world's top hedge funds are opening offices in Greece — new tax breaks are drawing them in",
    postUrl: 'https://instagram.com/p/greece',
    postedAt: '2026-09-14T09:00:00.000Z',
    postType: 'Sidecar',
    engagement: 12_400,
    likes: 12_000,
    comments: 400,
    views: null,
  }
  const article = {
    title: 'Hedge Funds Open Greece Offices as Tax Breaks Draw Top Firms',
    url: 'https://www.bloomberg.com/news/articles/2026-09-14/hedge-funds-open-greece-offices',
    summary: "Some of the world's top hedge funds are opening offices in Greece, drawn by new tax breaks for high earners.",
    source_name: 'bloomberg.com',
    published_date: '2026-09-14T12:30:00.000Z',
    key_facts: [],
  }
  const feedRow = {
    source_slug: 'bloomberg-com-feeds-markets-news-rss',
    name: 'Bloomberg (Markets)',
    feed_url: 'https://www.bloomberg.com/feeds/markets/news.rss',
    homepage_url: 'https://www.bloomberg.com',
    tier: 'tier1',
    enabled: true,
    last_fetch_status: 'ok: 20 items',
  }
  const watching = () => routine({ cleared_footage_accounts: [{ platform: 'instagram', handle: '@bloombergbusiness', read_for_ideas: true, clips_allowed: false }] } as never)
  const input = (search: unknown) => ({ routine: watching(), planDate: '2026-09-14', planId: 'p1', attempt: 1, now: NOW, deps: { search } as never })

  beforeEach(() => {
    listWorkspaceFeeds.mockResolvedValue([feedRow])
    listFeedArticlesForWorkspace.mockResolvedValue([])
    vi.mocked(readRecentPostsForAccount).mockReset()
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'ok', posts: [bloombergPost] } as never)
  })

  // ENG-1025 — a second, separate reputable outlet: the catalogue's Reuters beside the client's Bloomberg.
  const reuters = { ...article, url: 'https://www.reuters.com/markets/hedge-funds-greece-2026-09-14/', source_name: 'reuters.com', published_date: '2026-09-14T13:00:00.000Z' }

  it('⚠ ENG-1025 — two reputable outlets make a watch-list candidate at the FRONT, carrying both, with the head start', async () => {
    const search = vi.fn<(query: string) => Promise<{ sources: typeof article[]; status: 'ok' }>>(async () => ({ sources: [article, reuters], status: 'ok' as const }))
    const pack = await assembleMorningPack(stubClient(), input(search))

    expect(pack.candidates[0]).toMatchObject({
      id: 'c1',
      publisher: 'Bloomberg (Markets)',
      tier: 'two_reputable_outlets',
      origin: 'watch_list',
      feedArticleId: null,
      headStart: { firstBy: '@bloombergbusiness', hours: 3, publisher: 'Bloomberg (Markets)' },
    })
    expect(pack.candidates[0].sources?.map((source) => source.publisher)).toEqual(['Bloomberg (Markets)', 'Reuters'])
    expect(pack.sourceMode).toBe('social_first')
    expect(pack.unreportedSocial).toEqual([])
    expect(pack.corroboratedCount).toBe(1)
    // The search is a vendor call the run made, counted with the scans and the account reads.
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({ status: 'nothing_in_window', posts: [] } as never)
    const without = await assembleMorningPack(stubClient(), input(search))
    expect(pack.vendorCalls).toBe(without.vendorCalls + 1)
    expect(pack.scanSummaries.find((s) => s.platform === 'web')).toMatchObject({
      platform_label: 'Two-source check',
      status: 'ok',
      note: 'searched 1 watch-list story; 1 reported by a major outlet, two reputable ones, one for a popular post, or two independent websites',
    })
    // The search was asked about the story as news AND, at once, on the open web (ENG-1070).
    expect(search).toHaveBeenCalledTimes(2)
    expect((search.mock.calls as unknown as unknown[][]).map((call) => call[1]).sort()).toEqual(['general', 'news'])
    expect(search.mock.calls[0][0]).toMatch(/^Some of the world's top hedge funds/)
  })

  it('⚠ ENG-1025 (5 Oct) — ONE major outlet (Reuters, in the catalogue) is enough on its own', async () => {
    const pack = await assembleMorningPack(stubClient(), input(vi.fn(async () => ({ sources: [reuters], status: 'ok' as const }))))
    expect(pack.candidates[0]).toMatchObject({ origin: 'watch_list', publisher: 'Reuters' })
    expect(pack.candidates[0].sources?.map((source) => source.publisher)).toEqual(['Reuters'])
    expect(pack.unreportedSocial).toEqual([])
    expect(pack.sourceMode).toBe('social_first')
  })

  it('an outlet nobody has verified is said ON the story, which stays in the watch list', async () => {
    const blog = { ...article, url: 'https://www.hedgefundwire.example/greece-offices', source_name: 'hedgefundwire.example' }
    const pack = await assembleMorningPack(stubClient(), input(vi.fn(async () => ({ sources: [blog], status: 'ok' as const }))))
    expect(pack.candidates).toEqual([])
    expect(pack.unreportedSocial).toHaveLength(1)
    expect(pack.unreportedSocial?.[0].reportedBy).toMatchObject({ url: blog.url, publisher: 'hedgefundwire.example' })
    expect(pack.corroboratedCount).toBe(0)
  })

  it('a failed search is a failure on the receipt, never "nothing found", and the story stays', async () => {
    const pack = await assembleMorningPack(stubClient(), input(vi.fn(async () => ({ sources: null, status: 'unavailable' as const }))))
    expect(pack.unreportedSocial).toHaveLength(1)
    expect(pack.scanSummaries.find((s) => s.platform === 'web')).toMatchObject({ status: 'error: the search was unavailable' })
    expect(pack.scanSummaries.find((s) => s.platform === 'web')?.note).toBe('1 watch-list story could not be searched')
  })

  it('⚠ still runs at 114 s — A47 News\'s real pack on 2026-09-15 — because one model attempt still fits after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    matchStoriesToPack.mockImplementation(async () => {
      vi.setSystemTime(new Date(NOW.getTime() + 114_000))
      return { matched: new Map(), failedOpen: false }
    })
    const search = vi.fn(async () => ({ sources: [article, reuters], status: 'ok' as const }))
    try {
      const pack = await assembleMorningPack(stubClient(), input(search))
      // One story, searched as news and on the open web at once (ENG-1070).
      expect(search).toHaveBeenCalledTimes(2)
      expect(pack.corroboratedCount).toBe(1)
      // The rule, in numbers (ENG-1025): 285 s − one 90 s attempt − the two-source check (two 8 s
      // search rounds + a 15 s outlet judge + its one 8 s retry, 6 Oct) − the post-model gate (one 8 s
      // round + a 15 s judge) − a 10 s margin = 123 s. Still above A47 News's real 114 s pack.
      expect(CORROBORATION_SKIP_AFTER_MS).toBe(123_000)
      expect(CORROBORATION_SKIP_AFTER_MS).toBeGreaterThan(114_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('⚠ is skipped once a model attempt could no longer fit after it — no search, no line, nothing lost', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    // The meaning judge is the last step before the search; while it "runs", the clock jumps.
    matchStoriesToPack.mockImplementation(async () => {
      vi.setSystemTime(new Date(NOW.getTime() + CORROBORATION_SKIP_AFTER_MS + 1_000))
      return { matched: new Map(), failedOpen: false }
    })
    const search = vi.fn(async () => ({ sources: [article], status: 'ok' as const }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const pack = await assembleMorningPack(stubClient(), input(search))
      expect(search).not.toHaveBeenCalled()
      expect(pack.unreportedSocial).toHaveLength(1)
      expect(pack.scanSummaries.some((s) => s.platform === 'web')).toBe(false)
      expect(warn).toHaveBeenCalledWith('[morning-pack] two-source check skipped — pack allowance nearly spent', expect.objectContaining({ workspaceId: 'ws-1' }))
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })
})

describe('ENG-1353 — the beat news search after a thin streak', () => {
  const article = { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', source: 'mm', source_url: 'https://www.malaymail.com/news/one', title: 'Haze returns to the Klang Valley', summary: 'Air quality worsens', published_at: '2026-09-07T02:00:00.000Z', credibility: 0.9, tier: 'tier1' }
  const found = { url: 'https://www.theedgemalaysia.com/node/1', title: 'Big Caring Group fixes IPO price ahead of ACE Market listing', summary: 'Bursa Malaysia listing', source_name: 'theedgemalaysia.com', published_date: '2026-09-07T01:00:00.000Z', key_facts: [] }

  async function packWith(dailyPlans: unknown[], search: ReturnType<typeof vi.fn>) {
    listFeedArticlesForWorkspace.mockResolvedValue([article])
    loadWorkspaceBeat.mockResolvedValue('Malaysian IPOs on Bursa Malaysia')
    const { memoryOutletVerdictStore } = await import('../outlet-reputability')
    return assembleMorningPack(stubClient({ daily_plans: dailyPlans }), {
      routine: routine(),
      planDate: '2026-09-07',
      now: NOW,
      planId: 'plan-1',
      attempt: 1,
      io: {
        scans: false,
        footage: false,
        videos: false,
        search: search as never,
        secondSearch: null,
        outletStore: memoryOutletVerdictStore(),
        outletJudge: async (items) => new Map(items.map((item) => [item.host, { verdict: 'reputable' as const, reason: 'business daily' }])),
        workspaceTrust: new Map(),
      },
    })
  }

  it('a workspace with thin mornings gets the articles its feeds missed, ahead of the feeds', async () => {
    const search = vi.fn(async () => ({ status: 'ok', sources: [found] }))
    const pack = await packWith([{ thin_day: true }, { thin_day: true }, { thin_day: false }], search)

    expect(search).toHaveBeenCalledWith('Latest news: Malaysian IPOs on Bursa Malaysia', 'news', expect.anything())
    expect(pack.candidates.map((c) => c.url)).toEqual([found.url, article.source_url])
    expect(pack.candidates.map((c) => c.id)).toEqual(['c2', 'c1'])
    expect((pack.candidates[0] as OriginatedCandidate).origin).toBe('feed')
    const receipt = pack.scanSummaries.find((summary) => summary.platform_label === 'Beat news search')
    expect(receipt).toBeDefined()
    expect(planScanSummarySchema.safeParse(receipt).success).toBe(true)
  })

  it('a workspace whose mornings were fine searches nothing extra', async () => {
    const search = vi.fn(async () => ({ status: 'ok', sources: [found] }))
    const pack = await packWith([{ thin_day: true }, { thin_day: false }], search)

    expect(search).not.toHaveBeenCalled()
    expect(pack.candidates.map((c) => c.url)).toEqual([article.source_url])
    expect(pack.scanSummaries.some((summary) => summary.platform_label === 'Beat news search')).toBe(false)
  })
})
