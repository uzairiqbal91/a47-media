/**
 * ENG-334 (R10 / KTD7) — `prepareRun`'s own article lookup applies the SAME accessibility rule as the
 * rescue probe, and its not-found failure tells the model how to recover.
 *
 * Two reasons this layer has to agree with the probe:
 *  1. The lookup was a bare `.eq('news_id', …)`. An article in another client's private workspace
 *     resolved through it and got generated from — an access hole independent of the rescue.
 *  2. If the probe says MISS and this lookup says HIT, the rescue never fires and the run proceeds
 *     from the article the probe just refused. One predicate, both layers.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { prepareRun } from '../orchestrator'

const PUBLISHER = 'user-1'

/** Records the filter the `news` lookup applied, and decides the row from it. */
function makeClient(options: { newsRow: 'editorial' | 'own' | 'foreign' }) {
  const seen: { newsFilter: string | null } = { newsFilter: null }
  let table = ''
  const b: Record<string, unknown> = {}
  b.from = (nextTable: string) => { table = nextTable; return b }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.or = (filter: string) => {
    if (table === 'news') seen.newsFilter = filter
    return b
  }
  b.maybeSingle = async () => {
    if (table === 'lens_versions') {
      return {
        data: {
          id: 'lv-1',
          version_number: 1,
          is_definitive: true,
          lens_type: 'master',
          json_payload: null,
          writer_target_article_words: null,
          writer_article_min_words: null,
          writer_article_max_words: null,
          writer_max_sentence_words: null,
          writer_max_paragraph_sentences: null,
          writer_max_paragraph_words: null,
          writer_forbid_body_questions: null,
          writer_forbid_body_exclamations: null,
          writer_opening_summary_enabled: null,
          writer_opening_summary_bullet_count: null,
          writer_opening_summary_max_words_per_bullet: null,
          writer_research_posture: null,
          writer_constraints_confirmed_at: null,
          writer_constraints_confirmed_by: null,
          writer_constraints_confirmed_by_name: null,
        },
        error: null,
      }
    }
    return { data: null, error: null }
  }
  b.single = async () => {
    if (table === 'lenses') return { data: { id: 'lens-1', name: 'Lens' }, error: null }
    if (table === 'news') {
      // The filter decides the row, exactly as PostgREST would.
      const filter = seen.newsFilter ?? ''
      const permits = options.newsRow === 'editorial'
        ? filter.includes('source_type.eq.editorial')
        : options.newsRow === 'own'
          ? filter.includes(`publisher_id.eq.${PUBLISHER}`)
          : false
      return permits
        ? { data: { news_id: 'news-1', title: 'T', summary: 'S', search_keyword: null, research_posture: null }, error: null }
        : { data: null, error: { code: 'PGRST116', message: 'no rows' } }
    }
    return { data: null, error: null }
  }
  b.insert = (row: Record<string, unknown>) => ({
    select: () => ({ single: async () => ({ data: { id: 'run-1', ...row }, error: null }) }),
    then: (resolve: (value: unknown) => unknown) => resolve({ error: null }),
  })
  return { client: b as unknown as SupabaseClient, seen }
}

const BASE_INPUT = {
  publisherId: PUBLISHER,
  lensId: 'lens-1',
  formatSpecId: 'spec-1',
  articleNewsId: 'news-1',
  clientWorkspaceId: 'ws-1',
}

describe('prepareRun — pre-selected article accessibility (ENG-334 R10)', () => {
  it('applies the editorial / own-publisher filter to the pre-selected article lookup', async () => {
    const { client, seen } = makeClient({ newsRow: 'own' })

    const result = await prepareRun(BASE_INPUT, client)

    expect(result.skipped).toBe(false)
    expect(seen.newsFilter).toBe(`source_type.eq.editorial,publisher_id.eq.${PUBLISHER}`)
  })

  it('generates from an editorial article for any publisher', async () => {
    const { client } = makeClient({ newsRow: 'editorial' })
    await expect(prepareRun(BASE_INPUT, client)).resolves.toMatchObject({ skipped: false })
  })

  it('treats another client’s private article as not found, not as a hit', async () => {
    const { client } = makeClient({ newsRow: 'foreign' })
    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(/Article not found: news-1/)
  })

  it('R7: the not-found failure names the recovery instead of ending at the id', async () => {
    const { client } = makeClient({ newsRow: 'foreign' })

    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(/Copy article_id verbatim/)
    // The whole point: in the incident the bare message left the model with nothing to do but
    // resend the same id, twice, and then blame a backend that was fine.
    await expect(prepareRun(BASE_INPUT, client))
      .rejects.toThrow(/Do NOT tell the operator a backend is down/)
  })
})
