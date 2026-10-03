/**
 * U2 (plan 2026-07-22-004) — ad-hoc reference carriage through the orchestrator (R10, KTD2/KTD3).
 *
 * The failure mode this file pins: an in-memory tool param is DROPPED when the render context is
 * rebuilt from the run by `runId` — so the reference must leave `executeGenerateFullPipeline`
 * ON the prepareRun call (stamped onto runs.metadata by the orchestrator). And the guard runs
 * BEFORE enqueue: a sibling-workspace URL never creates a run.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const prepareRunMock = vi.fn(async (..._a: unknown[]) => ({ skipped: true, reason: 'test-shortcircuit' }))
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
  routeByFormat: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'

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
  b.single = async () => (table === 'client_workspaces' ? { data: { lens_id: 'lens-1', agent_config: {} }, error: null } : { data: null, error: null })
  b.maybeSingle = async () => (
    table === 'format_specs'
      ? { data: { id: 'carousel-spec-id' }, error: null }
      : table === 'lenses'
        ? { data: { id: 'lens-1', name: 'Canonical Master' }, error: null }
        : table === 'news'
          ? { data: { news_id: 'news-1' }, error: null }
          : { data: null, error: null }
  )
  return b as never
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: makeClient(), actorUserId: USER, workspaceId: WS } as never)
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

const attachment = `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png`

describe('U2 — tool schema', () => {
  it('generate_full_pipeline exposes an OPTIONAL reference_images array', () => {
    // ENG-343 flattened the discriminated union, so there is one shape to check instead of a
    // branch per modality — the same assertion, with nowhere left for it to be true on one arm only.
    const def = AGENT_TOOL_DEFINITIONS.find((d) => d.function.name === 'generate_full_pipeline')
    const parameters = def!.function.parameters as {
      oneOf?: unknown
      properties: Record<string, { type: string }>
      required: string[]
    }
    expect(parameters.oneOf).toBeUndefined()
    expect(parameters.properties.reference_images.type).toBe('array')
    expect(parameters.required).not.toContain('reference_images')
  })
})

describe('U2 — carriage: the reference leaves on the run, not in memory', () => {
  it('a call WITH a reference validates it and hands prepareRun the normalized {bucket}/{path}', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'a 5-slide deck',
        reference_images: [attachment],
      },
      WS,
      USER,
      makeClient(),
    )
    expect(res.error).toMatch(/^Content generation could not be prepared\. Reference: /)
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { adHocReferences?: string[] }
    expect(arg.adHocReferences).toEqual([attachment])
  })

  it('a SIGNED own-storage URL normalizes to {bucket}/{path} (the token dies at the guard)', async () => {
    const signedUrl = `${SUPABASE}/storage/v1/object/sign/${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-2.jpg?token=secret`
    await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'image', format_description: 'a graphic', reference_images: [signedUrl] },
      WS,
      USER,
      makeClient(),
    )
    const arg = prepareRunMock.mock.calls[0][0] as { adHocReferences?: string[] }
    expect(arg.adHocReferences).toEqual([`${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-2.jpg`])
  })

  it('a call WITHOUT a reference behaves exactly as today (no adHocReferences)', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'a 5-slide deck' },
      WS,
      USER,
      makeClient(),
    )
    const arg = prepareRunMock.mock.calls[0][0] as Record<string, unknown>
    expect(arg.adHocReferences).toBeUndefined()
  })

  it('a SIBLING-workspace reference is rejected BEFORE any run is enqueued', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'a 5-slide deck',
        reference_images: [`${TRANSIENT_ATTACHMENT_BUCKET}/${SIBLING}/stolen.png`],
      },
      WS,
      USER,
      makeClient(),
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/different workspace/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })

  it('a non-own-storage reference is rejected with guidance (attach or re-host first)', async () => {
    const res = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'a 5-slide deck',
        reference_images: ['https://i.pinimg.com/originals/ab/cd.jpg'],
      },
      WS,
      USER,
      makeClient(),
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/attach the image in the chat|read_image_url/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })
})

describe('ENG-757 B — slide_photos through the legacy executor', () => {
  it('rides the intent as {bucket}/{path} with the layered method; a sibling path never creates a run', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'a 3-slide deck with my photos', slide_photos: [attachment] },
      WS,
      USER,
      makeClient(),
    )
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent?: Record<string, unknown> }
    expect(arg.formatIntent?.operatorPhotos).toEqual([attachment])
    expect(arg.formatIntent?.carouselRenderMethod).toBe('ai_reference')

    prepareRunMock.mockClear()
    const res = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'a deck', slide_photos: [`${TRANSIENT_ATTACHMENT_BUCKET}/${SIBLING}/stolen.png`] },
      WS,
      USER,
      makeClient(),
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/Slide photo .* NOT generated/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })
})

describe('ENG-979 — logo_image through the legacy executor', () => {
  const logo = `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/logo.png`

  it('rides the intent as operatorLogo and is stripped from slide_photos and reference_images', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'news-1',
        modality: 'carousel',
        format_description: 'a 4-slide deck with our logo',
        logo_image: logo,
        slide_photos: [logo],
        reference_images: [logo, attachment],
      },
      WS,
      USER,
      makeClient(),
    )
    expect(prepareRunMock).toHaveBeenCalledTimes(1)
    const arg = prepareRunMock.mock.calls[0][0] as { formatIntent?: Record<string, unknown>; adHocReferences?: string[] }
    expect(arg.formatIntent?.operatorLogo).toBe(logo)
    expect(arg.formatIntent?.operatorPhotos).toBeUndefined()
    expect(arg.adHocReferences).toEqual([attachment])
    // "with our logo" is not the every-slide ask.
    expect(arg.formatIntent?.logoEverySlide).toBeUndefined()
  })

  it('ENG-979 follow-up — logo_every_slide rides the intent as logoEverySlide (carousel only)', async () => {
    await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'a 4-slide deck', logo_every_slide: true },
      WS,
      USER,
      makeClient(),
    )
    const arg = prepareRunMock.mock.calls.at(-1)?.[0] as { formatIntent?: Record<string, unknown> }
    expect(arg.formatIntent?.logoEverySlide).toBe(true)
  })

  it('refuses a logo on a non-carousel piece and a sibling workspace path, before any run', async () => {
    const graphic = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'image', format_description: 'one picture', logo_image: logo },
      WS,
      USER,
      makeClient(),
    )
    expect(graphic.success).toBe(false)
    expect(graphic.error).toMatch(/logo_image works on carousels only[\s\S]*NOT generated/)
    const sibling = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'a deck', logo_image: `${TRANSIENT_ATTACHMENT_BUCKET}/${SIBLING}/logo.png` },
      WS,
      USER,
      makeClient(),
    )
    expect(sibling.success).toBe(false)
    expect(sibling.error).toMatch(/Logo .* NOT generated[\s\S]*without logo_image/)
    const font = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'carousel', format_description: 'a deck', logo_image: `brand-kit-assets/${WS}/kit/heading.woff2` },
      WS,
      USER,
      makeClient(),
    )
    expect(font.success).toBe(false)
    expect(font.error).toMatch(/is not an image[\s\S]*NOT generated/)
    expect(prepareRunMock).not.toHaveBeenCalled()
  })
})
