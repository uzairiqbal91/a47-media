/**
 * ENG-893 — a carousel run grounded on the operator's own copy (a server-created `operator_copy`
 * article): classified own copy SERVER-SIDE from that article, its sources exactly what research
 * found (none is fine), and the draft's unsupported claims flagged — read against the research,
 * never against the article that holds the draft itself.
 *
 * The real `generateContentForRun`, with only the model call and the model-reaching stages faked
 * (as `pipeline-carousel-operator-brief.test.ts` does).
 */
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
vi.mock('@/lib/brand/end-card-setting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/brand/end-card-setting')>()),
  loadBrandEndCardSetting: vi.fn(async () => ({ always: false, handle: null })),
}))
vi.mock('@/lib/content/carousel-style-profile', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/content/carousel-style-profile')>()
  return { ...original, resolveCarouselStyleProfile: vi.fn(async () => original.DEFAULT_CAROUSEL_STYLE_PROFILE) }
})
vi.mock('@/lib/content/carousel-copy-fit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/carousel-copy-fit')>()),
  prepareCarouselDeckCopy: deckCopyMock,
}))

import { generateContentForRun } from '@/lib/automation/pipeline'
import { WRITER_RETRY_FEEDBACK } from '@/lib/automation/writer-retry'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'
import { claimsCarriedBy } from '@/lib/content/carousel-copy-meaning'
import { composeOperatorBrief } from '@/lib/content/operator-brief'
import type { BrandClaimReading } from '@/lib/content/brand-claims'
import { buildOwnCopyArticle, exactCopyDeck, NO_SUPPORT_NOTE, type OwnCopySupport } from '@/lib/content/own-copy'
import { sourcesGateReason, applyCaptionSources } from '@/lib/content/publish-sources'
import { blockedByApprovalGate } from '@/lib/social/verify-ownership'
import { AURUM_DRAFT, AURUM_FOUNDER_DRAFT_11, AURUM_N26_MESSAGE } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { loadBrandEndCardSetting } from '@/lib/brand/end-card-setting'

const RUN_ID = 'run-893'
const EDGE_SOURCE = {
  url: 'https://theedgemalaysia.com/node/771234',
  title: 'Three companies set for ACE Market debuts on Bursa Malaysia',
  source_name: 'The Edge Malaysia',
  excerpt: 'Butterfield FB plans to raise RM72 million in its ACE Market listing on Bursa Malaysia.',
  excerpt_v: 2,
}

function ownCopyRun(options: {
  support?: OwnCopySupport | null
  intentCopy?: boolean | string
  draft?: string
  slides?: number | null
  exact?: boolean
  brandClaims?: BrandClaimReading
} = {}) {
  const support = options.support ?? null
  const draft = options.draft ?? AURUM_DRAFT
  const article = buildOwnCopyArticle(draft, support, {
    key: 'key-893',
    conversation: 'conversation-893',
    ...(options.exact ? { exact: true } : {}),
    ...(options.brandClaims ? { brandClaims: options.brandClaims } : {}),
  })
  return {
    id: RUN_ID,
    client_workspace_id: null,
    selected_angle_index: 0,
    metadata: {
      generation_context: {
        protectedTopic: article.search_keyword,
        researchPosture: 'evergreen',
        operatorBrief: composeOperatorBrief({ message: AURUM_N26_MESSAGE }),
      },
      format_intent: {
        modality: 'carousel',
        description: 'A thought-provoking storytelling-style carousel for Aurum Story',
        ...(options.slides === null ? {} : { slides: options.slides ?? 5 }),
        ...(options.intentCopy === false
          ? {}
          : { operatorCopy: typeof options.intentCopy === 'string' ? options.intentCopy : draft }),
      },
    },
    brand_context_cache: '',
    lens_version_id: null,
    guideline_version_id: null,
    news: {
      id: 1,
      ...article,
      image_scrape_url: null,
      sources: support ? support.sources : [],
      source_type: 'operator_copy',
      date: '2026-09-29T00:00:00Z',
    },
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: {},
      lens_type: 'master',
      ...Object.fromEntries(WRITER_CONSTRAINT_COLUMNS.map((column) => [column, null])),
      lenses: { id: 'lens-1', name: 'Aurum' },
    },
    format_specs: { id: 'fs-1', spec_details: {}, spec_name: 'Carousel 5', format: 'Carousel' },
    client_workspaces: null,
  }
}

