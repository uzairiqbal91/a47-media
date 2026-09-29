/**
 * ENG-890 — the guard: a carousel's angle, storyboard and slide-copy prompts ALL carry the
 * operator's own words (RC2), the writer reads the publisher's voice last (RC8), never the "use the
 * exact topic as the title" rule (RC3), and the deck copy-fit is handed the same meaning policy,
 * storyboard beats and voice block the writer was (RC1/RC4/RC8).
 *
 * Replays Aurum n=27 (Stephanie's pasted draft, lost behind "Retry the carousel") and Asad n=7
 * ("Keep copy exactly as written"). Angles and storyboard are read on the WIRE (`fetch` stubbed, as
 * `pipeline-carousel-writer-model.test.ts` does); the slide copy through the real
 * `generateContentForRun` with only the model call and the model-reaching stages faked (as
 * `pipeline-final-writer-sources-retry.test.ts` does).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const writerMock = vi.hoisted(() => vi.fn())
const deckCopyMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: writerMock,
}))
vi.mock('@/lib/content/slop/seam', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/slop/seam')>()),
  filterAtSeam: vi.fn(async (text: string, context: { metadata: unknown }) => ({ text, changed: false, metadata: context.metadata, record: null, skipped: 'no-text' })),
  filterFieldsAtSeam: vi.fn(async (fields: Array<{ value: string }>, context: { metadata: unknown }) => ({
    values: fields.map((field) => field.value), metadata: context.metadata, records: [], skipped: null,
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
  loadBrandIdentity: vi.fn(async () => ({ name: 'Aurum Story', visualIdentity: {} })),
}))
vi.mock('@/lib/brand/watermark-settings', () => ({ loadWatermarkOverrides: vi.fn(async () => null) }))
vi.mock('@/lib/content/carousel-style-profile', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/content/carousel-style-profile')>()
  return { ...original, resolveCarouselStyleProfile: vi.fn(async () => original.DEFAULT_CAROUSEL_STYLE_PROFILE) }
})
vi.mock('@/lib/content/carousel-copy-fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/carousel-copy-fit')>()),
  prepareCarouselDeckCopy: deckCopyMock,
}))

import { asksForStorytelling, generateAnglesForRun, generateContentForRun, generateStoryboardForRun } from '@/lib/automation/pipeline'
import { readFormatIntent } from '@/lib/content/format-intent'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'
import { composeOperatorBrief, composeOperatorContext } from '@/lib/content/operator-brief'
import { buildCarouselVoiceBlock } from '@/lib/lens/carousel-voice-block'
import { AURUM_DRAFT, AURUM_N26_MESSAGE, AURUM_N27_MESSAGE, ASAD_N7_MESSAGE } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'

const RUN_ID = 'run-890'
const PROTECTED_TOPIC = 'Bursa Malaysia listed companies everyday businesses logistics food suppliers'
const AURUM_LENS = {
  brand_voice: 'Aurum Story positions itself as an insider who respects the reader enough to explain things plainly. The voice is quietly bold without provocation.\n\nSecond paragraph.',
  tone_style: 'Sentences are short and direct. Real quotes only, never manufactured hooks dressed as quotes.',
  signature_quotes: { 'Brand Voice & Personality': "The brand 'surfaces, doesn't declare'." },
}

const AURUM_BRIEF = composeOperatorBrief({ message: AURUM_N27_MESSAGE })!
const AURUM_CONTEXT = composeOperatorContext([AURUM_N26_MESSAGE])!
const aurumMetadata = {
  generation_context: { protectedTopic: PROTECTED_TOPIC, researchPosture: 'evergreen', operatorBrief: AURUM_BRIEF, operatorContext: AURUM_CONTEXT },
  format_intent: {
    modality: 'carousel',
    description: 'A thought-provoking storytelling-style carousel for Stephanie based on the supplied sample copy',
    instructions: "Use the operator's supplied copy as the starting point.",
    slides: 5,
    operatorCopy: AURUM_DRAFT,
  },
}
const asadMetadata = {
  generation_context: { protectedTopic: 'AI and marketers', researchPosture: 'evergreen', operatorBrief: composeOperatorBrief({ message: ASAD_N7_MESSAGE }) },
  format_intent: { modality: 'carousel', description: '7-slide LinkedIn carousel with exact supplied copy', slides: 5 },
}

function fakeRun(metadata: Record<string, unknown>) {
  return {
    id: RUN_ID,
    client_workspace_id: null,
    selected_angle_index: 0,
    metadata,
    brand_context_cache: '',
    lens_version_id: null,
    guideline_version_id: null,
    news: {
      id: 'news-1',
      news_id: 'news-1',
      title: PROTECTED_TOPIC,
      search_keyword: PROTECTED_TOPIC,
      summary: 'Three companies plan ACE Market debuts.',
      deep_research_article: 'Butterfield plans to raise RM72 million on the ACE Market.',
      image_scrape_url: null,
      sources: [{ url: 'https://example.com/story', title: 'Example story', source_name: 'Example' }],
      source_type: 'user_topic',
      date: '2026-09-28T00:00:00Z',
    },
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: AURUM_LENS,
      lens_type: 'master',
      ...Object.fromEntries(WRITER_CONSTRAINT_COLUMNS.map((column) => [column, null])),
      lenses: { id: 'lens-1', name: 'Aurum' },
    },
    format_specs: { id: 'fs-1', spec_details: {}, spec_name: 'Carousel 5', format: 'Carousel' },
    client_workspaces: null,
  }
}

const STORYBOARD = {
  narrative_framework: 'Driving past listed companies.',
  graphic_structure: {
    slides_or_sections: [
      { slide_number: 1, section_name: 'Hook', headline: "You've probably driven past three listed companies today" },
      { slide_number: 2, section_name: 'Separate world', headline: 'We talk about the market like it is somewhere else' },
      { slide_number: 3, section_name: 'Look again', headline: 'Parcels, eggs, a part in your car' },
      { slide_number: 4, section_name: 'The founder', headline: 'One vehicle, hundreds of jobs' },
    ],
  },
}

const insertedOutputs: Array<Record<string, unknown>> = []

function fakeClient(run: ReturnType<typeof fakeRun>) {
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
        if (table === 'artifacts') return { data: { id: 'storyboard-1', content: table === 'artifacts' ? STORYBOARD : {} }, error: null }
        return { data: null, error: null }
      },
      insert: (row: Record<string, unknown>) => {
        if (table === 'content_outputs') insertedOutputs.push(row)
        inserting = true
        return query
      },
      update: () => ({ eq: async () => ({ error: null }) }),
    })
    return query
  }
  return { from } as never
}

function reply(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ id: 'gen-1', model: 'test-model', choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
  }
}

let fetchMock: ReturnType<typeof vi.fn>
const userPromptOnTheWire = () => {
  const body = JSON.parse(((fetchMock.mock.calls[0][1] as { body: string }).body)) as { messages: Array<{ content: string }> }
  return body.messages[1].content
}

// Review round 2, finding 15 — restore the key as it was, not merely delete it.
const ORIGINAL_OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  process.env.GUIDELINE_ENFORCEMENT_ENABLED = 'false'
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  writerMock.mockReset()
  deckCopyMock.mockReset()
  insertedOutputs.length = 0
  deckCopyMock.mockImplementation(async ({ sources }: { sources: Array<Record<string, unknown>> }) => sources.map((source) => {
    const slot = { presence: 'optional', textMode: 'complete_prose', minWords: 1, maxWords: 40, targetLines: 2, maxLines: 4 }
    return { source, fitted: source, status: 'pass', reasons: [], rewriteAttempts: 0, contract: { source: 'house', archetypeId: 'content', archetypeRole: 'content', headline: slot, body: slot } }
  }))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  if (ORIGINAL_OPENROUTER_API_KEY === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = ORIGINAL_OPENROUTER_API_KEY
  delete process.env.GUIDELINE_ENFORCEMENT_ENABLED
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('RC2 — all three carousel prompts carry the operator brief, above the article', () => {
  it('angles (writer.angles) — n=27: the draft behind "Retry the carousel"', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify({ angle_menu: [{ title: 'Driving past' }] })))
    await generateAnglesForRun(RUN_ID, fakeClient(fakeRun(aurumMetadata)))
    const prompt = userPromptOnTheWire()
    expect(prompt).toContain('## OPERATOR BRIEF (verbatim — this governs the piece)')
    expect(prompt).toContain('The supplier providing eggs at your usual kopitiam.')
    // Finding 9 — the earlier turn rides apart, labelled context only.
    expect(prompt.indexOf('## EARLIER IN THIS CONVERSATION (context only — not the subject)')).toBeGreaterThan(prompt.indexOf('## OPERATOR BRIEF'))
    expect(prompt).toContain("## OPERATOR'S OWN COPY (build the piece from this)")
    expect(prompt.indexOf('## OPERATOR BRIEF')).toBeLessThan(prompt.indexOf('Base Article:'))
    expect(prompt).toContain('Requested Format: A thought-provoking storytelling-style carousel')
    expect(prompt).toContain('Every angle must answer the OPERATOR BRIEF above')
    expect(prompt).not.toContain('use the exact protected-topic text as the title')
  })

  it('storyboard (writer.storyboard) — n=7: "Keep copy exactly as written"', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(asadMetadata)))
    const prompt = userPromptOnTheWire()
    expect(prompt).toContain('## OPERATOR BRIEF (verbatim — this governs the piece)')
    expect(prompt).toContain('Keep copy exactly as written')
    expect(prompt).toContain('Search → Create → Automate → Think → Decide')
    expect(prompt.indexOf('## OPERATOR BRIEF')).toBeLessThan(prompt.indexOf('Base Article:'))
    expect(prompt).toContain('The OPERATOR BRIEF at the top governs')
    expect(prompt).not.toContain('use the exact protected-topic text as the title')
  })

  it('slide copy (writer.carousel) — the brief, the copy, the voice last, no title rule, no "short and punchy"', async () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(aurumMetadata)))

    const [system, prompt] = writerMock.mock.calls[0] as [string, string]
    expect(system).not.toContain('news carousels')
    expect(prompt.startsWith("Write a 5-slide Instagram carousel from the operator's own copy below.")).toBe(true)
    expect(prompt).toContain('## OPERATOR BRIEF (verbatim — this governs the piece)')
    expect(prompt).toContain('<operator_copy>\nYou\'ve probably driven past three listed companies today.')
    expect(prompt.indexOf('## OPERATOR BRIEF')).toBeLessThan(prompt.indexOf('## RESEARCH ARTICLE (for checking facts only)'))
    // RC3 — the topic is the subject, never the cover.
    expect(prompt).toContain('This is the subject, not a headline')
    expect(prompt).not.toContain('use the exact protected-topic text as the title')
    // RC8 — the voice is the last block before the output spec, and the generic rule is gone.
    const voice = buildCarouselVoiceBlock(AURUM_LENS)!
    expect(prompt).toContain(voice)
    expect(prompt.indexOf(voice) + voice.length).toBeLessThan(prompt.indexOf('## OUTPUT'))
    expect(prompt.slice(prompt.indexOf(voice) + voice.length, prompt.indexOf('## OUTPUT')).trim()).toBe('')
    expect(prompt).not.toContain('Headlines are short and punchy')
    // RC5 — no caveat slides.
    expect(prompt).toContain('Never spend a slide or a sentence on what the sources do not say')
    // RC4 — the storyboard's beats are the slide jobs; a story deck is not a news skeleton.
    expect(prompt).toContain('Storyboard beat for this slide — Look again: Parcels, eggs, a part in your car')
    expect(prompt).not.toContain('Explain the numbers, evidence, transaction, or mechanism.')
  })

  it('the deck copy-fit gets the same meaning policy, beats and voice the writer did (RC1/RC4/RC8)', async () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(aurumMetadata)))

    const params = deckCopyMock.mock.calls[0][0] as Record<string, unknown>
    expect(params.brandVoiceBrief).toBe(buildCarouselVoiceBlock(AURUM_LENS))
    // Finding 1 — the research query only, never the article title.
    expect(params.meaning).toMatchObject({ totalSlides: 5, painted: true, operatorCopy: AURUM_DRAFT, topicTexts: [PROTECTED_TOPIC] })
    expect(params.newsDeck).toBe(false)
    expect((params.beats as string[])[0]).toContain('Hook')
  })

  it('ENG-893 review round 3, finding 12 — "our take on today\'s Fed rate cut" is still a news deck', async () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    const fedMetadata = {
      generation_context: { protectedTopic: PROTECTED_TOPIC, researchPosture: 'current_news' },
      format_intent: { modality: 'carousel', description: 'A carousel', instructions: "Our take on today's Fed rate cut", slides: 5 },
    }
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(fedMetadata)))
    expect((deckCopyMock.mock.calls[0][0] as { newsDeck?: unknown }).newsDeck).toBe(true)
  })
})

describe('what the deck pass persists for the layered render and the reviewer (findings 7, 12, 14, 15)', () => {
  it('stores the meaning policy once, and each slide\'s job, attempted reasons and unsupported operator claims', async () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    deckCopyMock.mockImplementation(async ({ sources }: { sources: Array<Record<string, unknown>> }) => sources.map((source, index) => {
      const slot = { presence: 'optional', textMode: 'complete_prose', minWords: 1, maxWords: 40, targetLines: 2, maxLines: 4 }
      return {
        source,
        fitted: source,
        status: 'pass',
        reasons: [],
        rewriteAttempts: index === 1 ? 2 : 0,
        contract: { source: 'house', archetypeId: 'content', archetypeRole: 'content', headline: slot, body: slot, narrativeJob: `Job for slide ${index + 1}` },
        ...(index === 1 ? { attemptedReasons: ['caveat_slide'], unsupportedOperatorClaims: ['Klang'] } : {}),
        // Round 3, findings 2 and 7 — the mark made once, and a meaning note (never a block).
        ...(index === 2 ? { operatorFields: ['headline'], meaningNotes: ['story_underfilled'] } : {}),
      }
    }))
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(aurumMetadata)))

    const copy = insertedOutputs[0].carousel_copy as { copy_meaning: Record<string, unknown>; slides: Array<{ copy_policy: Record<string, unknown> }> }
    expect(copy.copy_meaning).toEqual({ version: 1, totalSlides: 5, endCard: false, painted: true, topicTexts: [PROTECTED_TOPIC] })
    expect(copy.slides[0].copy_policy.narrative_job).toBe('Job for slide 1')
    expect(copy.slides[1].copy_policy).toMatchObject({
      attempted_reasons: ['caveat_slide'],
      operator_claim_unsupported: ['Klang'],
      reason_codes: ['operator_claim_unsupported'],
    })
    expect(copy.slides[0].copy_policy).not.toHaveProperty('operator_claim_unsupported')
    expect(copy.slides[2].copy_policy).toMatchObject({ status: 'pass', operator_fields: ['headline'], meaning_notes: ['story_underfilled'] })
    expect(copy.slides[0].copy_policy).not.toHaveProperty('operator_fields')
  })
})

describe('round 2 — the deck\'s language reaches the copy-fit (finding 1)', () => {
  it('a Malay run\'s stamped language rides the meaning policy', async () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Tajuk slaid ${index + 1} di sini`, body: 'Satu ayat.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Kapsyen.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    await generateContentForRun(RUN_ID, fakeClient(fakeRun({ ...aurumMetadata, language: 'ms' })))
    expect((deckCopyMock.mock.calls[0][0] as { meaning: { language?: string } }).meaning.language).toBe('ms')
    expect((insertedOutputs[0].carousel_copy as { copy_meaning: Record<string, unknown> }).copy_meaning.language).toBe('ms')
  })
})

describe('asksForStorytelling (round 2, finding 14) — explicit asks only', () => {
  const intent = (instructions: string) => readFormatIntent({ format_intent: { modality: 'carousel', description: 'a carousel', instructions } })
  it.each([
    'A storytelling carousel for Stephanie',
    'Make it story-led, not a list',
    'Build a coherent narrative from listing day to the first quarter',
    'An opinion piece from Stephanie',
    'This is not a news story',
    'Not news — her personal story of the IPO',
  ])('%s → a story deck', (instructions) => {
    expect(asksForStorytelling(intent(instructions))).toBe(true)
  })
  it.each([
    'Tell it from a founder/CEO perspective',
    'Give the analyst opinion on the numbers',
    'Latest news on the secondary listing',
    // ENG-893 review round 3, finding 12 — the own-copy check's wider test never reaches the news deck.
    "Our take on today's Fed rate cut",
  ])('%s → not on its own', (instructions) => {
    expect(asksForStorytelling(intent(instructions))).toBe(false)
  })
})

describe('the prompts nothing else reads are unchanged', () => {
  it('an article run\'s protected-topic block keeps the title rule', () => {
    const source = readFileSync(join(__dirname, '../pipeline.ts'), 'utf8')
    expect(source).toContain('const { protectedTopic, posture, prompt: protectedTopicPrompt } = topicContext')
    expect(source).toContain("protectedTopicContext(run.metadata, news, { titleRule: false }).prompt")
  })
})
