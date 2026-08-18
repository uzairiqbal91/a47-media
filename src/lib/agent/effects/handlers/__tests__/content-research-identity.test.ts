/**
 * ENG-334 U2, durable half — `research_topic` records the created article's identity into the turn
 * state that `generate_full_pipeline` later reads.
 *
 * The local executor's copy is covered by `research-outcome-state.test.ts`. This one drives the
 * PRODUCTION capability, because live chat runs the durable handlers and a rescue that only the
 * local path can arm is no rescue at all.
 */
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

vi.mock('../../executor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../executor')>()
  return { ...actual, clientForAgentEffectHandler: () => fakeClient() }
})

import { createDefaultContentEffectCapabilities } from '../content'
import type { AgentEffectHandlerContext } from '../../executor'

function context(): AgentEffectHandlerContext {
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
function research(sourceUrls: string[] = []) {
  return createDefaultContentEffectCapabilities().research({
    topic: 'Malaysia DAP convention',
    sourceUrls,
    explicitPosture: 'current_news',
    client: fakeClient(),
    context: context(),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  dbState.turnState = undefined
  dbState.saved = null
})

describe('durable research — recording the article identity (ENG-334 U2)', () => {
  it('saves the created article’s identity alongside the outcome', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: {
        news_id: RESEARCHED,
        title: 'DAP convention',
        summary: 'S',
        sources: [{ url: 'https://reuters.com/x', title: 'T' }],
        pinned_urls: [],
      },
    })

    const result = await research()

    expect(result.articleId).toBe(RESEARCHED)
    expect(dbState.saved).toMatchObject({ research: { outcome: 'factual', articleId: RESEARCHED } })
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

  it('AE8 (KD8): a second successful research overwrites the first identity', async () => {
    const second = '2beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: RESEARCHED, title: 'A', summary: 'S', sources: [{ url: 'https://a.com' }], pinned_urls: [] },
    })
    await research()
    expect(dbState.saved).toMatchObject({ research: { articleId: RESEARCHED } })

    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: second, title: 'B', summary: 'S', sources: [{ url: 'https://b.com' }], pinned_urls: [] },
    })
    await research()

    expect(dbState.saved).toMatchObject({ research: { articleId: second } })
  })

  it('writes state the strict persisted schema accepts — a throw here fails the research step', async () => {
    // `saveAgentTurnState` calls `.parse()`. If the identity were not declared in
    // `persistedTurnStateSchema`, this write would throw and no research would ever settle.
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: { news_id: RESEARCHED, title: 'T', summary: 'S', sources: [{ url: 'https://a.com' }], pinned_urls: [] },
    })

    await expect(research()).resolves.toMatchObject({ articleId: RESEARCHED })
  })
})
