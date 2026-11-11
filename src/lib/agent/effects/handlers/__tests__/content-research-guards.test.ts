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
 * The counter is `public.claim_research_call`, proven on real Postgres in
 * `__tests__/integration/research-call-claim.test.ts` (the first production turn after a
 * per-process limiter reached this handler fanned six calls across instances and refused none).
 * This suite proves the WIRING only: the function is called with the task, the tool call and the
 * effect; it is not called on a refused pin or an unattended turn; its decision reaches the model
 * as the rate-limit text with no fetch. So the stand-in is a scripted queue of decisions, never a
 * re-implementation of the rules — a mock that always allows is exactly how the inline suite
 * stayed green while production ran unthrottled.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const EFFECT_ID = '20000000-0000-4000-8000-000000000002'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
const ASKED_URL = 'https://www.instagram.com/reel/C0ambiguous/'

const researchTopicMock = vi.fn()
vi.mock('@/lib/ai/research-topic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/research-topic')>()),
  researchTopicToArticle: (...args: unknown[]) => researchTopicMock(...args),
}))
// ENG-1218 — a call pinning a link reads the operator's words (did they rule out a search?). This
// fake has no `agent_tasks` messages; the operator here said nothing about searching.
vi.mock('@/lib/content/operator-brief', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorRequestWords: vi.fn(async () => ({
    brief: null, context: null, plannedHeadline: null, message: 'Make a post from this link', requestMessages: [],
    earlierMessages: [], requestAnswers: [], conversationAnswers: [], readFailed: false,
  })),
}))

const dbState: { turnState: Record<string, unknown> | undefined; saved: Record<string, unknown> | null } = {
  turnState: undefined,
  saved: null,
}

type ClaimArgs = { p_task_id: string; p_tool_call_id: string; p_effect_id: string; p_max_calls: number; p_window_seconds: number }
const rpcState: { calls: ClaimArgs[]; decisions: Array<{ allowed: boolean; retry_after_sec: number }> } = { calls: [], decisions: [] }

/** Next decisions the function will hand back; when the queue is empty the call is allowed. */
function scriptDecisions(...decisions: Array<{ allowed: boolean; retry_after_sec: number }>) {
  rpcState.decisions.push(...decisions)
}

function fakeClient(): SupabaseClient {
  return {
    async rpc(fn: string, args: ClaimArgs) {
      if (fn !== 'claim_research_call') throw new Error(`unexpected rpc ${fn}`)
      rpcState.calls.push(args)
      const decision = rpcState.decisions.shift() ?? { allowed: true, retry_after_sec: 0 }
      return { data: [{ ...decision, prior_calls: 0 }], error: null }
    },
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
          // ENG-1928 — the save is guarded on the stored watch count; one caller always wins.
          const written = { select: async () => ({ data: [{ id: 'task' }], error: null }) }
          return { eq: () => ({ eq: () => ({ is: () => written, eq: () => written }) }) }
        },
      }
    },
  } as unknown as SupabaseClient
}

import { createTurnRecencyState } from '@/lib/agent/agent-tools'
import { RESEARCH_TOPIC_CALLS_PER_MINUTE, RESEARCH_TOPIC_WINDOW_MS } from '@/lib/ai/research-rate-limit'
vi.mock('../../executor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../executor')>()),
  clientForAgentEffectHandler: () => fakeClient(),
}))
import { createContentEffectHandlers, createDefaultContentEffectCapabilities } from '../content'
import type { AgentEffectHandlerContext } from '../../executor'

let toolCallSeq = 0

