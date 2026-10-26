import { beforeEach, describe, expect, it, vi } from 'vitest'

const renderHtmlMock = vi.fn()
const renderAiMock = vi.fn()
const createVariantMock = vi.fn()
const completeVariantMock = vi.fn()
const listVariantsMock = vi.fn()
const selectVariantMock = vi.fn()

vi.mock('@/lib/content/render-html-carousel', () => ({
  renderHtmlCarouselForRun: (...args: unknown[]) => renderHtmlMock(...args),
}))
vi.mock('@/lib/content/render-ai-reference-carousel', () => ({
  renderAiReferenceCarouselForRun: (...args: unknown[]) => renderAiMock(...args),
}))
vi.mock('@/lib/content/carousel-render-variants', async (original) => {
  const actual = await original<typeof import('@/lib/content/carousel-render-variants')>()
  return {
    ...actual,
    createCarouselRenderVariant: (...args: unknown[]) => createVariantMock(...args),
    completeCarouselRenderVariant: (...args: unknown[]) => completeVariantMock(...args),
    listCarouselRenderVariants: (...args: unknown[]) => listVariantsMock(...args),
    selectCarouselRenderVariant: (...args: unknown[]) => selectVariantMock(...args),
  }
})

import { renderCarouselVariantsForRun } from '@/lib/content/render-carousel-variants'
import type { CarouselRenderVariant } from '@/lib/content/carousel-render-variants'

const htmlVariant: CarouselRenderVariant = {
  id: 'html-1',
  contentOutputId: 'output-1',
  runId: 'run-1',
  clientWorkspaceId: 'workspace-1',
  method: 'html_css',
  status: 'pass',
  attemptNumber: 1,
  isSelected: true,
  imageUrls: ['https://example.com/html.png'],
  qaSnapshot: null,
  renderMetadata: {},
  model: null,
  promptVersion: null,
  createdAt: '2026-08-04T00:00:00Z',
  updatedAt: '2026-08-04T00:00:00Z',
}

const aiVariant: CarouselRenderVariant = {
  ...htmlVariant,
  id: 'ai-1',
  method: 'ai_reference',
  status: 'needs_review',
  isSelected: false,
  imageUrls: ['https://example.com/ai.png'],
  model: 'gpt-image-2',
}

function serviceClient() {
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.eq = () => query
  query.single = async () => ({
    data: { id: 'output-1', client_workspace_id: 'workspace-1' },
    error: null,
  })
  return { from: () => query } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  renderHtmlMock.mockResolvedValue({
    ok: true,
    rendered: 1,
    total: 1,
    imageUrls: htmlVariant.imageUrls,
    decisions: [],
    layoutMetrics: [{ position: 1, backgroundUrl: 'https://example.com/bg-1.png', fontsUsed: { headline: 'Bebas Neue', body: 'Montserrat' } }],
  })
  createVariantMock.mockResolvedValue({ ...htmlVariant, status: 'rendering' })
  completeVariantMock.mockResolvedValue(htmlVariant)
  renderAiMock.mockResolvedValue({
    ok: true,
    rendered: 1,
    total: 1,
    imageUrls: aiVariant.imageUrls,
    variant: {
      ...aiVariant,
      qaSnapshot: {
        status: 'needs_review',
        renderedCount: 1,
        expectedCount: 1,
        reasonCodes: ['ai_generated_whole_slide'],
        safeSummary: 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.',
      },
    },
  })
  listVariantsMock.mockResolvedValue([htmlVariant, aiVariant])
  selectVariantMock.mockResolvedValue(undefined)
})

