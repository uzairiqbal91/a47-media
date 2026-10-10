/**
 * U8 (#369) — verify free-form format intent end-to-end.
 *
 * `generate_full_pipeline` no longer matches a free string against a fixed menu of format specs (which
 * flattened every text request to the 40–220-word "Text Post"). It takes a `modality` (which machinery)
 * + a free-form `format_description`, and for text anchors the FK to the reusable "Custom Text" base spec
 * while carrying the real request as a `formatIntent` (description + words). These tests prove a
 * "long-form post" reaches that free-form text path with its length honored, rather than being flattened.
 */
import Ajv from 'ajv'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const prepareRunMock = vi.fn(async (..._a: unknown[]) => ({ skipped: true, reason: 'test-shortcircuit' }))
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
  routeByFormat: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent/tool-policy')>()),
  assertToolEnabled: vi.fn(async () => {}),
}))

import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = 'ws-1'
const USER = 'user-1'

/** serviceClient: format_specs (Custom Text) → an id; client_workspaces → a lens. */
function makeClient() {
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.order = () => b
  b.limit = () => b
  // ENG-334: the executor now probes `news` for the supplied article id (editorial / own
  // publisher) before preparing a run, so this stub has to answer that lookup.
  b.or = () => b
  b.single = async () => (table === 'client_workspaces' ? { data: { lens_id: 'stale-pointer', agent_config: {} }, error: null } : { data: null, error: null })
  b.maybeSingle = async () => (
    table === 'format_specs'
      ? { data: { id: 'custom-text-id' }, error: null }
      : table === 'lenses'
        ? { data: { id: 'canonical-master' }, error: null }
        : table === 'news'
          ? { data: { news_id: 'news-1' }, error: null }
          : { data: null, error: null }
  )
  return b as never
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: makeClient(), actorUserId: USER, workspaceId: WS } as never)
})

