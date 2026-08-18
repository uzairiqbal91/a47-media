/**
 * U8 (#369) — verify free-form format intent end-to-end.
 *
 * `generate_full_pipeline` no longer matches a free string against a fixed menu of format specs (which
 * flattened every text request to the 40–220-word "Text Post"). It takes a `modality` (which machinery)
 * + a free-form `format_description`, and for text anchors the FK to the reusable "Custom Text" base spec
 * while carrying the real request as a `formatIntent` (description + words). These tests prove a
 * "long-form post" reaches that free-form text path with its length honored, rather than being flattened.
 */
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
    const def = AGENT_TOOL_DEFINITIONS.find((d) => d.function.name === 'generate_full_pipeline')
    expect(def).toBeTruthy()
    const variants = def!.function.parameters.oneOf as Array<{
      properties: Record<string, { type: string; enum?: string[]; const?: string }>
      required: string[]
    }>
    const text = variants.find((variant) => variant.properties.modality.const === 'text')!
    const media = variants.find((variant) => variant.properties.modality.enum?.includes('image'))!
    // The format is free-form text, NOT a fixed 5-enum.
    expect(text.properties.format_description.type).toBe('string')
    expect(text.properties.format_description.enum).toBeUndefined()
    // modality selects the machinery, not the exact format. 'video' is intentionally absent — the
    // full pipeline has no video render leg; real videos go through generate_video (U4).
    expect(text.properties.modality.const).toBe('text')
    expect(media.properties.modality.enum).toEqual(['carousel', 'audio', 'image'])
    expect(media.properties.modality.enum).not.toContain('video')
    expect(text.properties.text_kind.enum).toEqual(['article', 'non_article'])
    expect(text.required).toContain('format_description')
    expect(text.required).toContain('text_kind')
    expect(media.required).not.toContain('text_kind')
    // ENG-197's carousel controls sit on the shared v2 shape, so they appear on BOTH variants.
    // Asserted on `media` because that is the branch a carousel request actually validates against.
    expect(media.properties.carousel_fidelity_mode.enum).toEqual(['exact_reference', 'brand_adapted'])
    expect(media.properties.carousel_render_method.enum).toEqual(['html_css', 'ai_reference', 'compare'])
    expect(media.required).not.toContain('carousel_fidelity_mode')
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

  it('rejects modality "video" with a prescriptive redirect to generate_video, without preparing a run (U4)', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'video', format_description: 'a 30-second video' },
      WS,
      USER,
      makeClient(),
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/generate_video/)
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

  it('persists the requested carousel render method without changing the default path', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'Compare deterministic and AI-reference output',
        carousel_render_method: 'compare',
      },
      WS,
      USER,
      makeClient(),
    )

    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({
      modality: 'carousel',
      carouselRenderMethod: 'compare',
    })
  })

  it('routes an explicit Seedream Pro selection through AI-reference rendering', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'Use the selected references to generate the complete slide artwork',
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
      carouselImageModel: 'seedream-pro',
    })
  })

  it('keeps the legacy render default when the carousel model is auto', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'Create a carousel',
        carousel_image_model: 'auto',
      },
      WS,
      USER,
      makeClient(),
    )

    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent: Record<string, unknown> }
    expect(arg.formatIntent).toMatchObject({
      modality: 'carousel',
      carouselImageModel: 'auto',
    })
    expect(arg.formatIntent).not.toHaveProperty('carouselRenderMethod')
  })
})
