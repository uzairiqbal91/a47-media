/**
 * ENG-326 — the article-requirements arm saves and flags, and the flag describes the SHIPPING body.
 *
 * ─── WHY THIS FILE EXISTS BESIDE `pipeline-freeform-guards.test.ts` ───
 *
 * The flipped characterization cases live there, in the harness they were written for. Four claims
 * cannot be driven from that harness, because they need the §15 arm to actually DO something:
 *
 *   * the `unchecked` path skips the §15 judge entirely (KTD7) — provable only by watching whether
 *     the judge was called at all;
 *   * a refused requirements repair leaves the §15 judge reading the ORIGINAL body (KTD7), which is
 *     now the shipping body — the invariant that keeps a §15 clearance clearable;
 *   * an ACCEPTED §15 repair re-counts the requirements and downgrades the stamp (KTD8);
 *   * the insert survives the two columns not existing yet (KTD4 write seam).
 *
 * So `runGuidelineCheckPass` is mocked here — the seam is injected rather than simulated, which is
 * the same reason it was extracted from the pipeline in the first place.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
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
vi.mock('@/lib/content/guideline-check-pass', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/guideline-check-pass')>()),
  runGuidelineCheckPass: vi.fn(),
}))

import { callOpenRouterWithFinishReason } from '@/lib/ai/openrouter'
import { AUDIO_WRITER_SETTINGS, WRITER_TEXT_MODEL } from '@/lib/ai/text-models'
import { generateContentForRun } from '@/lib/automation/pipeline'
import { runGuidelineCheckPass } from '@/lib/content/guideline-check-pass'
import { guidelineBodyHash } from '@/lib/content/gate-body-hash'
import { validateArticleRequirements, type ArticleRequirementsCheckRecord } from '@/lib/content/article-requirements'
import type { ArticleRequirements } from '@/lib/lens/writer-constraints'

const RUN_ID = '22222222-2222-4222-8222-222222222222'
const TOPIC = 'The importance of oil for the United Arab Emirates'
const DAMAN_REQUIREMENTS: ArticleRequirements = {
  maxParagraphWords: 45,
  openingSummary: { enabled: false, bulletCount: 3, maxWordsPerBullet: 35 },
}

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

/** A §15 pass that judged the body and found nothing — the default for every case below. */
function compliantPass(body: string) {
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
        checkedAt: '2026-08-18T00:00:00.000Z',
      },
      preRepair: null,
      repair: null,
      unenforcedCountable: [],
      lengthViolations: [],
      judgedAt: '2026-08-18T00:00:00.000Z',
    },
    body,
    bodyChanged: false,
    lengthViolations: [],
  }
}

/**
 * The article harness, with ONE addition over its sibling in `pipeline-freeform-guards.test.ts`:
 * `insertErrors` sequences the `content_outputs` insert's replies, which is what makes the
 * missing-column retry (KTD4) testable at all.
 */
