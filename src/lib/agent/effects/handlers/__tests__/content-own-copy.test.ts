/**
 * ENG-893 — the durable `generate_full_pipeline` prepare (the path production chat runs): a
 * storytelling / opinion carousel from the operator's own copy is prepared with their draft as the
 * grounding article, whatever research found, and never on an earlier article of the conversation.
 * A plain news request with no sources still stops; ENG-890's hook-plus-research carousel still runs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { AURUM_DRAFT, AURUM_N26_MESSAGE } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const ACTOR_ID = '60000000-0000-4000-8000-000000000006'
const RUN_ID = '30000000-0000-4000-8000-000000000003'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
const EARLIER_ARTICLE = '9beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f29'
const EDGE_SOURCE = {
  url: 'https://theedgemalaysia.com/node/771234',
  title: 'Three companies set for ACE Market debuts on Bursa Malaysia',
  source_name: 'The Edge Malaysia',
  excerpt: 'Butterfield FB plans to raise RM72 million in its ACE Market listing on Bursa Malaysia.',
  excerpt_v: 2,
}
const EDGE_RESEARCH = {
  news_id: RESEARCHED,
  publisher_id: ACTOR_ID,
  source_type: 'user_topic',
  title: 'Three companies set for ACE Market debuts on Bursa Malaysia',
  summary: 'Three ACE listings.',
  sources: [EDGE_SOURCE],
  deep_research_article: 'Three ACE Market debuts on Bursa Malaysia.',
}

vi.mock('@/lib/agent/durable/task-event-store', () => ({ appendTaskEvent: vi.fn(async () => ({})) }))

const operator = vi.hoisted(() => ({ message: '', readFailed: false, missing: false }))
vi.mock('@/lib/content/operator-brief', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/operator-brief')>()
  return {
    ...actual,
    loadOperatorWords: vi.fn(async () => (operator.missing ? null : {
      brief: actual.composeOperatorBrief({ message: operator.message }),
      context: null,
      plannedHeadline: null,
      message: operator.message,
      requestMessages: [],
      earlierMessages: [],
      requestAnswers: [],
      conversationAnswers: [],
      readFailed: operator.readFailed,
    })),
  }
})

type Row = Record<string, unknown>
const db: {
  news: Row[]
  inserted: Row[]
  turnState: Row | undefined
  lastRunArticleId: string | null
  /** Fail only the fallback check's read (`select('source_type')`). */
  sourceTypeReadFails: boolean
} = {
  news: [],
  inserted: [],
  turnState: undefined,
  lastRunArticleId: null,
  sourceTypeReadFails: false,
}

const detailOf = (row: Row) => (row.article_detail_json as { own_copy?: Row } | undefined)?.own_copy ?? {}

