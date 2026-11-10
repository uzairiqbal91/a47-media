/**
 * ENG-334 U2, durable half — `research_topic` records the created article's identity into the turn
 * state that `generate_full_pipeline` later reads.
 *
 * The local executor's copy is covered by `research-outcome-state.test.ts`. This one drives the
 * PRODUCTION capability, because live chat runs the durable handlers and a rescue that only the
 * local path can arm is no rescue at all.
 */
import { EVERGREEN_BEAT_NOTE } from '@/lib/automation/evergreen-beat'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const ACTOR_ID = '60000000-0000-4000-8000-000000000006'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'

const researchTopicMock = vi.fn()
// Partial: `agent-tools` also imports `extractUrls` from this module for the per-turn URL state.
vi.mock('@/lib/ai/research-topic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/research-topic')>()),
  researchTopicToArticle: (...args: unknown[]) => researchTopicMock(...args),
}))

// ENG-573 — the durable handler now counts the per-operator research budget in `agent_task_events`
// (`research-call-ledger.ts`), a table this fake does not model. This suite makes more research
// calls than one actor gets in a minute and is not about the limit; the limit's own tests are in
// `content-research-guards.test.ts`, against a stand-in for the real table.
// ENG-890 follow-up — the background guard reads the operator's words; the tests below set them.
// PR #1247 round 3 — mocked at the guard's ONE read (this request's own words), which both producers reach.
const operatorWords = (over: Record<string, unknown> = {}) => ({
  brief: null, context: null, plannedHeadline: null, message: '', requestMessages: [] as string[], earlierMessages: [],
  requestAnswers: [] as string[], conversationAnswers: [], readFailed: false, ...over,
})
const requestWordsMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/content/operator-brief', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorRequestWords: requestWordsMock,
}))
const postureMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/clients/lens-writer-constraints', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clients/lens-writer-constraints')>()),
  readWorkspaceResearchPosture: postureMock,
}))
vi.mock('@/lib/agent/durable/research-call-ledger', () => ({
  claimResearchCall: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
}))

const dbState: {
  turnState: Record<string, unknown> | undefined
  saved: Record<string, unknown> | null
  turnInputMessage?: string
} = {
  turnState: undefined,
  saved: null,
}

// ENG-848 — the ignored-widen record goes through the event store; observed, never written.
const appendTaskEventMock = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/agent/durable/task-event-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/durable/task-event-store')>()),
  appendTaskEvent: appendTaskEventMock,
}))

function fakeClient(): SupabaseClient {
  return {
    from(table: string) {
      if (table !== 'agent_tasks') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: async () => ({
                data: { input: { turnState: dbState.turnState, ...(dbState.turnInputMessage ? { message: dbState.turnInputMessage } : {}) } },
                error: null,
              }),
            }),
          }),
        }),
        update: (payload: { input: Record<string, unknown> }) => {
          dbState.saved = payload.input.turnState as Record<string, unknown>
          dbState.turnState = dbState.saved
          // ENG-1928 — the save is guarded on the stored watch count; one caller always wins.
          const written = { select: async () => ({ data: [{ id: 'task' }], error: null }) }
          return { eq: () => ({ eq: () => ({ is: () => written, eq: () => written }) }) }
        },
      }
    },
  } as unknown as SupabaseClient
}

vi.mock('../../executor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../executor')>()
  return { ...actual, clientForAgentEffectHandler: () => fakeClient() }
})

import { createTurnRecencyState } from '@/lib/agent/agent-tools'
import { TOOL_OPERATION_CHECKPOINT_SCHEMAS } from '@/lib/agent/tool-operation-checkpoints'
import { createDefaultContentEffectCapabilities } from '../content'
import type { AgentEffectHandlerContext } from '../../executor'

