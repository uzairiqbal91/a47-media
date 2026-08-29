/**
 * ENG-334 U3 — the shared rescue helper.
 *
 * One function owns the probe, the substitution, the queryable record and the disclosure fact for all
 * three consumers (durable pipeline handler, local pipeline executor, media source resolution). These
 * tests pin the predicate itself, because it is the piece that decides whether a client's article is
 * swapped for another one — and the accessibility filter it probes with is a real authorization
 * boundary, not a convenience.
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
  accessibleArticleFilter,
  articleIdRescueFailureNote,
  articleIdRescueFields,
  articleNotFoundGuidance,
  resolveArticleIdWithRescue,
} from '@/lib/agent/article-id-rescue'

const ACTOR = '60000000-0000-4000-8000-000000000006'
const OTHER_ACTOR = '60000000-0000-4000-8000-000000000099'
const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
/** The incident's typo: the same id with one character changed — still a well-formed UUID. */
const TYPO = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f22'

type NewsRow = { news_id: string; source_type?: string; publisher_id?: string }

/**
 * A `news` fake that ENFORCES the accessibility filter rather than ignoring it — otherwise every
 * negative-authorization assertion below would pass for the wrong reason.
 */
function newsClient(rows: NewsRow[], options?: { error?: string }) {
  const probes: Array<{ articleId: string; filter: string }> = []
  const client = {
    from(table: string) {
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      let articleId = ''
      let filter = ''
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (_column: string, value: string) => { articleId = value; return builder },
        or: (value: string) => { filter = value; return builder },
        maybeSingle: async () => {
          probes.push({ articleId, filter })
          if (options?.error) return { data: null, error: { message: options.error } }
          const actor = /publisher_id\.eq\.(.+)$/.exec(filter)?.[1] ?? ''
          const row = rows.find((candidate) => candidate.news_id === articleId
            && (candidate.source_type === 'editorial' || candidate.publisher_id === actor))
          return { data: row ? { news_id: row.news_id } : null, error: null }
        },
      }
      return builder
    },
  }
  return { client: client as unknown as SupabaseClient, probes }
}

const AUDIT = { taskId: TASK_ID, workspaceId: WORKSPACE_ID, toolCallId: 'toolu_01', effectId: undefined }

beforeEach(() => {
  vi.clearAllMocks()
  appendTaskEventMock.mockResolvedValue({})
})

