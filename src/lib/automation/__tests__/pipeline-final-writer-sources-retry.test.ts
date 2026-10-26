/**
 * ENG-858 — a final writer answer that wrote its own Sources block is asked for ONCE more, in-step,
 * instead of failing the whole pipeline (which the chat then reran from angles onwards). The
 * provenance gate is not weakened by it.
 *
 * Behavioural, through the real `generateContentForRun`. Faked: the writer call, the Supabase
 * client, and the stages that would reach another model or the network (slop seam, constraint
 * loop, carousel fit, hero and body pictures). Real: the gate (`hasUntrustedSourcesMarker`), the
 * retry helper, the payload assembly, the funnel gate and the insert.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const writerMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: writerMock,
}))
vi.mock('@/lib/content/slop/seam', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/slop/seam')>()),
  filterAtSeam: vi.fn(async (text: string, context: { metadata: unknown }) => ({
    text,
    changed: false,
    metadata: context.metadata,
    record: null,
    skipped: 'no-text',
  })),
  filterFieldsAtSeam: vi.fn(async (fields: Array<{ value: string }>, context: { metadata: unknown }) => ({
    values: fields.map((field) => field.value),
    metadata: context.metadata,
    records: [],
    skipped: null,
  })),
}))
vi.mock('@/lib/content/slop/enforce-constraints', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/slop/enforce-constraints')>()),
  enforceConstraints: vi.fn(async (input: { text: string }) => ({ text: input.text, changed: false, record: null })),
  withConstraintEnforcementRecord: vi.fn((metadata: unknown) => metadata),
}))
vi.mock('@/lib/brand/guideline-source-minimum', () => ({ readConfirmedSourceMinimum: vi.fn(async () => null) }))
vi.mock('@/lib/brand/brand-identity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/brand/brand-identity')>()),
  loadBrandIdentity: vi.fn(async () => ({ name: 'Test Desk', visualIdentity: {} })),
}))
vi.mock('@/lib/brand/watermark-settings', () => ({ loadWatermarkOverrides: vi.fn(async () => null) }))
vi.mock('@/lib/content/hero-image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/hero-image')>()),
  renderHeroImageBytes: vi.fn(async () => {
    throw new Error('no pictures in this test')
  }),
  renderSourceHeroBytes: vi.fn(async () => null),
}))
vi.mock('@/lib/content/source-image', () => ({ resolveSourceImageUrl: vi.fn(async () => null) }))
vi.mock('@/lib/content/body-images', () => ({ generateBodyImages: vi.fn(async () => undefined) }))
vi.mock('@/lib/content/carousel-style-profile', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/content/carousel-style-profile')>()
  return { ...original, resolveCarouselStyleProfile: vi.fn(async () => original.DEFAULT_CAROUSEL_STYLE_PROFILE) }
})
vi.mock('@/lib/content/carousel-copy-fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/carousel-copy-fit')>()),
  // The per-slide fit reaches a model; here every slide fits as written.
  prepareCarouselDeckCopy: vi.fn(async ({ sources }: { sources: Array<Record<string, unknown>> }) =>
    sources.map((source) => {
      const slot = { presence: 'optional', textMode: 'complete_prose', minWords: 1, maxWords: 40, targetLines: 2, maxLines: 4 }
      return {
        source,
        fitted: source,
        status: 'pass',
        reasons: [],
        rewriteAttempts: 0,
        contract: { source: 'house', archetypeId: 'content', archetypeRole: 'content', headline: slot, body: slot },
      }
    })),
}))

import { generateContentForRun } from '@/lib/automation/pipeline'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'
import { WRITER_RETRY_FEEDBACK, withWriterRetryFeedback } from '@/lib/automation/writer-retry'

const RUN_ID = 'run-858'
const FINAL_SOURCES_ERROR = 'Final content contained an unverified Sources block; no content was saved.'

type FormatSpec = { spec_name: string; format: string }
const CUSTOM_TEXT: FormatSpec = { spec_name: 'Custom Text', format: 'text' }
const FREEFORM_ARTICLE = { format_intent: { modality: 'text', textKind: 'article', description: 'a 300-word news piece' } }
const CAROUSEL: FormatSpec = { spec_name: 'Carousel 5', format: 'Carousel' }

function fakeRun(spec: FormatSpec, metadata: Record<string, unknown>) {
  return {
    id: RUN_ID,
    client_workspace_id: null,
    selected_angle_index: null,
    metadata,
    brand_context_cache: '',
    lens_version_id: null,
    guideline_version_id: null,
    news: {
      id: 'news-1',
      title: 'Central bank holds rates',
      search_keyword: 'rates',
      summary: 'The central bank held its policy rate at 3%.',
      deep_research_article: 'The central bank held its policy rate at 3%.',
      image_scrape_url: null,
      sources: [{ url: 'https://example.com/story', title: 'Example story', source_name: 'Example' }],
      source_type: 'user_topic',
    },
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: {},
      lens_type: 'house',
      // Every constraint column present and unset: the house defaults, loaded the way the select does.
      ...Object.fromEntries(WRITER_CONSTRAINT_COLUMNS.map((column) => [column, null])),
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: { id: 'fs-1', spec_details: {}, ...spec },
    client_workspaces: null,
  }
}

/** A Supabase stand-in that records every insert and update, per table, in order. */
function fakeClient(run: ReturnType<typeof fakeRun>) {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = []
  const updates: Array<{ table: string; row: Record<string, unknown> }> = []
  const from = (table: string) => {
    const query: Record<string, unknown> = {}
    let inserting = false
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      in: () => query,
      order: () => query,
      limit: () => query,
      single: async () => {
        if (inserting) return { data: { id: 'output-1' }, error: null }
        if (table === 'runs') return { data: run, error: null }
        return { data: { id: 'storyboard-1', content: { narrative_framework: 'Hook, then the hold, then why.' } }, error: null }
      },
      insert: (row: Record<string, unknown>) => {
        inserts.push({ table, row })
        inserting = true
        return query
      },
      update: (row: Record<string, unknown>) => {
        updates.push({ table, row })
        return { eq: async () => ({ error: null }) }
      },
    })
    return query
  }
  const rpc = async (name: string, args: { p_patch?: Record<string, unknown> }) => {
    if (name === 'merge_run_metadata') {
      updates.push({ table: 'runs', row: { metadata: args.p_patch ?? {} } })
      return { error: null }
    }
    return { error: { message: `unexpected rpc ${name}` } }
  }
  return { client: { from, rpc } as never, inserts, updates }
}

