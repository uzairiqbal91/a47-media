import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { EditorialRoutineRow } from '@/types/database'

import type { MorningPack } from '../morning-pack'
import { morningWillRetry, runMorningPlan } from '../morning-run'
import { MORNING_MODEL, MORNING_SYSTEM_PROMPT, MORNING_USER_PROMPT_MAX_CHARS } from '../morning-prompt'
import { FakeSupabase, fakeClient } from './fake-supabase'
import { currentCostAttribution } from '@/lib/ai/cost-attribution-context'

// ENG-1032 — the reels table write is the one store call replaced here (the fake has no upsert).
// ENG-1171 — the morning only STARTS the video hunt; the hunt has its own tests (video-hunt.test.ts).
const huntMocks = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock('../video-hunt', async (orig) => ({
  ...(await orig<typeof import('../video-hunt')>()),
  startVideoHunt: huntMocks.start,
}))
// ENG-1144 — the morning's own charge, observed (the gate stays real: no billing account → A47 pays).
const usageMocks = vi.hoisted(() => ({ charge: vi.fn() }))
vi.mock('@/lib/usage/workspace-billing', async (orig) => {
  const actual = await orig<typeof import('@/lib/usage/workspace-billing')>()
  return {
    ...actual,
    chargeBackgroundWork: (...args: Parameters<typeof actual.chargeBackgroundWork>) => {
      usageMocks.charge(args[1])
      return actual.chargeBackgroundWork(...args)
    },
  }
})

/**
 * ENG-532 — the morning run, end to end, against a small real database.
 *
 * The two seams (`assemblePack`, `callModel`) are replaced; every store call underneath is the real
 * one, running against `fake-supabase.ts`. That is the point: what this file asserts is the STATE
 * MACHINE — which rows exist afterwards, in which status, with which notification — and a mocked
 * store would agree with a run that never wrote anything.
 */

const WS = 'ws-1'
const OWNER = '11111111-1111-4111-8111-111111111111'
/** 08:35 Monday in Dubai — inside the morning window, well before the 11:00 deadline. */
const NOW = new Date('2026-09-07T04:35:00.000Z')
/** 08:59:30 in Dubai — the window's last minute, so a failure now has no retry coming (ENG-1374). */
const LAST_MINUTE = new Date('2026-09-07T04:59:30.000Z')
const PLAN_DATE = '2026-09-07'

function routine(over: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: 'routine-1',
    client_workspace_id: WS,
    owner_user_id: OWNER,
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00', '17:00', '21:00'],
    max_pieces: 3,
    silence_cap: 3,
    deadline_silence_action: 'publish',
    publish_enabled: true,
    platforms: ['instagram'],
    scan_platforms: ['x'],
    format_preferences: {},
    off_limits: {},
    cleared_footage_accounts: [],
    weekend_max_pieces: 2,
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: OWNER,
    updated_by: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...over,
  } as EditorialRoutineRow
}

function pack(over: Partial<MorningPack> = {}): MorningPack {
  return {
    routineId: 'routine-1',
    workspaceId: WS,
    audience: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    candidates: [
      {
        id: 'c1',
        title: 'Fuel prices for September',
        summary: 'The new prices apply from Monday.',
        publisher: 'khaleejtimes',
        url: 'https://www.khaleejtimes.com/one',
        tier: 'tier1',
        publishedAt: '2026-09-07T02:00:00.000Z',
        feedArticleId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        // ENG-1025 — two separate reputable outlets, so the two-source gate has nothing to search.
        sources: [
          { url: 'https://www.khaleejtimes.com/one', title: 'Fuel prices for September', publisher: 'khaleejtimes', publishedAt: '2026-09-07T02:00:00.000Z' },
          { url: 'https://www.thenationalnews.com/one', title: 'September fuel prices announced', publisher: 'The National', publishedAt: '2026-09-07T03:00:00.000Z' },
        ],
      },
      {
        id: 'c2',
        title: 'New rules for school buses',
        summary: 'What changes for parents.',
        publisher: 'gulfnews',
        url: 'https://gulfnews.com/two',
        tier: 'tier1',
        publishedAt: '2026-09-07T01:00:00.000Z',
        feedArticleId: null,
        sources: [
          { url: 'https://gulfnews.com/two', title: 'New rules for school buses', publisher: 'gulfnews', publishedAt: '2026-09-07T01:00:00.000Z' },
          { url: 'https://www.khaleejtimes.com/buses', title: 'School bus rules change', publisher: 'khaleejtimes', publishedAt: '2026-09-07T01:30:00.000Z' },
        ],
      },
    ],
    leads: [],
    footage: [],
    recentOutput: [],
    recentPicks: [],
    calendar: { planDate: PLAN_DATE, weekday: 'Monday', isWeekend: false, holidayNote: null },
    guardrails: {
      beat: 'UAE business',
      bannedBeats: [],
      redLines: [],
      thingsWeNeverDo: [],
      offLimits: [],
      regulated: false,
    },
    scanSummaries: [{ platform: 'x', status: 'found', topics_found: 2 }],
    feedsRead: [],
    unsearchedPlatforms: [],
    candidatesCapped: false,
    maxPieces: 3,
    videoAllowed: true,
    preferClipReel: false,
    feedHealth: { enabled: 2, failing: 0 },
    creditsCharged: 1,
    vendorCalls: 1,
    ...over,
  }
}