describe('resolveArticleIdWithRescue', () => {
  it('honors a supplied id that resolves, even when research recorded a different article (AE2/KD2)', async () => {
    const other = 'aaaaaaaa-a9b3-4f8a-9a06-1e0c4e5b3f21'
    const { client } = newsClient([
      { news_id: RESEARCHED, publisher_id: ACTOR },
      { news_id: other, publisher_id: ACTOR },
    ])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: other,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result).toEqual({ outcome: 'supplied', articleId: other, rescue: null })
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('rescues the incident typo from the recorded identity and writes exactly one record (AE1)', async () => {
    const { client } = newsClient([{ news_id: RESEARCHED, publisher_id: ACTOR }])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result).toMatchObject({
      outcome: 'rescued',
      articleId: RESEARCHED,
      rescue: { reason: 'wrong_id', suppliedArticleId: TYPO, articleId: RESEARCHED },
    })
    expect(appendTaskEventMock).toHaveBeenCalledTimes(1)
    const event = appendTaskEventMock.mock.calls[0]![0]
    expect(event).toMatchObject({
      taskId: TASK_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'article_id_rescued',
      metadata: {
        articleIdRescue: {
          suppliedArticleId: TYPO,
          recordedArticleId: RESEARCHED,
          rescuedTool: 'generate_full_pipeline',
          reason: 'wrong_id',
        },
      },
    })
  })

  it('fills an omitted id from the recorded identity, recorded under a distinguishable reason (AE3)', async () => {
    const { client, probes } = newsClient([{ news_id: RESEARCHED, publisher_id: ACTOR }])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: '',
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('rescued')
    expect(result.articleId).toBe(RESEARCHED)
    expect(result.rescue?.reason).toBe('omitted_id')
    // Nothing to probe — the instructed path costs no query.
    expect(probes).toHaveLength(0)
    // Recorded, but under its own reason, so it can never inflate the mistyped-id count.
    const event = appendTaskEventMock.mock.calls[0]![0]
    expect(event.metadata.articleIdRescue?.reason).toBe('omitted_id')
  })

  it('returns the self-correcting error and writes nothing when nothing was recorded (AE5)', async () => {
    const { client } = newsClient([])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: null,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(result.articleId).toBeNull()
    expect(result).toHaveProperty('message', articleNotFoundGuidance(TYPO))
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('returns the omitted-id guidance when nothing was supplied and nothing recorded (AE4)', async () => {
    const { client } = newsClient([])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: undefined,
      recordedArticleId: undefined,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(result).toHaveProperty('message', articleNotFoundGuidance(null))
    expect((result as { message: string }).message).toMatch(/Call research_topic first/)
  })

  it('treats an existing but INACCESSIBLE article as a miss (R10)', async () => {
    // The row exists and is not editorial — it belongs to another client's private workspace. The
    // pipeline's old bare `.eq('news_id', …)` lookup would have generated from it.
    const foreign = 'ffffffff-a9b3-4f8a-9a06-1e0c4e5b3f21'
    const { client } = newsClient([
      { news_id: foreign, publisher_id: OTHER_ACTOR },
      { news_id: RESEARCHED, publisher_id: ACTOR },
    ])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: foreign,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('rescued')
    expect(result.articleId).toBe(RESEARCHED)
  })

  it('cannot resolve another workspace’s private article for this actor', async () => {
    const foreign = 'ffffffff-a9b3-4f8a-9a06-1e0c4e5b3f21'
    const { client, probes } = newsClient([{ news_id: foreign, publisher_id: OTHER_ACTOR }])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: foreign,
      recordedArticleId: null,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(probes[0].filter).toBe(accessibleArticleFilter(ACTOR))
  })

  it('honors an editorial article for any actor', async () => {
    const editorial = 'eeeeeeee-a9b3-4f8a-9a06-1e0c4e5b3f21'
    const { client } = newsClient([{ news_id: editorial, source_type: 'editorial' }])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: editorial,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result).toMatchObject({ outcome: 'supplied', articleId: editorial })
  })

  it('fails closed on a probe read error: no swap, no record, retryable', async () => {
    const { client } = newsClient([{ news_id: RESEARCHED, publisher_id: ACTOR }], { error: 'database offline' })

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('read_error')
    expect(result.articleId).toBeNull()
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('does not rescue to the id that just missed', async () => {
    // A recorded identity equal to the failing id cannot correct anything; swapping would report a
    // correction that never happened and fail one layer later anyway.
    const { client } = newsClient([])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: TYPO,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('unresolvable')
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('survives a rejecting record write — telemetry never kills a correct rescue', async () => {
    appendTaskEventMock.mockRejectedValueOnce(new Error('agent_task_events unavailable'))
    const { client } = newsClient([{ news_id: RESEARCHED, publisher_id: ACTOR }])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_video',
      audit: AUDIT,
    })

    expect(result.outcome).toBe('rescued')
    expect(result.articleId).toBe(RESEARCHED)
  })

  it('writes the SAME event key on a durable replay, so one incident stays one record', async () => {
    const { client } = newsClient([{ news_id: RESEARCHED, publisher_id: ACTOR }])
    const call = () => resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    await call()
    await call()

    const keys = appendTaskEventMock.mock.calls.map((call) => call[0].eventKey)
    expect(keys[0]).toBe(keys[1])
    // The store deduplicates on (task_id, event_key), so an identical key is what makes the replay a
    // no-op instead of a second counted incident.
    expect(keys[0]).toContain(TASK_ID)
    expect(keys[0]).toContain('toolu_01')
  })

  it('scopes the record to the caller’s own workspace', async () => {
    const { client } = newsClient([{ news_id: RESEARCHED, publisher_id: ACTOR }])

    await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_full_pipeline',
      audit: AUDIT,
    })

    const event = appendTaskEventMock.mock.calls[0]![0]
    expect(event.workspaceId).toBe(WORKSPACE_ID)
    // A containment query scoped to any other workspace cannot see it.
    expect(event.workspaceId).not.toBe('50000000-0000-4000-8000-000000000099')
  })

  it('rescues without a record — loudly — when there is no task to hang one on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client } = newsClient([{ news_id: RESEARCHED, publisher_id: ACTOR }])

    const result = await resolveArticleIdWithRescue({
      client,
      suppliedArticleId: TYPO,
      recordedArticleId: RESEARCHED,
      actorUserId: ACTOR,
      toolName: 'generate_avatar',
    })

    expect(result.outcome).toBe('rescued')
    expect(appendTaskEventMock).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('the disclosure the model reads (R5)', () => {
  it('names both the id that failed and the one used, on a correction', () => {
    const fields = articleIdRescueFields({
      reason: 'wrong_id',
      suppliedArticleId: TYPO,
      articleId: RESEARCHED,
    })

    expect(fields.articleIdRescue.corrected).toBe(true)
    expect(fields.articleIdRescue.articleId).toBe(RESEARCHED)
    expect(fields.articleIdRescue.note).toContain(TYPO)
    expect(fields.articleIdRescue.note).toContain(RESEARCHED)
  })

  it('states the correction plainly on a FAILURE, without agent-directed instructions', () => {
    // This text is copied verbatim into an operator-facing chat notice and onto `runs.skip_reason`,
    // so the model-facing note ("Tell the operator…", "do not report this as a failure") would read
    // as gibberish to the human it reaches.
    const note = articleIdRescueFailureNote({
      reason: 'wrong_id',
      suppliedArticleId: TYPO,
      articleId: RESEARCHED,
    })

    expect(note).toContain(TYPO)
    expect(note).toContain(RESEARCHED)
    expect(note).not.toMatch(/Tell the operator/i)
    expect(note).not.toBe(articleIdRescueFields({
      reason: 'wrong_id',
      suppliedArticleId: TYPO,
      articleId: RESEARCHED,
    }).articleIdRescue.note)
  })

  it('names the article used on a fill, and does not describe it as a failure', () => {
    const fields = articleIdRescueFields({
      reason: 'omitted_id',
      suppliedArticleId: null,
      articleId: RESEARCHED,
    })

    expect(fields.articleIdRescue.note).toContain(RESEARCHED)
    expect(fields.articleIdRescue.note).not.toMatch(/failed/i)
  })
})
