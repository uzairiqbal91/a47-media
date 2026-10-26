/**
 * ENG-859 — the pipeline returns an article BEFORE its pictures exist.
 *
 * The cover (~35–40 s on `openai/gpt-image-2`) and the in-body pictures used to be painted inline,
 * and the chat reply waited for them. Now `generateContentForRun` saves the article with
 * `hero_image: { status: 'generating' }`, hands the pictures to the background job, and returns
 * without calling a single picture function.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: vi.fn(),
}))
vi.mock('@/lib/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai')>()),
  callOpenRouter: vi.fn(),
}))
vi.mock('@/lib/content/slop/seam', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/slop/seam')>()),
  filterAtSeam: vi.fn(async (value: string, context: { metadata: unknown }) => ({
    text: value,
    changed: false,
    metadata: context.metadata,
    record: null,
    skipped: null,
  })),
  filterFieldsAtSeam: vi.fn(async (fields: Array<{ value: string }>, context: { metadata: unknown }) => ({
    values: fields.map((field) => field.value),
    metadata: context.metadata,
    records: [],
    skipped: null,
  })),
}))
// Every picture function the pipeline used to call inline. None may run inside the pipeline now.
vi.mock('@/lib/content/hero-image', () => ({
  SOURCE_HERO_MODEL: 'source-photo',
  renderSourceHeroBytes: vi.fn(async () => null),
  renderHeroImageBytes: vi.fn(async () => ({ bytes: new Uint8Array([1]), mimeType: 'image/png' as const, model: 'gpt-image-2' })),
  applyHeroWatermark: vi.fn(async (bytes: Uint8Array) => bytes),
  cropSourceBufferToHero: vi.fn(),
}))
vi.mock('@/lib/content/body-images', () => ({ generateBodyImages: vi.fn() }))
vi.mock('@/lib/content/article-pictures-dispatch', () => ({ startArticlePictures: vi.fn() }))

import { callOpenRouterWithFinishReason } from '@/lib/ai/openrouter'
import { generateContentForRun } from '@/lib/automation/pipeline'
import { renderHeroImageBytes, renderSourceHeroBytes } from '@/lib/content/hero-image'
import { generateBodyImages } from '@/lib/content/body-images'
import { startArticlePictures } from '@/lib/content/article-pictures-dispatch'

const RUN_ID = '33333333-3333-4333-8333-333333333333'
const TOPIC = 'Why AirAsia is adding routes'

const mockWriter = vi.mocked(callOpenRouterWithFinishReason)
const mockStart = vi.mocked(startArticlePictures)

function makeClient(textKind: 'article' | 'non_article', extras?: { skipPictures?: true }) {
  const contentInserts: Array<Record<string, unknown>> = []
  const events: string[] = []
  const run = {
    id: RUN_ID,
    metadata: {
      format_intent: {
        modality: 'text' as const,
        description: extras?.skipPictures ? 'a 600-word article, no photos' : 'a 600-word article',
        textKind,
        ...(extras?.skipPictures ? { skipPictures: true as const } : {}),
      },
      generation_context: { protectedTopic: TOPIC, researchPosture: 'evergreen', editorialGuideline: null },
    },
    client_workspace_id: null,
    selected_angle_index: null,
    brand_context_cache: '',
    lens_versions: {
      id: 'lv-1', version_number: 1, json_payload: null, lens_type: 'master',
      writer_target_article_words: null, writer_article_min_words: null, writer_article_max_words: null,
      writer_max_sentence_words: null, writer_max_paragraph_sentences: null, writer_max_paragraph_words: null,
      writer_forbid_body_questions: null, writer_forbid_body_exclamations: null,
      writer_opening_summary_enabled: null, writer_opening_summary_bullet_count: null,
      writer_opening_summary_max_words_per_bullet: null, writer_research_posture: null,
      writer_constraints_confirmed_at: null, writer_constraints_confirmed_by: null,
      writer_constraints_confirmed_by_name: null,
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: { id: 'fs-1', spec_name: 'Custom Text', format: 'text', spec_details: {} },
    news: {
      id: 'news-1', title: TOPIC, search_keyword: TOPIC, summary: 'AirAsia adds routes.',
      deep_research_article: `# ${TOPIC}\n\nAirAsia adds routes.`,
      image_scrape_url: 'https://example.com/photo.jpg', sources: [], source_type: 'user_topic',
    },
  }
  const client = {
    from(table: string) {
      if (table === 'runs') {
        return {
          select: () => ({ eq: () => ({ single: async () => ({ data: run, error: null }) }) }),
          update: (payload: Record<string, unknown>) => {
            if (payload.status === 'completed') events.push('run-completed')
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
                      data: { id: 'storyboard-1', content: { text_structure: { sections: [] } } },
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
            contentInserts.push({ ...payload })
            events.push('content-saved')
            return { select: () => ({ single: async () => ({ data: { id: 'co-1' }, error: null }) }) }
          },
          update: () => ({ eq: async () => ({ error: null }) }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
    // ENG-1547 — runs.metadata writes merge through this RPC (jsonb_set), not a whole-object update.
    rpc: async (name: string) => ({ error: name === 'merge_run_metadata' ? null : { message: `unexpected rpc ${name}` } }),
  }
  mockStart.mockImplementation(async () => {
    events.push('pictures-handed-off')
    return { started: true }
  })
  return { client, contentInserts, events }
}

describe('generateContentForRun hands the pictures off (ENG-859)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockWriter.mockReset()
    mockWriter.mockResolvedValue({
      content: JSON.stringify({ content: { title: TOPIC, body: `# ${TOPIC}\n\nAirAsia is adding routes across the region.`, metadata: {} } }),
      finishReason: 'stop',
      model: 'test',
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    } as never)
  })

  it('saves the article as "cover coming" and returns without painting anything', async () => {
    const { client, contentInserts, events } = makeClient('article')

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    expect(contentInserts).toHaveLength(1)
    expect(contentInserts[0]?.hero_image).toEqual({ status: 'generating' })
    // The pipeline no longer waits for — or even starts — a picture itself.
    expect(renderHeroImageBytes).not.toHaveBeenCalled()
    expect(renderSourceHeroBytes).not.toHaveBeenCalled()
    expect(generateBodyImages).not.toHaveBeenCalled()
    // It hands the saved row to the background job, once, after the save and the run flip.
    expect(mockStart).toHaveBeenCalledTimes(1)
    expect(mockStart).toHaveBeenCalledWith(client, { contentOutputId: 'co-1', bodyImages: true })
    expect(events).toEqual(['content-saved', 'run-completed', 'pictures-handed-off'])
  })

  it('ENG-1116 — skips the cover job when the operator said no photos', async () => {
    const { client, contentInserts } = makeClient('article', { skipPictures: true })

    await generateContentForRun(RUN_ID, client as never)

    expect(contentInserts[0]?.hero_image).toBeUndefined()
    expect(mockStart).not.toHaveBeenCalled()
  })

  it('asks for no in-body pictures on a non-article text piece (a script or a poem)', async () => {
    const { client } = makeClient('non_article')

    await generateContentForRun(RUN_ID, client as never)

    expect(mockStart).toHaveBeenCalledWith(client, { contentOutputId: 'co-1', bodyImages: false })
  })

  it('still returns the article when the job could not be started', async () => {
    const { client, contentInserts } = makeClient('article')
    mockStart.mockResolvedValueOnce({ started: false })

    const result = await generateContentForRun(RUN_ID, client as never)

    expect(result.data).toBeTruthy()
    expect(contentInserts).toHaveLength(1)
  })
})