function context(triggerType?: 'chat' | 'automation'): AgentEffectHandlerContext {
  return {
    command: {
      version: 1,
      taskId: TASK_ID,
      toolCallId: 'toolu_01',
      toolName: 'research_topic',
      toolVersion: 1,
      operationKey: 'research',
      args: { topic: 'Malaysia DAP convention' },
    },
    task: {
      id: TASK_ID,
      workspaceId: WORKSPACE_ID,
      actorUserId: ACTOR_ID,
      conversationId: '70000000-0000-4000-8000-000000000007',
      runtime: 'workflow-agent-v1',
      status: 'running',
      cancelRequestedAt: null,
      ...(triggerType ? { triggerType } : {}),
    },
    workspaceId: WORKSPACE_ID,
    actorUserId: ACTOR_ID,
    operationKey: 'research',
    canonicalArgsHash: 'hash',
    maxCredits: 1,
    privateArgAllowedFields: [],
    effect: { id: '20000000-0000-4000-8000-000000000002', providerIdempotencyKey: 'provider-key' },
    operation: { id: '80000000-0000-4000-8000-000000000008', operationKey: 'research', state: 'claimed', externalId: null },
    effects: {} as never,
  } as unknown as AgentEffectHandlerContext
}

/** An explicit posture keeps `resolveResearchPosture` from reading lens tables this fake has no rows for. */
function research(
  sourceUrls: string[] = [],
  overrides: {
    explicitPosture?: 'current_news' | 'evergreen'
    widenSearch?: 'week' | 'month' | 'year' | 'all'
    triggerType?: 'chat' | 'automation'
  } = {},
) {
  return createDefaultContentEffectCapabilities().research({
    topic: 'Malaysia DAP convention',
    sourceUrls,
    explicitPosture: overrides.explicitPosture ?? 'current_news',
    ...(overrides.widenSearch ? { widenSearch: overrides.widenSearch } : {}),
    client: fakeClient(),
    context: context(overrides.triggerType),
  })
}

