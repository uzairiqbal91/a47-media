/**
 * U2 (plan 2026-07-22-004, KTD2) — the ad-hoc reference is stamped ON THE RUN as
 * `metadata.ad_hoc_references`, alongside (never instead of) the #369 format_intent and the
 * generation context every new run now pins.
 */
import { createHash } from 'node:crypto'
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { prepareRun } from '../orchestrator'

/**
 * U3 changed the lens read: `prepareRun` no longer joins `lens_versions` off the `lenses` row with
 * an `is_current AND is_definitive` filter (which matched zero rows in the window after a
 * re-generate). It reads the lens row for its name and archived_at, then resolves the version
 * through `resolveApprovedLensVersion` — a `.maybeSingle()` on the promoted row, falling back to a
 * thenable read of the current ones. This stub models both queries; the version is a promoted
 * master row so these ad-hoc-reference assertions reach the insert they are about.
 */
function makeClient(
  inserted: Array<Record<string, unknown>>,
  opts: {
    newsSearchKeyword?: string | null
    newsResearchPosture?: 'evergreen' | 'current_news' | null
    guideline?: { id: string; markdown: string } | null
    guidelineError?: Error
    guidelineThrows?: Error
    newsError?: Error
    researchPosture?: 'evergreen' | 'current_news' | null
    confirmedPosture?: boolean
    /** ENG-892 — the workspace's active lessons, or a failed read. */
    lessons?: Array<Record<string, unknown>> | 'error'
  } = {},
) {
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  // ENG-334: the pre-selected-article lookup now applies the editorial / own-publisher filter.
  b.or = () => b
  b.is = () => b
  b.in = () => b
  // ENG-892: the lessons read (`deliverWorkspaceLessons`) orders and limits; this workspace has none.
  b.order = () => b
  // ENG-1527 — the desk habits the writer now reads end on `.limit()`: this workspace has none (an
  // unanswered read is recorded as "could not be read", which is not what these runs are about).
  b.limit = () => (table === 'workspace_chat_preferences' ? Promise.resolve({ data: [], error: null }) : b)
  // ENG-892 — the lesson loader pages every active lesson; one page answers here.
  b.range = () => {
    if (table !== 'workspace_learning_rules' || opts.lessons === undefined) return Promise.resolve({ data: [], error: null })
    return Promise.resolve(
      opts.lessons === 'error'
        ? { data: null, error: { code: '08006', message: 'connection lost' } }
        : { data: opts.lessons, error: null },
    )
  }
  b.maybeSingle = async () => {
    if (table === 'editorial_guidelines' && opts.guidelineThrows) throw opts.guidelineThrows
    if (table === 'lens_versions') {
      return {
        data: {
          id: 'lv-1',
          version_number: 3,
          is_definitive: true,
          lens_type: 'master',
          json_payload: null,
          writer_target_article_words: null,
          writer_article_min_words: null,
          writer_article_max_words: null,
          writer_max_sentence_words: opts.confirmedPosture ? 20 : null,
          writer_max_paragraph_sentences: opts.confirmedPosture ? 4 : null,
          writer_max_paragraph_words: opts.confirmedPosture ? 45 : null,
          writer_forbid_body_questions: opts.confirmedPosture ? true : null,
          writer_forbid_body_exclamations: opts.confirmedPosture ? true : null,
          writer_opening_summary_enabled: opts.confirmedPosture ? true : null,
          writer_opening_summary_bullet_count: opts.confirmedPosture ? 3 : null,
          writer_opening_summary_max_words_per_bullet: opts.confirmedPosture ? 35 : null,
          writer_research_posture: opts.researchPosture ?? null,
          writer_constraints_confirmed_at: opts.confirmedPosture ? '2026-08-11T00:00:00.000Z' : null,
          writer_constraints_confirmed_by: opts.confirmedPosture ? 'staff-1' : null,
          writer_constraints_confirmed_by_name: opts.confirmedPosture ? 'Editor' : null,
        },
        error: null,
      }
    }
    if (table === 'editorial_guidelines') {
      return opts.guidelineError
        ? { data: null, error: { message: opts.guidelineError.message } }
        : { data: opts.guideline ? { id: 'guideline-1' } : null, error: null }
    }
    if (table === 'editorial_guideline_versions') {
      return {
        data: opts.guideline
          ? {
              id: opts.guideline.id,
              rendered_generation_markdown: opts.guideline.markdown,
              rendered_markdown: opts.guideline.markdown,
            }
          : null,
        error: null,
      }
    }
    return { data: null, error: null }
  }
  b.single = async () => {
    if (table === 'lenses') {
      return { data: { id: 'lens-1', name: 'Lens' }, error: null }
    }
    if (table === 'news') {
      if (opts.newsError) {
        return {
          data: null,
          error: { code: '08006', message: opts.newsError.message },
        }
      }
      return {
        data: {
          news_id: 'news-1',
          title: 'T',
          summary: 'S',
          search_keyword: opts.newsSearchKeyword ?? null,
          research_posture: opts.newsResearchPosture ?? null,
        },
        error: null,
      }
    }
    return { data: null, error: null }
  }
  b.insert = (row: Record<string, unknown>) => {
    if (table === 'runs') inserted.push(row)
    return {
      select: () => ({ single: async () => ({ data: { id: 'run-1', ...row }, error: null }) }),
      then: (resolve: (value: unknown) => unknown) => resolve({ error: null }),
    }
  }
  return b as unknown as SupabaseClient
}

