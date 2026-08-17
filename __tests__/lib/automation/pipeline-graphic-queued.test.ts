/**
 * ENG-179 U1 — a graphic's row lands BEFORE its image.
 *
 * The whole plan rests on one assumption: a `content_outputs` row can be written with no
 * `infographic_image.image_url` and nothing downstream falls over. Before this change the render ran
 * at `pipeline.ts:494`, *ahead* of the insert, which made the picture a precondition of the row —
 * and made a 3m41s render a 300s function's problem. These tests exercise that inversion end to end
 * against a fake Supabase client, so they fail if the render ever creeps back in front of the insert.
 *
 * The first test is the load-bearing one, deliberately: if a row with no image cannot be written,
 * the plan's premise is wrong and nothing else here matters.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// The infographic branch must make NO model call and NO render call. Both are mocked to THROW, so a
// regression that re-introduces either fails loudly here rather than silently costing 3m41s.
vi.mock('@/lib/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai')>()),
  callOpenRouter: vi.fn(async () => {
    throw new Error('the queued-graphic path must not call a model')
  }),
}))
vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: vi.fn(async () => {
    throw new Error('the queued-graphic path must not call a model')
  }),
}))
vi.mock('@/lib/content/infographic-image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/infographic-image')>()
  return {
    ...actual,
    generateInfographicImage: vi.fn(async () => {
      throw new Error('the queued-graphic path must not render in the request')
    }),
  }
})
vi.mock('@/lib/content/slop/seam', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/slop/seam')>()),
  filterFieldsAtSeam: vi.fn(async (fields: Array<{ value: string }>, context: { metadata: unknown }) => ({
    values: fields.map((field) => field.value),
    metadata: context.metadata,
    records: [],
    skipped: null,
  })),
}))

import { callOpenRouter } from '@/lib/ai'
import { generateContentForRun, generateStoryboardForRun } from '@/lib/automation/pipeline'
import { RUN_STATUS_AWAITING_IMAGE } from '@/lib/content/graphics-queue-status'

const RUN_ID = '11111111-1111-4111-8111-111111111111'

interface Recorded {
  contentInserts: Record<string, unknown>[]
  runUpdates: Record<string, unknown>[]
}

/**
 * A fake Supabase client covering exactly the calls `generateContentForRun` makes on the graphic
 * path: read the run, read the storyboard artifact, insert the content_output, update the run.
 */