/** Seed the turn's persisted state as it would look after `initialState` read the operator message. */
function seedTurnState(message: string, timezone = 'Asia/Kuala_Lumpur') {
  dbState.turnState = {
    urls: { urls: [] },
    research: { outcome: null, articleId: null },
    recency: {
      ...createTurnRecencyState(message, timezone, new Date('2026-08-18T04:00:00.000Z')),
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  requestWordsMock.mockResolvedValue(operatorWords({ message: 'Give me its origin story and its business outlook' }))
  dbState.turnState = undefined
  dbState.saved = null
  dbState.turnInputMessage = undefined
})

/** ENG-335 — every successful research result now carries the window it searched under. */
/**
 * ENG-276 — a run whose quality gate removed nothing. Present on every success, so it belongs on
 * every article fixture; a run where the gate DID fire is covered in the ENG-276 suites.
 */
const CLEAN_QUALITY = {
  dropped_count: 0,
  reasons: [] as const,
  refill_ran: false,
  refill_skipped_no_budget: false,
  final_searched_count: 1,
}

const TEST_RECENCY = {
  requested_days: 7,
  effective_days: 7,
  widened: false,
  newest_source_date: null,
  posture: 'current_news' as const,
  forced_news: false,
}

describe('durable research — recording the article identity (ENG-334 U2)', () => {
  it('saves the created article’s identity alongside the outcome', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: {
        news_id: RESEARCHED,
        title: 'DAP convention',
        summary: 'S',
        sources: [{ url: 'https://reuters.com/x', title: 'T' }],
        pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5,
      },
    })

    const result = await research()

    expect(result.articleId).toBe(RESEARCHED)
    expect(dbState.saved).toMatchObject({ research: { outcome: 'factual', articleId: RESEARCHED } })
  })

  it('ENG-843 — hands research the workspace cost sink, as the inline producer does', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: {
        news_id: RESEARCHED, title: 'DAP convention', summary: 'S', sources: [{ url: 'https://reuters.com/x', title: 'T' }],
        pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5,
      },
    })
    await research()
    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      costSink: { service: expect.anything(), workspaceId: WORKSPACE_ID, actorUserId: ACTOR_ID },
    }))
  })

  it('AE9: a failed research saves NO identity — no news row exists to rescue to', async () => {
    researchTopicMock.mockResolvedValue({
      ok: false,
      reason: 'no_survivors',
      error: 'Could not verify any sources for this topic.',
    })

    await expect(research()).rejects.toThrow(/Could not verify any sources/)
    expect(dbState.saved).toMatchObject({ research: { outcome: 'unverified' } })
    const saved = dbState.saved as { research: { articleId?: string | null } }
    expect(saved.research.articleId ?? null).toBeNull()
  })

  it('PR #1247 round 3, finding 14 — a second research this turn records the article it replaces; the first records none', async () => {
    const second = '2beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
    seedTurnState('Top Glove: its origin story and its outlook')
    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: RESEARCHED, title: 'A', summary: 'S', sources: [{ url: 'https://a.com' }], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    const first = await research()
    expect(first).not.toHaveProperty('replacedArticle')
    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: second, title: 'B', summary: 'S', sources: [{ url: 'https://b.com' }], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    const replacing = await research()
    // This fake has no `news` table, so the title read fails soft and the replacement is still recorded.
    expect(replacing.replacedArticle).toEqual({ articleId: RESEARCHED, title: '' })
    expect(TOOL_OPERATION_CHECKPOINT_SCHEMAS.research_topic.research.safeParse(replacing).success).toBe(true)
  })

  it('AE8 (KD8): a second successful research overwrites the first identity', async () => {
    const second = '2beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: RESEARCHED, title: 'A', summary: 'S', sources: [{ url: 'https://a.com' }], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    await research()
    expect(dbState.saved).toMatchObject({ research: { articleId: RESEARCHED } })

    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: second, title: 'B', summary: 'S', sources: [{ url: 'https://b.com' }], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    await research()

    expect(dbState.saved).toMatchObject({ research: { articleId: second } })
  })

  it('writes state the strict persisted schema accepts — a throw here fails the research step', async () => {
    // `saveAgentTurnState` calls `.parse()`. If the identity were not declared in
    // `persistedTurnStateSchema`, this write would throw and no research would ever settle.
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: { news_id: RESEARCHED, title: 'T', summary: 'S', sources: [{ url: 'https://a.com' }], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })

    await expect(research()).resolves.toMatchObject({ articleId: RESEARCHED })
  })
})

/**
 * ENG-335 U7, durable half — the same window decision as the inline producer, from the same turn
 * state and through the same clamp.
 *
 * The inline copy is in `research-outcome-state.test.ts`. Both exist because live chat runs the
 * DURABLE handler: a window only the inline path applies is a window production never sees, which is
 * the exact shape of the bug ENG-334 found in this same pair of producers.
 */