describe('carousel render variants', () => {
  it('an omitted method defaults to the AI whole-slide renderer', async () => {
    const result = await renderCarouselVariantsForRun({
      runId: 'run-1',
      client: serviceClient(),
      expectedWorkspaceId: 'workspace-1',
    })

    expect(result.ok).toBe(true)
    expect(result.method).toBe('ai_reference')
    expect(result.qa).toMatchObject({
      status: 'needs_review',
      renderedCount: 1,
      expectedCount: 1,
      reasonCodes: ['ai_generated_whole_slide'],
      safeSummary: 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.',
    })
    expect(renderAiMock).toHaveBeenCalledTimes(1)
    expect(renderHtmlMock).not.toHaveBeenCalled()
    expect(selectVariantMock).toHaveBeenCalledWith(expect.objectContaining({ variantId: 'ai-1' }))
  })

  it('preserves the legacy HTML renderer before the hand-run variants migration exists', async () => {
    createVariantMock.mockRejectedValue(new Error(
      'render variant attempt query failed: relation content_render_variants does not exist',
    ))
    listVariantsMock.mockResolvedValue([])

    const result = await renderCarouselVariantsForRun({
      runId: 'run-1',
      client: serviceClient(),
      method: 'html_css',
      expectedWorkspaceId: 'workspace-1',
    })

    expect(result.ok).toBe(true)
    expect(result.imageUrls).toEqual(htmlVariant.imageUrls)
    expect(result.variants).toEqual([])
    expect(renderHtmlMock).toHaveBeenCalledTimes(1)
    expect(completeVariantMock).not.toHaveBeenCalled()
    expect(selectVariantMock).not.toHaveBeenCalled()
  })

  it('forwards the operator\'s model and guidance choices to the whole-slide renderer', async () => {
    // These three are the only way an operator's picks reach the renderer. Dropping one silently
    // renders a carousel with the default model and no explanation of why it looks wrong.
    const result = await renderCarouselVariantsForRun({
      runId: 'run-1',
      client: serviceClient(),
      method: 'ai_reference',
      expectedWorkspaceId: 'workspace-1',
      actorUserId: 'user-1',
      imageModel: 'nano-banana-pro',
      typographyMode: 'match_reference',
      referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    expect(renderAiMock).toHaveBeenCalledWith(expect.objectContaining({
      imageModel: 'nano-banana-pro',
      typographyMode: 'match_reference',
      referenceMode: 'raw',
    }))
    expect(renderHtmlMock).not.toHaveBeenCalled()
    expect(selectVariantMock).toHaveBeenCalledWith(expect.objectContaining({ variantId: 'ai-1' }))
  })

  it('paints a queued style-switch version into that same row', async () => {
    renderAiMock.mockResolvedValue({
      ok: true,
      rendered: 1,
      total: 1,
      imageUrls: aiVariant.imageUrls,
      variant: { ...aiVariant, id: 'switch-1' },
    })
    await renderCarouselVariantsForRun({
      runId: 'run-1',
      client: serviceClient(),
      method: 'ai_reference',
      expectedWorkspaceId: 'workspace-1',
      styleSwitch: { variantId: 'switch-1', styleChoice: { setId: 'set-1' } },
    })
    expect(renderAiMock).toHaveBeenCalledWith(expect.objectContaining({
      styleSwitch: { variantId: 'switch-1', styleChoice: { setId: 'set-1' } },
    }))
    expect(selectVariantMock).toHaveBeenCalledWith(expect.objectContaining({ variantId: 'switch-1' }))
  })

  it('refuses to paint a style switch on the layered path, which writes the piece pictures directly', async () => {
    await expect(renderCarouselVariantsForRun({
      runId: 'run-1',
      client: serviceClient(),
      method: 'html_css',
      expectedWorkspaceId: 'workspace-1',
      styleSwitch: { variantId: 'switch-1', styleChoice: { setId: 'set-1' } },
    })).rejects.toThrow(/ai_reference carousel only/)
    expect(renderHtmlMock).not.toHaveBeenCalled()
  })

  it('ENG-981 — the html variant records the photo-only lessons its render followed, for its exports', async () => {
    renderHtmlMock.mockResolvedValue({ ok: true, rendered: 1, total: 1, imageUrls: htmlVariant.imageUrls, decisions: [], layoutMetrics: [], noIllustrationsLessonIds: ['l-photo'] })
    await renderCarouselVariantsForRun({ runId: 'run-1', client: serviceClient(), method: 'html_css', expectedWorkspaceId: 'workspace-1' })
    expect(completeVariantMock.mock.calls[0][0].renderMetadata).toMatchObject({ renderer: 'html_css', no_illustrations_lessons: ['l-photo'] })

    completeVariantMock.mockClear()
    renderHtmlMock.mockResolvedValue({ ok: true, rendered: 1, total: 1, imageUrls: htmlVariant.imageUrls, decisions: [], layoutMetrics: [] })
    await renderCarouselVariantsForRun({ runId: 'run-1', client: serviceClient(), method: 'html_css', expectedWorkspaceId: 'workspace-1' })
    expect(completeVariantMock.mock.calls[0][0].renderMetadata).not.toHaveProperty('no_illustrations_lessons')
  })

  it('a renderer CRASH settles the html variant as failed instead of leaving it rendering forever', async () => {
    renderHtmlMock.mockRejectedValue(new Error('Could not find Chrome (ver. 146.0.7680.153).'))

    await expect(renderCarouselVariantsForRun({
      runId: 'run-1',
      client: serviceClient(),
      method: 'html_css',
      expectedWorkspaceId: 'workspace-1',
    })).rejects.toThrow('Could not find Chrome')

    expect(completeVariantMock).toHaveBeenCalledTimes(1)
    expect(completeVariantMock.mock.calls[0][0]).toMatchObject({ status: 'failed' })
    expect(completeVariantMock.mock.calls[0][0].renderMetadata.error).toContain('Could not find Chrome')
  })
})
