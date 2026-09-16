/**
 * ENG-573, durable half — the two pre-fetch guards on `research_topic` run on the handler live chat
 * actually uses, not only in the inline twin.
 *
 * Before this, `checkRateLimit` had zero hits in `content.ts` and nothing refused an `asked` URL:
 * 301 research syntheses in one production week, none throttled, and an ambiguous pasted link
 * could be pinned, charged and cited before the operator was asked anything. The inline copy is
 * covered in `research-topic-guards.test.ts`; both exist because a guard on only one producer is
 * no guard at all.
 *
 * The rate limiter is the REAL in-memory one on purpose — a mock that always allows is exactly how
 * the inline suite stayed green while production ran unthrottled. Each test uses its own actor id so
 * the module-scoped buckets cannot leak between cases.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
const ASKED_URL = 'https://www.instagram.com/reel/C0ambiguous/'

const researchTopicMock = vi.fn()
vi.mock('@/lib/ai/research-topic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/research-topic')>()),
  researchTopicToArticle: (...args: unknown[]) => researchTopicMock(...args),
}))

const dbState: { turnState: Record<string, unknown> | undefined; saved: Record<string, unknown> | null } = {
  turnState: undefined,
  saved: null,
}

function fakeClient(): SupabaseClient {
  return {
    from(table: string) {
      if (table !== 'agent_tasks') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: async () => ({ data: { input: { turnState: dbState.turnState } }, error: null }),
            }),
          }),
        }),
        update: (payload: { input: Record<string, unknown> }) => {
          dbState.saved = payload.input.turnState as Record<string, unknown>
          dbState.turnState = dbState.saved
          return { eq: () => ({ eq: async () => ({ error: null }) }) }
        },
      }
    },
  } as unknown as SupabaseClient
}

import { createTurnRecencyState } from '@/lib/agent/agent-tools'
import { RESEARCH_TOPIC_CALLS_PER_MINUTE } from '@/lib/ai/research-rate-limit'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'
import { createDefaultContentEffectCapabilities } from '../content'
import type { AgentEffectHandlerContext } from '../../executor'

function context(actorUserId: string, triggerType: string | null = 'chat'): AgentEffectHandlerContext {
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
      actorUserId,
      conversationId: '70000000-0000-4000-8000-000000000007',
      runtime: 'workflow-agent-v1',
      status: 'running',
      cancelRequestedAt: null,
      triggerType,
    },
    workspaceId: WORKSPACE_ID,
    actorUserId,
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
function research(actorUserId: string, sourceUrls: string[] = [], triggerType: string | null = 'chat') {
  return createDefaultContentEffectCapabilities().research({
    topic: 'Malaysia DAP convention',
    sourceUrls,
    explicitPosture: 'current_news',
    client: fakeClient(),
    context: context(actorUserId, triggerType),
  })
}

function seedTurnState(urls: Array<{ url: string; state: string }> = []) {
  dbState.turnState = {
    urls: { urls },
    research: { outcome: null, articleId: null },
    recency: {
      ...createTurnRecencyState('Malaysia DAP convention', 'Asia/Kuala_Lumpur', new Date('2026-09-17T04:00:00.000Z')),
    },
  }
}

const OK_ARTICLE = {
  ok: true,
  article: {
    news_id: RESEARCHED,
    title: 'DAP convention',
    summary: 'S',
    sources: [{ url: 'https://reuters.com/x', title: 'T' }],
    pinned_urls: [],
    recency: {
      requested_days: 7,
      effective_days: 7,
      widened: false,
      newest_source_date: null,
      posture: 'current_news' as const,
      forced_news: false,
    },
    source_quality: {
      dropped_count: 0,
      reasons: [] as const,
      refill_ran: false,
      refill_skipped_no_budget: false,
      final_searched_count: 1,
    },
    search_fill_target: 5,
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimitForTests()
  dbState.turnState = undefined
  dbState.saved = null
  researchTopicMock.mockResolvedValue(OK_ARTICLE)
})

describe('durable research — the asked-URL refusal (ENG-573 / ENG-176 R26)', () => {
  it('refuses to pin a URL the operator was promised a question about, before anything is fetched', async () => {
    seedTurnState([{ url: ASKED_URL, state: 'asked' }])

    await expect(research('actor-asked-1', [ASKED_URL])).rejects.toThrow(/Ask the operator first/)

    expect(researchTopicMock).not.toHaveBeenCalled()
    // Nothing was read, so nothing changed state — the URL stays `asked` and the turn is untouched.
    expect(dbState.saved).toBeNull()
  })

  it('names only the asked URL — a resolved one on the same call is left out of the refusal', async () => {
    const readUrl = 'https://reuters.com/world/settled'
    seedTurnState([
      { url: ASKED_URL, state: 'asked' },
      { url: readUrl, state: 'read' },
    ])

    const message = await research('actor-asked-2', [readUrl, ASKED_URL]).then(
      () => { throw new Error('expected a refusal') },
      (error: Error) => error.message,
    )
    expect(message).toContain(ASKED_URL)
    expect(message).not.toContain(readUrl)
    // Singular wording: one link was asked about, not two.
    expect(message).toContain('this link is')
    expect(researchTopicMock).not.toHaveBeenCalled()
  })

  it('lets a URL through once it is no longer asked', async () => {
    seedTurnState([{ url: ASKED_URL, state: 'read' }])

    await expect(research('actor-asked-3', [ASKED_URL])).resolves.toMatchObject({ articleId: RESEARCHED })
    expect(researchTopicMock).toHaveBeenCalledTimes(1)
  })
})

describe('durable research — the per-operator rate limit (ENG-573 / U12 R24)', () => {
  it(`allows ${RESEARCH_TOPIC_CALLS_PER_MINUTE} calls in a minute and refuses the next, without fetching`, async () => {
    seedTurnState()
    const actor = 'actor-rate-1'

    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE; i += 1) {
      await expect(research(actor)).resolves.toMatchObject({ articleId: RESEARCHED })
    }
    expect(researchTopicMock).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE)

    await expect(research(actor)).rejects.toThrow(/Research is rate-limited right now — wait about \d+s/)
    // The refused call never reached the search — no fetch, no charge.
    expect(researchTopicMock).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE)
  })

  it('counts per operator — another actor is not throttled by the first one’s burst', async () => {
    seedTurnState()
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE; i += 1) await research('actor-rate-2a')
    await expect(research('actor-rate-2a')).rejects.toThrow(/rate-limited/)

    await expect(research('actor-rate-2b')).resolves.toMatchObject({ articleId: RESEARCHED })
  })

  it('does not throttle an unattended turn — a morning routine runs as the owner, with nobody to wait', async () => {
    seedTurnState()
    const owner = 'actor-owner-1'

    // Five routines for one owner dispatched together, then a sixth: none is a person at a
    // keyboard, and the scheduler already bounds them.
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE + 1; i += 1) {
      await expect(research(owner, [], 'automation')).resolves.toMatchObject({ articleId: RESEARCHED })
    }
    await expect(research(owner, [], 'cron')).resolves.toMatchObject({ articleId: RESEARCHED })
    expect(researchTopicMock).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE + 2)
  })

  it('lets an unattended turn research a link classified as asked — nobody can be asked, nothing would release it', async () => {
    seedTurnState([{ url: ASKED_URL, state: 'asked' }])

    await expect(research('actor-owner-2', [ASKED_URL], 'automation')).resolves.toMatchObject({ articleId: RESEARCHED })
    expect(researchTopicMock).toHaveBeenCalledTimes(1)
  })

  it('treats a task row with no trigger type as chat — the database default — and throttles it', async () => {
    seedTurnState()
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE; i += 1) await research('actor-legacy', [], null)
    await expect(research('actor-legacy', [], null)).rejects.toThrow(/rate-limited/)
  })

  it('an asked-URL refusal does not spend a rate-limit slot', async () => {
    seedTurnState([{ url: ASKED_URL, state: 'asked' }])
    const actor = 'actor-rate-3'

    // Refused on the asked URL, many times over — none of these should count.
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE + 2; i += 1) {
      await expect(research(actor, [ASKED_URL])).rejects.toThrow(/Ask the operator first/)
    }

    // The operator still has their full budget for a plain research call.
    await expect(research(actor)).resolves.toMatchObject({ articleId: RESEARCHED })
  })
})
