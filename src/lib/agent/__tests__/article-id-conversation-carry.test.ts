/**
 * ENG-389 — conversation carry resolves "now make that one simpler" when turn 2 ran no research.
 * ENG-334 unchanged: carried ids are probed under the same accessibility filter as supplied ones.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

type TaskEventInput = {
  taskId: string
  workspaceId: string
  eventKey: string
  eventType: string
  metadata: { articleIdRescue?: Record<string, unknown> }
}
const appendTaskEventMock = vi.fn<(input: TaskEventInput) => Promise<Record<string, unknown>>>(
  async () => ({}),
)
vi.mock('@/lib/agent/durable/task-event-store', () => ({
  appendTaskEvent: (input: TaskEventInput) => appendTaskEventMock(input),
}))

import {
  articleIdRescueFailureNote,
  articleIdRescueFields,
  resolveArticleIdWithRescue,
} from '@/lib/agent/article-id-rescue'

const ACTOR = '60000000-0000-4000-8000-000000000006'
const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const CONVERSATION = '70000000-0000-4000-8000-000000000007'
/** The piece produced on turn 1 — what "that one" refers to. */
const EARLIER_PIECE = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
const FRESH_PIECE = '2beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
const AUDIT = { taskId: TASK_ID, workspaceId: WORKSPACE_ID, toolCallId: 'toolu_01' }

type NewsRow = { news_id: string; source_type?: string; publisher_id?: string }

/** Enforces the accessibility filter — negative-auth tests must fail for the right reason. */
function client(opts: {
  news?: NewsRow[]
  lastRunArticleId?: string | null
  runsError?: string
  newsError?: string
  priorTasks?: Array<{ id: string; created_at: string; articleId: string | null }>
}) {
  const runsQueries: Array<{ conversationId: string }> = []
  const taskQueries: Array<{ conversationId: string; workspaceId?: string; excludeTaskId?: string }> = []
  const probes: string[] = []
  const impl = {
    from(table: string) {
      if (table === 'runs') {
        let conversationId = ''
        const builder: Record<PropertyKey, unknown> = {
          select: () => builder,
          eq: (_c: string, v: string) => { conversationId = v; return builder },
          not: () => builder,
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => {
            runsQueries.push({ conversationId })
            if (opts.runsError) return { data: null, error: { message: opts.runsError } }
            const id = opts.lastRunArticleId
            return { data: id ? { news_id: id } : null, error: null }
          },
        }
        return builder
      }
      if (table === 'agent_tasks') {
        let conversationId = ''
        let workspaceId = ''
        let excludeTaskId = ''
        const builder: Record<PropertyKey, unknown> = {
          select: () => builder,
          eq: (column: string, v: string) => {
            if (column === 'conversation_id') conversationId = v
            if (column === 'workspace_id') workspaceId = v
            return builder
          },
          neq: (_c: string, v: string) => { excludeTaskId = v; return builder },
          order: () => builder,
          limit: () => builder,
          then: (
            resolve: (value: { data: unknown[]; error: null }) => void,
            reject?: (reason: unknown) => void,
          ) => {
            try {
              taskQueries.push({
                conversationId,
                workspaceId: workspaceId || undefined,
                excludeTaskId: excludeTaskId || undefined,
              })
              const rows = (opts.priorTasks ?? [])
                .filter((task) => !excludeTaskId || task.id !== excludeTaskId)
                .map((task) => ({
                  id: task.id,
                  created_at: task.created_at,
                  input: {
                    turnState: {
                      research: {
                        articleId: task.articleId,
                        outcome: null,
                      },
                    },
                  },
                }))
              resolve({ data: rows, error: null })
            } catch (error) {
              reject?.(error)
            }
          },
        }
        builder[Symbol.toStringTag] = 'Promise'
        return builder
      }
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      let articleId = ''
      let filter = ''
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (_c: string, v: string) => { articleId = v; return builder },
        or: (v: string) => { filter = v; return builder },
        maybeSingle: async () => {
          probes.push(articleId)
          if (opts.newsError) return { data: null, error: { message: opts.newsError } }
          const actor = /publisher_id\.eq\.(.+)$/.exec(filter)?.[1] ?? ''
          const row = (opts.news ?? []).find((r) => r.news_id === articleId
            && (r.source_type === 'editorial' || r.publisher_id === actor))
          return { data: row ? { news_id: row.news_id } : null, error: null }
        },
      }
      return builder
    },
  }
  return { client: impl as unknown as SupabaseClient, runsQueries, taskQueries, probes }
}

beforeEach(() => {
  vi.clearAllMocks()
  appendTaskEventMock.mockResolvedValue({})
})

const EARLIER_TASK_ID = '20000000-0000-4000-8000-000000000002'