function fakeClient(): SupabaseClient {
  return {
    from(table: string) {
      if (table === 'runs') {
        const builder: Row = {
          select: () => builder,
          eq: () => builder,
          not: () => builder,
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => ({ data: db.lastRunArticleId ? { news_id: db.lastRunArticleId } : null, error: null }),
        }
        return builder
      }
      if (table === 'agent_tasks') {
        const chain: Row = {
          eq: () => chain,
          order: () => chain,
          limit: () => chain,
          neq: () => chain,
          single: async () => ({ data: { input: { turnState: db.turnState } }, error: null }),
          then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
            return Promise.resolve({ data: [], error: null }).then(resolve, reject)
          },
        }
        return { select: () => chain, update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }
      }
      if (table === 'client_workspaces') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { content_language: 'en', content_languages: ['en'] }, error: null }) }) }),
        }
      }
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      const filters: Array<[string, unknown]> = []
      let privacy = ''
      let columns = ''
      const all = () => [...db.news, ...db.inserted]
      const cell = (row: Row, column: string) => {
        if (column === 'article_detail_json->own_copy->>key') return detailOf(row).key
        if (column === 'article_detail_json->own_copy->>conversation') return detailOf(row).conversation
        return row[column]
      }
      const matching = () => {
        const actor = /publisher_id\.eq\.(.+)$/.exec(privacy)?.[1]
        return all().filter((row) => filters.every(([column, value]) => cell(row, column) === value)
          && (!actor || row.source_type === 'editorial' || row.publisher_id === actor))
      }
      const failure = { data: null, error: { message: 'news unavailable' } }
      const fails = () => db.sourceTypeReadFails && columns === 'source_type'
      const builder: Row = {
        select: (selected: string) => { columns = selected; return builder },
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
        or: (value: string) => { privacy = value; return builder },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => (fails() ? failure : { data: matching()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: matching(), error: null }),
        insert: async (row: Row) => {
          db.inserted.push(row)
          return { error: null }
        },
        update: () => ({ eq: async () => ({ error: null }) }),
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
import type { AgentEffectHandlerContext, AgentEffectHandlerEffects } from '../../executor'

function effects(): AgentEffectHandlerEffects {
  return {
    beginSubmission: vi.fn(async () => undefined),
    markSubmitted: vi.fn(async () => undefined),
    markSucceeded: vi.fn(async () => undefined),
    markFailed: vi.fn(async () => undefined),
    markCancelled: vi.fn(async () => undefined),
    finalize: vi.fn(async () => undefined),
    getPriorCheckpoint: vi.fn(async (key: string) => { throw new Error(`missing ${key}`) }),
  }
}

function context(args: Row): AgentEffectHandlerContext {
  return {
    command: { version: 2, taskId: TASK_ID, toolCallId: 'toolu_01', toolName: 'generate_full_pipeline', toolVersion: 2, operationKey: 'prepare', args },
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
    operationKey: 'prepare',
    canonicalArgsHash: 'hash',
    maxCredits: 1,
    privateArgAllowedFields: [],
    effect: { id: '20000000-0000-4000-8000-000000000002', providerIdempotencyKey: 'provider-key' },
    operation: { id: '80000000-0000-4000-8000-000000000008', operationKey: 'prepare', state: 'claimed', externalId: null },
    effects: effects(),
  } as unknown as AgentEffectHandlerContext
}

function capabilities(): ContentEffectCapabilities {
  return { prepare: vi.fn(async () => ({ runId: RUN_ID })) } as unknown as ContentEffectCapabilities
}

const STORY_ARGS = {
  lens_id: 'lens-1',
  format_spec_id: 'spec-carousel-7',
  modality: 'carousel',
  format_description: 'A thought-provoking storytelling-style carousel for Aurum Story',
  instructions: "Use the operator's sample copy as the creative basis.",
  operator_copy: AURUM_DRAFT,
}

/** A turn whose LATEST research found `articleId` (verified) or nothing. */
function turn(outcome: 'factual' | 'unverified' | null, articleId?: string) {
  db.turnState = {
    urls: { urls: [] },
    research: {
      outcome,
      ...(articleId ? { articleId } : {}),
      ...(outcome ? { latest: { articleId: articleId ?? null, verified: outcome === 'factual' && Boolean(articleId) } } : {}),
    },
  }
}

async function prepare(args: Row) {
  const caps = capabilities()
  await createContentEffectHandlers(caps).generate_full_pipeline!(context(args))
  return vi.mocked(caps.prepare).mock.calls[0][0]
}

async function refused(args: Row) {
  const caps = capabilities()
  const outcome = createContentEffectHandlers(caps).generate_full_pipeline!(context(args))
  return { outcome, caps }
}

beforeEach(() => {
  vi.clearAllMocks()
  operator.message = AURUM_N26_MESSAGE
  operator.readFailed = false
  operator.missing = false
  db.news = []
  db.inserted = []
  db.turnState = undefined
  db.lastRunArticleId = null
  db.sourceTypeReadFails = false
})

describe('Stephanie\'s draft (Aurum n=26)', () => {
  it('research found nothing → the run is prepared on her draft, with no sources and no rescue', async () => {
    turn('unverified')
    const input = await prepare(STORY_ARGS)

    expect(db.inserted).toHaveLength(1)
    expect(input.articleNewsId).toBe(db.inserted[0].news_id)
    expect(db.inserted[0]).toMatchObject({ source_type: 'operator_copy', sources: [], publisher_id: ACTOR_ID, editor_approved: false })
    expect(input.formatIntent).toMatchObject({ modality: 'carousel', operatorCopy: AURUM_DRAFT })
    expect((input as { articleIdRescue?: unknown }).articleIdRescue).toBeNull()
  })

  it('never lands on an earlier article of the conversation: how the Aurum retry became an IPO explainer', async () => {
    turn(null)
    db.lastRunArticleId = EARLIER_ARTICLE
    db.news.push({ news_id: EARLIER_ARTICLE, publisher_id: ACTOR_ID, sources: [EDGE_SOURCE], deep_research_article: 'IPO proceeds.' })
    const input = await prepare(STORY_ARGS)
    expect(input.articleNewsId).not.toBe(EARLIER_ARTICLE)
    expect(db.inserted[0].sources).toEqual([])
  })

  it('research A verified, then research B found nothing → the piece does NOT cite A', async () => {
    db.turnState = {
      urls: { urls: [] },
      // `outcome` and `articleId` are sticky toward A; only `latest` says what B found.
      research: { outcome: 'factual', articleId: RESEARCHED, latest: { articleId: null, verified: false } },
    }
    db.news.push(EDGE_RESEARCH)
    await prepare(STORY_ARGS)
    expect(db.inserted[0].sources).toEqual([])
  })

  it('reads the operator\'s brief once and hands it to prepare', async () => {
    turn('unverified')
    const input = await prepare(STORY_ARGS)
    expect(input.operatorBrief?.brief).toContain('storytelling')
  })

  it('a call refused by a free validation mints no grounding row', async () => {
    turn('unverified')
    const { outcome } = await refused({ ...STORY_ARGS, end_card: true, target_slides: 1 })
    await expect(outcome).rejects.toThrow(/end_card needs at least 2 slides/)
    expect(db.inserted).toHaveLength(0)
  })

  it('research found one supporting source about the draft → it is attached to the grounding article', async () => {
    turn('factual', RESEARCHED)
    db.news.push(EDGE_RESEARCH)
    const input = await prepare(STORY_ARGS)
    expect(input.articleNewsId).toBe(db.inserted[0].news_id)
    expect(db.inserted[0].sources).toEqual([EDGE_SOURCE])
  })
})

describe('the existing protection stands, and ENG-890 still runs', () => {
  it('a plain news request with no sources still stops: nothing is prepared, nothing is created', async () => {
    operator.message = 'Make a news carousel on the latest Bursa Malaysia IPOs'
    turn('unverified')
    const { outcome, caps } = await refused({
      lens_id: 'lens-1',
      format_spec_id: 'spec-carousel-7',
      modality: 'carousel',
      format_description: 'A news carousel on the latest Bursa Malaysia IPOs',
    })
    await expect(outcome).rejects.toThrow(/Call research_topic first/)
    expect(caps.prepare).not.toHaveBeenCalled()
    expect(db.inserted).toHaveLength(0)
  })

  it('ENG-890\'s news carousel with a one-line hook plus research is accepted, exactly as before', async () => {
    const hook = 'What changes on Monday morning after you list?'
    operator.message = `A news carousel on what listing means. Open with "${hook}"`
    turn('factual', RESEARCHED)
    db.news.push(EDGE_RESEARCH)
    const input = await prepare({ ...STORY_ARGS, format_description: 'A news carousel on listing', instructions: '', operator_copy: hook })
    expect(input.articleNewsId).toBe(RESEARCHED)
    expect(input.formatIntent).toMatchObject({ operatorCopy: hook })
    expect(db.inserted).toHaveLength(0)
  })

  it('a storytelling ask with only a hook, plus research, is ENG-890\'s path too: built on the research, not refused', async () => {
    const hook = 'What changes on Monday morning after you list?'
    operator.message = `A storytelling carousel about listing. Open with "${hook}"`
    turn('factual', RESEARCHED)
    db.news.push(EDGE_RESEARCH)
    const input = await prepare({ ...STORY_ARGS, operator_copy: hook })
    expect(input.articleNewsId).toBe(RESEARCHED)
    expect(db.inserted).toHaveLength(0)
  })

  it('...and with NO research, the model is told to ask for their draft', async () => {
    const hook = 'What changes on Monday morning after you list?'
    operator.message = `A storytelling carousel about listing. Open with "${hook}"`
    turn('unverified')
    const { outcome } = await refused({ ...STORY_ARGS, operator_copy: hook })
    await expect(outcome).rejects.toThrow(/Ask them for their draft/)
    expect(db.inserted).toHaveLength(0)
  })

  it('copy the operator never gave, with no article to fall back to, is refused: paste their draft verbatim', async () => {
    turn('unverified')
    const { outcome, caps } = await refused({
      ...STORY_ARGS,
      operator_copy: 'Butterfield is the best stock to buy this year. Guaranteed returns for every investor who buys early. '
        + 'Everyone in Klang already knows it. Do not miss out.',
    })
    await expect(outcome).rejects.toThrow(/VERBATIM/)
    expect(caps.prepare).not.toHaveBeenCalled()
    expect(db.inserted).toHaveLength(0)
  })

  it('copy that is not own copy never lands on an earlier own-copy piece through the conversation carry', async () => {
    operator.message = `Make a news carousel from my notes:\n\n${AURUM_DRAFT}`
    turn(null)
    db.lastRunArticleId = EARLIER_ARTICLE
    db.news.push({ news_id: EARLIER_ARTICLE, publisher_id: ACTOR_ID, source_type: 'operator_copy' })
    const { outcome, caps } = await refused({ ...STORY_ARGS, format_description: 'A news carousel', instructions: '' })
    await expect(outcome).rejects.toThrow(/earlier piece made from the operator's own copy/)
    expect(caps.prepare).not.toHaveBeenCalled()
  })

  it('an opinion reframe the operator chose this turn lets their pasted copy ground a news ask', async () => {
    operator.message = `Make a news carousel from my notes:\n\n${AURUM_DRAFT}`
    db.turnState = { urls: { urls: [] }, research: { outcome: 'unverified', opinionReframed: true } }
    const input = await prepare({ ...STORY_ARGS, format_description: 'A news carousel', instructions: '' })
    expect(input.articleNewsId).toBe(db.inserted[0].news_id)
    expect(db.inserted[0].sources).toEqual([])
  })
})

describe('failures are retryable 503s, never refusals', () => {
  it('review round 3, finding 3 — the operator\'s words could not be read and NO article resolves: own copy is the only way, so it is retried', async () => {
    turn('unverified')
    operator.readFailed = true
    const { outcome } = await refused(STORY_ARGS)
    await expect(outcome).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503 })
    expect(db.inserted).toHaveLength(0)
  })

  it('review round 3, finding 3 — the operator\'s words could not be read but research resolves: fail SOFT onto it (ENG-890\'s path)', async () => {
    turn('factual', RESEARCHED)
    db.news.push(EDGE_RESEARCH)
    operator.readFailed = true
    const input = await prepare(STORY_ARGS)
    expect(input.articleNewsId).toBe(RESEARCHED)
    expect(input.formatIntent).toMatchObject({ operatorCopy: AURUM_DRAFT })
    expect(db.inserted).toHaveLength(0)
  })

  it('review round 3, finding 3 — ...but a rescue that lands on an own-copy row while unread is retried, never built on', async () => {
    turn(null)
    db.lastRunArticleId = EARLIER_ARTICLE
    db.news.push({ news_id: EARLIER_ARTICLE, publisher_id: ACTOR_ID, source_type: 'operator_copy' })
    operator.readFailed = true
    const { outcome, caps } = await refused(STORY_ARGS)
    await expect(outcome).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503 })
    expect(caps.prepare).not.toHaveBeenCalled()
  })

  it('review round 3, finding 3 — a turn with no task row is never retried: a clear refusal with no article, the article when one resolves', async () => {
    operator.missing = true
    turn('unverified')
    const { outcome, caps } = await refused(STORY_ARGS)
    const error = await outcome.catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toMatchObject({ code: 'DATABASE_UNAVAILABLE' })
    expect((error as Error).message).toMatch(/research_topic/)
    expect(caps.prepare).not.toHaveBeenCalled()

    turn('factual', RESEARCHED)
    db.news.push(EDGE_RESEARCH)
    expect((await prepare(STORY_ARGS)).articleNewsId).toBe(RESEARCHED)
    expect(db.inserted).toHaveLength(0)
  })

  it('the fallback own-copy check could not read the article', async () => {
    operator.message = `Make a news carousel from my notes:\n\n${AURUM_DRAFT}`
    turn('factual', RESEARCHED)
    db.news.push(EDGE_RESEARCH)
    db.sourceTypeReadFails = true
    const { outcome, caps } = await refused({ ...STORY_ARGS, format_description: 'A news carousel', instructions: '' })
    await expect(outcome).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503 })
    expect(caps.prepare).not.toHaveBeenCalled()
  })
})