function makeClient(opts: {
  storyboard: Record<string, unknown>
  specName?: string
  formatCategory?: string
  modality?: string
}): { client: any; recorded: Recorded } {
  const recorded: Recorded = { contentInserts: [], runUpdates: [] }

  const run = {
    id: RUN_ID,
    metadata: opts.modality
      ? { format_intent: { modality: opts.modality, description: 'a bold explainer graphic' } }
      : {},
    client_workspace_id: '22222222-2222-4222-8222-222222222222',
    automation_id: null,
    selected_angle_index: 0,
    brand_context_cache: '',
    // U2: the run's lens-version SELECT carries `lens_type` — the full-document key is
    // `<lens_type>_lens_md`, and `assembleLens` throws on a row that omits the column rather than
    // degrading to the six-field reconstruction unnoticed. This fixture models what the widened
    // query returns; `json_payload: null` still exercises the no-lens sentinel.
    //
    // U1/U5 widened it again with the seven confirmed writer-constraint columns, and
    // `resolveWriterConstraints` throws on a row that omits them for the same reason: absent KEYS
    // mean a select that forgot, and silently house-defaulting there would replace a confirmed
    // publication's limits with ours in every prompt. NULL VALUES are the ordinary unconfirmed
    // state and resolve to house defaults without complaint — which is what this fixture models.
    lens_versions: {
      id: 'lv1',
      // Named because the real select names it. The fixture mirrored an earlier select that omitted
      // it, which is how `versionNumber` came to be `undefined` behind a `number` on this very path.
      version_number: 1,
      json_payload: null,
      lens_type: 'master',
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
      lenses: { id: 'l1', name: 'House' },
    },
    format_specs: {
      id: 'fs1',
      spec_name: opts.specName ?? 'Infographic',
      format: opts.formatCategory ?? 'graphic',
      spec_details: {},
    },
    news: {
      id: 'news-1',
      title: 'Port fees reshape Gulf shipping',
      summary: 'A summary.',
      deep_research_article: 'Body.',
      image_scrape_url: null,
      sources: [],
      source_type: 'editorial',
    },
  }

  const client: any = {
    from(table: string) {
      if (table === 'runs') {
        return {
          select: () => ({
            eq: () => ({ single: async () => ({ data: run, error: null }) }),
          }),
          update: (payload: Record<string, unknown>) => {
            recorded.runUpdates.push(payload)
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      if (table === 'artifacts') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    single: async () => ({
                      data: { id: 'artifact-1', content: opts.storyboard },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'content_outputs') {
        return {
          insert: (payload: Record<string, unknown>) => {
            recorded.contentInserts.push(payload)
            return {
              select: () => ({ single: async () => ({ data: { id: 'output-1' }, error: null }) }),
            }
          },
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  }

  return { client, recorded }
}

function makeStoryboardClient(): { client: any; artifactInserts: Record<string, unknown>[] } {
  const artifactInserts: Record<string, unknown>[] = []
  const run = {
    id: RUN_ID,
    metadata: {},
    client_workspace_id: '22222222-2222-4222-8222-222222222222',
    selected_angle_index: 0,
    brand_context_cache: '',
    lens_versions: {
      id: 'lv1',
      version_number: 1,
      json_payload: null,
      lens_type: 'master',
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
      lenses: { id: 'l1', name: 'House' },
    },
    format_specs: { id: 'fs1', spec_name: 'Infographic', format: 'graphic', spec_details: {} },
    news: {
      news_id: 'news-1',
      title: 'Port fees reshape Gulf shipping',
      search_keyword: 'Port fees reshape Gulf shipping',
      deep_research_article: 'Port fees increased next quarter.',
      sources: [],
      date: '2026-08-12T00:00:00.000Z',
    },
  }

  const client: any = {
    from(table: string) {
      if (table === 'runs') {
        return {
          select: () => ({ eq: () => ({ single: async () => ({ data: run, error: null }) }) }),
          update: () => ({ eq: async () => ({ error: null }) }),
        }
      }
      if (table === 'artifacts') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    single: async () => ({
                      data: { content: { angle_menu: [{ angle_title: 'Costs rise' }] } },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
          insert: async (payload: Record<string, unknown>) => {
            artifactInserts.push(payload)
            return { error: null }
          },
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  }
  return { client, artifactInserts }
}

const STORYBOARD_WITH_CAPTION = {
  graphic_structure: {
    caption: 'Gulf ports just repriced the whole route.\n\n#shipping #gulf #logistics',
    slides_or_sections: [
      { section_name: 'Hook', headline: 'Fees jump 40%', body_text: 'Effective next quarter.' },
      { section_name: 'Why', headline: 'Congestion', body_text: 'Berth time doubled.' },
    ],
  },
}

describe('ENG-179 U1 — the graphic row lands before the image', () => {
  beforeEach(() => vi.clearAllMocks())

  it('inserts a content_outputs row with NO image and does not throw (the load-bearing assumption)', async () => {
    const { client, recorded } = makeClient({ storyboard: STORYBOARD_WITH_CAPTION })

    await expect(generateContentForRun(RUN_ID, client)).resolves.toBeTruthy()

    expect(recorded.contentInserts).toHaveLength(1)
    const graphic = recorded.contentInserts[0].infographic_image as Record<string, unknown>
    expect(graphic).toBeTruthy()
    expect(graphic.image_url).toBeUndefined()
    expect(graphic.status).toBe('pending')
  })

  it("keeps `content` as exactly the 'INFOGRAPHIC_FORMAT' sentinel (KD5)", async () => {
    const { client, recorded } = makeClient({ storyboard: STORYBOARD_WITH_CAPTION })
    await generateContentForRun(RUN_ID, client)
    expect(recorded.contentInserts[0].content).toBe('INFOGRAPHIC_FORMAT')
  })

  it('AE2 — the caption is on the row before any render exists', async () => {
    const { client, recorded } = makeClient({ storyboard: STORYBOARD_WITH_CAPTION })
    await generateContentForRun(RUN_ID, client)
    const graphic = recorded.contentInserts[0].infographic_image as Record<string, unknown>
    expect(graphic.caption).toContain('Gulf ports just repriced')
    expect(graphic.image_url).toBeUndefined()
  })

  it('lands the run in awaiting_image — not completed, not generating', async () => {
    const { client, recorded } = makeClient({ storyboard: STORYBOARD_WITH_CAPTION })
    await generateContentForRun(RUN_ID, client)

    const terminal = recorded.runUpdates.at(-1)!
    expect(terminal.status).toBe(RUN_STATUS_AWAITING_IMAGE)
    expect(terminal.status).not.toBe('completed')
    // No completion timestamp: the piece is not finished, and stamping one would record a
    // completion that has not happened.
    expect(terminal.completed_at).toBeUndefined()
  })

  /**
   * ENG-184: the flip into `awaiting_image` is the FIRST writer of the queue clock, and the
   * stranded-queue sweep has no `created_at` fallback to fall back on. A flip that forgets the stamp
   * produces a row the sweep can never date, which is the strand this feature exists to end.
   */
  it('stamps queued_at on the flip, giving the stranded-queue sweep a clock to measure', async () => {
    const { client, recorded } = makeClient({ storyboard: STORYBOARD_WITH_CAPTION })
    const before = Date.now()

    await generateContentForRun(RUN_ID, client)

    const terminal = recorded.runUpdates.at(-1)!
    const stamp = (terminal.metadata as { graphics_queue?: { queued_at?: string } } | undefined)?.graphics_queue
      ?.queued_at
    expect(typeof stamp).toBe('string')
    expect(Date.parse(stamp!)).toBeGreaterThanOrEqual(before)
  })

  it('reports the queued state to its caller so the agent can say "queued"', async () => {
    const { client } = makeClient({ storyboard: STORYBOARD_WITH_CAPTION })
    const result = await generateContentForRun(RUN_ID, client)
    expect(result.isGraphicQueued).toBe(true)
  })

  it('a graphic with no model-supplied caption still carries one, composed from its own copy', async () => {
    const { client, recorded } = makeClient({
      storyboard: {
        graphic_structure: {
          slides_or_sections: [
            { section_name: 'Hook', headline: 'Fees jump 40%', body_text: 'Effective next quarter.' },
          ],
        },
      },
    })
    await generateContentForRun(RUN_ID, client)
    const graphic = recorded.contentInserts[0].infographic_image as Record<string, unknown>
    expect(typeof graphic.caption).toBe('string')
    expect(graphic.caption as string).toContain('Fees jump 40%')
  })

  it('rejects a model-authored Sources heading in infographic copy before the content output insert', async () => {
    const { client, recorded } = makeClient({
      storyboard: {
        graphic_structure: {
          caption: 'Gulf ports just repriced the whole route.',
          slides_or_sections: [
            { section_name: 'Hook', headline: 'Fees jump 40%', body_text: 'Effective next quarter.' },
            { section_name: 'Evidence', headline: 'What changed', body_text: '### **Sources**:' },
          ],
        },
      },
    })

    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow(/unverified Sources/i)
    expect(recorded.contentInserts).toHaveLength(0)
  })

  it('rejects a Sources marker in the root storyboard caption selected for infographic persistence', async () => {
    const { client, recorded } = makeClient({
      storyboard: {
        caption: '## Sources',
        graphic_structure: {
          slides_or_sections: [
            { section_name: 'Hook', headline: 'Fees jump 40%', body_text: 'Effective next quarter.' },
          ],
        },
      },
    })

    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow(/unverified Sources/i)
    expect(recorded.contentInserts).toHaveLength(0)
  })

  it('a NON-graphic format is untouched: no queued status, no deferred render, no graphic jsonb', async () => {
    const { client, recorded } = makeClient({
      storyboard: { text_structure: { sections: [] } },
      specName: 'Custom Text',
      formatCategory: 'text',
      modality: 'text',
    })

    // The text branch calls a model, which the mock refuses — that refusal IS the evidence the
    // branch is unchanged, and it happens before any status write.
    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow('must not call a model')
    expect(recorded.runUpdates.some((u) => u.status === RUN_STATUS_AWAITING_IMAGE)).toBe(false)
    expect(recorded.contentInserts).toHaveLength(0)
  })
})

describe('infographic storyboard source integrity', () => {
  beforeEach(() => vi.clearAllMocks())

  it('rejects a model-authored Sources label before the storyboard artifact insert', async () => {
    vi.mocked(callOpenRouter).mockResolvedValueOnce(JSON.stringify({
      graphic_structure: {
        caption: '### Sources',
        slides_or_sections: [
          { section_name: 'Hook', headline: 'Fees jump 40%', body_text: 'Effective next quarter.' },
        ],
      },
    }))
    const { client, artifactInserts } = makeStoryboardClient()

    await expect(generateStoryboardForRun(RUN_ID, client)).rejects.toThrow(/unverified Sources/i)
    expect(artifactInserts).toHaveLength(0)
  })
})
