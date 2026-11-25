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
// ENG-892 round 3, #6 — the lesson check's model calls, its lessons, the seam clock and its record.
const judgeMock = vi.hoisted(() => vi.fn())
const lessonsLoadMock = vi.hoisted(() => vi.fn())
const seamBudgetMock = vi.hoisted(() => vi.fn())
const persistLessonCheckMock = vi.hoisted(() => vi.fn())
// ENG-2330 — the request reader and the photo match.
const readMock = vi.hoisted(() => vi.fn())
const matchMock = vi.hoisted(() => vi.fn())
const claimContext = vi.hoisted(() => ({ regulated: null as boolean | null }))
const realOpenRouter = vi.hoisted(() => ({ call: null as null | ((...args: unknown[]) => unknown) }))

vi.mock('@/lib/ai/openrouter', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/ai/openrouter')>()
  realOpenRouter.call = original.callOpenRouter as (...args: unknown[]) => unknown
  return {
    ...original,
    // The writer, and (by its `learning.*` tag) the lesson check's judge, which reads finish_reason.
    callOpenRouterWithFinishReason: async (...args: unknown[]) => {
      const tag = (args[2] as { tag?: string } | undefined)?.tag ?? ''
      if (!tag.startsWith('learning.')) return writerMock(...args)
      return { content: await judgeMock(...args), finishReason: 'stop', model: null, usage: null }
    },
    callOpenRouter: judgeMock,
  }
})
vi.mock('@/lib/brand/brand-kit-claims', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/brand/brand-kit-claims')>()
  return {
    ...original,
    loadBrandClaimContext: async (...args: Parameters<typeof original.loadBrandClaimContext>) => (claimContext.regulated === null
      ? original.loadBrandClaimContext(...args)
      : { names: ['Everflask'], regulated: claimContext.regulated, kitClaims: [] }),
  }
})
vi.mock('@/lib/content/carousel-ending', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/carousel-ending')>()),
  readEndingRequest: readMock,
}))
vi.mock('@/lib/content/brand-product-pictures', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/brand-product-pictures')>()),
  matchClosingProduct: matchMock,
}))
vi.mock('@/lib/learning/lessons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/learning/lessons')>()),
  loadWorkspaceLessons: lessonsLoadMock,
}))
vi.mock('@/lib/learning/lesson-check', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/learning/lesson-check')>()),
  persistLessonCheck: persistLessonCheckMock,
}))
vi.mock('@/lib/content/slop/seam', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/slop/seam')>()),
  createSeamBudget: seamBudgetMock,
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
vi.mock('@/lib/brand/end-card-setting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/brand/end-card-setting')>()),
  loadBrandEndCardSetting: vi.fn(async () => ({ always: false, handle: null })),
}))
vi.mock('@/lib/content/carousel-style-profile', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/content/carousel-style-profile')>()
  return {
    ...original,
    resolveCarouselStyleProfile: vi.fn(async () => original.DEFAULT_CAROUSEL_STYLE_PROFILE),
    readCachedCarouselStyleProfile: vi.fn(async () => original.DEFAULT_CAROUSEL_STYLE_PROFILE),
  }
})
vi.mock('@/lib/content/carousel-copy-fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/carousel-copy-fit')>()),
  prepareCarouselDeckCopy: deckCopyMock,
}))