const GOOD_RESPONSE = JSON.stringify({
  thin_day: false,
  picks: [
    {
      candidate_id: 'c1',
      headline: 'Fuel prices change on Monday',
      angle: 'What it costs a daily commuter',
      bucket: 'daily_brief',
      format: 'carousel',
      slide_count: 6,
      reason: 'Everyone who drives pays this on Monday morning.',
      scores: { p1: 3, p2: 1, p3: 2, p4: 2, p5: 1, p6: 3, p7: 0 },
      risk_flag: false,
    },
  ],
  backups: [
    {
      candidate_id: 'c2',
      headline: 'School bus rules change',
      bucket: 'daily_brief',
      format: 'carousel',
      reason: 'Parents ask about this every term.',
      scores: { p1: 2, p2: 1, p3: 2, p4: 2, p5: 2, p6: 2, p7: 0 },
      risk_flag: false,
    },
  ],
  rejected: [],
  parked: [],
})

let db: FakeSupabase

function seed(): FakeSupabase {
  return new FakeSupabase({
    client_workspaces: [{ id: WS, created_by: OWNER, archived_at: null }],
  })
}

function deps(over: { pack?: MorningPack; model?: (s: string, u: string) => Promise<string> } = {}) {
  return {
    assemblePack: async () => over.pack ?? pack(),
    callModel: over.model ?? (async () => GOOD_RESPONSE),
  }
}

