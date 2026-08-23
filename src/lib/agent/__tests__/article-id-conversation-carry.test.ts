/**
 * ENG-389 — "now make that one simpler" can finally resolve the piece it means.
 *
 * The ENG-334 rescue is scoped to ONE `runAgentLoop` invocation, and that boundary is exactly where
 * the commonest correction falls off. The operator generates a piece, reads it, and says "make that
 * one simpler" in the next message. Turn 2 runs no research, so `TurnResearchState.articleId` is
 * null and there is nothing to rescue from — while the tool schema told the model to pass
 * `article_id` only for a DIFFERENT article, which this is not. Both affordances absent, the agent
 * either re-researched the topic from scratch (a new `news_id`, new sources, a piece that is not the
 * one the operator was looking at) or declined. Neither is an error the operator ever sees.
 *
 * The fix reaches ONE scope wider: `runs.conversation_id` already records which conversation
 * produced each run, so the server can answer "which piece was that" from a value it wrote itself.
 *
 * The ENG-334 rule is unchanged and is the thing these tests guard hardest: the model never retypes
 * an id. The carried id is resolved server-side AND probed under the same accessibility filter as a
 * supplied one — a conversation id is not an authorization.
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

/**
 * Fakes BOTH tables the resolver touches, and — as in the ENG-334 harness — genuinely ENFORCES the
 * accessibility filter. Without that, the negative-authorization test below would pass for the
 * wrong reason.
 */
function client(opts: {
  news?: NewsRow[]
  lastRunArticleId?: string | null
  runsError?: string
  newsError?: string
}) {
  const runsQueries: Array<{ conversationId: string }> = []
  const probes: string[] = []
  const impl = {
    from(table: string) {
      if (table === 'runs') {
        let conversationId = ''
        const builder: Record<string, unknown> = {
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
  return { client: impl as unknown as SupabaseClient, runsQueries, probes }
}

beforeEach(() => {
  vi.clearAllMocks()
  appendTaskEventMock.mockResolvedValue({})
})

describe('ENG-389 — the conversation-scoped fallback', () => {
  it('resolves the piece from turn 1 when turn 2 researched nothing', async () => {
    const { client: c, runsQueries } = client({
      news: [{ news_id: EARLIER_PIECE, publisher_id: ACTOR }],
      lastRunArticleId: EARLIER_PIECE,
    })

    const result = await resolveArticleIdWithRescue({
      client: c,
      suppliedArticleId: null,
      recordedArticleId: null, // turn 2 ran no research — this is the whole point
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
    // The persisted record names the identity `recordedArticleId` — the id the SERVER resolved, as
    // opposed to `suppliedArticleId`, which the model passed. The pair is what makes a wrong swap
    // visible after the fact.
    expect(appendTaskEventMock.mock.calls[0][0].metadata.articleIdRescue).toMatchObject({
      reason: 'conversation_carry',
      recordedArticleId: EARLIER_PIECE,
      suppliedArticleId: null,
    })
  })

  it('NEVER overrides a fresher same-turn identity', async () => {
    // Research DID run this turn. The conversation's older piece must not win, and the runs table
    // must not even be consulted.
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
    expect(probes).toContain(EARLIER_PIECE) // it was checked, not assumed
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
    // Supplied id missed the probe AND is the conversation's last article: swapping it for itself
    // would disclose a correction that never happened and fail one layer later.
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
    // The bug this guards: both note builders were binary ternaries, so a new reason fell into the
    // `else` and asserted research had run in this message. It had not.
    expect(articleIdRescue.note).not.toMatch(/research_topic created in this message/i)
    expect(articleIdRescue.note).toMatch(/do not report this as a failure/i)
  })

  it('gives the human-facing failure note the same fact without agent instructions', () => {
    const note = articleIdRescueFailureNote(rescue)

    expect(note).toMatch(/last article this conversation produced/i)
    expect(note).not.toMatch(/researched in this message/i)
    // This string lands verbatim in operator chat and on runs.skip_reason.
    expect(note).not.toMatch(/do not retype/i)
  })
})