function completion(content: unknown) {
  return {
    content: typeof content === 'string' ? content : JSON.stringify(content),
    finishReason: 'stop',
    model: 'test-model',
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
  }
}

/** The calls the final writer made (the only model calls this harness lets through). */
const writerCalls = () =>
  writerMock.mock.calls.map(([system, user, options]) => ({
    system: system as string,
    user: user as string,
    tag: (options as { tag?: string }).tag,
  }))

/** The last `writer_diagnostics` written to the run. */
function lastDiagnostics(updates: Array<{ table: string; row: Record<string, unknown> }>) {
  const runWrites = updates.filter(
    (update) => update.table === 'runs' && (update.row.metadata as Record<string, unknown> | undefined)?.writer_diagnostics,
  )
  return (runWrites.at(-1)?.row.metadata as { writer_diagnostics: Record<string, unknown> } | undefined)
    ?.writer_diagnostics
}

const CLEAN_ARTICLE = { title: 'Rates held', content: 'The central bank held its policy rate at 3%, citing steady prices.' }
const SOURCES_ARTICLE = {
  title: 'Rates held',
  content: 'The central bank held its policy rate at 3%.\n\n## Sources\n1. Reuters — https://example.com/reuters',
}

beforeEach(() => {
  writerMock.mockReset()
  process.env.GUIDELINE_ENFORCEMENT_ENABLED = 'false'
  // Nothing here may reach the network; a stray call fails loudly instead of paying.
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new Error('network is off in this test')
  }))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  delete process.env.GUIDELINE_ENFORCEMENT_ENABLED
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('an article whose writer wrote its own Sources block', () => {
  it('is asked once more with the refusal stated, and ships the clean second answer', async () => {
    writerMock.mockResolvedValueOnce(completion(SOURCES_ARTICLE)).mockResolvedValueOnce(completion(CLEAN_ARTICLE))
    const { client, inserts, updates } = fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE))

    const result = await generateContentForRun(RUN_ID, client)

    const calls = writerCalls()
    expect(calls).toHaveLength(2)
    // Same system prompt; the same user prompt plus the refusal — no new source, no search.
    expect(calls[1].system).toBe(calls[0].system)
    expect(calls[1].user).toBe(withWriterRetryFeedback(calls[0].user, 'unverified_sources_block'))
    expect(calls[1].user).toContain(WRITER_RETRY_FEEDBACK.unverified_sources_block)
    expect(calls[0].tag).toBe('writer.article')
    expect(calls[1].tag).toBe('writer.article.retry-sources')

    const outputs = inserts.filter((insert) => insert.table === 'content_outputs')
    expect(outputs).toHaveLength(1)
    const body = String((outputs[0].row.content as { content: string }).content)
    expect(body).toContain('citing steady prices')
    // The only Sources block is the verified footer we append, from the stored source set.
    expect(body).toContain('---\nSources:\n1. Example')
    expect(body).not.toContain('Reuters')
    expect(result.data).toBe(outputs[0].row.content)

    const diagnostics = lastDiagnostics(updates)
    expect(diagnostics?.sourcesRetry).toEqual({ step: 'final-writer', outcome: 'recovered' })
    expect((diagnostics?.validation as Record<string, unknown> | undefined)?.sources).toBeUndefined()
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('[writer-retry] step=final-writer run=run-858 reason=unverified_sources_block outcome=recovered'),
    )
  })

  it('fails with the original error, records it, and saves nothing when the retry also writes one', async () => {
    writerMock.mockResolvedValue(completion(SOURCES_ARTICLE))
    const { client, inserts, updates } = fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE))

    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow(FINAL_SOURCES_ERROR)

    // Exactly one retry — never a third call.
    expect(writerCalls()).toHaveLength(2)
    expect(inserts.filter((insert) => insert.table === 'content_outputs')).toHaveLength(0)
    const diagnostics = lastDiagnostics(updates)
    expect(diagnostics?.validation).toMatchObject({ sources: 'failed' })
    expect(diagnostics?.sourcesRetry).toEqual({ step: 'final-writer', outcome: 'failed_again' })
  })

  it('runs the gate on the retried answer: a different marker spelling there is refused too', async () => {
    writerMock
      .mockResolvedValueOnce(completion(SOURCES_ARTICLE))
      // A colonless bold label on the second answer — the gate's section-label arm, not the first's heading.
      .mockResolvedValueOnce(completion({ title: 'Rates held', content: 'The bank held at 3%.\n\n**Sources**\n- Reuters' }))
    const { client, inserts } = fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE))

    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow(FINAL_SOURCES_ERROR)
    expect(writerCalls()).toHaveLength(2)
    expect(inserts.filter((insert) => insert.table === 'content_outputs')).toHaveLength(0)
  })

  it('a clean first answer makes exactly one writer call and records no retry', async () => {
    writerMock.mockResolvedValueOnce(completion(CLEAN_ARTICLE))
    const { client, inserts, updates } = fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE))

    await generateContentForRun(RUN_ID, client)

    expect(writerCalls()).toHaveLength(1)
    expect(inserts.filter((insert) => insert.table === 'content_outputs')).toHaveLength(1)
    expect(lastDiagnostics(updates)).not.toHaveProperty('sourcesRetry')
  })
})