import { loadBrandEndCardSetting } from '@/lib/brand/end-card-setting'
import { articleHasOriginBackground, asksForOriginArc, asksForStorytelling, generateAnglesForRun, generateContentForRun, generateStoryboardForRun, originArcRule } from '@/lib/automation/pipeline'
import { readFormatIntent } from '@/lib/content/format-intent'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'
import { composeOperatorBrief, composeOperatorContext } from '@/lib/content/operator-brief'
import { buildCarouselVoiceBlock } from '@/lib/lens/carousel-voice-block'
import { AURUM_DRAFT, AURUM_N26_MESSAGE, AURUM_N27_MESSAGE, ASAD_N7_MESSAGE } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'
import { AURUM_PROFILE } from '@/lib/content/__tests__/fixtures/eng890-style-profiles'
import { DEFAULT_CAROUSEL_STYLE_PROFILE, readCachedCarouselStyleProfile, resolveCarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import { REFERENCE_CTA_NARRATIVE_JOB } from '@/lib/content/carousel-copy-fit'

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
  return { from, rpc: async () => ({ error: null }) } as never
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
  judgeMock.mockReset()
  // Every other call keeps going to the real client (and so to the stubbed fetch), as before.
  judgeMock.mockImplementation((...args: unknown[]) => realOpenRouter.call!(...args))
  lessonsLoadMock.mockReset()
  lessonsLoadMock.mockResolvedValue({ ok: true, lessons: [] })
  seamBudgetMock.mockReset()
  seamBudgetMock.mockImplementation(() => ({ remainingRewrites: 2, deadlineAt: undefined }))
  persistLessonCheckMock.mockReset()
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
    // ENG-890 follow-up (staging d82c2c5d) — the names our stored sources go by, from the same array
    // stored as `content_outputs.sources` (the fixture's one source: name "Example", host example.com).
    expect((params.meaning as { sourceNames?: string[] }).sourceNames).toEqual(['Example', 'example.com'])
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
    // PR #1254 review, round 2 findings 11 and 15 — how the deck ends is decided once and stored with it.
    // ENG-890 follow-up — and the names our sources go by, so a re-render checks against the same ones.
    expect(copy.copy_meaning).toEqual({ version: 1, totalSlides: 5, endCard: false, painted: true, topicTexts: [PROTECTED_TOPIC], closesOnCallToAction: false, sourceNames: ['Example', 'example.com'] })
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

/**
 * ENG-890 follow-up — staging run ffaf47da: "Give its origin story and its business outlook" ran on
 * the fixed news skeleton (receipt, decode) at posture current_news, because no storytelling phrase
 * matched. A profile / origin / history / journey ask is a story told in time order.
 */
describe('an origin story, profile, history or journey is a story deck, told in time order', () => {
  const intent = (description: string, instructions = '') => readFormatIntent({ format_intent: { modality: 'carousel', description, instructions } })

  it.each([
    'A 6-slide carousel highlighting Bursa Malaysia-listed Top Glove, its origin story, business outlook, and key numbers',
    'A profile of Maybank\'s chief executive',
    'The history of Petronas in five slides',
    'The founder\'s journey from one lorry to a listed company',
    'How Top Glove started, and where it is now',
    'The backstory of Old Town White Coffee',
    'Top Glove\'s backstory in five slides',
    'A company history carousel for Oiltek',
    'Top Glove\'s founding story in six slides',
    'A Maybank profile for our followers',
    'A company profile of the logistics firm',
  ])('%s → a story deck with the origin arc', (description) => {
    expect(asksForOriginArc(intent(description))).toBe(true)
    expect(originArcRule(intent(description))).toContain('tell it in time order')
    // ENG-893's storytelling test is its own, untouched: the arc composes beside it at the deck.
    expect(asksForStorytelling(intent(description))).toBe(false)
  })

  it.each([
    'Latest news on the secondary listing',
    'A high-profile arrest at KLIA',
    'Country of origin labels for imported rice',
    'Maybank posts the highest profit in its history',
    'Top Glove third-quarter results in five slides',
    // PR #1247 review, finding 5 — verified false positives of the first cut.
    'How it started: the Klang factory fire in five slides',
    'End every slide with link in profile',
    'A carousel for our Instagram profile',
    'Match the audience profile we set last month',
    'Map the customer journey through checkout',
    'The director has a history of fraud',
    'Explain the fund\'s risk-profile to new investors',
    'Explain the fund\'s risk profile to new investors',
    // PR #1247 review round 2, finding 14 — capitals that name no company or person, and events.
    'Explain the High Profile graft arrests in five slides',
    'Malaysia Credit Profile downgrade explained',
    'A history of Israeli strikes on Gaza',
    'The backstory to the ceasefire talks',
    'The origin story of the ceasefire',
    'A profile of the protests in Bangkok',
    // PR #1247 review round 3, finding 9 — an org noun that only MODIFIES another names no one.
    'A history of bank runs in Malaysia',
    'The history of business cycles',
    'History of the group stage format',
    'The history of brand safety online',
  ])('%s → not on its own', (description) => {
    expect(asksForOriginArc(intent(description))).toBe(false)
  })

  const TOP_GLOVE_TOPIC = 'Top Glove latest results and business outlook'
  const topGloveMetadata = (description: string) => ({
    generation_context: { protectedTopic: TOP_GLOVE_TOPIC, researchPosture: 'current_news' },
    format_intent: {
      modality: 'carousel',
      description,
      instructions: "Cover the company's founding and development, then the operational and financial position and outlook using dated figures.",
      slides: 5,
    },
  })
  const ORIGIN_ASK = 'A 5-slide carousel highlighting Bursa Malaysia-listed Top Glove, its origin story, business outlook, and key numbers'
  const writeDeck = () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
  }

  it('the slide writer tells it as a story in time order, and the deck pass is not a news deck — at posture current_news', async () => {
    writeDeck()
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata(ORIGIN_ASK))))
    const [, prompt] = writerMock.mock.calls[0] as [string, string]
    expect(prompt.startsWith('Write a 5-slide Instagram carousel that tells this story from the article')).toBe(true)
    expect(prompt).toContain('tell it in time order — how it started, how it grew, where it stands now, what comes next')
    expect(prompt).toContain('Every name, date and figure still comes from the article')
    // ENG-890 follow-up (closing slide) — "what comes next" is the outlook; the story still lands.
    expect(prompt).toContain('end on a one-line takeaway: what it means for the reader, drawn from those facts')
    expect(prompt).toContain('The final slide completes the story with its own new fact and ends on its takeaway')
    expect(prompt).not.toContain('Instagram news carousel')
    expect((deckCopyMock.mock.calls[0][0] as { newsDeck: boolean }).newsDeck).toBe(false)
    // Fix 2's prevention half rides the same prompt.
    expect(prompt).toContain('or on your own hedge about the numbers ("X is not quantified"')
  })

  it('ENG-1277 — a list deck numbers its items so the cover count can be checked, and no slide recaps another', async () => {
    writeDeck()
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata(ORIGIN_ASK))))
    const [, prompt] = writerMock.mock.calls[0] as [string, string]
    expect(prompt).toContain('each item gets its own story slide whose headline starts with its number ("1. …", "2. …"), and the cover\'s count equals the numbered slides')
    expect(prompt).toContain('the cover says how many it shows ("8 of the 10 tips")')
    expect(prompt).toContain('Every story slide carries a fact no other slide states. Slide 2 moves on from the cover\'s fact')
  })

  it('PR #1254 review, findings 8 and 9 — a set that closes on its CTA closer: the slide before it ends the story; the closer carries none of it', async () => {
    vi.mocked(resolveCarouselStyleProfile).mockImplementation(async () => AURUM_PROFILE)
    try {
      writeDeck()
      await generateContentForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata(ORIGIN_ASK))))
      const [, prompt] = writerMock.mock.calls[0] as [string, string]
      expect(prompt).toContain("Slide 5 is the style's call-to-action closer: a short follow / save / share line, and NO facts")
      expect(prompt).toContain('Slide 4 is therefore the LAST story slide and must complete the story on its own: its own new fact, then its takeaway')
      expect(prompt).not.toContain('The final slide completes the story')
      expect(prompt).toContain(REFERENCE_CTA_NARRATIVE_JOB)
      // The closer takes no storyboard beat: the deck pass is handed beats for the story slides only.
      const { beats } = deckCopyMock.mock.calls[0][0] as { beats?: unknown[] }
      expect((beats ?? []).length).toBeLessThanOrEqual(4)
    } finally {
      vi.mocked(resolveCarouselStyleProfile).mockImplementation(async () => DEFAULT_CAROUSEL_STYLE_PROFILE)
    }
  })

  it('a plain results ask at the same posture keeps the news skeleton', async () => {
    writeDeck()
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata('Top Glove third-quarter results in five slides'))))
    const [, prompt] = writerMock.mock.calls[0] as [string, string]
    expect(prompt.startsWith('Write a 5-slide Instagram news carousel from this article.')).toBe(true)
    expect(prompt).not.toContain('tell it in time order')
    expect((deckCopyMock.mock.calls[0][0] as { newsDeck: boolean }).newsDeck).toBe(true)
  })

  it('PR #1254 review, round 2 finding 8 — a 2-slide deck never reserves the closer: no contradiction comes back', async () => {
    const twoSlides = { ...AURUM_PROFILE, referenceSequence: [AURUM_PROFILE.referenceSequence[0], { ...AURUM_PROFILE.referenceSequence[4], position: 2 }] }
    vi.mocked(resolveCarouselStyleProfile).mockImplementation(async () => twoSlides)
    try {
      const slides = Array.from({ length: 2 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
      writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
      const metadata = topGloveMetadata(ORIGIN_ASK)
      await generateContentForRun(RUN_ID, fakeClient(fakeRun({ ...metadata, format_intent: { ...metadata.format_intent, slides: 2 } })))
      const [, prompt] = writerMock.mock.calls[0] as [string, string]
      expect(prompt).toContain('The final slide completes the story with its own new fact and ends on its takeaway')
      // PR #1254 review, round 3 finding 9 — a call to action never replaces the final story slide's takeaway.
      expect(prompt).toContain('never a bare figure, never a recap of earlier slides and never a call to action.')
      expect(prompt).not.toContain('only make it a call to action')
      expect(prompt).not.toContain("call-to-action closer: a short follow")
      expect(prompt).not.toContain(REFERENCE_CTA_NARRATIVE_JOB)
      expect(prompt).not.toContain('This is the LAST story slide')
    } finally {
      vi.mocked(resolveCarouselStyleProfile).mockImplementation(async () => DEFAULT_CAROUSEL_STYLE_PROFILE)
    }
  })

  it('PR #1254 review, round 2 finding 10 — the storyboard is told the style\'s CTA closer is no story slide', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    vi.mocked(readCachedCarouselStyleProfile).mockImplementation(async () => AURUM_PROFILE)
    try {
      await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata(ORIGIN_ASK))))
      expect(userPromptOnTheWire()).toContain("Target Length: 5 slides: 4 story slide(s) + the style's call-to-action closer (a follow / save / share line, no facts on it)")
    } finally {
      vi.mocked(readCachedCarouselStyleProfile).mockImplementation(async () => DEFAULT_CAROUSEL_STYLE_PROFILE)
    }
    fetchMock.mockClear()
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata(ORIGIN_ASK))))
    expect(userPromptOnTheWire()).toContain('Target Length: 5 slides')
    expect(userPromptOnTheWire()).not.toContain('call-to-action closer')
  })

  it('PR #1254 review, round 3 finding 12 — a failed brand-kit read is logged, and the storyboard plans every slide', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    vi.mocked(readCachedCarouselStyleProfile).mockImplementation(async () => { throw new Error('brand kit read failed') })
    try {
      await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata(ORIGIN_ASK))))
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('could not read the brand kit'), expect.any(Error))
      expect(userPromptOnTheWire()).not.toContain('call-to-action closer')
    } finally {
      vi.mocked(readCachedCarouselStyleProfile).mockImplementation(async () => DEFAULT_CAROUSEL_STYLE_PROFILE)
    }
  })

  it('the storyboard plans the same arc', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(topGloveMetadata(ORIGIN_ASK))))
    expect(userPromptOnTheWire()).toContain('tell it in time order — how it started, how it grew, where it stands now, what comes next')
  })

  // PR #1247 review, finding 15 — one condition for both: the operator's own copy sets the order.
  // (No "Slide N" markers: copy that lays out its slides sets the count too — ENG-974.)
  const withOperatorCopy = () => {
    const metadata = topGloveMetadata(ORIGIN_ASK)
    return { ...metadata, format_intent: { ...metadata.format_intent, operatorCopy: 'Top Glove began with one line in Klang.\nToday it runs 51 factories.' } }
  }

  it('with the operator\'s own copy, neither the storyboard nor the slide copy carries the arc', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(withOperatorCopy())))
    expect(userPromptOnTheWire()).not.toContain('tell it in time order')

    writeDeck()
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(withOperatorCopy())))
    const [, prompt] = writerMock.mock.calls[0] as [string, string]
    expect(prompt.startsWith("Write a 5-slide Instagram carousel from the operator's own copy below.")).toBe(true)
    expect(prompt).not.toContain('tell it in time order')
  })

  it('originArcRule is the one condition both prompts read', () => {
    const origin = readFormatIntent(topGloveMetadata(ORIGIN_ASK))
    expect(originArcRule(origin)).toContain('tell it in time order')
    expect(originArcRule(readFormatIntent(withOperatorCopy()))).toBe('')
    expect(originArcRule(readFormatIntent(topGloveMetadata('Top Glove third-quarter results in five slides')))).toBe('')
    const source = readFileSync(join(__dirname, '../pipeline.ts'), 'utf8')
    expect(source).toContain('const storyboardArcRule = originArcRule(storyboardIntent, article, operatorCopyFor(article, storyboardIntent))')
    expect(source).toContain('const originArc = originArcRule(intent, news, operatorCopy)')
    expect(source).toContain('!asksForStorytelling(intent) && !originArc')
  })

  // PR #1247 review round 2, finding 13 — the article's own background parts route the deck, whatever
  // the chat agent's paraphrase said.
  const COMPANY_BACKGROUND_ASK = 'Top Glove results carousel with company background'
  const withArticle = (metadata: Record<string, unknown>, news: Record<string, unknown>) => {
    const run = fakeRun(metadata)
    return { ...run, news: { ...run.news, ...news } }
  }
  const ORIGIN_BACKGROUND = { article_detail_json: { background_topics: ['Top Glove founding history and origin story'] } }
  const plainMetadata = () => {
    const metadata = topGloveMetadata(COMPANY_BACKGROUND_ASK)
    return { ...metadata, format_intent: { ...metadata.format_intent, instructions: 'Dated figures only.' } }
  }

  it('an article carrying an origin part gets the arc on a results-worded ask — slide copy and storyboard alike', async () => {
    expect(asksForOriginArc(readFormatIntent(plainMetadata()))).toBe(false)
    expect(articleHasOriginBackground(ORIGIN_BACKGROUND)).toBe(true)

    writeDeck()
    await generateContentForRun(RUN_ID, fakeClient(withArticle(plainMetadata(), ORIGIN_BACKGROUND) as never))
    const [, prompt] = writerMock.mock.calls[0] as [string, string]
    expect(prompt).toContain('tell it in time order')
    expect((deckCopyMock.mock.calls[0][0] as { newsDeck: boolean }).newsDeck).toBe(false)

    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(withArticle(plainMetadata(), ORIGIN_BACKGROUND) as never))
    expect(userPromptOnTheWire()).toContain('tell it in time order')
  })

  it('without the background part the same ask stays a news deck; a non-origin background part does not route it', async () => {
    writeDeck()
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(plainMetadata())))
    expect((deckCopyMock.mock.calls[0][0] as { newsDeck: boolean }).newsDeck).toBe(true)
    expect(articleHasOriginBackground({ article_detail_json: { background_topics: ['Top Glove labour record and worker housing'] } })).toBe(false)
    expect(articleHasOriginBackground({ article_detail_json: { background_topics: 'not a list' } })).toBe(false)
    expect(articleHasOriginBackground(null)).toBe(false)
  })

  it('PR #1247 round 3, finding 3 — a stored background part routes to the arc only with the ask\'s own checks: no event, and a named subject', () => {
    const stored = (part: string) => ({ article_detail_json: { background_topics: [part] } })
    expect(articleHasOriginBackground(stored('history of the Gaza conflict'))).toBe(false)
    expect(articleHasOriginBackground(stored('glove industry background'))).toBe(false)
    // The Top Glove part still routes, and so does "the company's" founding story.
    expect(articleHasOriginBackground(stored('Top Glove founding history and origin story'))).toBe(true)
    expect(articleHasOriginBackground(stored("the company's founding history"))).toBe(true)
  })

  it('ENG-893 — an own-copy article\'s stored draft governs the order: no arc, background part or not', async () => {
    const ownCopy = {
      source_type: 'operator_copy',
      article_detail_json: {
        ...ORIGIN_BACKGROUND.article_detail_json,
        own_copy: { draft: 'Top Glove began with one line in Klang.\nToday it runs 51 factories.', supporting_research: '' },
      },
    }
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(withArticle(plainMetadata(), ownCopy) as never))
    expect(userPromptOnTheWire()).not.toContain('tell it in time order')
  })
})