beforeEach(() => {
  db = seed()
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('runMorningPlan — the happy path', () => {
  it('claims the day, writes the picks, and notifies the owner with the Today link', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps(),
    })

    expect(result.outcome).toBe('proposed')

    const plan = db.rows('daily_plans')[0]
    expect(plan.status).toBe('proposed')
    expect(plan.plan_date).toBe(PLAN_DATE)
    // The deadline is 11:00 Dubai on the plan's own date, stamped at claim time.
    expect(plan.deadline_at).toBe('2026-09-07T07:00:00.000Z')

    const items = db.rows('daily_plan_items')
    expect(items.filter((item) => item.kind === 'pick')).toHaveLength(1)
    expect(items.filter((item) => item.kind === 'backup')).toHaveLength(1)

    const notification = db.rows('notifications')[0]
    expect(notification.type).toBe('morning_card_ready')
    expect(notification.publisher_id).toBe(OWNER)
    expect(notification.preview_data).toMatchObject({ href: `/w/${WS}/today` })
  })

  it('records the run in editorial_routine_runs, with its cost', async () => {
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps() })

    const run = db.rows('editorial_routine_runs')[0]
    expect(run.kind).toBe('morning')
    expect(run.status).toBe('succeeded')
    expect(run.finished_at).not.toBeNull()
    expect(run.cost).toMatchObject({ credits: 1 })
    expect(run.summary).toMatchObject({ outcome: 'proposed', picks: 1, backups: 1 })
    // ENG-1375 — a prompt under the size budget is sent whole, and nothing is recorded as cut.
    expect(run.summary).not.toHaveProperty('prompt_trim')
  })

  it('ENG-1609 — every vendor call of the morning runs inside its run\'s cost attribution', async () => {
    const seen: unknown[] = []
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () => { seen.push(currentCostAttribution()); return pack() },
        callModel: async () => { seen.push(currentCostAttribution()); return GOOD_RESPONSE },
      },
    })

    const run = db.rows('editorial_routine_runs')[0]
    expect(seen).toHaveLength(2)
    for (const attribution of seen) expect(attribution).toEqual({ workspaceId: WS, publisherId: OWNER, runId: run.id })
    expect(currentCostAttribution()).toBeNull()
  })

  it('ENG-1375 — an over-budget prompt is trimmed before the call, and the run summary says by how much', async () => {
    const base = pack()
    const filler = Array.from({ length: 90 }, (_, index) => ({
      ...base.candidates[1],
      id: `c${index + 3}`,
      url: `https://gulfnews.com/filler-${index}`,
      summary: 'A long summary of a story nobody will pick today. '.repeat(6),
    }))
    let sent = ''
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps({
        pack: pack({ candidates: [...base.candidates, ...filler] }),
        model: async (_system, user) => {
          sent = user
          return GOOD_RESPONSE
        },
      }),
    })

    const trim = (db.rows('editorial_routine_runs')[0].summary as Record<string, unknown>).prompt_trim as Record<string, number>
    expect(trim).toMatchObject({ budget_chars: MORNING_USER_PROMPT_MAX_CHARS, candidates_dropped: expect.any(Number) })
    expect(trim.candidates_dropped).toBeGreaterThan(0)
    expect(trim.candidates_shown + trim.candidates_dropped).toBe(92)
    expect(trim.final_chars).toBe(sent.length)
    expect(sent.length).toBeLessThanOrEqual(MORNING_USER_PROMPT_MAX_CHARS)
    // The best-ranked stay: the two at the front are the pick and the backup.
    expect(sent).toContain('[c1]')
    expect(sent).toContain('[c2]')
  })

  it('ENG-1144 — charges the workspace 198 cents for the morning, once, keyed on the day\'s plan', async () => {
    usageMocks.charge.mockClear()
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps() })

    expect(usageMocks.charge).toHaveBeenCalledTimes(1)
    expect(usageMocks.charge).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: WS,
      kind: 'morning_run',
      cents: 198,
      dedupeKey: `morning:${db.rows('daily_plans')[0].id}`,
    }))
  })

  it('records what it saw on the plan\'s context, including the model it used', async () => {
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps() })

    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    // ENG-552 item 6 — asserted against the CONSTANT, not a literal. This read
    // `toBe('anthropic/claude-sonnet-4.5')`, so it failed on a deliberate model change and would
    // have gone green again at any new hardcoded name, including one that disagreed with what the
    // run actually sends. What matters is that the plan records the model that ran.
    // Against the constant AND against the shape of a real OpenRouter slug. The literal it replaced
    // failed on a deliberate change; the bare constant goes green at EVERY name, including a typo
    // that only surfaces as a 400 at 08:30. This catches the typo without pinning the choice.
    expect(context.model).toBe(MORNING_MODEL)
    expect(MORNING_MODEL).toMatch(/^anthropic\/claude-[a-z0-9.-]+$/)
    expect(context.candidate_count).toBe(2)
    expect(context.credits_charged).toBe(1)
    expect(context.weekday).toBe('Monday')
    expect(context.scan_summaries).toHaveLength(1)
    /**
     * ENG-606 — `unverifiedSocialCount` was computed by the pack loader since U7, assigned in
     * exactly one place, and read by NOBODY: it never reached the plan, so no card could ever
     * mention it. Asserting it is present at all is the point; a missing key here is a card that
     * cannot tell a quiet morning from one where the watch list broke eight stories.
     */
    expect(context.unverified_social_count).toBe(0)
  })

  it('⚠ carries the unreported watch-list count onto the plan, not just into memory', async () => {
    // The number the quiet-day sentence turns on. It must survive the trip to the row.
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps({
        pack: pack({
          unreportedSocial: [
            { title: 'Jenny Slate cast opposite Dylan O\u2019Brien', accounts: ['@deadline'], firstBy: '@deadline', topEngagement: 14_200, postUrl: 'https://instagram.com/p/a', firstPostedAt: null },
            { title: 'Wicked live-to-film at Radio City', accounts: ['@deadline', '@variety'], firstBy: '@variety', topEngagement: 900, postUrl: 'https://instagram.com/p/b', firstPostedAt: null },
            { title: 'Getty Fire progress stopped', accounts: ['@variety'], firstBy: '@variety', topEngagement: null, postUrl: 'https://instagram.com/p/c', firstPostedAt: null },
          ],
        }),
      }),
    })

    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context.unverified_social_count).toBe(3)
    expect(context.unreported_social).toHaveLength(3)
    // ⚠ ONE source. The count is the array's length, never a second tally — two writers of one
    // number is how a header ends up disagreeing with the list beneath it.
    expect(context.unverified_social_count).toBe((context.unreported_social as unknown[]).length)
  })

  it('⚠ hands the model no social candidate, however busy the watch list is', async () => {
    /**
     * The property ENG-606 exists for, asserted where the prompt is actually built.
     *
     * U7 put these on the pack as candidates and gate G2 refused every one — three production
     * runs, eight stories in a single morning, three of them Deadline exclusives, and the client
     * was shown a blank day. If a social story is ever on `candidates` again, that is back.
     */
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps({
        pack: pack({
          unreportedSocial: [
            { title: 'Nobody has this yet', accounts: ['@deadline'], firstBy: '@deadline', topEngagement: 1, postUrl: 'https://instagram.com/p/a', firstPostedAt: null },
          ],
        }),
      }),
    })

    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    // The unreported story is recorded, and the candidate count is the FEED's alone.
    expect(context.unreported_social).toHaveLength(1)
    expect(context.candidate_count).toBe(2)
    expect(context.candidate_count).toBe(context.feed_article_count)
  })

  it('assigns the routine\'s first slot to the picked piece', async () => {
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps() })

    const pick = db.rows('daily_plan_items').find((item) => item.kind === 'pick')
    expect(pick?.slot_time).toBe('13:00')
    expect(pick?.slot_at).toBe('2026-09-07T09:00:00.000Z')
  })
})

describe('runMorningPlan — ENG-1141 vendor cost', () => {
  it('charges the morning’s calls to its run and writes their total on the run and the plan', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        ...deps(),
        assemblePack: async (_client, input) => {
          // What the pack's reads, scans and searches report as each is recorded.
          expect(input.attribution?.workspaceId).toBe(WS)
          expect(input.attribution?.runId).toBe(db.rows('editorial_routine_runs')[0].id)
          input.attribution?.onCost?.(0.25)
          input.attribution?.onCost?.(0.1)
          return pack()
        },
      },
    })

    expect(result.outcome).toBe('proposed')
    expect(db.rows('editorial_routine_runs')[0].cost).toMatchObject({ vendor_cost_usd: 0.35 })
    expect(db.rows('daily_plans')[0].context).toMatchObject({ vendor_cost_usd: 0.35 })
  })
})

