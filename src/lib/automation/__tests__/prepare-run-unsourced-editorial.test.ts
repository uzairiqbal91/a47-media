/**
 * ENG-298 U3 / R7 — the TEXT half of the by-ID refusal, at `prepareRun`'s pre-selected-article
 * branch.
 *
 * Why this seam and not `pipeline.ts`: this branch runs once, at run CREATION, before the `runs`
 * row is inserted and before a credit moves. `pipeline.ts` re-fetches the article at every stage
 * and REGENERATION traverses those fetches — a refusal there would retroactively brick pre-ship
 * runs, which is the grandfather R7 promises. So the test that matters is not just "it refuses",
 * it is "it refuses without having created anything".
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { CLIENT_IDEA_NEEDS_ITS_ID, CLIENT_IDEA_TEXT_ONLY, OWN_COPY_CAROUSEL_ONLY, prepareRun } from '../orchestrator'

const PUBLISHER = 'user-1'

function makeClient(news: { source_type?: string; sources?: unknown; article_detail_json?: unknown }) {
  const inserted: { table: string; row: Record<string, unknown> }[] = []
  let table = ''
  const b: Record<string, unknown> = {}
  b.from = (nextTable: string) => { table = nextTable; return b }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.or = () => b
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
      return {
        data: {
          news_id: 'news-1',
          title: 'T',
          summary: 'S',
          search_keyword: null,
          research_posture: null,
          source_type: news.source_type ?? 'editorial',
          sources: news.sources ?? [],
          article_detail_json: news.article_detail_json ?? null,
        },
        error: null,
      }
    }
    return { data: null, error: null }
  }
  b.insert = (row: Record<string, unknown>) => {
    inserted.push({ table, row })
    return {
      select: () => ({ single: async () => ({ data: { id: 'run-1', ...row }, error: null }) }),
      then: (resolve: (value: unknown) => unknown) => resolve({ error: null }),
    }
  }
  return { client: b as unknown as SupabaseClient, inserted }
}

const BASE_INPUT = {
  publisherId: PUBLISHER,
  lensId: 'lens-1',
  formatSpecId: 'spec-1',
  articleNewsId: 'news-1',
  clientWorkspaceId: 'ws-1',
}

describe('prepareRun — unsourced editorial article refusal (ENG-298 R7)', () => {
  it('refuses an unsourced editorial article with an actionable message', async () => {
    const { client } = makeClient({ source_type: 'editorial', sources: [] })
    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(/carries no sources/i)
    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(/search_articles/)
    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(/research_topic/)
  })

  it('refuses before any row is inserted — no run, so no credit', async () => {
    const { client, inserted } = makeClient({ source_type: 'editorial', sources: [] })
    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(/carries no sources/i)
    expect(inserted).toEqual([])
  })

  it('lets a SOURCED editorial article through unchanged', async () => {
    const { client } = makeClient({
      source_type: 'editorial',
      sources: [{ url: 'https://reuters.com/story' }],
    })
    await expect(prepareRun(BASE_INPUT, client)).resolves.toMatchObject({ skipped: false })
  })

  it('counts a legacy bare-URL string as sourced', async () => {
    const { client } = makeClient({ source_type: 'editorial', sources: 'https://bloomberg.com/x' })
    await expect(prepareRun(BASE_INPUT, client)).resolves.toMatchObject({ skipped: false })
  })

  it('leaves the research lane alone — a source-less user_topic article still prepares', async () => {
    // Research that verified nothing lands `factual_unverified` at publish (AE6). That is a
    // different failure with a different remedy, and refusing it here would break it.
    const { client } = makeClient({ source_type: 'user_topic', sources: [] })
    await expect(prepareRun(BASE_INPUT, client)).resolves.toMatchObject({ skipped: false })
  })
})

describe('prepareRun — an own-copy row is made into a carousel only (ENG-893 review round 3, finding 9)', () => {
  it('refuses any other piece on an operator_copy row, before anything is created — for both producers, which prepare here', async () => {
    const { client, inserted } = makeClient({ source_type: 'operator_copy', sources: [] })
    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(OWN_COPY_CAROUSEL_ONLY)
    await expect(prepareRun({ ...BASE_INPUT, formatIntent: { modality: 'text', description: 'A LinkedIn post' } }, client))
      .rejects.toThrow(/made into a carousel only/)
    expect(inserted).toEqual([])
  })

  it('a carousel on it prepares', async () => {
    const { client } = makeClient({ source_type: 'operator_copy', sources: [] })
    await expect(prepareRun({ ...BASE_INPUT, formatIntent: { modality: 'carousel', description: 'Her story' } }, client))
      .resolves.toMatchObject({ skipped: false })
  })
})

describe('prepareRun — a client-idea row is made into a script or an article only (ENG-1528)', () => {
  const IDEA_ROW = {
    source_type: 'operator_copy',
    sources: [],
    article_detail_json: { own_copy: { version: 1, draft: 'How we choose which school gets a lantern.', origin: { kind: 'knowledge_idea', item_id: '672628b6-89d7-49b5-9c36-64e32eb8f52e' } } },
  }

  const IDEA_ID = '672628b6-89d7-49b5-9c36-64e32eb8f52e'
  const SCRIPT = { modality: 'text' as const, description: 'A 60-second video script' }

  it('a text piece on it prepares for its own idea — the staging failure: the carousel-only rule refused every idea', async () => {
    const { client } = makeClient(IDEA_ROW)
    await expect(prepareRun({ ...BASE_INPUT, formatIntent: SCRIPT, clientIdeaItemId: IDEA_ID }, client))
      .resolves.toMatchObject({ skipped: false })
  })

  it('refuses a text piece that reached it without its idea (a conversation carry, a pasted id, another idea)', async () => {
    const { client, inserted } = makeClient(IDEA_ROW)
    await expect(prepareRun({ ...BASE_INPUT, formatIntent: SCRIPT }, client)).rejects.toThrow(CLIENT_IDEA_NEEDS_ITS_ID)
    await expect(prepareRun({ ...BASE_INPUT, formatIntent: SCRIPT, clientIdeaItemId: '00000000-0000-4000-8000-000000000000' }, client))
      .rejects.toThrow(CLIENT_IDEA_NEEDS_ITS_ID)
    expect(inserted).toEqual([])
  })

  it('refuses a carousel (or no format) on it, before anything is created', async () => {
    const { client, inserted } = makeClient(IDEA_ROW)
    await expect(prepareRun({ ...BASE_INPUT, formatIntent: { modality: 'carousel', description: 'A deck' } }, client))
      .rejects.toThrow(CLIENT_IDEA_TEXT_ONLY)
    await expect(prepareRun(BASE_INPUT, client)).rejects.toThrow(CLIENT_IDEA_TEXT_ONLY)
    expect(inserted).toEqual([])
  })

  it('an origin that is not a shelf idea leaves the row carousel-only', async () => {
    const { client } = makeClient({ ...IDEA_ROW, article_detail_json: { own_copy: { version: 1, draft: 'Her story.', origin: { kind: 'pasted' } } } })
    await expect(prepareRun({ ...BASE_INPUT, formatIntent: { modality: 'text', description: 'A post' } }, client))
      .rejects.toThrow(OWN_COPY_CAROUSEL_ONLY)
  })
})