describe('only the Sources refusal is retried', () => {
  it('an unparseable answer still fails on the first call', async () => {
    writerMock.mockResolvedValue(completion('{{{ not json'))
    const { client } = fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE))
    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow('Failed to parse content: AI returned invalid JSON')
    expect(writerCalls()).toHaveLength(1)
  })

  it('a cut-off answer still fails on the first call', async () => {
    writerMock.mockResolvedValue({ ...completion(CLEAN_ARTICLE), finishReason: 'length' })
    const { client } = fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE))
    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow('Final writer output was incomplete')
    expect(writerCalls()).toHaveLength(1)
  })

  it('a transport failure is not retried here', async () => {
    writerMock.mockRejectedValue(new Error('timeout'))
    const { client } = fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE))
    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow('timeout')
    expect(writerCalls()).toHaveLength(1)
  })

  it('a first answer that failed for another reason is never followed by a Sources retry', async () => {
    // The Blog envelope refusal on a fixed Blog spec, carrying a Sources block as well.
    writerMock.mockResolvedValue(completion({ content: 'no blog shape\n\nSources: Reuters' }))
    const { client } = fakeClient(fakeRun({ spec_name: 'Blog Post Long', format: 'text' }, {}))
    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow('Fixed Blog output did not match')
    expect(writerCalls()).toHaveLength(1)
  })
})

