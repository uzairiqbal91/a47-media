import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { EditorialRoutineRow } from '@/types/database'

const listWorkspaceFeeds = vi.fn()
const listFeedArticlesForWorkspace = vi.fn()
const scanTrendingForWorkspace = vi.fn()
const loadWorkspaceBeat = vi.fn()
const loadApprovedEditorialGuideline = vi.fn()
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

const { assessPackThinness, expandOffLimits } = await import('../morning-pack')
const { assembleMorningPack, loadFootageCandidates } = await import('../morning-pack-loader')
const { listRecentReelsForAccount } = await import('@/lib/clip-reel/fetch-instagram-clip')
const { MAX_FOOTAGE_ACCOUNTS } = await import('../morning-pack')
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

/** Only the two tables the pack reads directly; everything else is a mocked module. */
function stubClient(rows: { content_outputs?: unknown[]; daily_plan_items?: unknown[] } = {}) {
  const table = (name: 'content_outputs' | 'daily_plan_items') => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      gte: () => chain,
      order: () => chain,
      limit: async () => ({ data: rows[name] ?? [], error: null }),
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
  isRegulatedWorkspace.mockResolvedValue(false)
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
    expect(pack.creditsCharged).toBe(2)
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
    // The failed scan refunded, so it did not cost a credit.
    expect(pack.creditsCharged).toBe(1)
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
    creditsCharged: 0,
  }

  it('is not thin when there are candidates', () => {
    expect(
      assessPackThinness({ ...base, candidates: [{} as never], feedHealth: { enabled: 2, failing: 0 } }),
    ).toMatchObject({ thin: false })
  })

  it('is not thin when the scans found leads, even with no feed articles', () => {
    expect(
      assessPackThinness({ ...base, leads: [{} as never], feedHealth: { enabled: 2, failing: 0 } }),
    ).toMatchObject({ thin: false })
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
  })
})