function context(actorUserId: string, triggerType: string | null = 'chat'): AgentEffectHandlerContext {
  toolCallSeq += 1
  return {
    command: {
      version: 1,
      taskId: TASK_ID,
      toolCallId: `toolu_${String(toolCallSeq).padStart(3, '0')}`,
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
    effect: { id: EFFECT_ID, providerIdempotencyKey: 'provider-key' },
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
  dbState.turnState = undefined
  dbState.saved = null
  rpcState.calls = []
  rpcState.decisions = []
  toolCallSeq = 0
  researchTopicMock.mockResolvedValue(OK_ARTICLE)
})

describe('durable research — the asked-URL refusal (ENG-573 / ENG-176 R26)', () => {
  it('refuses to pin a URL the operator was promised a question about, before anything is fetched or counted', async () => {
    seedTurnState([{ url: ASKED_URL, state: 'asked' }])

    await expect(research('actor-asked-1', [ASKED_URL])).rejects.toThrow(/Ask the operator first/)

    expect(researchTopicMock).not.toHaveBeenCalled()
    // Nothing was read, so nothing changed state — the URL stays `asked` and the turn is untouched.
    expect(dbState.saved).toBeNull()
    // …and the refused pin spent no slot: the counter was never consulted.
    expect(rpcState.calls).toHaveLength(0)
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
  it('claims in the database with the task, the tool call, the effect and the budget, before fetching', async () => {
    seedTurnState()

    await expect(research('actor-rate-1')).resolves.toMatchObject({ articleId: RESEARCHED })

    expect(rpcState.calls).toEqual([{
      p_task_id: TASK_ID,
      p_tool_call_id: 'toolu_001',
      p_effect_id: EFFECT_ID,
      p_max_calls: RESEARCH_TOPIC_CALLS_PER_MINUTE,
      p_window_seconds: RESEARCH_TOPIC_WINDOW_MS / 1000,
    }])
  })

  it('a refused decision reaches the model as the rate-limit text, and nothing is fetched', async () => {
    seedTurnState()
    scriptDecisions({ allowed: false, retry_after_sec: 48 })

    await expect(research('actor-rate-2'))
      .rejects.toThrow('Research is rate-limited right now — wait about 48s before researching another topic.')
    expect(researchTopicMock).not.toHaveBeenCalled()
    // Refused before the turn state was touched: no URL marks, no outcome.
    expect(dbState.saved).toBeNull()
  })

  it('a six-call burst — the production turn — surfaces exactly the decisions the database made', async () => {
    seedTurnState()
    // What the locked function returns for six parallel claims: five allowed, the sixth over budget.
    scriptDecisions(
      ...Array.from({ length: RESEARCH_TOPIC_CALLS_PER_MINUTE }, () => ({ allowed: true, retry_after_sec: 0 })),
      { allowed: false, retry_after_sec: 57 },
    )

    const outcomes = await Promise.allSettled(Array.from({ length: 6 }, () => research('actor-burst')))

    const refused = outcomes.filter((o) => o.status === 'rejected')
    expect(refused).toHaveLength(1)
    expect((refused[0] as PromiseRejectedResult).reason.message).toMatch(/rate-limited right now — wait about 57s/)
    expect(researchTopicMock).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE)
    expect(rpcState.calls).toHaveLength(6)
  })

  it('does not throttle an unattended turn — a morning routine runs as the owner, with nobody to wait', async () => {
    seedTurnState()
    scriptDecisions({ allowed: false, retry_after_sec: 60 })

    // Five routines for one owner dispatched together, then a sixth: none is a person at a
    // keyboard, and the scheduler already bounds them. The counter is never consulted.
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE + 1; i += 1) {
      await expect(research('actor-owner-1', [], 'automation')).resolves.toMatchObject({ articleId: RESEARCHED })
    }
    await expect(research('actor-owner-1', [], 'cron')).resolves.toMatchObject({ articleId: RESEARCHED })
    expect(rpcState.calls).toHaveLength(0)
    expect(researchTopicMock).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE + 2)
  })

  it('lets an unattended turn research a link classified as asked — nobody can be asked, nothing would release it', async () => {
    seedTurnState([{ url: ASKED_URL, state: 'asked' }])

    await expect(research('actor-owner-2', [ASKED_URL], 'automation')).resolves.toMatchObject({ articleId: RESEARCHED })
    expect(researchTopicMock).toHaveBeenCalledTimes(1)
  })

  it('treats a task row with no trigger type as chat — the database default — and consults the counter', async () => {
    seedTurnState()
    scriptDecisions({ allowed: false, retry_after_sec: 12 })

    await expect(research('actor-legacy', [], null)).rejects.toThrow(/rate-limited/)
    expect(rpcState.calls).toHaveLength(1)
  })
})