describe('#369 tool schema', () => {
  it('generate_full_pipeline exposes a FREE-FORM format_description (no enum) + a modality machinery enum', () => {
    // ENG-343 — this used to read `parameters.oneOf` and pick a branch. The discriminated union is
    // gone: it serialized with no top-level `type` or `required` for the model to read, and its
    // rejections named nothing. Every claim below is the same claim, made against the one flat
    // object; the text→text_kind rule it used to get from the branch shape now rides an if/then
    // (asserted at the wire in `tool-schema-wire-contract.test.ts`).
    const def = AGENT_TOOL_DEFINITIONS.find((d) => d.function.name === 'generate_full_pipeline')
    expect(def).toBeTruthy()
    const parameters = def!.function.parameters as {
      oneOf?: unknown
      properties: Record<string, { type?: string; enum?: string[] }>
      required: string[]
      if?: unknown
      then?: unknown
    }
    expect(parameters.oneOf).toBeUndefined()
    const properties = parameters.properties
    // The format is free-form text, NOT a fixed 5-enum.
    expect(properties.format_description.type).toBe('string')
    expect(properties.format_description.enum).toBeUndefined()
    // modality selects the machinery, not the exact format. 'video' is intentionally absent — the
    // full pipeline has no video render leg; real videos go through generate_video (U4).
    expect(properties.modality.enum).toEqual(['text', 'carousel', 'audio', 'image'])
    expect(properties.modality.enum).not.toContain('video')
    expect(properties.text_kind.enum).toEqual(['article', 'non_article'])
    expect(parameters.required).toContain('format_description')
    // text_kind is required CONDITIONALLY now, so it is absent from the unconditional list and
    // present in the `then` — a carousel call must not be told to supply it.
    expect(parameters.required).not.toContain('text_kind')
    expect(parameters.if).toEqual({ properties: { modality: { const: 'text' } }, required: ['modality'] })
    expect(parameters.then).toEqual({ required: ['text_kind'] })
    // ENG-197's carousel controls sit on the shared v2 shape.
    expect(properties.carousel_fidelity_mode.enum).toEqual(['exact_reference', 'brand_adapted'])
    expect(properties.target_slides).toBeDefined()
    expect(properties.carousel_slide_count).toBeDefined()
    expect(properties.carousel_render_method).toBeUndefined()
    expect(properties.carousel_image_model).toBeUndefined()
    expect(parameters.required).not.toContain('carousel_fidelity_mode')
    // ENG-343 — the craft-direction box the model kept inventing.
    expect(properties.instructions.type).toBe('string')
    expect(parameters.required).not.toContain('instructions')
    // ENG-890 — the operator's own draft has its own box, and it is optional.
    expect(properties.operator_copy.type).toBe('string')
    expect(parameters.required).not.toContain('operator_copy')
  })

  it('ENG-995 — an operator who asks for an end slide gets end_card, not a slide added afterwards', () => {
    // Staging run 3b001bd6 (T10, 3 Oct): "add an end slide at the end" made a 2-slide deck, then the
    // agent tried change_carousel_slides for the end card and was refused — the field said "single card" only.
    const def = AGENT_TOOL_DEFINITIONS.find((d) => d.function.name === 'generate_full_pipeline')
    const description = (def!.function.parameters as { properties: Record<string, { description?: string }> }).properties.end_card.description ?? ''
    expect(description).toContain('"single card"')
    expect(description).toMatch(/end slide, end card or follow slide/)
  })

  it('ENG-890 — the inline producer carries operator_copy verbatim on a carousel, like the durable one', async () => {
    const draft = 'Slide 1 — HOOK\n“AI isn’t replacing marketers.\nIt’s replacing marketers who refuse to adapt.”'
    await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'A 7-slide carousel with my exact copy', operator_copy: draft },
      WS, USER, makeClient(),
    )
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({ modality: 'carousel', operatorCopy: draft })
  })

  it('requires text_kind only for newly issued text commands', () => {
    const schema = getAgentToolRegistration('generate_full_pipeline')!.inputSchema
    const base = {
      article_id: 'news-1',
      format_description: 'a concise briefing',
    }

    expect(schema.safeParse({ ...base, modality: 'text' }).success).toBe(false)
    expect(schema.safeParse({ ...base, modality: 'text', text_kind: 'article' }).success).toBe(true)
    expect(schema.safeParse({ ...base, modality: 'image' }).success).toBe(true)
  })

  it('canonicalizes the deprecated carousel count alias to target_slides', () => {
    const schema = getAgentToolRegistration('generate_full_pipeline')!.inputSchema
    const result = schema.safeParse({
      article_id: 'news-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
      carousel_slide_count: '3',
    })

    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data).toMatchObject({ target_slides: '3' })
    expect(result.data).not.toHaveProperty('carousel_slide_count')
  })

  it('ENG-992: article_length is a closed enum at the serialized AJV boundary, its bands stated', () => {
    const definition = AGENT_TOOL_DEFINITIONS.find(
      (candidate) => candidate.function.name === 'generate_full_pipeline',
    )!
    const validate = new Ajv().compile(definition.function.parameters)
    const call = (article_length: string) => ({
      modality: 'text',
      text_kind: 'article',
      format_description: 'An article',
      article_length,
    })
    expect(validate(call('short'))).toBe(true)
    expect(validate(call('in_depth'))).toBe(true)
    expect(validate(call('long'))).toBe(false)
    const described = JSON.stringify(definition.function)
    for (const n of ['400-600', '1200-1800']) expect(described).toContain(n)
  })

  it('accepts the resurfaced legacy count at WorkflowAgent\'s serialized AJV boundary', () => {
    const definition = AGENT_TOOL_DEFINITIONS.find(
      (candidate) => candidate.function.name === 'generate_full_pipeline',
    )!
    const validate = new Ajv().compile(definition.function.parameters)

    expect(validate({
      article_id: '600087e5-1cda-4ff7-b3d7-9c5b693bfe36',
      modality: 'carousel',
      format_description: '3-slide carousel covering the key details of the Malaysia lottery dispute attack',
      carousel_slide_count: '3',
    })).toBe(true)
  })
})