describe('ENG-892 round 3, #6 — the lesson check runs inside the carousel seam clock', () => {
  const LESSON = {
    id: 'lesson-1', text: 'Never use hashtags, and name the vendor in the first line.', targets: ['caption'],
    bans: [{ field: 'all', pattern: 'hashtags' }], realPhotosOnly: false, failureSignature: 'x', hitCount: 3,
  }

  it('with the seam nearly spent: no model call, the bans still apply, the piece is saved and its record says unchecked', async () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption. #AI #News' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    lessonsLoadMock.mockResolvedValue({ ok: true, lessons: [LESSON] })
    seamBudgetMock.mockImplementation(() => ({ remainingRewrites: 2, deadlineAt: Date.now() + 2_000 }))
    // A client workspace's run (the harness's own runs have none, so they skip the lesson check).
    const run = { ...fakeRun(aurumMetadata), client_workspace_id: 'ws-892' } as unknown as ReturnType<typeof fakeRun>

    await generateContentForRun(RUN_ID, fakeClient(run))

    expect(judgeMock.mock.calls.filter((call) => (call[2] as { tag?: string } | undefined)?.tag === 'learning.lesson-check')).toHaveLength(0)
    expect(insertedOutputs).toHaveLength(1)
    expect((insertedOutputs[0].carousel_copy as { caption: string }).caption).not.toContain('#')
    expect(persistLessonCheckMock).toHaveBeenCalledOnce()
    expect(persistLessonCheckMock.mock.calls[0][2]).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_no_time' })
  })

  it('with time left, the judge runs with a timeout inside the budget', async () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    lessonsLoadMock.mockResolvedValue({ ok: true, lessons: [LESSON] })
    seamBudgetMock.mockImplementation(() => ({ remainingRewrites: 2, deadlineAt: Date.now() + 12_000 }))
    judgeMock.mockResolvedValue(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }] }))

    await generateContentForRun(RUN_ID, fakeClient({ ...fakeRun(aurumMetadata), client_workspace_id: 'ws-892' } as unknown as ReturnType<typeof fakeRun>))

    const judged = judgeMock.mock.calls.filter((call) => (call[2] as { tag?: string } | undefined)?.tag === 'learning.lesson-check')
    expect(judged).toHaveLength(1)
    expect((judged[0][2] as { timeout: number }).timeout).toBeLessThanOrEqual(11_000)
    expect(insertedOutputs).toHaveLength(1)
  })
})