describe('ENG-389 — the conversation-scoped fallback', () => {
  it('resolves the piece from turn 1 when turn 2 researched nothing', async () => {
    const { client: c, runsQueries } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: ACTOR }],
      lastRunArticleId: EARLIER_PIECE,
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      suppliedArticleId: null,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('rescued')
    expect(result.articleId).toBe(EARLIER_PIECE)
    expect(result.rescue?.reason).toBe('conversation_carry')
    expect(runsQueries).toEqual([{ conversationId: CONVERSATION }])
  })

  it('records the substitution exactly once, so it is never silent', async () => {
    const { client: c } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: ACTOR }],
      lastRunArticleId: EARLIER_PIECE,
    })

    await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(appendTaskEventMock).toHaveBeenCalledTimes(1)
    expect(appendTaskEventMock.mock.calls[0][0].metadata.articleIdRescue).toMatchObject({
      reason: 'conversation_carry',
      recordedArticleId: EARLIER_PIECE,
      suppliedArticleId: null,
    })
  })

  it('NEVER overrides a fresher same-turn identity', async () => {
    const { client: c, runsQueries } = client({
      news: [{ news_id: FRESH_PIECE, publisher_id: ACTOR }],
      lastRunArticleId: EARLIER_PIECE,
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: FRESH_PIECE,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.articleId).toBe(FRESH_PIECE)
    expect(result.rescue?.reason).toBe('omitted_id')
    expect(runsQueries).toHaveLength(0)
  })

  it('refuses to carry an article this actor cannot read — a conversation id is not an authorization', async () => {
    const { client: c, probes } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: 'someone-else' }],
      lastRunArticleId: EARLIER_PIECE,
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(probes).toContain(EARLIER_PIECE)
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('treats a runs read failure as no answer, not as a licence to substitute', async () => {
    const { client: c } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: ACTOR }],
      runsError: 'connection reset',
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('does not claim a correction when the carried id is the one that just missed', async () => {
    const { client: c } = client({ news: [], lastRunArticleId: EARLIER_PIECE })

    const result = await resolveArticleIdWithRescue({
      client: c,
      suppliedArticleId: EARLIER_PIECE,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('is exactly ENG-334 behaviour when no conversation id is supplied', async () => {
    const { client: c, runsQueries } = client({ news: [], lastRunArticleId: EARLIER_PIECE })

    const result = await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: null,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(runsQueries).toHaveLength(0)
  })

  it('resolves from a prior research task when no runs row exists yet', async () => {
    const { client: c, runsQueries, taskQueries } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: ACTOR }],
      lastRunArticleId: null,
      priorTasks: [{
        id: EARLIER_TASK_ID,
        created_at: '2026-08-24T10:00:00.000Z',
        articleId: EARLIER_PIECE,
      }],
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      suppliedArticleId: null,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('rescued')
    expect(result.articleId).toBe(EARLIER_PIECE)
    expect(result.rescue?.reason).toBe('conversation_carry')
    expect(runsQueries).toEqual([{ conversationId: CONVERSATION }])
    expect(taskQueries).toEqual([{
      conversationId: CONVERSATION,
      workspaceId: WORKSPACE_ID,
      excludeTaskId: TASK_ID,
    }])
  })

  it('excludes the current task when scanning prior research tasks', async () => {
    const { client: c, taskQueries } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: ACTOR }],
      lastRunArticleId: null,
      priorTasks: [{
        id: TASK_ID,
        created_at: '2026-08-24T10:00:00.000Z',
        articleId: EARLIER_PIECE,
      }],
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(taskQueries).toEqual([{
      conversationId: CONVERSATION,
      workspaceId: WORKSPACE_ID,
      excludeTaskId: TASK_ID,
    }])
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('refuses to carry a prior-research article this actor cannot read', async () => {
    const { client: c, probes } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: 'someone-else' }],
      lastRunArticleId: null,
      priorTasks: [{
        id: EARLIER_TASK_ID,
        created_at: '2026-08-24T10:00:00.000Z',
        articleId: EARLIER_PIECE,
      }],
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(probes).toContain(EARLIER_PIECE)
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('does not query agent_tasks when workspaceId is missing after a runs miss', async () => {
    const { client: c, taskQueries } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: ACTOR }],
      lastRunArticleId: null,
      priorTasks: [{
        id: EARLIER_TASK_ID,
        created_at: '2026-08-24T10:00:00.000Z',
        articleId: EARLIER_PIECE,
      }],
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      recordedArticleId: null,
      conversationId: CONVERSATION,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: { taskId: TASK_ID, toolCallId: 'toolu_01' },
    })

    expect(result.outcome).toBe('unresolvable')
    expect(taskQueries).toHaveLength(0)
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })
})

describe('ENG-389 — what the two notes say', () => {
  const rescue = {
    reason: 'conversation_carry' as const,
    suppliedArticleId: null,
    articleId: EARLIER_PIECE,
  }

  it('tells the agent the identity came from the conversation, and NOT from research', () => {
    const { articleIdRescue } = articleIdRescueFields(rescue)

    expect(articleIdRescue.note).toMatch(/last article this conversation produced/i)
    // New reasons must not fall into the default branch and claim research ran this message.
    expect(articleIdRescue.note).not.toMatch(/research_topic created in this message/i)
    expect(articleIdRescue.note).toMatch(/do not report this as a failure/i)
  })

  it('gives the human-facing failure note the same fact without agent instructions', () => {
    const note = articleIdRescueFailureNote(rescue)

    expect(note).toMatch(/last article this conversation produced/i)
    expect(note).not.toMatch(/researched in this message/i)
    // Copied verbatim into operator chat and runs.skip_reason — no agent instructions.
    expect(note).not.toMatch(/do not retype/i)
  })
})
