import { describe, expect, it } from 'vitest'

import { createDefaultContentEffectCapabilities } from '../content'
import type { AgentEffectHandlerContext } from '../../executor'

const ACTOR_ID = '60000000-0000-4000-8000-000000000006'
const NEWS_ID = 'c034f652-9a2c-422b-b484-aaedd1ca4658'

/** A `news` row as `researchTopicToArticle` writes it: full survivor shape, excerpt and hash included. */
const PERSISTED_ARTICLE = {
  news_id: NEWS_ID,
  title: 'SpaceX Starship Booster Experiences Hard Splashdown',
  summary: 'The booster failed a controlled splashdown after five engines failed.',
  sources: [{
    url: 'https://www.example.com/starship',
    title: 'Starship test flight',
    source_name: 'Example',
    published_date: '2026-07-26',
    excerpt: 'Fetched page text that must not re-enter model context.',
    excerpt_hash: 'a1b2c3',
    excerpt_v: 2,
    final_url: 'https://www.example.com/starship',
  }],
}

function newsClient(row: Record<string, unknown> | null) {
  const filters: Record<string, unknown> = {}
  const builder = {
    eq(column: string, value: unknown) {
      filters[column] = value
      return builder
    },
    async single() {
      return row
        ? { data: row, error: null }
        : { data: null, error: { message: 'no rows returned' } }
    },
  }
  const client = {
    from(table: string) {
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      return { select: () => builder }
    },
  }
  return { client, filters }
}

function context(): AgentEffectHandlerContext {
  return { actorUserId: ACTOR_ID } as unknown as AgentEffectHandlerContext
}

describe('persistArticle', () => {
  it('resolves the article by news_id and returns citation-only sources', async () => {
    const { client, filters } = newsClient(PERSISTED_ARTICLE)

    const persisted = await createDefaultContentEffectCapabilities().persistArticle({
      articleId: NEWS_ID,
      sourceIds: [],
      client: client as never,
      context: context(),
    })

    // `news.id` is an unrelated bigint — filtering on it matched nothing, so this operation could
    // never settle and every researched topic died as "Persisted research article could not be
    // loaded." (ENG-193).
    expect(filters).toEqual({ news_id: NEWS_ID, publisher_id: ACTOR_ID })
    // The identity handed back is the one `generate_full_pipeline` resolves on (`articleNewsId`).
    expect(persisted.checkpoint).toEqual({ articleId: NEWS_ID })
    // Exact equality is the point: the stored excerpt and its hash exist for the publish-time claim
    // check and must not ride back to the model (ENG-176 KTD24).
    expect(persisted.result).toEqual({
      success: true,
      data: {
        article_id: NEWS_ID,
        title: PERSISTED_ARTICLE.title,
        summary: PERSISTED_ARTICLE.summary,
        source_count: 1,
        sources: [{
          url: 'https://www.example.com/starship',
          title: 'Starship test flight',
          source_name: 'Example',
          published_date: '2026-07-26',
        }],
      },
    })
  })

  it('refuses a foreign or missing article instead of returning an empty piece', async () => {
    const { client } = newsClient(null)

    await expect(createDefaultContentEffectCapabilities().persistArticle({
      articleId: NEWS_ID,
      sourceIds: [],
      client: client as never,
      context: context(),
    })).rejects.toThrow('Persisted research article could not be loaded.')
  })
})