/** ENG-997 — Brand Setup's "End every carousel with a follow slide" reaches the storyboard and the deck alike. */
describe('ENG-997 — the brand\'s follow slide switch on an ordinary news carousel', () => {
  const newsMetadata = {
    generation_context: { protectedTopic: PROTECTED_TOPIC, researchPosture: 'current_news' },
    format_intent: { modality: 'carousel', description: 'A carousel', instructions: "Our take on today's Fed rate cut", slides: 5 },
  }
  const fiveSlides = () => {
    const slides = Array.from({ length: 5 }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '' }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
  }
  afterEach(() => {
    vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: false, handle: null })
  })

  it('switched on, a 5-slide deck nobody asked to end on a follow slide ends on one: four story slides + the follow slide', async () => {
    vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: true, handle: null })
    fiveSlides()
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(newsMetadata)))

    // Review round 2 — the stated count counts the card, as a chat ask's does.
    expect(writerMock.mock.calls[0][1]).toContain('- EXACTLY 5 slide(s).')
    expect(writerMock.mock.calls[0][1]).toContain('Slide 5 is the BRAND END CARD')
    const copy = insertedOutputs[0].carousel_copy as { copy_meaning: Record<string, unknown>; slides: Array<{ content: Record<string, unknown> }> }
    expect(copy.copy_meaning).toMatchObject({ totalSlides: 5, endCard: true, closesOnCallToAction: true })
    expect(copy.slides).toHaveLength(5)
    expect(copy.slides[4].content).toMatchObject({ headline: 'Follow us for more', body: '' })
  })

  it('switched on, a one-slide post stays one slide', async () => {
    vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: true, handle: null })
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides: [{ headline: 'One card headline here', body: 'A body line.', highlight_phrase: '' }], caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    await generateContentForRun(RUN_ID, fakeClient(fakeRun({ ...newsMetadata, format_intent: { ...newsMetadata.format_intent, slides: 1 } })))

    const copy = insertedOutputs[0].carousel_copy as { copy_meaning: Record<string, unknown>; slides: unknown[] }
    expect(copy.slides).toHaveLength(1)
    expect(copy.copy_meaning).toMatchObject({ endCard: false })
  })

  it('switched off, the same deck is five story slides (the behaviour before the switch)', async () => {
    fiveSlides()
    await generateContentForRun(RUN_ID, fakeClient(fakeRun(newsMetadata)))

    expect(writerMock.mock.calls[0][1]).not.toContain('BRAND END CARD')
    expect((insertedOutputs[0].carousel_copy as { copy_meaning: Record<string, unknown> }).copy_meaning).toMatchObject({ endCard: false })
  })

  it('the storyboard plans the same follow slide', async () => {
    vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: true, handle: null })
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(newsMetadata)))
    expect(userPromptOnTheWire()).toContain('Target Length: 5 slides: 4 story slide(s) + the brand end card (no facts on it)')
  })
})

