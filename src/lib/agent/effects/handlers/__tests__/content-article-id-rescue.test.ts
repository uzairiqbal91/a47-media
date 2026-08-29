import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const EFFECT_ID = '20000000-0000-4000-8000-000000000002'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const ACTOR_ID = '60000000-0000-4000-8000-000000000006'
const RUN_ID = '30000000-0000-4000-8000-000000000003'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
/** The 2026-08-17 incident, exactly: the researched id with its final character changed. */
const TYPO = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f22'
const SECOND_RESEARCHED = '2beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
const OTHER_ACTOR = '60000000-0000-4000-8000-000000000099'

type NewsRow = { news_id: string; source_type?: string; publisher_id?: string }

const appendTaskEventMock = vi.fn<(input: unknown) => Promise<Record<string, unknown>>>(
  async () => ({}),
)
vi.mock('@/lib/agent/durable/task-event-store', () => ({
  appendTaskEvent: (input: unknown) => appendTaskEventMock(input),
}))

const dbState: {
  news: NewsRow[]
  turnState: Record<string, unknown> | undefined
  newsError: string | null
  taskReadFails: boolean
  lastRunArticleId: string | null
} = { news: [], turnState: undefined, newsError: null, taskReadFails: false, lastRunArticleId: null }

/** A `news` + `agent_tasks` + `runs` fake that ENFORCES the accessibility filter, so R10 is really tested. */
function fakeClient(): SupabaseClient {
  return {
    from(table: string) {
      if (table === 'runs') {
        const builder: Record<string, unknown> = {
          select: () => builder,
          eq: () => builder,
          not: () => builder,
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => ({
            data: dbState.lastRunArticleId ? { news_id: dbState.lastRunArticleId } : null,
            error: null,
          }),
        }
        return builder
      }
      if (table === 'agent_tasks') {
        const makeChain = () => {
          const chain = {
            eq: () => chain,
            order: () => chain,
            limit: () => chain,
            neq: () => chain,
            single: async () => dbState.taskReadFails
              ? { data: null, error: { message: 'agent_tasks unavailable' } }
              : { data: { input: { turnState: dbState.turnState } }, error: null },
            then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
              return Promise.resolve({ data: [], error: null }).then(resolve, reject)
            },
          }
          return chain
        }
        return {
          select: () => makeChain(),
          update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
        }
      }
      if (table === 'client_workspaces') {
        // ENG-404 U3 — the durable prepare resolves the piece's language from the workspace before
        // building the run input. This fixture is English-only, so the resolution is a no-op for
        // every assertion in this file; it is modelled rather than thrown on because the read is
        // now a real part of the path under test.
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { content_language: 'en', content_languages: ['en'] },
                error: null,
              }),
            }),
          }),
        } as never
      }
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      let articleId = ''
      let filter = ''
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (_column: string, value: string) => { articleId = value; return builder },
        or: (value: string) => { filter = value; return builder },
        maybeSingle: async () => {
          if (dbState.newsError) return { data: null, error: { message: dbState.newsError } }
          const actor = /publisher_id\.eq\.(.+)$/.exec(filter)?.[1] ?? ''
          const row = dbState.news.find((candidate) => candidate.news_id === articleId
            && (candidate.source_type === 'editorial' || candidate.publisher_id === actor))
          return { data: row ? { news_id: row.news_id } : null, error: null }
        },
      }
      return builder
    },
  } as unknown as SupabaseClient
}

vi.mock('../../executor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../executor')>()
  return { ...actual, clientForAgentEffectHandler: () => fakeClient() }
})

import { createContentEffectHandlers, type ContentEffectCapabilities } from '../content'
import type {
  AgentEffectHandlerContext,
  AgentEffectHandlerEffects,
  AgentEffectHandlerOutcome,
} from '../../executor'

function settled(outcome: AgentEffectHandlerOutcome): Record<string, unknown> {
  expect(outcome.state).toBe('succeeded')
  return (outcome as { state: 'succeeded'; result: unknown }).result as Record<string, unknown>
}

function effects(prior: Record<string, Record<string, unknown>>): AgentEffectHandlerEffects {
  return {
    beginSubmission: vi.fn(async () => undefined),
    markSubmitted: vi.fn(async () => undefined),
    markSucceeded: vi.fn(async () => undefined),
    markFailed: vi.fn(async () => undefined),
    markCancelled: vi.fn(async () => undefined),
    finalize: vi.fn(async () => undefined),
    getPriorCheckpoint: vi.fn(async (key: string) => {
      const checkpoint = prior[key]
      if (!checkpoint) throw new Error(`missing ${key}`)
      return checkpoint
    }),
  }
}