function makeArticleClient(options: {
  writerOutput: unknown
  requirements?: ArticleRequirements | null
  insertErrors?: Array<{ code?: string; message?: string } | null>
  /**
   * ENG-571 — defaults to the article shape every other case here uses. Only the model-wiring
   * cases below pass 'audio', to prove the writer swap did NOT follow the text branch's options
   * object into the audio branch it shares.
   */
  modality?: 'text' | 'audio'
  /** Pass `null` to drop `format_intent`, which routes a text run to the generic branch. */
  formatIntent?: null
} ) {
  const runUpdates: Array<Record<string, unknown>> = []
  const contentInserts: Array<Record<string, unknown>> = []
  const insertErrors = [...(options.insertErrors ?? [])]
  const requirements = options.requirements === undefined ? DAMAN_REQUIREMENTS : options.requirements
  const armed = requirements !== null
  const run = {
    id: RUN_ID,
    metadata: {
      format_intent: options.formatIntent === null
        ? undefined
        : options.modality === 'audio'
          ? { modality: 'audio' as const, description: 'a short audio script' }
          : { modality: 'text' as const, description: 'a long-form article', textKind: 'article' as const },
      generation_context: {
        protectedTopic: TOPIC,
        researchPosture: 'evergreen',
        editorialGuideline: null,
      },
    },
    client_workspace_id: null,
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
      writer_max_sentence_words: armed ? 20 : null,
      writer_max_paragraph_sentences: armed ? 4 : null,
      writer_max_paragraph_words: armed ? requirements!.maxParagraphWords : null,
      writer_forbid_body_questions: armed ? false : null,
      writer_forbid_body_exclamations: armed ? false : null,
      writer_opening_summary_enabled: armed ? requirements!.openingSummary.enabled : null,
      writer_opening_summary_bullet_count: armed ? requirements!.openingSummary.bulletCount : null,
      writer_opening_summary_max_words_per_bullet: armed ? requirements!.openingSummary.maxWordsPerBullet : null,
      writer_research_posture: armed ? 'evergreen' : null,
      writer_constraints_confirmed_at: armed ? '2026-08-11T00:00:00.000Z' : null,
      writer_constraints_confirmed_by: armed ? 'staff-1' : null,
      writer_constraints_confirmed_by_name: armed ? 'Andre' : null,
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: options.modality === 'audio'
      // `audioPrompt` is looked up BY SPEC NAME (`getAudioFormatPrompt`), so an audio modality on a
      // text spec falls through to the generic branch instead. Reaching the audio branch takes a
      // real audio spec name.
      ? { id: 'fs-1', spec_name: 'Audio Short', format: 'audio', spec_details: {} }
      : { id: 'fs-1', spec_name: 'Custom Text', format: 'text', spec_details: {} },
    news: {
      id: 'news-1',
      title: TOPIC,
      search_keyword: TOPIC,
      summary: 'Oil has shaped the UAE economy.',
      deep_research_article: `# ${TOPIC}\n\nOil shaped the UAE economy.`,
      image_scrape_url: null,
      sources: [],
      source_type: 'user_topic',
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

function flagOf(insert: Record<string, unknown> | undefined) {
  return {
    status: insert?.article_requirements_status as string | undefined,
    check: insert?.article_requirements_check as ArticleRequirementsCheckRecord | undefined,
  }
}

describe('article-requirements arm: save-and-flag (ENG-326)', () => {
  beforeEach(() => {
    // `mockReset`, not `clearAllMocks`: the latter keeps queued `…Once` values, so an unconsumed
    // repair response leaks into the NEXT test's writer call and the failure it causes looks like a
    // pipeline bug three tests away from the fixture that set it.
    mockWriter.mockReset()
    mockGuidelinePass.mockReset()
    mockGuidelinePass.mockImplementation(async (args) => compliantPass(args.body))
  })

  it('flags `unchecked` and SKIPS the §15 judge when no article body can be resolved (AE3)', async () => {
    // A payload with a title and no body field at all: `resolveArticleBody` returns null, which used
    // to throw "Article could not be generated to the approved requirements" and save nothing.
    mockWriter.mockResolvedValue(completion(JSON.stringify({
      content: { title: TOPIC, metadata: {} },
    })))
    const { client, contentInserts, runUpdates } = makeArticleClient({ writerOutput: null })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    expect(contentInserts).toHaveLength(1)
    const { status, check } = flagOf(contentInserts[0])
    expect(status).toBe('unchecked')
    expect(check?.describesBody).toBe('unresolved')
    expect(check?.failureReason).toMatch(/no resolvable article body/i)
    // KTD7 — no verdict and NO HASH over an empty body. A `compliant` verdict hashed over '' would
    // be a version mismatch at every future clearance attempt.
    expect(mockGuidelinePass).not.toHaveBeenCalled()
    expect(contentInserts[0]?.guideline_verdict).toBeUndefined()
    expect(contentInserts[0]?.guideline_verdict_body_hash).toBeUndefined()
    expect(runUpdates.some((u) => u.status === 'completed')).toBe(true)
  })

  it('leaves the §15 judge reading the ORIGINAL body when the requirements repair is refused', async () => {
    const overCap = `Oil ${'shaped '.repeat(50)}the economy.`
    const original = `# ${TOPIC}\n\n${overCap}`
    const reworded = `# ${TOPIC}\n\nOil shaped the economy in a completely different sentence.`
    mockWriter
      .mockResolvedValueOnce(completion(JSON.stringify({ content: { title: TOPIC, body: original, metadata: {} } })))
      .mockResolvedValueOnce(completion(reworded))
    const { client, contentInserts } = makeArticleClient({ writerOutput: null })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    expect(flagOf(contentInserts[0]).status).toBe('repair_failed')
    // KTD7 — the refused repair keeps the original body, so the body the §15 judge reads IS the
    // shipping body, and the hash it is bound to matches what an operator will later clear.
    expect(mockGuidelinePass).toHaveBeenCalledTimes(1)
    expect(mockGuidelinePass.mock.calls[0]?.[0]?.body).toBe(original)
    expect(contentInserts[0]?.guideline_verdict_body_hash).toBe(
      guidelineBodyHash(contentInserts[0]?.id as string, original),
    )
  })

  it('downgrades a `passed` stamp when an accepted §15 repair breaks the paragraph cap (AE9, KTD8)', async () => {
    const compliantBody = `# ${TOPIC}\n\nOil shaped the economy.`
    const rewrittenOverCap = `# ${TOPIC}\n\nOil ${'shaped '.repeat(60)}the economy.`
    expect(validateArticleRequirements(compliantBody, DAMAN_REQUIREMENTS)).toEqual([])
    expect(validateArticleRequirements(rewrittenOverCap, DAMAN_REQUIREMENTS).length).toBeGreaterThan(0)
    mockWriter.mockResolvedValue(completion(JSON.stringify({
      content: { title: TOPIC, body: compliantBody, metadata: {} },
    })))
    mockGuidelinePass.mockImplementation(async () => ({
      ...compliantPass(rewrittenOverCap),
      bodyChanged: true,
    }))
    const { client, contentInserts } = makeArticleClient({ writerOutput: null })

    await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

    const { status, check } = flagOf(contentInserts[0])
    // A `passed` stamp must never describe prose that is not shipping.
    expect(status).toBe('repair_failed')
    expect(check?.refusedBy).toContain('guideline_repair_broke_rule')
    expect(check?.describesBody).toBe('guideline_repaired')
    expect(check?.remainingViolations.some((v) => v.code === 'paragraph_words')).toBe(true)
    // The §15 rewrite still ships — the flag asks for a look, it does not revert anything (KD3).
    const saved = (contentInserts[0]?.content as { content: { body: string } }).content.body
    expect(saved).toContain(rewrittenOverCap)
  })

  it('keeps a `passed` stamp but records which body it describes when the §15 repair stays compliant', async () => {
    const compliantBody = `# ${TOPIC}\n\nOil shaped the economy.`
    const rewrittenCompliant = `# ${TOPIC}\n\nOil shaped the regional economy.`
    mockWriter.mockResolvedValue(completion(JSON.stringify({
      content: { title: TOPIC, body: compliantBody, metadata: {} },
    })))
    mockGuidelinePass.mockImplementation(async () => ({
      ...compliantPass(rewrittenCompliant),
      bodyChanged: true,
    }))
    const { client, contentInserts } = makeArticleClient({ writerOutput: null })

    await generateContentForRun(RUN_ID, client as never)

    // NOT upgraded to `repaired`: nothing was repaired for the requirements' sake (KTD8).
    expect(flagOf(contentInserts[0]).status).toBe('passed')
    expect(flagOf(contentInserts[0]).check?.describesBody).toBe('guideline_repaired')
  })

  describe('the repair prompt asks for a split first (KTD5)', () => {
    // 28 + 27 reader-facing words: over the 45-word cap TOGETHER, under it APART. That is the whole
    // point of a split repair, and it is why the fixture's word counts are asserted below rather
    // than trusted — a fixture that is accidentally compliant tests nothing.
    const sentences = [
      'Oil revenue funded the federation for five decades and paid for its roads, hospitals, schools, ports, airports, housing, water plants, power stations, and sovereign investment funds today.',
      'Export income still underwrites public services, economic diversification, industrial policy, tourism promotion, education reform, healthcare expansion, and the long term national planning guiding every federal ministry.',
    ]
    const overCapParagraph = sentences.join(' ')
    const original = `# ${TOPIC}\n\n${overCapParagraph}`
    const split = `# ${TOPIC}\n\n${sentences[0]}\n\n${sentences[1]}`

    it('the fixture is genuinely over the cap, and a pure split clears it', () => {
      expect(validateArticleRequirements(original, DAMAN_REQUIREMENTS)).toContainEqual(
        expect.objectContaining({ code: 'paragraph_words' }),
      )
      expect(validateArticleRequirements(split, DAMAN_REQUIREMENTS)).toEqual([])
    })

    it('instructs the model to split the paragraph without changing a word', async () => {
      mockWriter
        .mockResolvedValueOnce(completion(JSON.stringify({ content: { title: TOPIC, body: original, metadata: {} } })))
        .mockResolvedValueOnce(completion(`# ${TOPIC}\n\n${sentences[0]}\n\n${sentences[1]}`))
      const { client } = makeArticleClient({ writerOutput: null })

      await generateContentForRun(RUN_ID, client as never)

      const repairPrompt = mockWriter.mock.calls[1]?.[1] ?? ''
      expect(repairPrompt).toMatch(/SPLIT IT/)
      expect(repairPrompt).toMatch(/change NOT ONE WORD/)
    })

    it('ACCEPTS a repair that only splits the over-cap paragraph', async () => {
      mockWriter
        .mockResolvedValueOnce(completion(JSON.stringify({ content: { title: TOPIC, body: original, metadata: {} } })))
        .mockResolvedValueOnce(completion(split))
      const { client, contentInserts } = makeArticleClient({ writerOutput: null })

      await generateContentForRun(RUN_ID, client as never)

      expect(flagOf(contentInserts[0]).status).toBe('repaired')
      expect((contentInserts[0]?.content as { content: { body: string } }).content.body).toContain(split)
    })

    it('ACCEPTS a split whose break lands beside an emphasis run', async () => {
      // The emphasis-parity arm counts `[^*\n]` spans, so a split next to bold text is the case most
      // likely to be refused for a reason that has nothing to do with the claims.
      const bolded = [
        `**Oil revenue** ${sentences[0].replace('Oil revenue ', '')}`,
        sentences[1].replace('public services', '**public services**'),
      ]
      const boldOriginal = `# ${TOPIC}\n\n${bolded.join(' ')}`
      const boldSplit = `# ${TOPIC}\n\n${bolded[0]}\n\n${bolded[1]}`
      mockWriter
        .mockResolvedValueOnce(completion(JSON.stringify({ content: { title: TOPIC, body: boldOriginal, metadata: {} } })))
        .mockResolvedValueOnce(completion(boldSplit))
      const { client, contentInserts } = makeArticleClient({ writerOutput: null })

      await generateContentForRun(RUN_ID, client as never)

      expect(flagOf(contentInserts[0]).status).toBe('repaired')
    })

    it('REFUSES a repair that rewords instead of splitting', async () => {
      const reworded = `# ${TOPIC}\n\nOil paid for the federation.\n\nExports still fund public services.`
      mockWriter
        .mockResolvedValueOnce(completion(JSON.stringify({ content: { title: TOPIC, body: original, metadata: {} } })))
        .mockResolvedValueOnce(completion(reworded))
      const { client, contentInserts } = makeArticleClient({ writerOutput: null })

      await generateContentForRun(RUN_ID, client as never)

      expect(flagOf(contentInserts[0]).status).toBe('repair_failed')
      expect(flagOf(contentInserts[0]).check?.refusedBy).toContain('fidelity')
      expect((contentInserts[0]?.content as { content: { body: string } }).content.body).toContain(overCapParagraph)
    })
  })

  it('writes NEITHER field for an unarmed (legacy) client', async () => {
    mockWriter.mockResolvedValue(completion(JSON.stringify({
      content: { title: TOPIC, body: `# ${TOPIC}\n\n${'word '.repeat(80)}`, metadata: {} },
    })))
    const { client, contentInserts } = makeArticleClient({ writerOutput: null, requirements: null })

    await generateContentForRun(RUN_ID, client as never)

    expect(contentInserts).toHaveLength(1)
    expect('article_requirements_status' in (contentInserts[0] ?? {})).toBe(false)
    expect('article_requirements_check' in (contentInserts[0] ?? {})).toBe(false)
  })

  describe('the insert survives the columns not existing yet (KTD4, AE6)', () => {
    it('retries once without the two fields on PGRST204 and still saves the piece', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const overCap = `Oil ${'shaped '.repeat(50)}the economy.`
      mockWriter
        .mockResolvedValueOnce(completion(JSON.stringify({
          content: { title: TOPIC, body: `# ${TOPIC}\n\n${overCap}`, metadata: {} },
        })))
        .mockResolvedValueOnce(completion(`# ${TOPIC}\n\nA rewritten sentence entirely.`))
      const { client, contentInserts } = makeArticleClient({
        writerOutput: null,
        insertErrors: [{
          code: 'PGRST204',
          message: "Could not find the 'article_requirements_status' column of 'content_outputs' in the schema cache",
        }],
      })

      await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()

      expect(contentInserts).toHaveLength(2)
      expect(contentInserts[0]?.article_requirements_status).toBe('repair_failed')
      // The retry drops ONLY the two new keys — everything else about the row is identical.
      expect('article_requirements_status' in (contentInserts[1] ?? {})).toBe(false)
      expect('article_requirements_check' in (contentInserts[1] ?? {})).toBe(false)
      expect(contentInserts[1]?.id).toBe(contentInserts[0]?.id)
      expect(contentInserts[1]?.guideline_verdict).toBe(contentInserts[0]?.guideline_verdict)
      expect(contentInserts[1]?.content).toEqual(contentInserts[0]?.content)
      // Loudly, not silently: a permanent degraded state must be visible in the logs.
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('article_requirements_* columns are missing'),
        expect.objectContaining({ status: 'repair_failed' }),
      )
      warn.mockRestore()
    })

    it('retries on 42703 as well (the direct-Postgres shape)', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      mockWriter.mockResolvedValue(completion(JSON.stringify({
        content: { title: TOPIC, body: `# ${TOPIC}\n\nOil shaped the economy.`, metadata: {} },
      })))
      const { client, contentInserts } = makeArticleClient({
        writerOutput: null,
        insertErrors: [{
          code: '42703',
          message: 'column content_outputs.article_requirements_check does not exist',
        }],
      })

      await expect(generateContentForRun(RUN_ID, client as never)).resolves.toBeTruthy()
      expect(contentInserts).toHaveLength(2)
    })

    it('does NOT retry an unrelated insert error — it still fails the same way', async () => {
      mockWriter.mockResolvedValue(completion(JSON.stringify({
        content: { title: TOPIC, body: `# ${TOPIC}\n\nOil shaped the economy.`, metadata: {} },
      })))
      const { client, contentInserts } = makeArticleClient({
        writerOutput: null,
        insertErrors: [{ code: '23505', message: 'duplicate key value violates unique constraint' }],
      })

      await expect(generateContentForRun(RUN_ID, client as never)).rejects.toThrow(/Failed to save content/)
      expect(contentInserts).toHaveLength(1)
    })

    it('does not retry when the columns are present', async () => {
      mockWriter.mockResolvedValue(completion(JSON.stringify({
        content: { title: TOPIC, body: `# ${TOPIC}\n\nOil shaped the economy.`, metadata: {} },
      })))
      const { client, contentInserts } = makeArticleClient({ writerOutput: null })

      await generateContentForRun(RUN_ID, client as never)
      expect(contentInserts).toHaveLength(1)
      expect(contentInserts[0]?.article_requirements_status).toBe('passed')
    })
  })

  it('no longer contains the incident’s failure string anywhere in src/', () => {
    // The success criterion is that the THROW SITES ARE GONE, not rerouted: this exact string was
    // `runs.skip_reason` on the three destroyed Daman generations, and it had zero prior occurrences
    // in the product's history. A grep is the only assertion that cannot be satisfied by a code path
    // nobody happens to exercise.
    const INCIDENT_STRING = 'without changing verified claims'
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry)
        if (statSync(path).isDirectory()) {
          walk(path)
          continue
        }
        if (!/\.(ts|tsx)$/.test(entry)) continue
        if (readFileSync(path, 'utf-8').includes(INCIDENT_STRING)) offenders.push(path)
      }
    }
    walk(join(process.cwd(), 'src'))
    expect(offenders).toEqual([])
  })
})