/** ENG-2330 — a product brand's deck ends as its Brand Setup says, or as its request does. */
describe('ENG-2330 — how a product brand\'s carousel ends', () => {
  const BRIEF = 'The operator\'s request:\nMake one Instagram carousel of 5 slides. The bottle is the Forest Trail Bottle. Exactly 5 slides with one end card. No "Follow for more" slide.'
  const PHOTO = { assetId: 'bottle', product: 'green bottle', why: 'names it', labelWords: ['EVERFLASK'] }
  const metadata = (intent: Record<string, unknown> = {}, operatorBrief = BRIEF) => ({
    generation_context: { protectedTopic: PROTECTED_TOPIC, researchPosture: 'evergreen', operatorBrief },
    format_intent: { modality: 'carousel', description: 'A carousel', slides: 5, ...intent },
  })
  const run = (meta: Record<string, unknown>) => ({ ...fakeRun(meta), client_workspace_id: 'ws-2330' }) as unknown as ReturnType<typeof fakeRun>
  const setting = (ending: 'product' | 'last_point' | 'follow', more: Record<string, unknown> = {}) =>
    vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: ending === 'follow', handle: null, ending, ...more })
  const write = (count: number, last: Record<string, unknown> = {}) => {
    const slides = Array.from({ length: count }, (_, index) => ({ headline: `Slide ${index + 1} headline here`, body: 'A body line.', highlight_phrase: '', ...(index === count - 1 ? last : {}) }))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
  }
  const generate = async (meta: Record<string, unknown>) => {
    await generateContentForRun(RUN_ID, fakeClient(run(meta)))
    return {
      prompt: writerMock.mock.calls[0][1] as string,
      deck: insertedOutputs[0].carousel_copy as { copy_meaning: Record<string, unknown>; slides: Array<{ content: Record<string, unknown>; copy_policy: Record<string, unknown> }> },
    }
  }
  beforeEach(() => {
    lessonsLoadMock.mockResolvedValue({ ok: true, lessons: [] })
    seamBudgetMock.mockImplementation(() => ({ remainingRewrites: 2, deadlineAt: Date.now() + 12_000 }))
    readMock.mockReset().mockResolvedValue({ ending: 'none' })
    matchMock.mockReset().mockResolvedValue(null)
    claimContext.regulated = null
  })
  afterEach(() => {
    claimContext.regulated = null
    vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: false, handle: null })
  })

  it.each<[string, boolean, Record<string, unknown>, string]>([
    ['an always-checked brand has no line', true, {}, ''],
    ['a deck in another language has no line', false, { language: 'ms' }, ''],
    ['an English brand\'s English deck has its line', false, {}, 'Keep the cap on'],
  ])('%s', async (_name, regulated, meta, body) => {
    claimContext.regulated = regulated
    setting('product', { endingLine: 'Keep the cap on' })
    readMock.mockResolvedValue({ ending: 'none', product: 'Forest Trail Bottle' })
    matchMock.mockResolvedValue(PHOTO)
    write(5)
    expect((await generate({ ...metadata(), ...meta })).deck.slides[4].content).toMatchObject({ headline: 'Forest Trail Bottle', body })
  })

  it('on the product: five slides on a five-slide ask, the last one the product\'s name in the request\'s words', async () => {
    setting('product', { endingLine: 'Keep the cap on' })
    readMock.mockResolvedValue({ ending: 'card', noFollow: true, slides: 5, product: 'Forest Trail Bottle' })
    matchMock.mockResolvedValue(PHOTO)
    write(5, { headline: 'Follow us for more', body: 'Save this.' })
    const { prompt, deck } = await generate(metadata({ slides: 6, endCard: true }))
    expect(prompt).toContain('- EXACTLY 5 slide(s). Slide 1 is the hook. Slide 5 is the CLOSING PRODUCT SLIDE: its headline is exactly "Forest Trail Bottle"')
    expect(deck.slides).toHaveLength(5)
    expect(deck.slides[4].content).toMatchObject({ headline: 'Forest Trail Bottle', body: '', eyebrow: '' })
    expect(deck.copy_meaning).toMatchObject({ endCard: true, closing: 'product', closingProduct: PHOTO })
  })

  it.each<[string, Record<string, unknown>, unknown]>([
    ['no saved photo shows exactly it', { ending: 'none', product: 'Forest Trail Bottle' }, null],
    ['the request names no one product', { ending: 'none' }, PHOTO],
    ['its name would make a claim', { ending: 'none', product: 'Cold for 24 hours' }, PHOTO],
    ['the request could not be read', { ending: 'none' }, null],
  ])('%s: the deck ends on its last point, and the agent\'s end_card adds no follow card', async (_name, request, photo) => {
    setting('product')
    readMock.mockResolvedValue(request)
    matchMock.mockResolvedValue(photo)
    write(5)
    const { prompt, deck } = await generate(metadata({ endCard: true }))
    expect(prompt).toContain('The final slide completes the story with its own new fact')
    expect(deck.slides[4].content.headline).toBe('Slide 5 headline here')
    expect(deck.copy_meaning).toMatchObject({ endCard: false, closesOnCallToAction: false, closing: 'story' })
  })

  it('a count not read leaves the count as it was', async () => {
    setting('product')
    write(6)
    const { prompt } = await generate(metadata({ slides: 6, endCard: true }))
    expect(prompt).toContain('- EXACTLY 6 slide(s).')
  })

  it('a count the request states is used when the agent passed none', async () => {
    setting('last_point')
    readMock.mockResolvedValue({ ending: 'none', slides: 4 })
    write(4)
    const { prompt } = await generate(metadata({ slides: undefined }))
    expect(prompt).toContain('- EXACTLY 4 slide(s).')
  })

  it.each(['illustrations_only', 'illustrations_with_people'])('a deck of illustrations (%s) never asks for the photo', async (photoPolicy) => {
    setting('product')
    readMock.mockResolvedValue({ ending: 'none', product: 'Forest Trail Bottle' })
    matchMock.mockResolvedValue(PHOTO)
    write(5)
    await generate(metadata({ photoPolicy }))
    expect(matchMock).not.toHaveBeenCalled()
  })

  it('on the follow card: today\'s card, word for word', async () => {
    setting('follow')
    write(5, { headline: 'Follow us for more' })
    const { prompt, deck } = await generate(metadata())
    expect(prompt).toContain('Slide 5 is the BRAND END CARD')
    expect(deck.slides[4].content).toMatchObject({ headline: 'Follow us for more', body: '' })
  })

  it('a last slide the request describes: its own job, its own words', async () => {
    setting('product')
    readMock.mockResolvedValue({ ending: 'as_written', asWritten: 'then the care card as the last slide', product: 'Forest Trail Bottle' })
    matchMock.mockResolvedValue(PHOTO)
    write(5, { headline: 'Keep the water clean', body: '' })
    const { prompt, deck } = await generate(metadata({ endCard: true }))
    expect(prompt).toContain('Slide 5: The last slide, as the request describes it: "then the care card as the last slide".')
    expect(prompt).toContain('Slide 4 is therefore the LAST story slide')
    expect(deck.slides[4].content.headline).toBe('Keep the water clean')
    expect(deck.copy_meaning).toMatchObject({ endCard: false, closing: 'as_written', closingText: 'then the care card as the last slide' })
    expect(matchMock).not.toHaveBeenCalled()
  })

  it.each([['Follow the feeding guide on the pack', 'a line that says "follow"'], ['Our own last line', 'any line']])('own copy keeps its last slide: %s', async (headline) => {
    setting('product')
    readMock.mockResolvedValue({ ending: 'product', slides: 5, product: 'Forest Trail Bottle' })
    matchMock.mockResolvedValue(PHOTO)
    write(5, { headline, body: '' })
    const operatorCopy = [1, 2, 3, 4, 5].map((n) => `Slide ${n}: ${n === 5 ? headline : `Line ${n}`}`).join('\n\n')
    const { prompt, deck } = await generate(metadata({ endCard: true, operatorCopy }))
    expect(prompt).toContain('- EXACTLY 5 slide(s).')
    expect(deck.slides[4].content.headline).toBe(headline)
    expect(matchMock).not.toHaveBeenCalled()
  })

  it('a follow brand\'s laid-out own copy keeps its extra card, unless the request states the very count', async () => {
    setting('follow')
    const operatorCopy = [1, 2, 3].map((n) => `Slide ${n}: Line ${n}`).join('\n\n')
    write(4, { headline: 'Follow us for more' })
    expect((await generate(metadata({ slides: undefined, operatorCopy }))).prompt).toContain('- EXACTLY 4 slide(s).')
    writerMock.mockClear()
    insertedOutputs.length = 0
    readMock.mockResolvedValue({ ending: 'none', slides: 3 })
    write(3)
    expect((await generate(metadata({ slides: undefined, operatorCopy }))).prompt).toContain('- EXACTLY 3 slide(s).')
  })

  it('another brand reads nothing and matches nothing', async () => {
    write(5)
    await generate(metadata({ endCard: true }))
    expect(readMock).not.toHaveBeenCalled()
    expect(matchMock).not.toHaveBeenCalled()
  })

  it('the storyboard plans no closing card for the agent\'s flag, and the follow brand\'s for its switch', async () => {
    setting('product')
    fetchMock.mockResolvedValue(reply(JSON.stringify(STORYBOARD)))
    await generateStoryboardForRun(RUN_ID, fakeClient(run(metadata({ endCard: true }))))
    expect(userPromptOnTheWire()).toContain('Target Length: 5 slides')
    expect(userPromptOnTheWire()).not.toContain('brand end card')
  })
})