describe('runMorningPlan — the day is claimed once', () => {
  it('a second run on the same day reports already_planned and spends nothing', async () => {
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps() })

    const assemble = vi.fn(async () => pack())
    const second = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: { assemblePack: assemble, callModel: async () => GOOD_RESPONSE },
    })

    expect(second.outcome).toBe('already_planned')
    // Nothing was read and nothing was charged: the claim lost before any work began.
    expect(assemble).not.toHaveBeenCalled()
    expect(db.rows('daily_plans')).toHaveLength(1)
  })

  it('refuses to plan for a routine that is no longer active', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine({ status: 'paused' }),
      now: NOW,
      deps: deps(),
    })

    expect(result.outcome).toBe('skipped_paused')
    expect(db.rows('daily_plans')).toHaveLength(0)
  })

  it('refuses to claim a day whose deadline cannot be read', async () => {
    // An unreadable deadline means the sweep would never confirm the card and the day would sit
    // unanswered forever. Not claiming leaves it fixable before tomorrow.
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine({ deadline_time: 'not a time' }),
      now: NOW,
      deps: deps(),
    })

    expect(result.outcome).toBe('failed')
    expect(result.summary).toMatchObject({ reason: 'unreadable_deadline_time' })
    expect(db.rows('daily_plans')).toHaveLength(0)
  })
})

describe('runMorningPlan — thin days', () => {
  it('a pack with no candidates and no leads never reaches the model', async () => {
    const model = vi.fn(async () => GOOD_RESPONSE)
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () => pack({ candidates: [], leads: [], feedHealth: { enabled: 2, failing: 2 } }),
        callModel: model,
      },
    })

    expect(result.outcome).toBe('empty')
    expect(model).not.toHaveBeenCalled()
    expect(db.rows('daily_plans')[0].status).toBe('empty')
    // A quiet day IS a card — it just has nothing on it — so it keeps the editorial type.
    expect(db.rows('notifications')[0].type).toBe('morning_card_ready')
  })

  it('records a MACHINE-READABLE thin_reason, so the card need not match on English', async () => {
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () => pack({ candidates: [], leads: [], feedHealth: { enabled: 0, failing: 0 } }),
        callModel: async () => GOOD_RESPONSE,
      },
    })

    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context.thin_reason).toBe('no_feeds')
    expect(context.feed_health).toEqual({ enabled: 0, failing: 0 })
    // No model was called, so no model is claimed on the row.
    expect(context.model).toBeUndefined()
  })

  it('a thin day records the FULL receipt — these are the mornings it was built for', async () => {
    // The short-circuit used to build its own inline context literal. It set `candidate_count`, so
    // the receipt rendered — with nothing in it. On a broken-feeds morning the card said "every
    // feed failed its last fetch" above a block that could not name one of them.
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () =>
          pack({
            candidates: [],
            leads: [],
            feedHealth: { enabled: 1, failing: 1 },
            feedsRead: [{ name: 'Gulf News', slug: 'gulfnews', articles: 0, status: 'failed: 503' }],
            unsearchedPlatforms: [
              { platform: 'instagram', label: 'Instagram', reason: 'behind a login' },
            ],
          }),
        callModel: async () => GOOD_RESPONSE,
      },
    })

    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context.feeds_read).toHaveLength(1)
    expect(context.unsearched_platforms).toHaveLength(1)
    expect(context.candidates_capped).toBe(false)
  })

  it('records how many stories were left out because their articles cannot be opened (ENG-999)', async () => {
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: { assemblePack: async () => pack({ unreadableLeftOut: 3 }), callModel: async () => GOOD_RESPONSE },
    })

    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context.unreadable_left_out).toBe(3)
  })

  it('says our feeds failed, not that the news was quiet', async () => {
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () => pack({ candidates: [], leads: [], feedHealth: { enabled: 3, failing: 3 } }),
        callModel: async () => GOOD_RESPONSE,
      },
    })

    expect(String(db.rows('daily_plans')[0].thin_day_reason)).toMatch(
      /a problem on our side, not a quiet news day/,
    )
  })

  /**
   * ⚠ Found on production, 2026-09-11, the first time step 4 ran against a real pack.
   *
   * `closeResolvedLeads` was called ONLY on the proposed path. A thin day writes a plan row and
   * returns before it — so on a quiet morning a lead the press had caught up with stayed open, and
   * the story sat in "nobody has reported this" the day after a paper reported it. That is the one
   * claim the section must never make, and it fires on exactly the mornings a watch list matters
   * most: the ones with nothing else to show.
   *
   * All three exits are pinned here because there are three, and the bug was that two were missed.
   */
  const withResolvedLead = (over: Record<string, unknown> = {}) => {
    db.tables.watched_story_leads = [
      { id: 'lead-1', client_workspace_id: WS, title: 'A story your accounts had', resolved_at: null },
    ]
    return deps({
      pack: pack({
        resolvedLeads: [
          {
            leadId: 'lead-1',
            candidateId: 'c1',
            publishedAt: '2026-09-07T06:00:00.000Z',
            headStart: { accounts: ['@deadline'], firstBy: '@deadline', hours: 48, publisher: 'Gulf News' },
          },
        ],
        ...over,
      }),
      ...(over.model ? { model: over.model as () => Promise<string> } : {}),
    })
  }

  const leadIsClosed = () => {
    const lead = db.rows('watched_story_leads')[0]
    return { resolved: lead.resolved_at !== null, publisher: lead.resolved_publisher }
  }

  it('⚠ closes a caught-up lead on a MODEL-DECLARED thin day', async () => {
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: withResolvedLead({
        model: async () =>
          JSON.stringify({
            thin_day: true,
            thin_day_reason: 'Everything today was PR.',
            picks: [], backups: [], rejected: [], parked: [],
          }),
      }),
    })

    expect(db.rows('daily_plans')[0].status).toBe('empty')
    expect(leadIsClosed()).toEqual({ resolved: true, publisher: 'Gulf News' })
  })

  it('⚠ closes a caught-up lead on a PROPOSED day', async () => {
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: withResolvedLead() })

    expect(db.rows('daily_plans')[0].status).toBe('proposed')
    expect(leadIsClosed()).toEqual({ resolved: true, publisher: 'Gulf News' })
  })

  it('a model-declared thin day goes straight from planning to empty, writing NO item rows', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps({
        model: async () =>
          JSON.stringify({
            thin_day: true,
            thin_day_reason: 'Everything today was PR.',
            picks: [],
            backups: [],
            rejected: [{ candidate_id: 'c1', gate: 'G1', reason: 'Sponsored feature.' }],
            parked: [],
          }),
      }),
    })

    expect(result.outcome).toBe('empty')
    const plan = db.rows('daily_plans')[0]
    expect(plan.status).toBe('empty')
    expect(plan.thin_day_reason).toBe('Everything today was PR.')
    // Routing a quiet day through `writeProposedPlan` would flip it to `proposed` first — the exact
    // window `plan-store.ts` orders its writes items-first to prevent.
    expect(db.rows('daily_plan_items')).toHaveLength(0)
    // What was looked at is still recorded, in the context rather than as rows.
    const context = plan.context as { passed_over?: { gate?: string }[]; thin_reason?: string }
    expect(context.passed_over).toHaveLength(1)
    expect(context.passed_over?.[0].gate).toBe('G1')
    expect(context.thin_reason).toBe('model_declined')
  })

  it('a plan is never left in `planning` when every pick was hallucinated', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps({
        model: async () =>
          JSON.stringify({
            thin_day: false,
            picks: [
              {
                candidate_id: 'c99',
                headline: 'A story we never had',
                bucket: 'daily_brief',
                format: 'carousel',
                reason: 'It sounded good.',
                scores: { p1: 3, p2: 3, p3: 3, p4: 3, p5: 3, p6: 3, p7: 3 },
                risk_flag: false,
              },
            ],
            backups: [],
            rejected: [],
            parked: [],
          }),
      }),
    })

    expect(result.outcome).toBe('empty')
    expect(db.rows('daily_plans')[0].status).toBe('empty')
  })
})

