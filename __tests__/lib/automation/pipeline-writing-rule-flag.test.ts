/**
 * ENG-371 U3 — every new qualifying article carries a writing-rule count.
 *
 * ─── WHY THE LENS FIXTURE IS THE *LEGACY* CONFIRMATION ───
 *
 * R1 says a confirmed cap is counted "regardless of which confirmation generation the workspace
 * holds". The legacy four-control confirmation is the case that makes that load-bearing: the
 * ENG-326 arm requires `confirmationCoverage === 'complete'`, so on a legacy row
 * `articleRequirements` is undefined and that arm never runs at all. Counting has to happen anyway.
 *
 * (Measured on prod 2026-08-21, and NOT what the plan's Problem Frame assumed: of 70 definitive
 * lens versions, 60 are unconfirmed, 7 are complete — Daman Markets among them, since 2026-08-17 —
 * and 3 are legacy. Daman's 28-word sentence went uncounted for the plan's SECOND reason, which is
 * the load-bearing one: even a complete confirmation only ever counted paragraph words and the
 * opening-summary shape. No code has ever counted words per sentence.)
 *
 * The harness is `pipeline-requirements-flag.test.ts`'s, extended with the two guideline tables the
 * §9 source reader queries and with `news.sources`, since the source half of the count reads the
 * SAME array that later becomes `content_outputs.sources`.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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
vi.mock('@/lib/content/hero-image', () => ({
  SOURCE_HERO_MODEL: 'source-photo',
  renderSourceHeroBytes: vi.fn(async () => null),
  renderHeroImageBytes: vi.fn(async () => ({
    bytes: new Uint8Array([1]),
    mimeType: 'image/png' as const,
  })),
  applyHeroWatermark: vi.fn(async (bytes: Uint8Array) => bytes),
}))
vi.mock('@/lib/content/source-image', () => ({
  resolveSourceImageUrl: vi.fn(async () => null),
}))
vi.mock('@/lib/content/guideline-check-pass', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/guideline-check-pass')>()),
  runGuidelineCheckPass: vi.fn(),
}))

import { callOpenRouterWithFinishReason } from '@/lib/ai/openrouter'
import { generateContentForRun } from '@/lib/automation/pipeline'
import { runGuidelineCheckPass } from '@/lib/content/guideline-check-pass'
import type { WritingRuleCheck } from '@/lib/content/writing-rule-flag'

const RUN_ID = '33333333-3333-4333-8333-333333333333'
const WORKSPACE = 'c662e7ca-c1d5-466a-b71a-d4bf0dcb1aab'
const TOPIC = 'The importance of oil for the United Arab Emirates'

/** 28 words, one sentence — the shape of the live Daman piece that shipped uncounted on 2026-08-20. */
const OVER_CAP_SENTENCE = 'The regulator said on Monday that the new capital rules would apply to '
  + 'every licensed broker operating in the emirate from the first day of next quarter onwards.'
const CLEAN_SENTENCE = 'The regulator published the new capital rules on Monday.'

const mockWriter = vi.mocked(callOpenRouterWithFinishReason)
const mockGuidelinePass = vi.mocked(runGuidelineCheckPass)

function completion(content: string, finishReason: 'stop' | 'length' = 'stop') {
  return {
    content,
    finishReason,
    model: 'anthropic/claude-sonnet-4.5',
    usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
  }
}

function compliantPass(body: string, bodyChanged = false) {
  return {
    verdict: 'compliant' as const,
    record: {
      final: {
        outcome: 'compliant' as const,
        redLineCount: 1,
        categoriesChecked: [],
        violations: [],
        model: 'test',
        latencyMs: 1,
        checkedAt: '2026-08-21T00:00:00.000Z',
      },
      preRepair: null,
      repair: null,
      unenforcedCountable: [],
      lengthViolations: [],
      judgedAt: '2026-08-21T00:00:00.000Z',
    },
    body,
    bodyChanged,
    lengthViolations: [],
  }
}

interface Source { url: string; title?: string; source_name?: string }

/** A chainable PostgREST stand-in that answers `maybeSingle` with whatever the fixture set. */
function guidelineBuilder(answer: { data: unknown; error: unknown }) {
  const builder: Record<string, unknown> = {}
  const chain = () => builder
  builder.select = chain
  builder.eq = chain
  builder.is = chain
  builder.order = chain
  builder.limit = chain
  builder.maybeSingle = async () => answer
  return builder
}