function context(
  operationKey: string,
  args: Record<string, unknown>,
  effectApi: AgentEffectHandlerEffects,
): AgentEffectHandlerContext {
  return {
    command: {
      version: 2,
      taskId: TASK_ID,
      toolCallId: 'toolu_01',
      toolName: 'generate_full_pipeline',
      toolVersion: 2,
      operationKey,
      args,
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
    operationKey,
    canonicalArgsHash: 'hash',
    maxCredits: 1,
    privateArgAllowedFields: [],
    effect: { id: EFFECT_ID, providerIdempotencyKey: 'provider-key' },
    operation: { id: '80000000-0000-4000-8000-000000000008', operationKey, state: 'claimed', externalId: null },
    effects: effectApi,
  } as unknown as AgentEffectHandlerContext
}

function pipelineArgs(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    lens_id: 'lens-1',
    format_spec_id: 'spec-1',
    modality: 'text',
    text_kind: 'article',
    format_description: 'An article on the Malaysia DAP convention',
    ...extra,
  }
}

function capabilities(): ContentEffectCapabilities {
  return {
    prepare: vi.fn(async () => ({ runId: RUN_ID })),
    generateAngles: vi.fn(async () => ({ runId: RUN_ID, angleIds: ['angle-1'] })),
    selectAngle: vi.fn(async () => ({ runId: RUN_ID, selectedAngleId: 'angle-1' })),
    buildStoryboard: vi.fn(async () => ({ runId: RUN_ID, storyboardId: 'storyboard-1' })),
    generateContent: vi.fn(async () => ({ runId: RUN_ID, contentOutputId: 'output-1' })),
    runCompliance: vi.fn(async () => ({ runId: RUN_ID, contentOutputId: 'output-1', compliancePieceId: null })),
    renderCarousel: vi.fn(async () => ({ runId: RUN_ID, contentOutputId: 'output-1', skipped: true as const })),
    synthesizeAudio: vi.fn(async () => ({ runId: RUN_ID, contentOutputId: 'output-1', skipped: true as const })),
    finalize: vi.fn(async () => ({
      checkpoint: { runId: RUN_ID, contentOutputId: 'output-1' },
      result: {
        success: true as const,
        data: {
          runId: RUN_ID,
          format: 'Text',
          reviewStatus: 'pending_review',
          article: 'DAP convention',
          gatedForApproval: false,
        },
      },
    })),
    editCarouselImage: vi.fn(),
    research: vi.fn(),
    persistArticle: vi.fn(),
    review: vi.fn(),
  } as unknown as ContentEffectCapabilities
}

/** What research recorded in `agent_tasks.input.turnState` this turn. */
function researched(articleId: string | null, outcome: 'factual' | 'unverified' = 'factual') {
  dbState.turnState = {
    urls: { urls: [] },
    research: { outcome, ...(articleId ? { articleId } : {}) },
  }
}

async function runPrepare(caps: ContentEffectCapabilities, args: Record<string, unknown>) {
  const api = effects({})
  const outcome = await createContentEffectHandlers(caps).generate_full_pipeline!(
    context('prepare', args, api),
  )
  return { checkpoint: settled(outcome), api }
}

beforeEach(() => {
  vi.clearAllMocks()
  dbState.news = [{ news_id: RESEARCHED, publisher_id: ACTOR_ID }]
  dbState.turnState = undefined
  dbState.newsError = null
  dbState.taskReadFails = false
  dbState.lastRunArticleId = null
})