describe('ENG-335 U7 — the recency window in the durable producer', () => {
  function okResult() {
    return {
      ok: true,
      article: {
        news_id: RESEARCHED, title: 'T', summary: 'S', sources: [{ url: 'https://a.com' }],
        pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5,
      },
    }
  }

  it('ENG-890 follow-up — the background parts are handed to the engine', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('Make a carousel on Top Glove: its origin story and its business outlook')

    await createDefaultContentEffectCapabilities().research({
      topic: 'Top Glove latest results and business outlook',
      sourceUrls: [],
      explicitPosture: 'current_news',
      backgroundTopics: ['Top Glove founding history and origin story'],
      client: fakeClient(),
      context: context(),
    })

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      backgroundTopics: ['Top Glove founding history and origin story'],
    }))
  })

  it('ENG-890 follow-up (PR #1247 round 2, finding 2) — a part the operator never asked for is dropped before the engine', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('Make a carousel on Top Glove\'s latest quarterly results')
    requestWordsMock.mockResolvedValueOnce(operatorWords({ message: 'Make a carousel on Top Glove\'s latest quarterly results' }))

    const result = await createDefaultContentEffectCapabilities().research({
      topic: 'Top Glove latest results and business outlook',
      sourceUrls: [],
      explicitPosture: 'current_news',
      backgroundTopics: ['Company background'],
      client: fakeClient(),
      context: context(),
    })

    expect(researchTopicMock.mock.calls[0][0]).not.toHaveProperty('backgroundTopics')
    // Round 3, finding 4 — the dropped part rides the checkpoint, which the strict schema accepts.
    expect(result.backgroundNotResearched).toEqual([{ part: 'Company background', reason: 'not_asked' }])
    expect(TOOL_OPERATION_CHECKPOINT_SCHEMAS.research_topic.research.safeParse(result).success).toBe(true)
  })

  it('ENG-890 follow-up — a failed read of the operator\'s words is retried (503), never read as "not asked"', async () => {
    seedTurnState('Make a carousel on Top Glove: its origin story')
    requestWordsMock.mockResolvedValueOnce(operatorWords({ readFailed: true }))
    await expect(createDefaultContentEffectCapabilities().research({
      topic: 'Top Glove latest results',
      sourceUrls: [],
      explicitPosture: 'current_news',
      backgroundTopics: ['Top Glove founding history'],
      client: fakeClient(),
      context: context(),
    })).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE' })
    expect(researchTopicMock).not.toHaveBeenCalled()
  })

  it('derives the window from the operator message carried on the turn state', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('write an article on the recent malaysia DAP convention')

    await research()

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({
        requestedDays: 30,
        effectiveDays: 30,
        forcedNews: true,
        timezone: 'Asia/Kuala_Lumpur',
      }),
    }))
  })

  it('ENG-848 — a FIRST-call widen_search the operator never asked for is ignored, and recorded', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('the latest on the malaysia DAP convention')

    await research([], { widenSearch: 'all' })

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 2, effectiveDays: 2 }),
    }))
    expect(appendTaskEventMock).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'research_widen_ignored',
      toolCallId: 'toolu_01',
      metadata: expect.objectContaining({ widenSearchIgnored: { requested: 'all', operatorSetWindow: true } }),
    }))
  })

  it('AE6 — the SAME clamp: widen_search month over a 48-hour window gives 30 days when the operator asked for history', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('the latest on the malaysia DAP convention and its history')

    await research([], { widenSearch: 'month' })

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 2, effectiveDays: 30 }),
    }))
    expect(appendTaskEventMock).not.toHaveBeenCalledWith(expect.objectContaining({ eventType: 'research_widen_ignored' }))
  })

  it('ENG-848 — a thin first search is saved on the turn, and lets the follow-up widen (no operator window)', async () => {
    seedTurnState('write a piece on the malaysia DAP convention')
    researchTopicMock.mockResolvedValueOnce({ ok: false, reason: 'no_survivors', error: 'nothing verified', status: 422 })
    await expect(research([], { widenSearch: 'month' })).rejects.toThrow('nothing verified')
    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({ recency: { effectiveDays: 7 } })
    // Persisted through the STRICT turn-state schema — an undeclared key would have failed the save.
    expect(dbState.saved).toMatchObject({ recency: { thinSearchSeen: true, olderCoverageAsked: false } })

    researchTopicMock.mockResolvedValueOnce(okResult())
    await research([], { widenSearch: 'month' })
    expect(researchTopicMock.mock.calls[1][0]).toMatchObject({ recency: { requestedDays: 7, effectiveDays: 30 } })
  })

  it('ENG-893 — research A verified, then research B found nothing: the LATEST research backs nothing, the sticky outcome stays', async () => {
    seedTurnState('write a piece on the malaysia DAP convention')
    researchTopicMock.mockResolvedValueOnce(okResult())
    await research()
    expect(dbState.saved).toMatchObject({ research: { outcome: 'factual', articleId: RESEARCHED, latest: { articleId: RESEARCHED, verified: true } } })

    researchTopicMock.mockResolvedValueOnce({ ok: false, reason: 'no_survivors', error: 'nothing verified', status: 422 })
    await expect(research()).rejects.toThrow('nothing verified')
    // Persisted through the STRICT turn-state schema — an undeclared key would have failed the save.
    expect(dbState.saved).toMatchObject({ research: { outcome: 'factual', articleId: RESEARCHED, latest: { articleId: null, verified: false } } })
  })

  it('ENG-893 — every non-verified exit clears the latest research: a refusal before any fetch, and a throw', async () => {
    const verified = () => {
      seedTurnState('write a piece on the malaysia DAP convention')
      ;(dbState.turnState as { research: Record<string, unknown> }).research = {
        outcome: 'factual', articleId: RESEARCHED, latest: { articleId: RESEARCHED, verified: true },
      }
    }
    // Refused before fetching: the operator's link is still an open question.
    verified()
    ;(dbState.turnState as { urls: Record<string, unknown> }).urls = { urls: [{ url: 'https://example.com/a', state: 'asked' }] }
    await expect(research(['https://example.com/a'])).rejects.toThrow()
    expect(researchTopicMock).not.toHaveBeenCalled()
    expect(dbState.saved).toMatchObject({ research: { outcome: 'factual', articleId: RESEARCHED, latest: { articleId: null, verified: false } } })
    // Only `latest` changed: the link is still an open question.
    expect(dbState.saved).toMatchObject({ urls: { urls: [{ url: 'https://example.com/a', state: 'asked' }] } })

    // A throw mid-research.
    verified()
    researchTopicMock.mockRejectedValueOnce(new Error('provider exploded'))
    await expect(research()).rejects.toThrow('provider exploded')
    expect(dbState.saved).toMatchObject({ research: { latest: { articleId: null, verified: false } } })
  })

  it('ENG-848 — "latest" + a thin first search: the follow-up "all" is CLAMPED to a week, disclosed and recorded', async () => {
    seedTurnState('latest news on malaysia data-centre electricity tariffs')
    researchTopicMock.mockResolvedValueOnce({ ok: false, reason: 'no_survivors', error: 'nothing verified', status: 422 })
    await expect(research([], { widenSearch: 'all' })).rejects.toThrow('nothing verified')
    // First call: nothing had come back thin yet — ignored outright, the operator's 2 days hold.
    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({ recency: { requestedDays: 2, effectiveDays: 2, discloseLift: false } })
    appendTaskEventMock.mockClear()

    researchTopicMock.mockResolvedValueOnce(okResult())
    await research([], { widenSearch: 'all' })
    // Never past a week, and the research engine is told to report the lift.
    expect(researchTopicMock.mock.calls[1][0]).toMatchObject({ recency: { requestedDays: 2, effectiveDays: 7, discloseLift: true } })
    expect(appendTaskEventMock).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'research_widen_ignored',
      metadata: expect.objectContaining({ widenSearchIgnored: { requested: 'all', operatorSetWindow: true, clampedTo: 'week' } }),
    }))
  })

  it('ENG-848 — "latest" + a thin first search: a follow-up "week" is allowed as sent, with no record', async () => {
    seedTurnState('latest news on malaysia data-centre electricity tariffs')
    researchTopicMock.mockResolvedValueOnce({ ok: false, reason: 'no_survivors', error: 'nothing verified', status: 422 })
    await expect(research([])).rejects.toThrow('nothing verified')
    appendTaskEventMock.mockClear()

    researchTopicMock.mockResolvedValueOnce(okResult())
    await research([], { widenSearch: 'week' })
    expect(researchTopicMock.mock.calls[1][0]).toMatchObject({ recency: { requestedDays: 2, effectiveDays: 7, discloseLift: true } })
    expect(appendTaskEventMock).not.toHaveBeenCalledWith(expect.objectContaining({ eventType: 'research_widen_ignored' }))
  })

  it.each([
    ['"latest" → the engine\'s own ladder stops at 30 days', 'latest news on malaysia data-centre electricity tariffs', 30],
    ['"in the past 90 days" → its own window is the ceiling (never below what was asked)', 'malaysia data-centre tariffs in the past 90 days', 90],
    ['an explicit background ask → uncapped', 'the latest on the tariffs, with the background', null],
    ['no time words → unchanged, uncapped', 'write a piece on malaysia data-centre tariffs', null],
  ])('ENG-848 — %s', async (_label, message, ceiling) => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState(message)

    await research()

    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({ recency: { ladderCeilingDays: ceiling } })
  })

  it('ENG-991 — an AUTOMATION turn\'s window is strict: the ladder\'s ceiling is the window itself (not 30 days)', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('[Automated run — no human is watching.] Cover today\'s top story on data-centre tariffs.')

    await research([], { triggerType: 'automation' })

    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({
      recency: { requestedDays: 1, effectiveDays: 1, ladderCeilingDays: 1, strictWindow: true },
    })
  })

  it('ENG-991 — the MENA instruction ("last 24 hours") on a scheduled run: strict, and a thin search never lets a widen through', async () => {
    seedTurnState('Looking at the last 24 hours, write an article covering the single most important news of the day')
    ;(dbState.turnState!.recency as Record<string, unknown>).thinSearchSeen = true
    researchTopicMock.mockResolvedValue(okResult())

    await research([], { triggerType: 'automation', widenSearch: 'month' })

    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({
      recency: { requestedDays: 1, effectiveDays: 1, ladderCeilingDays: 1, strictWindow: true, discloseLift: false },
    })
    expect(appendTaskEventMock).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'research_widen_ignored' }))
  })

  it('ENG-991 — a scheduled run may not pin a link its instruction never wrote (a remembered or library link)', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('Looking at the last 24 hours, write an article on the most important fintech news')

    await expect(research(['https://www.zawya.com/old-press-release'], { triggerType: 'automation' }))
      .rejects.toThrow('only links it can pin as sources are the ones written in its own instruction')
    expect(researchTopicMock).not.toHaveBeenCalled()
  })

  it('ENG-991 — a mixed pin names the foreign link and says to KEEP the instruction\'s own', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('Write about this post: https://x.com/brand/status/1')
    dbState.turnState!.urls = { urls: [{ url: 'https://x.com/brand/status/1', state: 'unresolved' }] }

    const call = research(['https://x.com/brand/status/1', 'https://example.com/found-it'], { triggerType: 'automation' })

    await expect(call).rejects.toThrow('Not from the instruction: https://example.com/found-it.')
    await expect(research(['https://x.com/brand/status/1', 'https://example.com/found-it'], { triggerType: 'automation' }))
      .rejects.toThrow("keeping the instruction's own links in source_urls")
    expect(researchTopicMock).not.toHaveBeenCalled()
  })

  it('ENG-991 — a routine pick pins its instruction\'s own link: allowed, and its corroboration keeps the ENG-848 ladder', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState("Make today's scheduled piece for this client. Sources: https://gulfnews.com/story-1")
    dbState.turnState!.urls = { urls: [{ url: 'https://gulfnews.com/story-1', state: 'unresolved' }] }

    await research(['https://gulfnews.com/story-1'], { triggerType: 'automation' })

    const recency = researchTopicMock.mock.calls[0][0].recency
    expect(recency.ladderCeilingDays).toBe(30)
    expect(recency.strictWindow).toBeUndefined()
  })

  it('ENG-991 — a scheduled run cannot drop its window by asking for the evergreen posture', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('Every scheduled run, identify one significant industry controversy and explain it')

    postureMock.mockResolvedValue({ ok: true, posture: 'current_news' })

    await research([], { triggerType: 'automation', explicitPosture: 'evergreen' })

    // The workspace's approved posture is read instead of the model's argument.
    expect(postureMock).toHaveBeenCalled()
    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({
      posture: 'current_news',
      recency: { requestedDays: 7, ladderCeilingDays: 7, strictWindow: true },
    })
  })

  it('ENG-991 — chat still honours the model\'s evergreen posture', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('write an explainer on the malaysian palm oil industry')

    await research([], { triggerType: 'chat', explicitPosture: 'evergreen' })

    expect(postureMock).not.toHaveBeenCalled()
    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({ posture: 'evergreen' })
  })

  it('ENG-1359 — an automation switched to Evergreen beat searches the past year, still strict and still news posture', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState(`One prompt pattern that works for non-technical staff.\n\n${EVERGREEN_BEAT_NOTE}\n\n[Automated run — no human is watching.]`)

    await research([], { triggerType: 'automation' })

    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({
      posture: 'current_news',
      recency: { requestedDays: 365, effectiveDays: 365, ladderCeilingDays: 365, strictWindow: true },
    })
  })

  it('ENG-1359 — an evergreen brief that mentions history stays strict at a year (no ladder, no unlimited window)', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState(`The history of one prompt pattern.\n\n${EVERGREEN_BEAT_NOTE}`)
    ;(dbState.turnState!.recency as Record<string, unknown>).thinSearchSeen = true

    await research([], { triggerType: 'automation', widenSearch: 'all' })

    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({
      recency: { requestedDays: 365, effectiveDays: 365, ladderCeilingDays: 365, strictWindow: true },
    })
  })

  it.each([
    ['the same message in chat', 'chat', `prompt patterns\n\n${EVERGREEN_BEAT_NOTE}`, 7],
    ['an evergreen automation whose instruction set its own window', 'automation', `prompt patterns from this week\n\n${EVERGREEN_BEAT_NOTE}`, 7],
    ['an automation with the switch off', 'automation', 'One prompt pattern that works for non-technical staff.', 7],
  ] as const)('ENG-1359 — %s keeps the window it had', async (_label, triggerType, message, days) => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState(message)

    await research([], { triggerType })

    expect(researchTopicMock.mock.calls[0][0].recency.requestedDays).toBe(days)
  })

  it('ENG-991 — a scheduled run with no time words is held to the news default week', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('Every scheduled run, identify one significant industry controversy and explain it')

    await research([], { triggerType: 'automation' })

    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({
      recency: { requestedDays: 7, ladderCeilingDays: 7, strictWindow: true },
    })
  })

  it.each([
    ['a scheduled run that asked for background keeps the uncapped ladder', 'automation', 'the latest on the tariffs, with the background', null],
    ['a chat turn keeps the ENG-848 month ladder', 'chat', 'the latest on the tariffs', 30],
  ] as const)('ENG-991 — %s', async (_label, triggerType, message, ceiling) => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState(message)

    await research([], { triggerType })

    const recency = researchTopicMock.mock.calls[0][0].recency
    expect(recency.ladderCeilingDays).toBe(ceiling)
    expect(recency.strictWindow).toBeUndefined()
  })

  it('ENG-848 — a turn state saved before the guard existed re-derives olderCoverageAsked from the message', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('give me the background on the malaysia DAP convention')
    delete (dbState.turnState!.recency as Record<string, unknown>).olderCoverageAsked
    dbState.turnInputMessage = 'give me the background on the malaysia DAP convention'

    await research([], { widenSearch: 'year' })

    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({ recency: { effectiveDays: 365 } })
  })

  it('AE7 — time words force news mode over the WORKSPACE-approved evergreen posture', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('the latest on the malaysia DAP convention')

    await research([], { explicitPosture: 'evergreen' })

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      posture: 'current_news',
      recency: expect.objectContaining({ requestedDays: 2, forcedNews: true }),
    }))
  })

  it('leaves an evergreen turn with no time words unwindowed', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('write an explainer on the malaysian palm oil industry')

    await research([], { explicitPosture: 'evergreen' })

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      posture: 'evergreen',
      recency: expect.objectContaining({ requestedDays: null, effectiveDays: null, forcedNews: false }),
    }))
  })

  it('records the searched window back onto the persisted turn state', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: {
        news_id: RESEARCHED, title: 'T', summary: 'S', sources: [{ url: 'https://a.com' }], pinned_urls: [],
        recency: { ...TEST_RECENCY, requested_days: 2, effective_days: 30, widened: true },
        source_quality: CLEAN_QUALITY,
        search_fill_target: 5,
      },
    })
    seedTurnState('the latest on the malaysia DAP convention')

    await research()

    expect(dbState.saved).toMatchObject({ recency: { effectiveDays: 30 } })
  })

  it('returns the window on the checkpoint, so persist_article can rebuild the report on replay', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    seedTurnState('the latest on the malaysia DAP convention')

    // ENG-276 — the checkpoint carries the gate report beside the window, in the camelCase the
    // checkpoint schema uses. `persist_article` rebuilds BOTH blocks from it on replay.
    await expect(research()).resolves.toMatchObject({
      recency: TEST_RECENCY,
      sourceQuality: CLEAN_QUALITY,
      searchFillTarget: 5,
    })
  })
})