function makeArticleClient(options: {
  /** The four legacy controls, confirmed — or nothing confirmed at all (house provenance). */
  capsConfirmed: boolean
  workspaceId?: string | null
  /** The §9 field as stored on the approved guideline version, or null for no guideline at all. */
  sourceMinimumField?: { value: unknown; marker: string } | null
  sources?: Source[]
  insertErrors?: Array<{ code?: string; message?: string } | null>
}) {
  const runUpdates: Array<Record<string, unknown>> = []
  const contentInserts: Array<Record<string, unknown>> = []
  const insertErrors = [...(options.insertErrors ?? [])]
  const armed = options.capsConfirmed
  const workspaceId = options.workspaceId === undefined ? WORKSPACE : options.workspaceId
  const sources = options.sources ?? []
  const run = {
    id: RUN_ID,
    metadata: {
      format_intent: { modality: 'text' as const, description: 'a long-form article', textKind: 'article' as const },
      generation_context: {
        protectedTopic: TOPIC,
        researchPosture: 'evergreen',
        editorialGuideline: null,
      },
    },
    client_workspace_id: workspaceId,
    selected_angle_index: null,
    brand_context_cache: '',
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: null,
      lens_type: 'master',
      writer_target_article_words: null,
      writer_article_min_words: null,
      writer_article_max_words: null,
      // The FOUR legacy controls only.
      writer_max_sentence_words: armed ? 20 : null,
      writer_max_paragraph_sentences: armed ? 4 : null,
      writer_forbid_body_questions: armed ? false : null,
      writer_forbid_body_exclamations: armed ? false : null,
      // The five migrated controls stay NULL → `confirmationCoverage: 'legacy'`, which is what keeps
      // the ENG-326 arm (and its repair) out of every case in this file.
      writer_max_paragraph_words: null,
      writer_opening_summary_enabled: null,
      writer_opening_summary_bullet_count: null,
      writer_opening_summary_max_words_per_bullet: null,
      writer_research_posture: null,
      writer_constraints_confirmed_at: armed ? '2026-08-11T00:00:00.000Z' : null,
      writer_constraints_confirmed_by: armed ? 'staff-1' : null,
      writer_constraints_confirmed_by_name: armed ? 'Andre' : null,
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: { id: 'fs-1', spec_name: 'Custom Text', format: 'text', spec_details: {} },
    news: {
      id: 'news-1',
      title: TOPIC,
      search_keyword: TOPIC,
      summary: 'Oil has shaped the UAE economy.',
      deep_research_article: `# ${TOPIC}\n\nOil shaped the UAE economy.`,
      image_scrape_url: null,
      sources,
      source_type: 'user_topic',
    },
  }
  const guidelinePayload = options.sourceMinimumField === undefined || options.sourceMinimumField === null
    ? null
    : {
      schema_version: 1,
      sections: {
        section_9: { fields: { 'section_9.min_independent_sources': options.sourceMinimumField } },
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
      if (table === 'editorial_guidelines') {
        return guidelineBuilder({
          data: guidelinePayload === null ? null : { id: 'guideline-1' },
          error: null,
        })
      }
      if (table === 'editorial_guideline_versions') {
        return guidelineBuilder({
          data: guidelinePayload === null ? null : { json_payload: guidelinePayload },
          error: null,
        })
      }
      if (table === 'content_outputs') {
        return {
          insert: (payload: Record<string, unknown>) => {
            contentInserts.push({ ...payload })
            const error = insertErrors.shift() ?? null
            return {
              select: () => ({
                single: async () => (error
                  ? { data: null, error }
                  : { data: { id: 'co-1' }, error: null }),
              }),
            }
          },
          update: () => ({ eq: async () => ({ error: null }) }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
    // ENG-1547 — runs.metadata writes merge through this RPC (jsonb_set), not a whole-object update.
    rpc: async (name: string, args: { p_patch?: Record<string, unknown> }) => {
      if (name === 'merge_run_metadata') {
        runUpdates.push({ metadata: args.p_patch ?? {} })
        return { error: null }
      }
      return { error: { message: `unexpected rpc ${name}` } }
    },
  }
  return { client, runUpdates, contentInserts }
}

function recordOf(insert: Record<string, unknown> | undefined) {
  return {
    status: insert?.writing_rule_status as string | undefined,
    check: insert?.writing_rule_check as WritingRuleCheck | undefined,
  }
}

function articlePayload(body: string) {
  return JSON.stringify({ content: { title: TOPIC, body, metadata: {} } })
}

describe('the writing-rule counter (ENG-371 U3)', () => {
  beforeEach(() => {
    mockWriter.mockReset()
    mockGuidelinePass.mockReset()
    mockGuidelinePass.mockImplementation(async (args) => compliantPass(args.body))
  })

  it('flags the 28-word sentence against a legacy-confirmed 20-word cap, and still saves (AE1)', async () => {
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${OVER_CAP_SENTENCE}`)))
    const { client, contentInserts, runUpdates } = makeArticleClient({ capsConfirmed: true })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    const { status, check } = recordOf(contentInserts[0])
    expect(status).toBe('flagged')
    expect(check?.capsCounted).toBe(true)
    expect(check?.violations).toHaveLength(1)
    expect(check?.violations[0]).toMatchObject({ rule: 'sentence_length', measured: 28, limit: 20 })
    // R3 — the offending text itself, so a human finds the sentence without hunting for an index.
    expect(check?.violations[0].text).toContain('licensed broker')
    expect(check?.describesBody).toBe('shipping')
    // R4 — the piece SAVED, on the ordinary path, and nothing about the row refuses a publish.
    expect(contentInserts).toHaveLength(1)
    expect(contentInserts[0]?.status).toBe('final')
    expect(contentInserts[0]?.review_status).toBeUndefined()
    expect(runUpdates.some((u) => u.status === 'completed')).toBe(true)
    // The ENG-326 arm is untouched and stayed out of this — a legacy confirmation never arms it.
    expect(contentInserts[0]?.article_requirements_status).toBeUndefined()
  })

  it('counts NOTHING on a house-default workspace with no confirmed source minimum (AE2)', async () => {
    // House defaults are NUMBERS, not nulls, so a presence check would enforce a 25-word cap on
    // every client who never agreed to one. The gate is provenance.
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${OVER_CAP_SENTENCE}`)))
    const { client, contentInserts } = makeArticleClient({
      capsConfirmed: false,
      sourceMinimumField: null,
    })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    expect('writing_rule_status' in (contentInserts[0] ?? {})).toBe(false)
    expect('writing_rule_check' in (contentInserts[0] ?? {})).toBe(false)
  })

  it('flags a piece citing one source against a confirmed minimum of two (AE3)', async () => {
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${CLEAN_SENTENCE}`)))
    const { client, contentInserts } = makeArticleClient({
      capsConfirmed: true,
      sourceMinimumField: { value: 2, marker: 'confirmed by AM' },
      sources: [{ url: 'https://www.reuters.com/markets/one', source_name: 'Reuters' }],
    })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    const { status, check } = recordOf(contentInserts[0])
    expect(status).toBe('flagged')
    expect(check).toMatchObject({ sourceCount: 1, sourceMinimum: 2 })
    // The body is clean — the flag is entirely the source rule, and says so.
    expect(check?.violations).toEqual([])
    expect(check?.capsCounted).toBe(true)
  })

  it('counts DISTINCT outlets — the same masthead twice does not satisfy a minimum of two', async () => {
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${CLEAN_SENTENCE}`)))
    const { client, contentInserts } = makeArticleClient({
      capsConfirmed: true,
      sourceMinimumField: { value: 2, marker: 'confirmed by AM' },
      sources: [
        { url: 'https://www.reuters.com/markets/one', source_name: 'Reuters' },
        { url: 'https://uk.reuters.com/markets/two', source_name: 'Reuters UK' },
      ],
    })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    const { status, check } = recordOf(contentInserts[0])
    expect(status).toBe('flagged')
    expect(check).toMatchObject({ sourceCount: 1, sourceMinimum: 2 })
  })

  it('stays silent on the SEEDED minimum — the number no human confirmed (KTD5)', async () => {
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${CLEAN_SENTENCE}`)))
    const { client, contentInserts } = makeArticleClient({
      capsConfirmed: false,
      sourceMinimumField: { value: 2, marker: 'DEFAULT_APPLIED' },
      sources: [{ url: 'https://www.reuters.com/markets/one' }],
    })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    // Both gates closed: no caps confirmed, and the §9 number is the seeder's, not the client's.
    expect('writing_rule_status' in (contentInserts[0] ?? {})).toBe(false)
  })

  it('counts the §15 REPLACEMENT, not the body the writer returned', async () => {
    // Only the pre-repair body breaches. If the count ran before the §15 fold-in — or on the
    // writer's own string — this record would say `flagged`.
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${OVER_CAP_SENTENCE}`)))
    mockGuidelinePass.mockImplementation(async () => compliantPass(`# ${TOPIC}\n\n${CLEAN_SENTENCE}`, true))
    const { client, contentInserts } = makeArticleClient({ capsConfirmed: true })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    const { status, check } = recordOf(contentInserts[0])
    expect(status).toBe('passed')
    expect(check?.violations).toEqual([])
    // And the record SAYS which body it is about, so a later reader cannot mistake the repair's
    // prose for the writer's.
    expect(check?.describesBody).toBe('guideline_repaired')
  })

  it('never counts the Sources footnote appended after it', async () => {
    // Five numbered outlet lines are one paragraph of five "sentences" against a four-sentence cap,
    // and each line runs past twenty words. Counted, this body would flag; it must not be.
    const sources = [1, 2, 3, 4, 5].map((n) => ({
      url: `https://www.outlet${n}.com/story-${n}`,
      title: `A very long headline number ${n} about the regulator and the new capital rules that `
        + 'applied to every licensed broker in the emirate from the first day of the quarter',
      source_name: `Outlet ${n}`,
    }))
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${CLEAN_SENTENCE}`)))
    const { client, contentInserts } = makeArticleClient({
      capsConfirmed: true,
      sourceMinimumField: { value: 2, marker: 'confirmed by AM' },
      sources,
    })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    const { status, check } = recordOf(contentInserts[0])
    expect(check?.violations).toEqual([])
    expect(status).toBe('passed')
    // The footnote really did land on the saved body — otherwise this test proves nothing.
    const saved = JSON.stringify(contentInserts[0]?.content)
    expect(saved).toContain('Sources:')
  })

  it('saves the piece when the columns do not exist yet, dropping only the two keys', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${OVER_CAP_SENTENCE}`)))
    const { client, contentInserts } = makeArticleClient({
      capsConfirmed: true,
      insertErrors: [{ code: '42703', message: 'column content_outputs.writing_rule_status does not exist' }],
    })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    expect(contentInserts).toHaveLength(2)
    expect('writing_rule_status' in contentInserts[1]).toBe(false)
    expect('writing_rule_check' in contentInserts[1]).toBe(false)
    // Everything else about the row is identical — the piece is worth more than the flag.
    expect(contentInserts[1].content).toEqual(contentInserts[0].content)
    expect(contentInserts[1].id).toEqual(contentInserts[0].id)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('writing_rule_* columns are missing'),
      expect.anything(),
    )
    warn.mockRestore()
  })

  it('does NOT retry — or drop its keys — for an error about some OTHER column', () => {
    // The tolerance is narrow ON PURPOSE. A 42703 naming a different column is a different bug, and
    // a retry without OUR keys would hide it behind a second identical failure. `isMissingWriting-
    // RuleColumn` is also not `isMissingArticleRequirementsColumn` under a new name — two hand-
    // applied migrations mean "one pair exists and the other does not" is a real state, and one
    // shared predicate would let a live flag be thrown away by the wrong error.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockWriter.mockResolvedValue(completion(articlePayload(`# ${TOPIC}\n\n${OVER_CAP_SENTENCE}`)))
    const { client, contentInserts } = makeArticleClient({
      capsConfirmed: true,
      insertErrors: [{ code: '42703', message: 'column content_outputs.some_other_column does not exist' }],
    })

    return expect(generateContentForRun(RUN_ID, client as never)).rejects.toThrow(/Failed to save content/)
      .then(() => {
        expect(contentInserts).toHaveLength(1)
        expect(contentInserts[0].writing_rule_status).toBe('flagged')
        warn.mockRestore()
      })
  })

  it('records `unchecked` rather than nothing when no article body resolves', async () => {
    mockWriter.mockResolvedValue(completion(JSON.stringify({ content: { title: TOPIC, metadata: {} } })))
    const { client, contentInserts } = makeArticleClient({ capsConfirmed: true })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    const { status, check } = recordOf(contentInserts[0])
    expect(status).toBe('unchecked')
    expect(check?.describesBody).toBe('unresolved')
    expect(check?.capsCounted).toBe(false)
  })
})