describe('durable prepare — article id resolution (ENG-334 U5)', () => {
  it('AE1: rescues the incident’s one-character typo from the recorded identity', async () => {
    researched(RESEARCHED)
    const caps = capabilities()

    const { checkpoint, api } = await runPrepare(caps, pipelineArgs({ article_id: TYPO }))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].articleNewsId).toBe(RESEARCHED)
    expect(checkpoint).toMatchObject({
      runId: RUN_ID,
      articleIdRescue: { reason: 'wrong_id', suppliedArticleId: TYPO, articleId: RESEARCHED },
    })
    expect(api.markSucceeded).toHaveBeenCalledTimes(1)
    expect(appendTaskEventMock).toHaveBeenCalledTimes(1)
  })

  it('AE2: honors a different accessible article with no rescue and no correction note', async () => {
    const other = 'aaaaaaaa-a9b3-4f8a-9a06-1e0c4e5b3f21'
    dbState.news.push({ news_id: other, publisher_id: ACTOR_ID })
    researched(RESEARCHED)
    const caps = capabilities()

    const { checkpoint } = await runPrepare(caps, pipelineArgs({ article_id: other }))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].articleNewsId).toBe(other)
    expect(checkpoint).not.toHaveProperty('articleIdRescue')
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('AE3: uses the recorded identity when article_id is omitted entirely', async () => {
    researched(RESEARCHED)
    const caps = capabilities()

    const { checkpoint } = await runPrepare(caps, pipelineArgs())

    expect(vi.mocked(caps.prepare).mock.calls[0][0].articleNewsId).toBe(RESEARCHED)
    expect(checkpoint).toMatchObject({ articleIdRescue: { reason: 'omitted_id' } })
  })

  it('AE4: an omitted id with no research this turn fails with guidance, and prepares nothing', async () => {
    dbState.turnState = { urls: { urls: [] }, research: { outcome: null } }
    const caps = capabilities()

    await expect(runPrepare(caps, pipelineArgs())).rejects.toThrow(/Call research_topic first/)
    expect(caps.prepare).not.toHaveBeenCalled()
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('ENG-389: carries the last conversation article when this turn recorded nothing', async () => {
    dbState.turnState = { urls: { urls: [] }, research: { outcome: null } }
    dbState.lastRunArticleId = RESEARCHED
    const caps = capabilities()

    const { checkpoint } = await runPrepare(caps, pipelineArgs())

    expect(vi.mocked(caps.prepare).mock.calls[0][0].articleNewsId).toBe(RESEARCHED)
    expect(checkpoint).toMatchObject({
      articleIdRescue: { reason: 'conversation_carry', articleId: RESEARCHED },
    })
  })

  it('ENG-389 AE4: conversation carry does not fire when there is no last run article', async () => {
    dbState.turnState = { urls: { urls: [] }, research: { outcome: null } }
    dbState.lastRunArticleId = null
    const caps = capabilities()

    await expect(runPrepare(caps, pipelineArgs())).rejects.toThrow(/Call research_topic first/)
    expect(caps.prepare).not.toHaveBeenCalled()
  })

  it('AE5: a wrong id with nothing recorded returns the self-correcting error, not the bare not-found', async () => {
    dbState.turnState = undefined // research ran in an EARLIER turn, or not at all
    const caps = capabilities()

    await expect(runPrepare(caps, pipelineArgs({ article_id: TYPO })))
      .rejects.toThrow(/Copy article_id verbatim/)
    await expect(runPrepare(caps, pipelineArgs({ article_id: TYPO })))
      .rejects.toThrow(/Do NOT tell the operator a backend is down/)
    expect(caps.prepare).not.toHaveBeenCalled()
  })

  it('R10: an existing but inaccessible article behaves as a miss, not a hit', async () => {
    const foreign = 'ffffffff-a9b3-4f8a-9a06-1e0c4e5b3f21'
    dbState.news.push({ news_id: foreign, publisher_id: OTHER_ACTOR })
    researched(RESEARCHED)
    const caps = capabilities()

    const { checkpoint } = await runPrepare(caps, pipelineArgs({ article_id: foreign }))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].articleNewsId).toBe(RESEARCHED)
    expect(checkpoint).toMatchObject({ articleIdRescue: { suppliedArticleId: foreign } })
  })

  it('AE8: two researches in one turn — the SECOND identity is used and disclosed', async () => {
    dbState.news.push({ news_id: SECOND_RESEARCHED, publisher_id: ACTOR_ID })
    researched(SECOND_RESEARCHED)
    const caps = capabilities()

    const { checkpoint: typed } = await runPrepare(caps, pipelineArgs({ article_id: TYPO }))
    expect(typed).toMatchObject({ articleIdRescue: { articleId: SECOND_RESEARCHED } })

    const capsOmitted = capabilities()
    const { checkpoint: omitted } = await runPrepare(capsOmitted, pipelineArgs())
    expect(vi.mocked(capsOmitted.prepare).mock.calls[0][0].articleNewsId).toBe(SECOND_RESEARCHED)
    expect(omitted).toMatchObject({ articleIdRescue: { articleId: SECOND_RESEARCHED } })
  })

  it('AE10: a social-only research still rescues, and the rescue touches no trust signal', async () => {
    researched(RESEARCHED, 'unverified')
    const caps = capabilities()

    const { checkpoint } = await runPrepare(caps, pipelineArgs({ article_id: TYPO }))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].articleNewsId).toBe(RESEARCHED)
    expect(Object.keys(checkpoint.articleIdRescue as object))
      .toEqual(['reason', 'suppliedArticleId', 'articleId'])
  })

  it('fails closed and retryable when the article probe itself errors — never swaps on an unread query', async () => {
    researched(RESEARCHED)
    dbState.newsError = 'database offline'
    const caps = capabilities()

    await expect(runPrepare(caps, pipelineArgs({ article_id: TYPO })))
      .rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503 })
    expect(caps.prepare).not.toHaveBeenCalled()
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('makes an unreadable turn state retryable rather than reporting "no research ran"', async () => {
    dbState.taskReadFails = true
    const caps = capabilities()

    await expect(runPrepare(caps, pipelineArgs({ article_id: TYPO })))
      .rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503 })
  })

  it('AE11: a failure AFTER the rescue still names the corrected article to the model', async () => {
    researched(RESEARCHED)
    const caps = capabilities()
    vi.mocked(caps.prepare).mockRejectedValueOnce(new Error('House Lens not found or archived'))

    await expect(runPrepare(caps, pipelineArgs({ article_id: TYPO })))
      .rejects.toThrow(new RegExp(`House Lens not found[\\s\\S]*${RESEARCHED}`))
  })

  it('AE11: a failure eight operations later also names it, read back off the checkpoint', async () => {
    const caps = capabilities()
    vi.mocked(caps.generateContent).mockRejectedValueOnce(new Error('provider timeout'))
    const api = effects({
      prepare: {
        runId: RUN_ID,
        articleIdRescue: { reason: 'wrong_id', suppliedArticleId: TYPO, articleId: RESEARCHED },
      },
    })

    await expect(createContentEffectHandlers(caps).generate_full_pipeline!(
      context('generate-content', pipelineArgs({ article_id: TYPO }), api),
    )).rejects.toThrow(new RegExp(`provider timeout[\\s\\S]*${RESEARCHED}`))
  })
})