const BASE_INPUT = {
  publisherId: 'user-1',
  lensId: 'lens-1',
  formatSpecId: 'spec-1',
  articleNewsId: 'news-1',
  clientWorkspaceId: 'ws-1',
}

describe('prepareRun — ad_hoc_references carriage', () => {
  it('stamps ad_hoc_references + format_intent together on runs.metadata', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const result = await prepareRun(
      {
        ...BASE_INPUT,
        formatIntent: { modality: 'carousel', description: 'a deck', slides: 5 },
        adHocReferences: ['agent-chat-attachments/ws-1/att-1.png'],
      },
      makeClient(inserted),
    )
    expect(result.skipped).toBe(false)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].metadata).toEqual({
      format_intent: { modality: 'carousel', description: 'a deck', slides: 5 },
      ad_hoc_references: ['agent-chat-attachments/ws-1/att-1.png'],
      generation_context: {
        protectedTopic: 'T',
        researchPosture: 'current_news',
          // ENG-404 U11 — the confirmed-facts block is pinned onto the run at prepare, so a piece is
          // written against the fact sheet as it stood at that moment. `null` = nothing confirmed.
          confirmedFacts: null,
        editorialGuideline: null,
      },
    })
  })

  it('no reference or intent still pins generation context without adding their keys', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun(BASE_INPUT, makeClient(inserted))
    expect(inserted[0].metadata).toEqual({
      generation_context: {
        protectedTopic: 'T',
        researchPosture: 'current_news',
          // ENG-404 U11 — the confirmed-facts block is pinned onto the run at prepare, so a piece is
          // written against the fact sheet as it stood at that moment. `null` = nothing confirmed.
          confirmedFacts: null,
        editorialGuideline: null,
      },
    })
  })

  it('references WITHOUT an intent still stamp (carousel/image carry no format_intent for preset runs)', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun(
      { ...BASE_INPUT, adHocReferences: ['agent-chat-attachments/ws-1/att-1.png'] },
      makeClient(inserted),
    )
    expect(inserted[0].metadata).toEqual({
      ad_hoc_references: ['agent-chat-attachments/ws-1/att-1.png'],
      generation_context: {
        protectedTopic: 'T',
        researchPosture: 'current_news',
          // ENG-404 U11 — the confirmed-facts block is pinned onto the run at prepare, so a piece is
          // written against the fact sheet as it stood at that moment. `null` = nothing confirmed.
          confirmedFacts: null,
        editorialGuideline: null,
      },
    })
  })

  it('inserts the approved guideline, requested topic, and confirmed posture atomically', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const topic = 'The importance of oil for the United Arab Emirates'
    const guideline = { id: 'egv-7', markdown: 'Use measured, direct language.' }

    await prepareRun(
      { ...BASE_INPUT, articleTitle: topic },
      makeClient(inserted, { guideline, researchPosture: 'evergreen', confirmedPosture: true }),
    )

    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toEqual(expect.objectContaining({
      // ENG-404 U9 dropped "APPROVED" from this heading: the writer reads the CURRENT SAVED
      // guideline, which may never have been signed off, so asserting approval to the model would
      // be the system telling the writer something it knows is not necessarily true.
      brand_context_cache: `## EDITORIAL GUIDELINE\n\n${guideline.markdown}`,
      metadata: expect.objectContaining({
        generation_context: {
          protectedTopic: topic,
          researchPosture: 'evergreen',
          // ENG-404 U11 — the confirmed-facts block is pinned onto the run at prepare, so a piece is
          // written against the fact sheet as it stood at that moment. `null` = nothing confirmed.
          confirmedFacts: null,
          editorialGuideline: {
            versionId: guideline.id,
            sha256: createHash('sha256').update(guideline.markdown).digest('hex'),
            markdown: guideline.markdown,
          },
        },
      }),
    }))
  })

  it('keeps legacy current_news when an evergreen posture is not backed by a complete confirmation', async () => {
    const inserted: Array<Record<string, unknown>> = []

    await prepareRun(BASE_INPUT, makeClient(inserted, { researchPosture: 'evergreen' }))

    expect(inserted[0].metadata).toEqual(expect.objectContaining({
      generation_context: expect.objectContaining({ researchPosture: 'current_news' }),
    }))
  })

  it('uses news.search_keyword before the selected article title when no requested title is supplied', async () => {
    const inserted: Array<Record<string, unknown>> = []
    await prepareRun(BASE_INPUT, makeClient(inserted, { newsSearchKeyword: 'Pinned research topic' }))

    expect(inserted[0].metadata).toEqual(expect.objectContaining({
      generation_context: expect.objectContaining({ protectedTopic: 'Pinned research topic' }),
    }))
  })

  it('keeps an explicit posture bound to research ahead of a differing confirmed workspace default', async () => {
    const inserted: Array<Record<string, unknown>> = []

    await prepareRun(
      BASE_INPUT,
      makeClient(inserted, {
        newsSearchKeyword: 'The importance of oil for the United Arab Emirates',
        newsResearchPosture: 'evergreen',
        researchPosture: 'current_news',
        confirmedPosture: true,
      }),
    )

    expect(inserted[0].metadata).toEqual(expect.objectContaining({
      generation_context: expect.objectContaining({
        protectedTopic: 'The importance of oil for the United Arab Emirates',
        researchPosture: 'evergreen',
      }),
    }))
  })

  it('fails rather than silently omitting an expected guideline after read failure', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(
      prepareRun(BASE_INPUT, makeClient(inserted, { guidelineError: new Error('database offline') })),
    ).rejects.toMatchObject({ name: 'PrepareRunReadError' })

    errorSpy.mockRestore()
    expect(inserted).toHaveLength(0)
  })

  it('classifies a rejected guideline query as retryable and inserts no run', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(
      prepareRun(BASE_INPUT, makeClient(inserted, { guidelineThrows: new Error('network reset') })),
    ).rejects.toMatchObject({ name: 'PrepareRunReadError' })

    errorSpy.mockRestore()
    expect(inserted).toHaveLength(0)
  })

  it('distinguishes a transient article read failure from a missing article', async () => {
    const inserted: Array<Record<string, unknown>> = []

    await expect(
      prepareRun(BASE_INPUT, makeClient(inserted, { newsError: new Error('connection lost') })),
    ).rejects.toMatchObject({ name: 'PrepareRunReadError' })

    expect(inserted).toHaveLength(0)
  })

  // ─── ENG-892 — every writer reads the client's lessons through this one cached block ───
  it('appends the active lessons to brand_context_cache and pins their ids on the run', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const lessonId = '5b35a272-0000-4000-8000-000000000001'
    await prepareRun(
      BASE_INPUT,
      makeClient(inserted, {
        guideline: { id: 'egv-7', markdown: 'Use measured, direct language.' },
        lessons: [{
          id: lessonId,
          rule_text: 'Never use hashtags in the caption.',
          failure_signature: 'hashtags_in_caption',
          targets: ['caption'],
          check_spec: { bans: [{ field: 'caption', pattern: 'hashtags' }] },
          hit_count: 7,
        }],
      }),
    )
    const cache = String(inserted[0].brand_context_cache)
    expect(cache).toContain('## EDITORIAL GUIDELINE')
    expect(cache).toContain("## LESSONS FROM THIS CLIENT'S REJECTIONS (client preferences)")
    expect(cache).toContain('- "Never use hashtags in the caption." (caption)')
    // After the guideline, so the guideline's own labelled bullets still end at a heading.
    expect(cache.indexOf('## LESSONS')).toBeGreaterThan(cache.indexOf('## EDITORIAL GUIDELINE'))
    expect(inserted[0].metadata).toMatchObject({ lessons: [{ id: lessonId, targets: ['caption'] }] })
  })

  it('a failed lessons read never fails the run, and is stamped rather than passed off as none', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const result = await prepareRun(BASE_INPUT, makeClient(inserted, { lessons: 'error' }))
    expect(result.skipped).toBe(false)
    expect(String(inserted[0].brand_context_cache)).not.toContain('LESSONS FROM THIS CLIENT')
    expect(inserted[0].metadata).toMatchObject({ lessons_unavailable: true })
    expect((inserted[0].metadata as Record<string, unknown>).lessons).toBeUndefined()
  })
})
