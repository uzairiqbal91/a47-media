/**
 * #369 — free-form intent must guard modality detection and the text branch,
 * additively, so legacy runs (no `format_intent`) keep their exact path.
 *
 * Asserted structurally (the approach pipeline-client-workspace.test.ts uses):
 * a behavioral test of generateContentForRun would need the whole angles→
 * storyboard→AI flow mocked, whereas the invariant here is precisely that the
 * four detection expressions each have an `m ? … : <legacy>` form and that a
 * free-form text branch exists. If someone re-hardcodes spec_name-only
 * detection, or drops the free-form branch, this fails loudly.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { readPipelineSource, functionBody } from './pipeline-source'

vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: vi.fn(),
}))
vi.mock('@/lib/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai')>()),
  callOpenRouter: vi.fn().mockResolvedValue(JSON.stringify({
    slides: Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1}`, body: 'Body' })),
    caption: 'Caption',
  })),
}))
vi.mock('@/lib/content/slop/seam', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/slop/seam')>()),
  filterFieldsAtSeam: vi.fn(async (fields: Array<{ value: string }>, context: { metadata: unknown }) => ({
    values: fields.map((field) => field.value),
    metadata: context.metadata,
    records: [],
    skipped: null,
  })),
}))

import { callOpenRouterWithFinishReason } from '@/lib/ai/openrouter'
import { generateContentForRun } from '@/lib/automation/pipeline'

describe('generateContentForRun free-form guards (#369)', () => {
  const src = readPipelineSource()
  const body = functionBody(src, 'generateContentForRun')

  it('reads the free-form intent through the validating accessor', () => {
    // readFormatIntent is the ONE sanctioned metadata read: it validates the
    // modality and clamps every numeric target (runs.metadata is client-writable
    // under runs_update_own RLS). A raw cast here would trust tampered metadata.
    expect(body).toMatch(/const intent = readFormatIntent\(run\.metadata\)/)
    expect(body).toMatch(/const m = intent\?\.modality/)
  })

  it('the storyboard builder reads intent through the same validating accessor', () => {
    const storyboardBody = functionBody(src, 'generateStoryboardForRun')
    expect(storyboardBody).toMatch(/const storyboardIntent = readFormatIntent\(run\.metadata\)/)
  })

  it('each modality flag is intent-guarded AND retains the legacy fallback', () => {
    // Every guard must be `m ? <modality check> : <the original spec_name/format expression>`.
    expect(body).toMatch(/isInfographicFormat\s*=\s*m\s*\?[^\n]*format\.spec_name === 'Infographic'/)
    expect(body).toMatch(/isCarouselFormat\s*=\s*m\s*\?[^\n]*CAROUSEL_FORMATS\.includes\(format\.spec_name\)/)
    expect(body).toMatch(/isAudioFormat\s*=\s*m\s*\?[^\n]*format\.format === 'audio'/)
    expect(body).toMatch(/isTextFormat\s*=\s*m\s*\?[^\n]*format\.format \|\| ''/)
  })

  it('has a dedicated free-form text branch that runs before the legacy text/generic branches', () => {
    const freeform = body.indexOf('if (intent && isTextFormat)')
    const legacyText = body.indexOf('} else if (textPrompt && isTextFormat)')
    expect(freeform).toBeGreaterThan(-1)
    expect(legacyText).toBeGreaterThan(-1)
    expect(freeform).toBeLessThan(legacyText)
    // The free-form branch uses the free-form system prompt, not the spec table.
    expect(body).toMatch(/systemPrompt = GENERATE_FREEFORM_TEXT/)
  })

  it('carousel honors a free-form slide count, clamped, still falling back to the preset', () => {
    // Stage 2: intent.slides overrides, but the legacy CAROUSEL_SLIDE_COUNTS
    // fallback must remain for non-free-form runs — and the whole expression
    // must pass through the 1-20 clamp (unit-tested in format-intent.test.ts).
    expect(body).toMatch(/clampSlideCount\(intent\?\.slides \?\? CAROUSEL_SLIDE_COUNTS\[format\.spec_name\] \?\? 7\)/)
  })

  it('free-form text still grounds in the selected angle and storyboard outline', () => {
    // The run pays for angle selection + an intent-aware storyboard before
    // content; the free-form branch must feed them in as optional guidance
    // (the requested format wins), not silently drop them.
    const freeform = body.indexOf('if (intent && isTextFormat)')
    const nextBranch = body.indexOf('} else if (audioPrompt && isAudioFormat)')
    const freeformSlice = body.slice(freeform, nextBranch)
    expect(freeformSlice).toContain('fetchSelectedAngleContext(client, runId, run.selected_angle_index)')
    expect(freeformSlice).toContain('NARRATIVE OUTLINE')
  })

  it('layers free-form guidance into audio/video prompts without replacing their system prompt', () => {
    // The intent style block is built once and injected; the audio/video SYSTEM
    // prompts still come from the preset (guaranteeing the TTS/render schema).
    expect(body).toMatch(/const intentStyleBlock = intent/)
    // Audio branch still selects the preset's audio prompt (schema anchor).
    expect(body).toMatch(/getAudioFormatPrompt\(format\.spec_name\)/)
  })

  it('uses the detailed completion for final text and rejects non-stop output before parsing', () => {
    expect(body).toContain('callOpenRouterWithFinishReason')
    const stopGuard = body.indexOf("finishReason === 'stop'")
    const parse = body.indexOf('parseAIResponse(', stopGuard)
    expect(stopGuard).toBeGreaterThan(-1)
    expect(parse).toBeGreaterThan(stopGuard)
  })

})

const mockDetailedCompletion = vi.mocked(callOpenRouterWithFinishReason)
const RUN_ID = '11111111-1111-4111-8111-111111111111'
const RAW_MODEL_BODY = '{"slides":[{"headline":"partial secret model body"}'
const RAW_ARTICLE = 'private full source article text'

function makeTruncatedCarouselClient() {
  const runUpdates: Array<Record<string, unknown>> = []
  const contentInserts: Array<Record<string, unknown>> = []
  const run = {
    id: RUN_ID,
    metadata: {
      generation_context: {
        protectedTopic: 'The importance of oil for the United Arab Emirates',
        researchPosture: 'evergreen',
        editorialGuideline: {
          versionId: 'egv-1',
          sha256: 'a'.repeat(64),
          markdown: 'private approved guideline text',
        },
      },
    },
    client_workspace_id: 'ws-1',
    selected_angle_index: 0,
    brand_context_cache: '## APPROVED EDITORIAL GUIDELINE\n\nprivate approved guideline text',
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: null,
      lens_type: 'master',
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
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: { id: 'fs-1', spec_name: 'Carousel 5', format: 'graphic', spec_details: {} },
    news: {
      id: 'news-1',
      title: 'Source title',
      summary: 'Private summary',
      deep_research_article: RAW_ARTICLE,
      sources: [],
      source_type: 'editorial',
    },
  }
  const client = {
    from(table: string) {
      if (table === 'runs') {
        return {
          select: () => ({ eq: () => ({ single: async () => ({ data: run, error: null }) }) }),
          update: (payload: Record<string, unknown>) => {
            runUpdates.push(payload)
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
                      data: { id: 'storyboard-1', content: { carousel_structure: { slides: [] } } },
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
            contentInserts.push(payload)
            return { select: () => ({ single: async () => ({ data: { id: 'co-1' }, error: null }) }) }
          },
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  }
  return { client, runUpdates, contentInserts }
}

describe('generateContentForRun final-writer diagnostics', () => {
  beforeEach(() => vi.clearAllMocks())

  it('rejects a truncated native carousel before parsing and persists only factual safe diagnostics', async () => {
    mockDetailedCompletion.mockResolvedValue({
      content: RAW_MODEL_BODY,
      finishReason: 'length',
      model: 'anthropic/claude-sonnet-4.5',
      usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
    })
    const { client, runUpdates, contentInserts } = makeTruncatedCarouselClient()

    await expect(generateContentForRun(RUN_ID, client as never)).rejects.toThrow(/incomplete|finish reason/i)

    expect(contentInserts).toHaveLength(0)
    expect(runUpdates).toHaveLength(1)
    const metadata = runUpdates[0].metadata as Record<string, unknown>
    const diagnostics = metadata.writer_diagnostics as Record<string, unknown>
    expect(diagnostics).toEqual(expect.objectContaining({
      model: 'anthropic/claude-sonnet-4.5',
      finishReason: 'length',
      usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
      guidelineVersionId: 'egv-1',
      guidelineSha256: 'a'.repeat(64),
      posture: 'evergreen',
    }))
    expect(diagnostics).not.toHaveProperty('protectedTopicPresent')
    expect(diagnostics).not.toHaveProperty('validation')
    const serialized = JSON.stringify(diagnostics)
    expect(serialized).not.toContain(RAW_MODEL_BODY)
    expect(serialized).not.toContain(RAW_ARTICLE)
    expect(serialized).not.toContain('private approved guideline text')
  })
})