describe('#369 resolution — long-form text is honored, not flattened', () => {
  it('a "long-form post" reaches the Custom Text base spec + a formatIntent carrying description + words', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'text',
        format_description: 'a long-form explainer post, in-depth',
        text_kind: 'article',
        target_words: 900,
      },
      WS,
      USER,
      makeClient(),
    )
    // We short-circuit at prepareRun, so success is false with the sentinel reason.
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)

    // The resolved run carries the free-form intent, NOT a flattened short Text Post.
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { lensId: string; formatSpecId: string; formatIntent: Record<string, unknown> }
    expect(arg.lensId).toBe('canonical-master')
    expect(arg.formatSpecId).toBe('custom-text-id') // the reusable free-form anchor
    expect(arg.formatIntent).toMatchObject({
      modality: 'text',
      description: 'a long-form explainer post, in-depth',
      textKind: 'article',
      words: 900, // length honored (not clamped to the 40–220-word Text Post)
    })
  })

  it('ENG-992: an article\'s short / in-depth choice reaches the run intent (the direct producer)', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'text',
        format_description: 'a short article on the rate decision',
        text_kind: 'article',
        article_length: 'short',
      },
      WS,
      USER,
      makeClient(),
    )
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({ textKind: 'article', articleLength: 'short' })
    expect(arg.formatIntent).not.toHaveProperty('words')
  })

  it('ENG-1116: "no photos" on an article reaches skipPictures on the intent', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'text',
        format_description: 'Write an article, start now, no photos.',
        text_kind: 'article',
      },
      WS,
      USER,
      makeClient(),
    )
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({ textKind: 'article', skipPictures: true })
  })

  it('carries explicit non-article intent without deriving it from script keywords', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'text',
        format_description: 'an article-style introduction followed by a video script',
        text_kind: 'non_article',
      },
      WS,
      USER,
      makeClient(),
    )

    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({
      modality: 'text',
      textKind: 'non_article',
    })
  })

  it('rejects a new text command that omits text_kind before preparing a run', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'text',
        format_description: 'a reported article about the outage',
      },
      WS,
      USER,
      makeClient(),
    )

    expect(res).toMatchObject({ success: false })
    expect(res.error).toMatch(/text_kind/i)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('rejects an unknown modality (machinery selector is validated)', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'hologram', format_description: 'x' },
      WS,
      USER,
      makeClient(),
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/Invalid modality/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('rejects modality "video" with a redirect to a reel or slideshow (never generate_video, ENG-1217), without preparing a run (U4)', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'video', format_description: 'a 30-second video' },
      WS,
      USER,
      makeClient(),
    )
    expect(res.success).toBe(false)
    expect(res.error).not.toMatch(/generate_video/)
    expect(res.error).toMatch(/cannot make an AI-generated video/)
    expect(res.error).toMatch(/make_reel/)
    expect(res.error).toMatch(/make_slideshow/)
    expect(res.error).not.toMatch(/Invalid modality/) // it's a redirect, not a generic validation error
    // No run is created and no format routing happens — the redirect precedes prepareRun/routeByFormat.
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('still accepts a non-video modality (carousel) — reaches the run-prep path', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'a 7-slide explainer deck', target_slides: 7 },
      WS,
      USER,
      makeClient(),
    )
    // Short-circuits at the mocked prepareRun (sentinel), proving it passed validation + spec resolution.
    expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({ modality: 'carousel', slides: 7 })
  })

  it('QA-022 regression: a count stated only in the description still becomes the slide intent', async () => {
    // Replays the 2026-08-13 QA failure: the agent wrote "5-slide" into format_description but
    // omitted target_slides, and the preset default of 7 silently replaced the operator's count.
    const res = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description:
          '5-slide Instagram carousel explaining why gold prices rise when the US dollar falls',
      },
      WS,
      USER,
      makeClient(),
    )
    expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({ modality: 'carousel', slides: 5 })
  })

  describe('ENG-609 — the brand end card', () => {
    it('end_card: true reaches the pipeline as intent.endCard on a carousel', async () => {
      const res = await executeAgentTool(
        'generate_full_pipeline',
        {
          article_id: 'news-1',
          modality: 'carousel',
          format_description: 'a 2-slide card on the gold price',
          target_slides: 2,
          end_card: true,
        },
        WS,
        USER,
        makeClient(),
      )
      expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
      const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      expect(arg.formatIntent).toMatchObject({ modality: 'carousel', slides: 2, endCard: true })
    })

    it('the words "single card" set the end card and the count when the model forgets both', async () => {
      // The QA-022 shape, before it repeats: the routine's directive says "single card" and the
      // model writes it into format_description but omits end_card and target_slides.
      const res = await executeAgentTool(
        'generate_full_pipeline',
        {
          article_id: 'news-1',
          modality: 'carousel',
          format_description: 'A single card for the daily_brief bucket on UAE weather',
        },
        WS,
        USER,
        makeClient(),
      )
      expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
      const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      expect(arg.formatIntent).toMatchObject({ modality: 'carousel', slides: 2, endCard: true })
    })

    it('a "single-page carousel" is one slide with NO end card', async () => {
      const res = await executeAgentTool(
        'generate_full_pipeline',
        {
          article_id: 'news-1',
          modality: 'carousel',
          format_description: 'a single-page carousel on the gold price',
          target_slides: 1,
        },
        WS,
        USER,
        makeClient(),
      )
      expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
      const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      expect(arg.formatIntent).toMatchObject({ modality: 'carousel', slides: 1 })
      expect(arg.formatIntent).not.toHaveProperty('endCard')
    })

    it('an explicit target_slides 1 outranks the words "single card" — the operator asked for one image', async () => {
      // Prod 2026-09-11 06:08 (Myco Sports): "make one image post" became a two-slide "Single card
      // social post". When the model does send the one-slide count, the phrase must not win.
      const res = await executeAgentTool(
        'generate_full_pipeline',
        {
          article_id: 'news-1',
          modality: 'carousel',
          format_description: 'Single card social post about Harry Kane',
          target_slides: 1,
        },
        WS,
        USER,
        makeClient(),
      )
      expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
      const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      expect(arg.formatIntent).toMatchObject({ modality: 'carousel', slides: 1 })
      expect(arg.formatIntent).not.toHaveProperty('endCard')
    })

    it('ENG-708 — modality "image" is one Graphic: one slide, no end card, the default 4:5 shape', async () => {
      const res = await executeAgentTool(
        'generate_full_pipeline',
        {
          article_id: 'news-1',
          modality: 'image',
          format_description: 'a flow diagram showing how interest rates work',
          // A model that still sends a count is overruled: a picture is one slide.
          target_slides: 4,
        },
        WS,
        USER,
        makeClient(),
      )
      expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
      const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      expect(arg.formatIntent).toMatchObject({ modality: 'image', slides: 1, aspectRatio: '4:5', carouselRenderMethod: 'ai_reference' })
      expect(arg.formatIntent).not.toHaveProperty('endCard')
    })

    it('ENG-708 — a requested shape rides the intent; an unknown one falls back to 4:5', async () => {
      await executeAgentTool(
        'generate_full_pipeline',
        { article_id: 'news-1', modality: 'image', format_description: 'a square cover image', aspect_ratio: '1:1' },
        WS,
        USER,
        makeClient(),
      )
      const square = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      expect(square.formatIntent).toMatchObject({ modality: 'image', aspectRatio: '1:1' })

      prepareRunMock.mockClear()
      await executeAgentTool(
        'generate_full_pipeline',
        { article_id: 'news-1', modality: 'carousel', format_description: 'a 3-slide carousel', target_slides: 3, aspect_ratio: '1:1' },
        WS,
        USER,
        makeClient(),
      )
      const carousel = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      // The shape is a Graphic field; a carousel never carries it.
      expect(carousel.formatIntent).not.toHaveProperty('aspectRatio')
    })

    it('ENG-708 — a missing Graphic preset is refused out loud, never anchored to another spec', async () => {
      // A client whose format_specs table answers nothing: the alphabetical "first active graphic
      // spec" fallback would have picked Carousel 10 and produced a ten-slide contract.
      const noSpecs = makeClient() as unknown as Record<string, unknown>
      let table = ''
      const original = noSpecs.from as (t: string) => unknown
      noSpecs.from = (t: string) => { table = t; return original(t) }
      noSpecs.maybeSingle = async () => (
        table === 'format_specs'
          ? { data: null, error: null }
          : table === 'lenses'
            ? { data: { id: 'canonical-master' }, error: null }
            : table === 'news'
              ? { data: { news_id: 'news-1' }, error: null }
              : { data: null, error: null }
      )
      const res = await executeAgentTool(
        'generate_full_pipeline',
        { article_id: 'news-1', modality: 'image', format_description: 'an infographic' },
        WS,
        USER,
        noSpecs as never,
      )
      expect(res.success).toBe(false)
      expect(res.error).toMatch(/Graphic format preset is not available/)
      expect(prepareRunMock).not.toHaveBeenCalled()
    })

    it('refuses end_card on a one-slide deck before preparing a run', async () => {
      const res = await executeAgentTool(
        'generate_full_pipeline',
        {
          article_id: 'news-1',
          modality: 'carousel',
          format_description: 'one image on the gold price',
          target_slides: 1,
          end_card: true,
        },
        WS,
        USER,
        makeClient(),
      )
      expect(res.success).toBe(false)
      expect(res.error).toMatch(/end_card needs at least 2 slides/)
      expect(prepareRunMock).not.toHaveBeenCalled()
    })

    it('end_card is inert on a non-carousel modality', async () => {
      const res = await executeAgentTool(
        'generate_full_pipeline',
        {
          article_id: 'news-1',
          modality: 'text',
          text_kind: 'non_article',
          format_description: 'a single card caption',
          end_card: true,
        },
        WS,
        USER,
        makeClient(),
      )
      expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
      const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
      expect(arg.formatIntent).not.toHaveProperty('endCard')
      expect(arg.formatIntent).not.toHaveProperty('slides')
    })
  })

  it('requires explicit acknowledgement before accepting a brand-adapted count', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'a 5-slide explainer deck',
        target_slides: 5,
        carousel_fidelity_mode: 'brand_adapted',
      },
      WS,
      USER,
      makeClient(),
    )

    expect(res.success).toBe(false)
    expect(res.error).toMatch(/explicit operator acknowledgement/i)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('persists an acknowledged brand-adapted count for the pipeline contract', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'a 5-slide explainer deck',
        target_slides: 5,
        carousel_fidelity_mode: 'brand_adapted',
        acknowledge_style_count_mismatch: true,
      },
      WS,
      USER,
      makeClient(),
    )

    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({
      modality: 'carousel',
      slides: 5,
      carouselFidelityMode: 'brand_adapted',
      carouselStyleMismatchAcknowledged: true,
    })
  })

  it('pins chat carousels to the AI whole-slide default despite stale caller fields', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'Use my selected style for this carousel',
        carousel_render_method: 'compare',
        carousel_image_model: 'seedream-pro',
      },
      WS,
      USER,
      makeClient(),
    )

    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({
      modality: 'carousel',
      carouselRenderMethod: 'ai_reference',
    })
    expect(arg.formatIntent).not.toHaveProperty('carouselImageModel')
  })

  it('uses AI whole-slide rendering for a selected style', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'Create a carousel using the selected reference as its visual style',
      },
      WS,
      USER,
      makeClient(),
    )

    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({
      modality: 'carousel',
      carouselRenderMethod: 'ai_reference',
    })
  })

  it('ENG-856 — the inline producer carries "no illustrations" the same way, and refuses it beside illustrations_only', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'A carousel on the merger', photo_policy: 'real_photos', no_illustrations: true },
      WS, USER, makeClient(),
    )
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({ carouselRenderMethod: 'ai_reference', photoPolicy: 'real_photos', noIllustrations: true })

    const refused = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'Illustrations only', photo_policy: 'illustrations_only', no_illustrations: true },
      WS, USER, makeClient(),
    )
    expect(refused).toMatchObject({ success: false })
    expect(String((refused as { error?: unknown }).error)).toMatch(/contradict each other/)
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
  })

  it('records the AI whole-slide renderer explicitly for an ordinary carousel request', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'Create a carousel',
      },
      WS,
      USER,
      makeClient(),
    )

    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({
      modality: 'carousel',
      carouselRenderMethod: 'ai_reference',
    })
    expect(arg.formatIntent).not.toHaveProperty('carouselImageModel')
  })
})