const insertedOutputs: Array<Record<string, unknown>> = []

function fakeClient(run: ReturnType<typeof ownCopyRun>) {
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
        if (table === 'artifacts') return { data: { id: 'storyboard-1', content: { graphic_structure: { slides_or_sections: [] } } }, error: null }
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

const SLIDES = [
  { headline: "You've probably driven past three listed companies today", body: "You just didn't clock it.", highlight_phrase: '' },
  { headline: 'The market is not a separate world', body: 'A place for fund managers and charts, not the drive to work.', highlight_phrase: '' },
  { headline: 'Look again at the logistics hub', body: 'The supplier providing eggs at your usual kopitiam.', highlight_phrase: '' },
  { headline: 'A founder who started small', body: 'It now employs hundreds of people in a town like yours.', highlight_phrase: '' },
  { headline: 'When they ring the bell at Bursa Malaysia', body: 'How many listed companies did you just pass?', highlight_phrase: '' },
]

async function generate(run: ReturnType<typeof ownCopyRun>) {
  writerMock.mockResolvedValue({ content: JSON.stringify({ slides: SLIDES, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
  await generateContentForRun(RUN_ID, fakeClient(run))
  return insertedOutputs[0]
}

const ORIGINAL_OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  process.env.GUIDELINE_ENFORCEMENT_ENABLED = 'false'
  writerMock.mockReset()
  deckCopyMock.mockReset()
  insertedOutputs.length = 0
  // The deck pass's own flagging rule (`claimsCarriedBy`), on the claims the pipeline handed it.
  deckCopyMock.mockImplementation(async ({ sources, operatorClaims }: { sources: Array<Record<string, unknown>>; operatorClaims?: string[] }) => sources.map((source) => {
    const slot = { presence: 'optional', textMode: 'complete_prose', minWords: 1, maxWords: 40, targetLines: 2, maxLines: 4 }
    const carried = claimsCarriedBy(`${source.headline} ${source.body}`, operatorClaims ?? [])
    return {
      source,
      fitted: source,
      status: 'pass',
      reasons: [],
      rewriteAttempts: 0,
      contract: { source: 'house', archetypeId: 'content', archetypeRole: 'content', headline: slot, body: slot },
      ...(carried.length > 0 ? { unsupportedOperatorClaims: carried } : {}),
    }
  }))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  if (ORIGINAL_OPENROUTER_API_KEY === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = ORIGINAL_OPENROUTER_API_KEY
  delete process.env.GUIDELINE_ENFORCEMENT_ENABLED
  vi.restoreAllMocks()
})

describe('Stephanie\'s draft, research finding nothing', () => {
  it('is classified own copy server-side, with no sources, and "employs hundreds of people" flagged on its slide', async () => {
    const output = await generate(ownCopyRun())

    expect(output.content_class).toBe('own_copy_unsupported')
    expect(output.sources).toEqual([])
    expect(output.research_derived).toBe(false)
    expect(deckCopyMock.mock.calls[0][0].operatorClaims).toEqual(['hundreds', 'Bursa', 'Malaysia'])
    const slides = (output.carousel_copy as { slides: Array<{ copy_policy: Record<string, unknown> }> }).slides
    expect(slides[3].copy_policy).toMatchObject({ operator_claim_unsupported: ['hundreds'], reason_codes: ['operator_claim_unsupported'] })
    expect(slides[4].copy_policy.operator_claim_unsupported).toEqual(['Bursa', 'Malaysia'])
    // Kept, never rewritten away.
    expect((output.carousel_copy as { slides: Array<{ content: { body: string } }> }).slides[3].content.body)
      .toBe('It now employs hundreds of people in a town like yours.')
  })

  it('the writer builds from the draft and checks facts against the research alone — never the draft', async () => {
    await generate(ownCopyRun())
    const prompt = writerMock.mock.calls[0][1] as string
    expect(prompt.startsWith("Write a 5-slide Instagram carousel from the operator's own copy below.")).toBe(true)
    expect(prompt).toContain(`## SUPPORTING RESEARCH (for checking the draft's facts only)\n${NO_SUPPORT_NOTE}`)
    expect(prompt).not.toContain('## RESEARCH ARTICLE')
    expect(prompt).not.toContain("## The brand's own copy")
  })

  it('every unsupported claim is flagged on its slide or listed as reworded / dropped — the class and the flags agree', async () => {
    const output = await generate(ownCopyRun())
    // SLIDES carry "hundreds" (slide 4) and "Bursa Malaysia" (slide 5): nothing is off the slides.
    expect((output.carousel_copy as { own_copy_claims: unknown }).own_copy_claims).toEqual({
      unsupported: ['hundreds', 'Bursa', 'Malaysia'],
      off_slides: [],
    })
  })

  it('a claim the slides reworded away is listed for the reviewer, never lost', async () => {
    const reworded = SLIDES.map((slide, index) => (index === 3 ? { ...slide, body: 'It now employs many people in a town like yours.' } : slide))
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides: reworded, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    await generateContentForRun(RUN_ID, fakeClient(ownCopyRun()))
    const output = insertedOutputs[0]
    expect(output.content_class).toBe('own_copy_unsupported')
    expect((output.carousel_copy as { own_copy_claims: { off_slides: string[] } }).own_copy_claims.off_slides).toEqual(['hundreds'])
  })

  it('an operator_copy article is built from ITS stored draft, never a different intent copy', async () => {
    await generate(ownCopyRun({ intentCopy: 'Totally different copy about cricket in Lahore that nobody pasted for this piece.' }))
    const prompt = writerMock.mock.calls[0][1] as string
    expect(prompt).toContain('<operator_copy>\nYou\'ve probably driven past three listed companies today.')
    expect(prompt).not.toContain('cricket in Lahore')
    expect(deckCopyMock.mock.calls[0][0].meaning.operatorCopy).toBe(AURUM_DRAFT)
  })

  it('the operator\'s opening line may be the cover: the topic is a neutral subject, and no "never copy it" rule reaches their lines', async () => {
    await generate(ownCopyRun())
    const prompt = writerMock.mock.calls[0][1] as string
    expect(prompt).toContain('## PROTECTED TOPIC\nBursa Malaysia')
    expect(prompt).toContain("Their lines are the copy: use them as written, including as the cover headline.")
    expect(prompt).not.toContain('never copy it as a title or a cover headline')
    expect(prompt).not.toMatch(/## PROTECTED TOPIC\nYou've probably driven past/)
    // No keyword-cover check against a topic the operator never typed.
    expect(deckCopyMock.mock.calls[0][0].meaning.topicTexts).toEqual([])
    expect((insertedOutputs[0].carousel_copy as { copy_meaning: { topicTexts: string[] } }).copy_meaning.topicTexts).toEqual([])
  })

  it('a later run on the same grounding article (the intent lost the copy) is still built from it and still flagged', async () => {
    const output = await generate(ownCopyRun({ intentCopy: false }))
    expect(writerMock.mock.calls[0][1]).toContain('<operator_copy>\nYou\'ve probably driven past three listed companies today.')
    expect(output.content_class).toBe('own_copy_unsupported')
  })

  it('the publish gate allows it without sources — and only after a human approval', async () => {
    const output = await generate(ownCopyRun())
    const row = { ...output, created_at: '2026-09-29T02:00:00Z' }
    // The sources gate: nothing to cite, nothing appended, not blocked.
    expect(sourcesGateReason(row)).toBeNull()
    expect(applyCaptionSources(row, 'Caption.', 'instagram')).toMatchObject({ caption: 'Caption.', blocked: false })
    // The approval gate: pending until a person approves (the routine never stamps it — see
    // approve-from-plan / publish-headless tests).
    const notRegulated = async () => false
    expect((await blockedByApprovalGate({ client_workspace_id: 'ws-1', review_status: 'pending_review' }, notRegulated)).blocked).toBeTruthy()
    expect((await blockedByApprovalGate({ client_workspace_id: 'ws-1', review_status: 'approved' }, notRegulated)).blocked).toBeNull()
  })
})

describe('the same draft with one supporting source found', () => {
  const support: OwnCopySupport = {
    articleId: 'research-1',
    research: 'Bursa Malaysia will see three ACE Market debuts this month; Butterfield FB plans to raise RM72 million.',
    sources: [EDGE_SOURCE],
  }

  it('attaches that source, clears what it backs, and keeps flagging what it does not', async () => {
    const output = await generate(ownCopyRun({ support }))
    expect(output.sources).toEqual([EDGE_SOURCE])
    expect(output.research_derived).toBe(true)
    expect(output.content_class).toBe('own_copy_unsupported')
    expect(deckCopyMock.mock.calls[0][0].operatorClaims).toEqual(['hundreds'])
    expect(writerMock.mock.calls[0][1]).toContain(`## SUPPORTING RESEARCH (for checking the draft's facts only)\n${support.research}`)
  })

  it('the supporting source ships with it: the caption carries the citation', async () => {
    const output = await generate(ownCopyRun({ support }))
    const shipped = applyCaptionSources({ ...output, created_at: '2026-09-29T02:00:00Z' }, 'Caption.', 'instagram')
    expect(shipped.blocked).toBe(false)
    expect(shipped.caption).toContain('theedgemalaysia.com')
  })
})

describe('ENG-974 — eleven slides of own copy against a ten-slide style set (prod run 872c5653)', () => {
  // Stephanie's founder post: SLIDE 1 … SLIDE 11, each slide's first line as its headline, the rest its body.
  const FOUNDER_SLIDES = AURUM_FOUNDER_DRAFT_11.split(/^SLIDE \d+.*$/m).slice(1, 12).map((block) => {
    const [headline, ...body] = block.replace(/\nCAPTION[\s\S]*$/, '').trim().split('\n')
    return { headline, body: body.join(' '), highlight_phrase: '' }
  })
  const reply = (slides: unknown[]) => ({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
  const tenSlideSet = {
    name: 'Aurum Story',
    visualIdentity: {
      style_reference_asset_ids: Array.from({ length: 10 }, (_, index) => `ref-${index + 1}`),
      style_reference_slide_count: 10,
      style_reference_complete: true,
      style_reference_kind: 'complete_carousel',
    },
  }
  const founderRun = (slides: number | null) => ownCopyRun({ draft: AURUM_FOUNDER_DRAFT_11, slides })
  type Deck = { slides: Array<{ position: number; content: { headline: string } }>; style_contract: { slideCount: number; warning: string | null } }

  beforeEach(() => {
    vi.mocked(loadBrandIdentity).mockResolvedValue(tenSlideSet as never)
  })
  afterEach(() => {
    vi.mocked(loadBrandIdentity).mockResolvedValue({ name: 'Aurum Story', visualIdentity: {} } as never)
  })

  it.each([11, 10, null])('asks the writer for eleven slides and keeps all eleven in the copy\'s order (intent slides %s)', async (slides) => {
    expect(FOUNDER_SLIDES).toHaveLength(11)
    writerMock.mockResolvedValue(reply(FOUNDER_SLIDES))
    await generateContentForRun(RUN_ID, fakeClient(founderRun(slides)))

    expect(writerMock).toHaveBeenCalledTimes(1)
    const prompt = writerMock.mock.calls[0][1] as string
    expect(prompt.startsWith("Write a 11-slide Instagram carousel from the operator's own copy below.")).toBe(true)
    expect(prompt).toContain('- EXACTLY 11 slide(s).')
    const deck = insertedOutputs[0].carousel_copy as Deck
    expect(deck.slides.map((slide) => slide.content.headline)).toEqual(FOUNDER_SLIDES.map((slide) => slide.headline))
    expect(deck.style_contract.slideCount).toBe(11)
    expect((insertedOutputs[0].carousel_structure as { total_slides: number }).total_slides).toBe(11)
  })

  it('a writer that merged two of the slides is asked once more, and the second answer ships', async () => {
    writerMock.mockResolvedValueOnce(reply(FOUNDER_SLIDES.slice(0, 10))).mockResolvedValueOnce(reply(FOUNDER_SLIDES))
    await generateContentForRun(RUN_ID, fakeClient(founderRun(11)))

    expect(writerMock).toHaveBeenCalledTimes(2)
    expect(writerMock.mock.calls[1][1]).toContain(WRITER_RETRY_FEEDBACK.slide_count)
    expect(writerMock.mock.calls[1][2].tag).toBe('writer.carousel.retry-slides')
    expect((insertedOutputs[0].carousel_copy as Deck).slides).toHaveLength(11)
  })

  it('never throws over own copy: a writer short twice ships its ten slides and says so for the reviewer', async () => {
    writerMock.mockResolvedValue(reply(FOUNDER_SLIDES.slice(0, 10)))
    await generateContentForRun(RUN_ID, fakeClient(founderRun(11)))

    const deck = insertedOutputs[0].carousel_copy as Deck
    expect(deck.slides.map((slide) => slide.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(deck.style_contract.slideCount).toBe(10)
    expect(deck.style_contract.warning).toContain('The copy was planned as 11 slide(s); the writer made 10 of it')
    // What was asked stays on record; only the count made changed.
    expect(deck.style_contract).toMatchObject({ requestedSlideCount: 11, requestedSlideCountSource: 'operator_request' })
    expect(deckCopyMock.mock.calls[0][0].meaning.totalSlides).toBe(10)
  })

  it('with a brand end card asked for, the eleven slides of copy come first and the end card is the twelfth', async () => {
    const run = founderRun(11)
    ;(run.metadata.format_intent as Record<string, unknown>).endCard = true
    writerMock.mockResolvedValue(reply(FOUNDER_SLIDES))
    await generateContentForRun(RUN_ID, fakeClient(run))

    expect(writerMock.mock.calls[0][1]).toContain('- EXACTLY 12 slide(s).')
    const deck = insertedOutputs[0].carousel_copy as Deck
    // ENG-995 — the writer left no end card, so the fixed follow line takes its place.
    expect(deck.slides.map((slide) => slide.content.headline)).toEqual([...FOUNDER_SLIDES.map((slide) => slide.headline), 'Follow us for more'])
  })

  it.each([
    // Prod dca6e9d0 — a question and a follow line, both painted into each of the Ending's two cards.
    [{ headline: 'Who\'s watching with you?', highlight_phrase: 'watching', body: '', secondary_body: 'Follow A47 for quick updates, and share this with the friend you\'d watch with.' }, 'Follow us for more', undefined],
    // No client name is known in this run (no workspace), so no named follow line passes (review round 1).
    [{ headline: 'Follow Reuters for more.', highlight_phrase: '', body: 'Save this post for later.', secondary_body: 'Tell us in the comments.', eyebrow: 'Next' }, 'Follow us for more', undefined],
  ])('ENG-995 — the brand end card says one thing: %o becomes "%s"', async (endCard, headline, highlight) => {
    const run = founderRun(11)
    ;(run.metadata.format_intent as Record<string, unknown>).endCard = true
    writerMock.mockResolvedValue(reply([...FOUNDER_SLIDES, endCard]))
    await generateContentForRun(RUN_ID, fakeClient(run))

    expect(writerMock.mock.calls[0][1]).toContain('its headline is exactly "Follow <this client\'s name, as its readers know it> for more" (the client\'s own short name, never the article\'s outlet), written in the deck\'s language')
    const last = (insertedOutputs[0].carousel_copy as { slides: Array<{ content: Record<string, unknown> }> }).slides[11].content
    expect(last).toEqual({ eyebrow: '', headline, highlight_phrase: highlight, body: '' })
  })

  describe('ENG-997 — the brand\'s "End every carousel with a follow slide" switch', () => {
    afterEach(() => {
      vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: false, handle: null })
    })

    it('with the switch on and nothing asked, the eleven slides come first and the follow slide is the twelfth', async () => {
      vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: true, handle: null })
      writerMock.mockResolvedValue(reply(FOUNDER_SLIDES))
      await generateContentForRun(RUN_ID, fakeClient(founderRun(11)))

      expect(writerMock.mock.calls[0][1]).toContain('- EXACTLY 12 slide(s).')
      const deck = insertedOutputs[0].carousel_copy as Deck & { copy_meaning: Record<string, unknown> }
      expect(deck.slides.map((slide) => slide.content.headline)).toEqual([...FOUNDER_SLIDES.map((slide) => slide.headline), 'Follow us for more'])
      expect(deck.copy_meaning).toMatchObject({ endCard: true, totalSlides: 12 })
    })

    it('names the stored handle on the follow slide', async () => {
      vi.mocked(loadBrandEndCardSetting).mockResolvedValue({ always: true, handle: 'aurumstory' })
      writerMock.mockResolvedValue(reply(FOUNDER_SLIDES))
      await generateContentForRun(RUN_ID, fakeClient(founderRun(11)))

      const last = (insertedOutputs[0].carousel_copy as Deck).slides.at(-1)!.content as Record<string, unknown>
      expect(last).toMatchObject({ headline: 'Follow @aurumstory for more', highlight_phrase: '@aurumstory', body: '' })
    })

    it('with the switch off, nothing is added (today\'s behaviour)', async () => {
      writerMock.mockResolvedValue(reply(FOUNDER_SLIDES))
      await generateContentForRun(RUN_ID, fakeClient(founderRun(11)))

      expect(writerMock.mock.calls[0][1]).toContain('- EXACTLY 11 slide(s).')
      expect((insertedOutputs[0].carousel_copy as Deck).slides).toHaveLength(11)
    })
  })

  it('own copy that states no count is never pushed toward the style\'s: the writer\'s split ships, no retry', async () => {
    writerMock.mockResolvedValue(reply(SLIDES))
    await generateContentForRun(RUN_ID, fakeClient(ownCopyRun({ slides: null })))

    // ENG-918 — never the set's ten: the draft's seven paragraphs are all it can fill without padding.
    // The writer's five-slide split still ships.
    expect(writerMock.mock.calls[0][1]).toContain('- EXACTLY 7 slide(s).')
    expect(writerMock).toHaveBeenCalledTimes(1)
    expect((insertedOutputs[0].carousel_copy as Deck).slides).toHaveLength(5)
  })
})

describe('ENG-918 — no slide the draft cannot fill, and no sentence said twice (prod f3f9428b)', () => {
  const reply = (slides: unknown[]) => ({ content: JSON.stringify({ slides, caption: 'Caption.' }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
  const tenSlideSet = {
    name: 'Aurum Story',
    visualIdentity: {
      style_reference_asset_ids: Array.from({ length: 10 }, (_, index) => `ref-${index + 1}`),
      style_reference_slide_count: 10,
      style_reference_complete: true,
      style_reference_kind: 'complete_carousel',
    },
  }
  type Deck = { slides: Array<{ copy_policy: Record<string, unknown> }>; style_contract: { slideCount: number; warning: string | null } }
  beforeEach(() => {
    vi.mocked(loadBrandIdentity).mockResolvedValue(tenSlideSet as never)
  })
  afterEach(() => {
    vi.mocked(loadBrandIdentity).mockResolvedValue({ name: 'Aurum Story', visualIdentity: {} } as never)
  })

  it('a seven-paragraph draft against a ten-slide set is asked for seven slides, and the reviewer is told why', async () => {
    writerMock.mockResolvedValue(reply([
      ...SLIDES,
      { headline: 'Rings the bell at Bursa Malaysia', body: "It isn't only about where the share price opens.", highlight_phrase: '' },
      { headline: 'Stuck in traffic?', body: 'How many listed companies do you think you just passed?', highlight_phrase: '' },
    ]))
    await generateContentForRun(RUN_ID, fakeClient(ownCopyRun({ slides: null })))

    const prompt = writerMock.mock.calls[0][1] as string
    expect(prompt.startsWith("Write a 7-slide Instagram carousel from the operator's own copy below.")).toBe(true)
    const deck = insertedOutputs[0].carousel_copy as Deck
    expect(deck.style_contract.warning).toContain('The copy has words for 7 slide(s), so the deck has 7, not the 10 the style or format would give.')
  })

  it('a count the operator asked for stands, even past the paragraphs', async () => {
    writerMock.mockResolvedValue(reply(SLIDES))
    await generateContentForRun(RUN_ID, fakeClient(ownCopyRun({ slides: 9 })))
    expect(writerMock.mock.calls[0][1]).toContain('- EXACTLY 9 slide(s).')
  })

  it('the writer is told never to repeat a sentence, pad a slide, or add a takeaway after their last line', async () => {
    writerMock.mockResolvedValue(reply(SLIDES))
    await generateContentForRun(RUN_ID, fakeClient(ownCopyRun()))
    const prompt = writerMock.mock.calls[0][1] as string
    expect(prompt).toContain('Never put the same sentence on two slides, and never pad a slide to reach its word range')
    expect(prompt).toContain('Their last line ends the story: add no takeaway of your own after it.')
    // The deck pass cuts writer-made filler on an own-copy draft.
    expect(deckCopyMock.mock.calls[0][0].ownCopyFiller).toBe(true)
  })

  it('the deck pass\'s repeat record is stored on the slide for the reviewer', async () => {
    writerMock.mockResolvedValue(reply(SLIDES))
    const record = { field: 'body', sentence: "That's worth paying attention to.", kind: 'repeat', of: { position: 5, field: 'body' }, action: 'removed' }
    const pass = deckCopyMock.getMockImplementation()!
    deckCopyMock.mockImplementation(async (params: never) => {
      const prepared = await pass(params)
      return prepared.map((slide: Record<string, unknown>, index: number) => (index === 4 ? { ...slide, repeats: [record] } : slide))
    })
    await generateContentForRun(RUN_ID, fakeClient(ownCopyRun()))
    const deck = insertedOutputs[0].carousel_copy as Deck
    expect(deck.slides[4].copy_policy.repeats).toEqual([record])
    expect(deck.slides[3].copy_policy.repeats).toBeUndefined()
  })
})

describe('ENG-975 — "exact copy, do not change anything": Stephanie\'s founder post, word for word', () => {
  type ExactDeck = {
    slides: Array<{ content: { headline: string; body: string; eyebrow: string }; source_content: { headline: string; body: string }; copy_policy: Record<string, unknown> }>
    caption: string
    copy_meaning: Record<string, unknown>
    style_contract: { slideCount: number }
  }
  const exactRun = (endCard = false) => {
    const run = ownCopyRun({ draft: AURUM_FOUNDER_DRAFT_11, slides: 10, exact: true })
    if (endCard) (run.metadata.format_intent as Record<string, unknown>).endCard = true
    return run
  }
  const expected = exactCopyDeck(AURUM_FOUNDER_DRAFT_11)!

  it('asks no writer: the eleven slides and the caption are hers, as she wrote them', async () => {
    await generateContentForRun(RUN_ID, fakeClient(exactRun()))

    expect(writerMock).not.toHaveBeenCalled()
    const deck = insertedOutputs[0].carousel_copy as ExactDeck
    expect(deck.slides.map((slide) => ({ headline: slide.content.headline, body: slide.content.body }))).toEqual(expected.slides)
    expect(deck.slides.map((slide) => ({ headline: slide.source_content.headline, body: slide.source_content.body }))).toEqual(expected.slides)
    expect(deck.slides.every((slide) => slide.content.eyebrow === '')).toBe(true)
    expect(deck.caption).toBe(expected.caption)
    expect(deck.style_contract.slideCount).toBe(11)
    // Every later stage reads it from the stored meaning (the number check, the lesson check, every render).
    expect(deck.copy_meaning).toMatchObject({ exactCopy: true, endCard: false, closesOnCallToAction: false })
    expect(deckCopyMock.mock.calls[0][0].meaning).toMatchObject({ exactCopy: true, totalSlides: 11, endCard: false, closesOnCallToAction: false })
  })

  it('adds no end card, even when one was asked for', async () => {
    await generateContentForRun(RUN_ID, fakeClient(exactRun(true)))

    const deck = insertedOutputs[0].carousel_copy as ExactDeck
    expect(deck.slides).toHaveLength(11)
    expect(deck.slides.at(-1)!.content.headline).toBe("Save this if you're preparing your company to run without you in every room.")
    expect(deck.slides.some((slide) => slide.content.headline === 'Want more stories like this?')).toBe(false)
  })

  it('ENG-997 — the brand\'s follow slide switch adds none either, and the reviewer is told why', async () => {
    vi.mocked(loadBrandEndCardSetting).mockResolvedValueOnce({ always: true, handle: 'aurumstory' })
    await generateContentForRun(RUN_ID, fakeClient(exactRun()))

    const deck = insertedOutputs[0].carousel_copy as ExactDeck & { style_contract: { warning: string | null } }
    expect(deck.slides).toHaveLength(11)
    expect(deck.copy_meaning).toMatchObject({ exactCopy: true, endCard: false })
    expect(deck.style_contract.warning).toContain('No follow slide was added at the end: this deck is the copy exactly as written.')
  })

  it('ENG-997 — with the switch off and nothing asked, no such note', async () => {
    await generateContentForRun(RUN_ID, fakeClient(exactRun()))
    expect((insertedOutputs[0].carousel_copy as { style_contract: { warning: string | null } }).style_contract.warning ?? '').not.toContain('No follow slide')
  })

  it('copy that cannot be split word for word goes to the writer, and the reviewer is told (review round 1)', async () => {
    const tooMany = Array.from({ length: 21 }, (_, index) => `SLIDE ${index + 1}\nThe founder's lesson number ${index + 1} is about letting go.`).join('\n\n')
    const output = await generate(ownCopyRun({ draft: tooMany, exact: true }))

    expect(writerMock).toHaveBeenCalled()
    expect((output.carousel_copy as ExactDeck & { style_contract: { warning: string } }).style_contract.warning)
      .toContain('The copy was asked for exactly as written, but it does not lay out slides that can be split word for word')
  })

  it('is never slop-filtered', async () => {
    const { filterFieldsAtSeam } = await import('@/lib/content/slop/seam')
    vi.mocked(filterFieldsAtSeam).mockClear()
    await generateContentForRun(RUN_ID, fakeClient(exactRun()))
    expect(filterFieldsAtSeam).not.toHaveBeenCalled()
  })
})

describe('ENG-980 — the brand\'s own claims: labelled for the team, never judged against the news', () => {
  const COFFEE = 'We make the best coffee in Dubai.'
  const brandClaims: BrandClaimReading = { claims: [{ text: COFFEE, kind: 'opinion', origin: 'operator' }], checked: [] }
  const coffeeSlides = [
    { headline: COFFEE, body: 'Roasted fresh every morning.', highlight_phrase: '' },
    { headline: 'Come and taste it', body: 'Open daily from seven.', highlight_phrase: '' },
  ]

  async function generateCoffee(draft: string) {
    writerMock.mockResolvedValue({ content: JSON.stringify({ slides: coffeeSlides, caption: COFFEE }), finishReason: 'stop', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } })
    await generateContentForRun(RUN_ID, fakeClient(ownCopyRun({ draft, brandClaims, slides: 2, intentCopy: false })))
    return insertedOutputs[0]
  }

  it('the coffee line is clean own copy, labelled Opinion on its slide and on the copy (display only)', async () => {
    const output = await generateCoffee(COFFEE)
    expect(output.content_class).toBe('own_copy')
    const copy = output.carousel_copy as { brand_claims: unknown; slides: Array<{ copy_policy: Record<string, unknown> }> }
    expect(copy.brand_claims).toEqual(brandClaims.claims)
    expect(copy.slides[0].copy_policy.brand_claims).toEqual([{ text: COFFEE, kind: 'opinion' }])
    expect(copy.slides[1].copy_policy).not.toHaveProperty('brand_claims')
  })

  it('KEY REGRESSION: the same claim beside a false news fact is still held for a person', async () => {
    const output = await generateCoffee(`${COFFEE} Last week the UAE banned all coffee imports from Brazil.`)
    expect(output.content_class).toBe('own_copy_unsupported')
    expect((output.carousel_copy as { own_copy_claims: { unsupported: string[] } }).own_copy_claims.unsupported).toEqual(['UAE', 'Brazil'])
  })
})