describe('ENG-714 — the pasted-link gate on the durable pipeline handler', () => {
  const ASKED = 'https://example.com/asked-about'
  function pipelineContext(): AgentEffectHandlerContext {
    return {
      ...context('actor-gate-1'),
      command: {
        version: 1, taskId: TASK_ID, toolCallId: 'toolu_gate', toolName: 'generate_full_pipeline', toolVersion: 1,
        operationKey: 'prepare',
        args: { article_id: 'article-1', lens_id: 'lens-1', format_spec_id: 'spec-1', modality: 'text', format_description: 'a short update' },
      },
      operationKey: 'prepare',
      operation: { id: '80000000-0000-4000-8000-000000000008', operationKey: 'prepare', state: 'claimed', externalId: null },
      effects: {
        beginSubmission: vi.fn(async () => undefined), markSubmitted: vi.fn(async () => undefined),
        markSucceeded: vi.fn(async () => undefined), markFailed: vi.fn(async () => undefined),
        markCancelled: vi.fn(async () => undefined), finalize: vi.fn(async () => undefined),
        getPriorCheckpoint: vi.fn(async () => { throw new Error('none') }),
      } as never,
    } as unknown as AgentEffectHandlerContext
  }
  const caps = () => ({ prepare: vi.fn(async () => ({ runId: 'run-1' })) }) as never

  it('refuses to prepare a piece while a pasted link is still an open question — the same words as the inline gate, before any run row', async () => {
    seedTurnState([{ url: ASKED, state: 'asked' }])
    const capabilities = caps()
    await expect(createContentEffectHandlers(capabilities).generate_full_pipeline!(pipelineContext()))
      .rejects.toThrow(/not resolved[\s\S]*is this a SOURCE to write from/)
    expect((capabilities as { prepare: ReturnType<typeof vi.fn> }).prepare).not.toHaveBeenCalled()
  })

  it('a link that was read does not block — the handler goes on to resolve the article', async () => {
    seedTurnState([{ url: ASKED, state: 'read' }])
    const message = await createContentEffectHandlers(caps()).generate_full_pipeline!(pipelineContext()).then(
      () => 'resolved',
      (error: Error) => error.message,
    )
    expect(message).not.toMatch(/not resolved/)
  })

  it('ENG-1958 — an audio "fast-cut podcast trailer" of a pasted YouTube link is refused toward make_reel, before any run row', async () => {
    seedTurnState([{ url: 'https://www.youtube.com/watch?v=D76BdIPTfGw', state: 'read' }])
    const capabilities = caps()
    const ctx = pipelineContext()
    ;(ctx.command as { args: Record<string, unknown> }).args = {
      article_id: 'article-1', modality: 'audio',
      format_description: 'A 30-second podcast trailer drawn from the supplied Kenn Ricci interview',
      instructions: 'Fast-cut trailer with quick cuts and music.',
    }
    await expect(createContentEffectHandlers(capabilities).generate_full_pipeline!(ctx)).rejects.toThrow(/make_reel/)
    expect((capabilities as { prepare: ReturnType<typeof vi.fn> }).prepare).not.toHaveBeenCalled()
  })
})

describe('ENG-714 — which research failures mark the operator\'s link refused', () => {
  const LINK = 'https://example.com/pasted'
  it('an outage is not a fact about the link: the URL stays as it was', async () => {
    seedTurnState([{ url: LINK, state: 'unresolved' }])
    researchTopicMock.mockResolvedValue({ ok: false, reason: 'backend_unavailable', error: 'Search is temporarily unavailable' })
    await research('actor-mark-1', [LINK]).catch(() => undefined)
    const saved = dbState.saved as { urls?: { urls: Array<{ url: string; state: string }> } } | null
    const tracked = saved?.urls?.urls.find((u) => u.url === LINK)
    expect(tracked?.state ?? 'unresolved').not.toBe('refused')
  })

  it('a pinned read that failed does mark it, with the reason', async () => {
    seedTurnState([{ url: LINK, state: 'unresolved' }])
    researchTopicMock.mockResolvedValue({ ok: false, reason: 'pinned_read_failed', error: 'I could not read this link: 403' })
    await research('actor-mark-2', [LINK]).catch(() => undefined)
    const saved = dbState.saved as { urls?: { urls: Array<{ url: string; state: string; detail?: string }> } } | null
    const tracked = saved?.urls?.urls.find((u) => u.url === LINK)
    expect(tracked?.state).toBe('refused')
    expect(tracked?.detail).toContain('403')
  })
})