describe('ENG-1218 — "from this video only, no web search" reads only the pasted video (durable producer)', () => {
  const VIDEO = 'https://x.com/a16z/status/2108287764303372392'
  const MESSAGE = `Write a short LinkedIn text post (no images) from this video only, no web search: ${VIDEO}`
  const okPinned = () => ({
    ok: true,
    article: {
      news_id: RESEARCHED, title: 'T', summary: 'S', sources: [{ url: VIDEO }],
      pinned_urls: [VIDEO], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 0,
    },
  })

  /** The staging call, argument for argument (Torchlight 10, 10 Oct). */
  function stagingCall() {
    return createDefaultContentEffectCapabilities().research({
      topic: 'a16z video on crypto',
      sourceUrls: [VIDEO],
      fromLibraryArticleId: 'x.com/a16z/status/2108287764303372392:video-only',
      widenSearch: 'all',
      client: fakeClient(),
      context: context(),
    })
  }

  it('the production call reaches the engine with the pasted-only rule', async () => {
    researchTopicMock.mockResolvedValue(okPinned())
    seedTurnState(MESSAGE)
    requestWordsMock.mockResolvedValue(operatorWords({ message: MESSAGE }))

    await stagingCall()

    const call = researchTopicMock.mock.calls[0][0]
    expect(call).toMatchObject({ sourceUrls: [VIDEO], pastedSourcesOnly: true })
  })

  it('review round 1 — the rule holds but the model left the link out: refused, nothing searched', async () => {
    seedTurnState(MESSAGE)
    dbState.turnState!.urls = { urls: [{ url: VIDEO, state: 'unresolved' }] }
    requestWordsMock.mockResolvedValue(operatorWords({ message: MESSAGE }))

    await expect(createDefaultContentEffectCapabilities().research({
      topic: 'a16z video on crypto',
      sourceUrls: [],
      explicitPosture: 'current_news',
      client: fakeClient(),
      context: context(),
    })).rejects.toThrow(`Call research_topic again with their link in source_urls (${VIDEO})`)
    expect(researchTopicMock).not.toHaveBeenCalled()
  })

  it('a pasted video with no such words keeps the corroboration search (unchanged)', async () => {
    researchTopicMock.mockResolvedValue(okPinned())
    const plain = `Write a short LinkedIn text post from this video: ${VIDEO}`
    seedTurnState(plain)
    requestWordsMock.mockResolvedValue(operatorWords({ message: plain }))

    await stagingCall()

    expect(researchTopicMock.mock.calls[0][0]).not.toHaveProperty('pastedSourcesOnly')
  })

  it('a failed read of the operator\'s words is retried (503), never researched with a search', async () => {
    seedTurnState(MESSAGE)
    requestWordsMock.mockResolvedValue(operatorWords({ readFailed: true }))

    await expect(stagingCall()).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE' })
    expect(researchTopicMock).not.toHaveBeenCalled()
  })
})