describe('the counter is text-only, and its columns gate nothing (KTD2, R4)', () => {
  const pipeline = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')

  it('sits inside the isTextFormat guard, not the narrower article predicate', () => {
    // A structural assertion because the non-text branches (carousel, infographic, audio) each need
    // their own provider mocks to reach an insert at all. The claim is about WHERE the block sits:
    // `isTextFormat` is the same population the enforcement loop repairs — narrowing it to
    // `isScalarArticleTextFormat` would silently stop counting fixed-format blog posts.
    const seam = pipeline.slice(pipeline.indexOf('ENG-371 — THE WRITING-RULE COUNT'))
    const guard = seam.slice(0, seam.indexOf('const capsConfirmed'))
    expect(guard).toContain('if (isTextFormat) {')
    expect(guard).not.toContain('isScalarArticleTextFormat')
    expect(guard).not.toContain('isArticleTextFormat')
  })

  it('reads the caps from writerConstraints, never from a second resolution', () => {
    const seam = pipeline.slice(pipeline.indexOf('ENG-371 — THE WRITING-RULE COUNT'))
    const block = seam.slice(0, seam.indexOf('// The anti-slop seam'))
    expect(block).toContain('writerConstraints.constraints')
    expect(block).not.toContain('resolveWriterConstraints(')
    expect(block).not.toContain('deriveConstraintsFromLens')
  })
})