/**
 * ENG-571 — which model the writer asks for, asserted on the CALL and not on the constant.
 *
 * The text writer got Sonnet 4.5 by omission: the options object at this call site names no model,
 * so `callOpenRouter`'s default filled it in. A swap made by adding a key is a swap that reverts by
 * deleting one, silently, with every other test in this suite still green.
 *
 * The audio case is the one that actually needed writing. All five writer branches share ONE
 * options object — only the meter `tag` distinguished them — so the obvious way to move the writer
 * moves the audio script generator with it, and audio was never measured. (ENG-848 later measured
 * it separately and gave the audio branch its own setting — still set by the branch, not shared.)
 */
describe('ENG-571 writer model wiring', () => {
  beforeEach(() => {
    mockWriter.mockReset()
    mockGuidelinePass.mockReset()
    mockGuidelinePass.mockImplementation(async (args) => compliantPass(args.body))
    mockWriter.mockResolvedValue(completion(JSON.stringify({
      content: { title: TOPIC, body: 'A paragraph of article body text that is long enough to resolve.' },
    })))
  })

  it('asks for gpt-5.6-terra with thinking OFF on a text run', async () => {
    const { client } = makeArticleClient({ writerOutput: null })

    await generateContentForRun(RUN_ID, client as never)

    const opts = mockWriter.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    expect(opts?.model).toBe(WRITER_TEXT_MODEL)
    expect(opts?.reasoning).toEqual({ effort: 'none' })
    // `maxTokens` comes from `getFreeformTextMaxTokens`, sized for a model that does no silent
    // thinking. Leaving reasoning on spends that budget thinking and truncates the article.
    expect(opts?.tag).toBe('writer.article')
  })

  it('sends the AUDIO writer its OWN measured setting (ENG-848), not the article writer\'s', async () => {
    const { client } = makeArticleClient({ writerOutput: null, modality: 'audio' })

    await generateContentForRun(RUN_ID, client as never)

    const opts = mockWriter.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    // The tag doubles as proof the AUDIO branch is the one that ran. The first version of this test
    // asserted only `model === undefined` and passed while landing in the generic branch, which is
    // the same false green the swap itself nearly shipped.
    expect(opts?.tag).toBe('writer.audio')
    // ENG-848 round 2 measured audio on its own (41 s → 17 s, 8 of 8 valid): GPT-6 Sol, thinking off.
    expect(opts?.model).toBe(AUDIO_WRITER_SETTINGS.model)
    expect(opts?.model).toBe('openai/gpt-6-sol')
    expect(opts?.model).not.toBe(WRITER_TEXT_MODEL)
    expect(opts?.reasoning).toEqual({ effort: 'none' })
  })

  it('leaves the GENERIC video/other branch on the shared default too', async () => {
    // A text run carrying no `format_intent` reaches the generic branch, whose system prompt and
    // 8192-token budget the bake-off never measured. The first cut of the swap re-derived the model
    // from `isTextFormat` at the shared options object and would have swapped this branch as well.
    const { client } = makeArticleClient({ writerOutput: null, formatIntent: null })

    await generateContentForRun(RUN_ID, client as never)

    const opts = mockWriter.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    expect(opts?.tag).toBe('writer.generic')
    expect(opts?.model).toBeUndefined()
    expect(opts?.reasoning).toBeUndefined()
  })
})