describe('a carousel whose copy writer wrote its own Sources block', () => {
  const slides = (caption: string) => ({
    slides: Array.from({ length: 5 }, (_, index) => ({
      eyebrow: '',
      headline: `Rates held ${index + 1}`,
      highlight_phrase: 'Rates held',
      body: 'The central bank held its policy rate at 3%.',
      secondary_body: '',
    })),
    caption,
  })
  const CLEAN_DECK = slides('The bank held. #rates #economy #news')
  const SOURCES_DECK = slides('The bank held. #rates\n\nSources: Reuters, Bloomberg')

  it('is asked once more at the copy writer, and the clean deck ships', async () => {
    writerMock.mockResolvedValueOnce(completion(SOURCES_DECK)).mockResolvedValueOnce(completion(CLEAN_DECK))
    const { client, inserts, updates } = fakeClient(fakeRun(CAROUSEL, {}))

    await generateContentForRun(RUN_ID, client)

    const calls = writerCalls()
    expect(calls).toHaveLength(2)
    expect(calls[1].user).toBe(withWriterRetryFeedback(calls[0].user, 'unverified_sources_block'))
    expect(calls[0].tag).toBe('writer.carousel')
    expect(calls[1].tag).toBe('writer.carousel.retry-sources')

    const outputs = inserts.filter((insert) => insert.table === 'content_outputs')
    expect(outputs).toHaveLength(1)
    expect((outputs[0].row.carousel_copy as { caption: string }).caption).toBe('The bank held. #rates #economy #news')
    expect(lastDiagnostics(updates)?.sourcesRetry).toEqual({ step: 'carousel-copy', outcome: 'recovered' })
  })

  it('fails with the original error at the funnel gate when the retried deck carries one too', async () => {
    writerMock.mockResolvedValue(completion(SOURCES_DECK))
    const { client, inserts, updates } = fakeClient(fakeRun(CAROUSEL, {}))

    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow(FINAL_SOURCES_ERROR)

    expect(writerCalls()).toHaveLength(2)
    expect(inserts.filter((insert) => insert.table === 'content_outputs')).toHaveLength(0)
    const diagnostics = lastDiagnostics(updates)
    expect(diagnostics?.validation).toMatchObject({ sources: 'failed' })
    expect(diagnostics?.sourcesRetry).toEqual({ step: 'carousel-copy', outcome: 'failed_again' })
  })

  it('an unparseable first deck still takes the one JSON retry, and no second retry follows it', async () => {
    writerMock.mockResolvedValueOnce(completion('{{{ nope')).mockResolvedValueOnce(completion(SOURCES_DECK))
    const { client, inserts } = fakeClient(fakeRun(CAROUSEL, {}))

    // The one retry was spent on the JSON; the Sources block then meets the funnel gate as before.
    await expect(generateContentForRun(RUN_ID, client)).rejects.toThrow(FINAL_SOURCES_ERROR)
    expect(writerCalls().map((call) => call.tag)).toEqual(['writer.carousel', 'writer.carousel.retry-json'])
    expect(inserts.filter((insert) => insert.table === 'content_outputs')).toHaveLength(0)
  })
})