describe('durable finalize — the disclosure the model actually reads (R5)', () => {
  it('carries the rescue block into the finalize payload', async () => {
    const caps = capabilities()
    const api = effects({
      prepare: {
        runId: RUN_ID,
        articleIdRescue: { reason: 'wrong_id', suppliedArticleId: TYPO, articleId: RESEARCHED },
      },
      'generate-content': { runId: RUN_ID, contentOutputId: 'output-1' },
    })

    const outcome = await createContentEffectHandlers(caps).generate_full_pipeline!(
      context('finalize', pipelineArgs({ article_id: TYPO }), api),
    )

    const result = settled(outcome) as unknown as { data: Record<string, unknown> }
    expect(result.data.articleIdRescue).toMatchObject({
      corrected: true,
      reason: 'wrong_id',
      suppliedArticleId: TYPO,
      articleId: RESEARCHED,
    })
    expect(String((result.data.articleIdRescue as { note: string }).note)).toContain(RESEARCHED)
    expect(vi.mocked(api.finalize).mock.calls[0]![0]).toBe(settled(outcome))
  })

  it('replays a prepare checkpoint recorded BEFORE this change, with no rescue field at all', async () => {
    const caps = capabilities()
    const api = effects({
      prepare: { runId: RUN_ID },
      'generate-content': { runId: RUN_ID, contentOutputId: 'output-1' },
    })

    const outcome = await createContentEffectHandlers(caps).generate_full_pipeline!(
      context('finalize', pipelineArgs({ article_id: RESEARCHED }), api),
    )

    const result = settled(outcome) as unknown as { data: Record<string, unknown> }
    expect(result.data).not.toHaveProperty('articleIdRescue')
    expect(result.data.runId).toBe(RUN_ID)
  })

  it('finalizes normally when the prepare checkpoint cannot be read at all', async () => {
    const caps = capabilities()
    const api = effects({ 'generate-content': { runId: RUN_ID, contentOutputId: 'output-1' } })

    const outcome = await createContentEffectHandlers(caps).generate_full_pipeline!(
      context('finalize', pipelineArgs({ article_id: RESEARCHED }), api),
    )

    expect((settled(outcome) as unknown as { success: boolean }).success).toBe(true)
  })
})