describe('runMorningPlan — the model misbehaves', () => {
  it('retries once with the validation errors, then succeeds', async () => {
    const model = vi
      .fn<(system: string, user: string) => Promise<string>>()
      .mockResolvedValueOnce(JSON.stringify({ thin_day: false, picks: 'not an array' }))
      .mockResolvedValueOnce(GOOD_RESPONSE)

    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps({ model }),
    })

    expect(result.outcome).toBe('proposed')
    expect(model).toHaveBeenCalledTimes(2)
    // The retry carries OUR OWN validator's messages verbatim; a paraphrase describes a different
    // failure and the model cannot fix what it is told imprecisely.
    expect(model.mock.calls[1][1]).toMatch(/YOUR PREVIOUS ANSWER WAS REJECTED/)
    expect(model.mock.calls[1][1]).toMatch(/picks:/)
    expect(db.rows('editorial_routine_runs')[0].summary).toMatchObject({ outcome: 'proposed' })
    // ENG-642 — WHY the first answer was refused stays on the plan row. Every production run on
    // 2026-09-14 needed two attempts and nothing recorded the reason; a prompt change cannot be
    // measured against a failure nobody can see.
    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context.model_attempts).toBe(2)
    expect(context.model_refusals).toEqual([expect.stringMatching(/^attempt 1: \d+ shape issue\(s\) — picks:/)])
  })

  it('⚠ the rulebook is rendered for the pack\'s audience, and the audience is on the plan row (ENG-642)', async () => {
    const model = vi.fn<(system: string, user: string) => Promise<string>>(async () => GOOD_RESPONSE)
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () => pack({ audience: { region: 'UK', label: 'UK and global fintech professionals', source: 'routine' } }),
        callModel: model,
      },
    })
    const system = model.mock.calls[0][0]
    expect(system).toContain('newsroom in the UK.')
    expect(system).toContain('P1 resident-impact  what changes for UK and global fintech professionals')
    expect(system).not.toMatch(/UAE/)
    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context).toMatchObject({ audience_region: 'UK', audience_label: 'UK and global fintech professionals', audience_source: 'routine' })
  })

  it('⚠ a UAE pack runs the prompt A47 News has always run, byte for byte', async () => {
    const model = vi.fn<(system: string, user: string) => Promise<string>>(async () => GOOD_RESPONSE)
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model }) })
    expect(model.mock.calls[0][0]).toBe(MORNING_SYSTEM_PROMPT)
    expect((db.rows('daily_plans')[0].context as Record<string, unknown>).audience_region).toBe('UAE')
  })

  it('a first answer that was accepted leaves no refusal on the row', async () => {
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({}) })
    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context.model_attempts).toBe(1)
    expect(context).not.toHaveProperty('model_refusals')
  })

  it('ENG-1827: an off-list gate on a REJECTED story is repaired on attempt 1 — no second paid call', async () => {
    const answer = { ...JSON.parse(GOOD_RESPONSE), rejected: [{ candidate_id: 'c9', gate: 'G4/G5', reason: 'Names a private person.' }] }
    const model = vi.fn(async () => JSON.stringify(answer))
    const result = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model }) })

    expect(result.outcome).toBe('proposed')
    expect(model).toHaveBeenCalledTimes(1)
    const context = db.rows('daily_plans')[0].context as Record<string, unknown>
    expect(context.model_attempts).toBe(1)
    // What the model actually wrote is now on the row; before, only "Invalid option" was.
    expect(context.model_refusals).toEqual(['attempt 1: repaired 1 rejected gate(s) — rejected.0.gate "G4/G5" → G4'])
    // Picks are unchanged by the repair.
    expect(db.rows('daily_plan_items').filter((i) => i.kind === 'pick').map((i) => i.headline)).toEqual(['Fuel prices change on Monday'])
  })

  it('ENG-1827: a broken PICK still fails the shape check and is retried, as before', async () => {
    const bad = { ...JSON.parse(GOOD_RESPONSE) }
    bad.picks = [{ ...bad.picks[0], bucket: 'not-a-bucket' }]
    const model = vi.fn().mockResolvedValueOnce(JSON.stringify(bad)).mockResolvedValueOnce(GOOD_RESPONSE)
    const result = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model }) })
    expect(result.outcome).toBe('proposed')
    expect(model).toHaveBeenCalledTimes(2)
  })

  it('fails the plan after a SECOND malformed answer — never a third call', async () => {
    const model = vi.fn(async () => '{"nonsense": true}')

    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      // The window's last minute: no retry is coming, so the client is told (ENG-1374).
      now: LAST_MINUTE,
      deps: deps({ model }),
    })

    expect(result.outcome).toBe('failed')
    expect(model).toHaveBeenCalledTimes(2)
    const plan = db.rows('daily_plans')[0]
    expect(plan.status).toBe('failed')
    expect(String(plan.failure_reason)).toMatch(/did not match the required shape/)
    expect(db.rows('editorial_routine_runs')[0].status).toBe('failed')
    // Both refusals are on the run row, so a failed morning says what the model got wrong twice.
    expect((db.rows('editorial_routine_runs')[0].summary as Record<string, unknown>).model_refusals).toEqual([
      expect.stringMatching(/^attempt 1: /),
      expect.stringMatching(/^attempt 2: /),
    ])
    // `system`, NOT `morning_card_ready`: there is no card, and the four editorial types each
    // assert something a broken run cannot claim.
    expect(db.rows('notifications')[0].type).toBe('system')
  })

  it('prose is retried as "not a JSON object", not as a shape error', async () => {
    const model = vi
      .fn<(system: string, user: string) => Promise<string>>()
      .mockResolvedValueOnce('I am afraid I cannot do that.')
      .mockResolvedValueOnce(GOOD_RESPONSE)

    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model }) })

    // `parseAIResponse` runs `jsonrepair`, which turns prose into a JSON STRING rather than
    // returning null — so a null-only check made this branch unreachable and reported a refusal as
    // a schema mismatch.
    expect(model.mock.calls[1][1]).toMatch(/was not a JSON object/)
  })

  it('a VENDOR failure is reported as itself and is not retried as a rejection', async () => {
    const model = vi.fn(async () => {
      throw new Error('openrouter 502')
    })

    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: deps({ model }),
    })

    expect(result.outcome).toBe('failed')
    // Telling a model "your last answer was rejected" when it never answered would be a lie.
    expect(model).toHaveBeenCalledTimes(1)
    expect(String(db.rows('daily_plans')[0].failure_reason)).toMatch(/the model call failed/)
  })

  it('an unexpected throw leaves the plan FAILED, never in planning', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: LAST_MINUTE,
      deps: {
        assemblePack: async () => {
          throw new Error('the feed reader exploded')
        },
      },
    })

    expect(result.outcome).toBe('failed')
    const plan = db.rows('daily_plans')[0]
    // `failed` with `proposed_at` null is the ONE state `claimPlanForDate` can reclaim, so the day
    // is not lost — a crash costs an attempt, not the morning.
    expect(plan.status).toBe('failed')
    expect(plan.proposed_at).toBeNull()
    expect(String(plan.failure_reason)).toMatch(/the feed reader exploded/)
    expect(db.rows('editorial_routine_runs')[0].status).toBe('failed')
    expect(db.rows('notifications')[0].type).toBe('system')
  })

  it('a failed plan that never proposed is reclaimed by the next run, on a new attempt', async () => {
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: { assemblePack: async () => { throw new Error('boom') } },
    })

    const seen: number[] = []
    const second = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async (_client, input) => {
          seen.push(input.attempt)
          return pack()
        },
        callModel: async () => GOOD_RESPONSE,
      },
    })

    expect(second.outcome).toBe('proposed')
    // The scans key their charge on the attempt, so a genuinely new attempt pays for the vendor
    // call it makes rather than being deduplicated against the crashed one.
    expect(seen).toEqual([2])
    expect(db.rows('daily_plans')).toHaveLength(1)
  })
})

