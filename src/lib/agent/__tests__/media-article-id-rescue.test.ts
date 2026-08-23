/**
 * ENG-334 U7 — the media source-attachment path.
 *
 * Same root cause as the pipeline, quieter symptom and worse economics: a typo'd `article_id` on
 * `generate_video` raised NO error at all. Zero sources attached, the credits were spent, the video
 * was produced, and the operator met the missing-sources publish block long after they could act on
 * it. `resolveArticleSources` is exported for exactly this kind of direct test.
 *
 * The other half of the contract is what must NOT change: this rescue picks WHICH article supplies
 * sources. WHETHER a piece expects sources, and its content class, still come from the turn's
 * recorded research outcome — never from the source array, and never from the rescue.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const appendTaskEventMock = vi.fn<(input: unknown) => Promise<Record<string, unknown>>>(async () => ({}))
vi.mock('@/lib/agent/durable/task-event-store', () => ({
  appendTaskEvent: (input: unknown) => appendTaskEventMock(input),
}))

import {
  createTurnResearchState,
  resolveArticleSources,
  type TurnResearchState,
} from '@/lib/agent/agent-tools'

const USER = 'user-1'
const RESEARCHED = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'
const TYPO = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f22'
const OTHER = 'aaaaaaaa-a9b3-4f8a-9a06-1e0c4e5b3f21'
const LIVE_SOURCE = { url: 'https://reuters.com/world/story', title: 'Story', source_name: 'Reuters' }
const OTHER_SOURCE = { url: 'https://apnews.com/other', title: 'Other', source_name: 'AP' }

const AUDIT = {
  toolName: 'generate_video' as const,
  audit: {
    taskId: '10000000-0000-4000-8000-000000000001',
    workspaceId: '50000000-0000-4000-8000-000000000005',
    toolCallId: 'toolu_01',
  },
}

/** A `news` table holding only the articles this publisher may use, keyed by id. */
function newsClient(rows: Record<string, unknown[]>) {
  const queried: string[] = []
  const client = {
    from(table: string) {
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      let articleId = ''
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (_column: string, value: string) => { articleId = value; return builder },
        or: () => builder,
        maybeSingle: async () => {
          queried.push(articleId)
          return Object.prototype.hasOwnProperty.call(rows, articleId)
            ? { data: { news_id: articleId, sources: rows[articleId] }, error: null }
            : { data: null, error: null }
        },
      }
      return builder
    },
  }
  return { client: client as unknown as SupabaseClient, queried }
}

function researched(articleId: string): TurnResearchState {
  return { outcome: 'factual', articleId }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('resolveArticleSources — article id rescue (ENG-334 U7)', () => {
  it('AE6: a wrong id with a same-turn identity attaches the researched article’s sources', async () => {
    const { client } = newsClient({ [RESEARCHED]: [LIVE_SOURCE] })

    const result = await resolveArticleSources(client, TYPO, USER, researched(RESEARCHED), AUDIT)

    // Before this change: zero sources, no error, credits spent, blocked at publish.
    expect(result.sources).toEqual([LIVE_SOURCE])
    expect(result.articleIdRescue).toMatchObject({
      reason: 'wrong_id',
      suppliedArticleId: TYPO,
      articleId: RESEARCHED,
    })
    expect(appendTaskEventMock).toHaveBeenCalledTimes(1)
  })

  it('the fill arm of R4: an OMITTED id with a same-turn identity attaches its sources', async () => {
    const { client } = newsClient({ [RESEARCHED]: [LIVE_SOURCE] })

    const result = await resolveArticleSources(client, '', USER, researched(RESEARCHED), AUDIT)

    expect(result.sources).toEqual([LIVE_SOURCE])
    expect(result.articleIdRescue).toMatchObject({ reason: 'omitted_id', articleId: RESEARCHED })
  })

  it('honors a resolving id with no rescue, even when a different article was researched', async () => {
    const { client } = newsClient({ [RESEARCHED]: [LIVE_SOURCE], [OTHER]: [OTHER_SOURCE] })

    const result = await resolveArticleSources(client, OTHER, USER, researched(RESEARCHED), AUDIT)

    expect(result.sources).toEqual([OTHER_SOURCE])
    expect(result.articleIdRescue).toBeNull()
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('a wrong id with NO recorded identity attaches nothing — cross-turn behavior is unchanged', async () => {
    const { client } = newsClient({ [RESEARCHED]: [LIVE_SOURCE] })

    const result = await resolveArticleSources(client, TYPO, USER, createTurnResearchState(), AUDIT)

    expect(result.sources).toEqual([])
    expect(result.articleIdRescue).toBeNull()
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('AE10: the rescue never touches WHETHER or the content class', async () => {
    // A social-only research: the article exists and can be rescued to, and the piece stays
    // `unverified` — the classification is read from the turn outcome, not from the rescue.
    const { client } = newsClient({ [RESEARCHED]: [LIVE_SOURCE] })
    const socialOnly: TurnResearchState = { outcome: 'unverified', articleId: RESEARCHED }

    const rescued = await resolveArticleSources(client, TYPO, USER, socialOnly, AUDIT)
    const direct = await resolveArticleSources(client, RESEARCHED, USER, socialOnly, AUDIT)

    expect(rescued.researchDerived).toBe(direct.researchDerived)
    expect(rescued.contentClass).toBe(direct.contentClass)
    expect(rescued.sources).toEqual(direct.sources)
  })

  it('leaves researchDerived and contentClass byte-identical for every NON-rescue case', async () => {
    const { client } = newsClient({ [RESEARCHED]: [LIVE_SOURCE] })
    const noResearch = createTurnResearchState()

    // No article, no research → creative, exactly as before.
    const bare = await resolveArticleSources(client, '', USER, noResearch, AUDIT)
    expect(bare).toMatchObject({ sources: [], researchDerived: false, contentClass: 'creative' })

    // An article with no recorded outcome → factual by the legacy article_id signal.
    const crossTurn = await resolveArticleSources(client, RESEARCHED, USER, noResearch, AUDIT)
    expect(crossTurn).toMatchObject({ researchDerived: true, contentClass: 'factual' })

    // Research ran, no article → expects sources, none attached. The publish gate blocks; never
    // "creative". This is the AE11 property from U10, and the rescue must not have disturbed it.
    const researchNoArticle = await resolveArticleSources(
      client, '', USER, { outcome: 'factual' }, AUDIT,
    )
    expect(researchNoArticle).toMatchObject({ sources: [], researchDerived: true, contentClass: 'factual' })
  })

  it('makes no query at all when there is nothing to resolve', async () => {
    const { client, queried } = newsClient({})

    await resolveArticleSources(client, '', USER, createTurnResearchState(), AUDIT)

    expect(queried).toEqual([])
  })

  it('records the rescue against the calling tool', async () => {
    const { client } = newsClient({ [RESEARCHED]: [LIVE_SOURCE] })

    await resolveArticleSources(client, TYPO, USER, researched(RESEARCHED), {
      toolName: 'generate_avatar',
      audit: AUDIT.audit,
    })

    const event = appendTaskEventMock.mock.calls[0]![0] as {
      metadata: { articleIdRescue: { rescuedTool: string } }
    }
    expect(event.metadata.articleIdRescue.rescuedTool).toBe('generate_avatar')
  })
})