/**
 * ENG-1374 — berita ks, 18 Oct: two attempts timed out at the model and each told the client
 * "today's plan could not be prepared"; the third, minutes later, planned the day. The client hears
 * it only once no retry is coming, and every failed run says why.
 */
describe('runMorningPlan — a failed attempt that will be retried (ENG-1374)', () => {
  const timedOut = () => vi.fn(async (): Promise<string> => {
    throw new Error('Failed API after 1 attempts. OpenRouter API timed out')
  })
  const systemNotices = () => db.rows('notifications').filter((row) => row.type === 'system')

  it('a model timeout inside the window sends no notice and records the reason on the run', async () => {
    const result = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model: timedOut() }) })

    expect(result.outcome).toBe('failed')
    expect(result.summary).toMatchObject({ will_retry: true })
    expect(systemNotices()).toHaveLength(0)
    const run = db.rows('editorial_routine_runs')[0]
    expect(run.status).toBe('failed')
    expect(run.summary).toMatchObject({
      outcome: 'failed',
      reason: expect.stringMatching(/OpenRouter API timed out/),
      attempt: 1,
      will_retry: true,
    })
  })

  it('an unexpected throw inside the window sends no notice and records the reason on the run', async () => {
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: { assemblePack: async () => { throw new Error('the feed reader exploded') } },
    })

    expect(systemNotices()).toHaveLength(0)
    expect(db.rows('editorial_routine_runs')[0].summary).toMatchObject({
      plan_date: PLAN_DATE,
      attempt: 1,
      outcome: 'failed',
      reason: 'the feed reader exploded',
      will_retry: true,
    })
  })

  it('the LAST attempt tells the client, once', async () => {
    for (let i = 0; i < 3; i += 1) {
      await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model: timedOut() }) })
    }

    expect(db.rows('daily_plans')[0].attempt).toBe(3)
    expect(systemNotices()).toHaveLength(1)
    expect(systemNotices()[0].title).toBe('Today\'s plan could not be prepared')
    const runs = db.rows('editorial_routine_runs')
    expect(runs.map((run) => (run.summary as Record<string, unknown>).will_retry)).toEqual([true, true, false])
    // A fourth sweep is refused at the claim: no fourth run, no second notice.
    const fourth = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model: timedOut() }) })
    expect(fourth.outcome).toBe('already_planned')
    expect(systemNotices()).toHaveLength(1)
  })

  it('a success after a failure sends no failure notice and charges the day once', async () => {
    usageMocks.charge.mockClear()
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps({ model: timedOut() }) })
    const second = await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps() })
    // A later sweep on the planned day charges nothing more.
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: deps() })

    expect(second.outcome).toBe('proposed')
    expect(systemNotices()).toHaveLength(0)
    expect(db.rows('notifications').map((row) => row.type)).toEqual(['morning_card_ready'])
    expect(usageMocks.charge).toHaveBeenCalledTimes(1)
    expect(usageMocks.charge).toHaveBeenCalledWith(expect.objectContaining({
      cents: 198,
      dedupeKey: `morning:${db.rows('daily_plans')[0].id}`,
    }))
  })

  it('morningWillRetry — no retry past the attempts, the window, or the deadline', () => {
    const day = { date: PLAN_DATE, attempt: 1 }
    expect(morningWillRetry(routine(), day, NOW)).toBe(true)
    expect(morningWillRetry(routine(), { ...day, attempt: 3 }, NOW)).toBe(false)
    // The next sweep would fall outside the 30-minute window.
    expect(morningWillRetry(routine(), day, LAST_MINUTE)).toBe(false)
    // A deadline inside the window: the day is decided before any retry.
    expect(morningWillRetry(routine({ deadline_time: '08:35:30' }), day, NOW)).toBe(false)
  })
})

describe('runMorningPlan — a regulated workspace', () => {
  it('downgrades a proposed reel to a carousel before it is ever written', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: {
        assemblePack: async () => pack({ videoAllowed: false }),
        callModel: async () =>
          JSON.stringify({
            thin_day: false,
            picks: [
              {
                candidate_id: 'c1',
                headline: 'Rain hits the morning commute',
                bucket: 'daily_brief',
                format: 'clip_reel',
                reason: 'People are posting videos of it everywhere.',
                scores: { p1: 3, p2: 3, p3: 1, p4: 2, p5: 1, p6: 1, p7: 0 },
                risk_flag: false,
              },
            ],
            backups: [],
            rejected: [],
            parked: [],
          }),
      },
    })

    expect(result.outcome).toBe('proposed')
    const pick = db.rows('daily_plan_items').find((item) => item.kind === 'pick')
    expect(pick?.format).toBe('carousel')
    expect(String(pick?.risk_note)).toMatch(/video is not available for regulated workspaces/)
  })
})


describe('runMorningPlan — ENG-1032 / ENG-1171 the morning videos', () => {
  const VIDEOS = [
    { id: 'v1', postUrl: 'https://www.instagram.com/reel/aaa/', account: '@lovindubai', platform: 'instagram' as const, caption: 'A rider helps a stranded driver', postedAt: null, views: 90_000, likes: 7_000, engagement: 7_100, durationSeconds: 40, alsoPostedBy: [] },
    { id: 'v2', postUrl: 'https://www.instagram.com/reel/bbb/', account: '@gulfmoments', platform: 'instagram' as const, caption: 'A crash on the E11', postedAt: null, views: 200_000, likes: 9_000, engagement: 9_100, durationSeconds: 30, alsoPostedBy: [] },
  ]
  const PICK = JSON.stringify({ picks: [{ id: 'v1', headline: 'Rider stops to help a driver', bucket: 'local_flavor', reason: 'People share kindness on the road.' }], passed: [{ id: 'v2', reason: 'a crash is never the video' }] })
  const completion = (content: string) => ({ content, finishReason: 'stop', model: 'm', usage: null, costUsd: 0.001, requestId: 'gen-1' })

  beforeEach(() => {
    huntMocks.start.mockReset()
    huntMocks.start.mockImplementation(async () => ({ started: true, candidates: 1 }))
  })

  it('shortlists contenders, writes the plan WITHOUT video items, starts the hunt, and leaves the card notice to it', async () => {
    const result = await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: { ...deps({ pack: pack({ videoCandidates: VIDEOS }) }), videoModel: (async () => completion(PICK)) as never },
    })
    expect(result.outcome).toBe('proposed')
    // A contender is not a plan item until it was watched and chosen.
    expect(db.rows('daily_plan_items').filter((item) => item.kind === 'pick').map((p) => p.format)).toEqual(['carousel'])
    expect(huntMocks.start).toHaveBeenCalledTimes(1)
    const input = (huntMocks.start.mock.calls[0] as unknown[])[1] as { contenders: Array<{ video: { id: string }; headline: string | null; reason: string | null }> }
    expect(input.contenders).toEqual([expect.objectContaining({ video: expect.objectContaining({ id: 'v1' }), headline: 'Rider stops to help a driver', reason: 'People share kindness on the road.' })])
    // The notice waits for the videos (the hunt sends it).
    expect(db.rows('notifications')).toHaveLength(0)
    expect(db.rows('daily_plans')[0].context).toMatchObject({ video_pick: { checked: true, chosen: 1, passed: [{ account: '@gulfmoments', reason: 'a crash is never the video' }] } })
  })

  it('asks the shortlist for up to six contenders, not the day\'s three', async () => {
    const videoModel = vi.fn(async () => completion(JSON.stringify({ picks: [], passed: [] })))
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { ...deps({ pack: pack({ videoCandidates: VIDEOS }) }), videoModel: videoModel as never } })
    expect((videoModel.mock.calls[0] as unknown as [string])[0]).toContain('Keep AT MOST 6')
  })

  it('a video check that fails: no hunt, the carousels go out, and the card is announced now', async () => {
    await runMorningPlan(fakeClient(db), {
      routine: routine(),
      now: NOW,
      deps: { ...deps({ pack: pack({ videoCandidates: VIDEOS }) }), videoModel: (async () => { throw new Error('timeout') }) as never },
    })
    expect(huntMocks.start).not.toHaveBeenCalled()
    expect(db.rows('notifications')).toHaveLength(1)
    expect(db.rows('daily_plans')[0].context).toMatchObject({ video_pick: { checked: false, chosen: 0 } })
  })

  it('a hunt that cannot start (out of usage, the cap, an error): the card is announced now, carousels only', async () => {
    huntMocks.start.mockImplementationOnce(async () => ({ started: false, reason: 'out_of_usage' }))
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { ...deps({ pack: pack({ videoCandidates: VIDEOS }) }), videoModel: (async () => completion(PICK)) as never } })
    expect(db.rows('notifications')).toHaveLength(1)
    expect(db.rows('notifications')[0].title).toContain('1 to approve')

    db = new FakeSupabase({ client_workspaces: [{ id: WS, created_by: OWNER, archived_at: null }] })
    huntMocks.start.mockImplementationOnce(async () => { throw new Error('db down') })
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { ...deps({ pack: pack({ videoCandidates: VIDEOS }) }), videoModel: (async () => completion(PICK)) as never } })
    expect(db.rows('notifications')).toHaveLength(1)
  })

  it('never reposts the same post twice: a video already made for this client is not offered again', async () => {
    db = new FakeSupabase({
      client_workspaces: [{ id: WS, created_by: OWNER, archived_at: null }],
      editorial_reels: [{ id: 'old', client_workspace_id: WS, source_post_url: 'https://www.instagram.com/reel/aaa/', created_at: '2026-09-01T05:00:00.000Z' }],
    })
    const videoModel = vi.fn(async () => completion(JSON.stringify({ picks: [], passed: [] })))
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { ...deps({ pack: pack({ videoCandidates: VIDEOS }) }), videoModel: videoModel as never } })
    const user = (videoModel.mock.calls[0] as unknown as [string, string])[1]
    expect(user).not.toContain('[v1]')
    expect(user).toContain('[v2]')
  })

  it('no trending video offered: no video call at all, and the morning is exactly as before', async () => {
    const videoModel = vi.fn()
    await runMorningPlan(fakeClient(db), { routine: routine(), now: NOW, deps: { ...deps(), videoModel: videoModel as never } })
    expect(videoModel).not.toHaveBeenCalled()
    expect(db.rows('daily_plans')[0].context).not.toHaveProperty('video_pick')
    expect(db.rows('notifications')).toHaveLength(1)
  })
})
