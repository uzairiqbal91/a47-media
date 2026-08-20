import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ContentDetailPanel } from './ContentDetailPanel'
import type { CarouselRenderVariant } from '@/lib/content/carousel-render-variants'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

/**
 * U1 (ENG-32): the detail panel's text branch renders the article body as rich text via
 * RichText — no literal markdown syntax — for every `content` shape a text row can take.
 */

function detailResponse(content: unknown) {
  return {
    id: 'co-1',
    title: 'Test article',
    summary: '',
    formatName: 'Text Post',
    formatCategory: 'text',
    reviewStatus: 'draft',
    rejectionReason: null,
    content,
    carouselCopy: null,
    carouselQa: null,
    generatedImageUrls: [],
    renderVariants: [] as CarouselRenderVariant[],
    infographicImage: null,
    audioFile: null,
    videoUrl: null,
    videoStatus: null,
  }
}

function carouselDetailResponse() {
  const font = {
    requestedFamily: 'Montserrat',
    resolvedFamily: 'Montserrat',
    file: '_catalog/montserrat/Montserrat-Medium.ttf',
    source: 'system_catalog',
    selectionSource: 'detector',
    loaded: true,
  }
  return {
    ...detailResponse({}),
    formatName: 'Carousel 2',
    formatCategory: 'carousel',
    carouselCopy: {
      slides: [
        { content: { headline: 'Cover', image_url: 'https://example.com/slide-1.png' } },
        {
          source_content: { headline: 'Original heading', body: 'Original incomplete body of' },
          content: { headline: '', body: 'Explainer.', image_url: 'https://example.com/slide-2.png' },
          copy_policy: {
            headline: { presence: 'forbidden', min_words: 0, max_words: 0 },
            body: { presence: 'required', min_words: 8, max_words: 28 },
          },
        },
      ],
      caption: 'Caption',
    },
    generatedImageUrls: [
      'https://example.com/slide-1.png',
      'https://example.com/slide-2.png',
    ],
    carouselQa: {
      version: 1,
      generatedAt: '2026-08-03T00:00:00.000Z',
      runId: 'run-1',
      contentOutputId: 'co-1',
      status: 'needs_review',
      renderedCount: 2,
      expectedCount: 2,
      reasonCodes: ['copy_rewrite_failed', 'ai_fallback_used', 'no_semantic_image_match'],
      safeSummary: 'Rendered 2/2 slides; review required.',
      paletteStatus: 'pass',
      slides: [
        {
          position: 1,
          status: 'pass',
          reasonCodes: [],
          rendered: true,
          style: { archetypeRole: 'cover' },
          asset: {
            type: 'real_photo',
            sourceUrl: 'https://example.com/photo.jpg',
            matchScore: 0.59,
            assigned: true,
            rendered: true,
          },
          fonts: { heading: font, body: font, bodyBold: font, accent: font },
          copyFit: {
            status: 'pass',
            reasons: [],
            rewriteAttempts: 1,
            fitScale: 1,
            headlineLines: 2,
            bodyLines: 2,
            headlineOverflow: false,
            bodyOverflow: false,
          },
        },
        {
          position: 2,
          status: 'needs_review',
          reasonCodes: ['copy_rewrite_failed', 'ai_fallback_used', 'no_semantic_image_match'],
          rendered: true,
          style: { archetypeRole: 'photo_explainer' },
          asset: {
            type: 'ai_fallback',
            assigned: true,
            rendered: true,
          },
          fonts: { heading: font, body: font, bodyBold: font, accent: font },
          copyFit: {
            status: 'rewrite_failed',
            reasons: ['headline_forbidden'],
            rewriteAttempts: 2,
            fitScale: 1,
            headlineLines: 0,
            bodyLines: 3,
            headlineOverflow: false,
            bodyOverflow: false,
          },
        },
      ],
    },
  }
}

function mockDetailFetch(content: unknown) {
  global.fetch = vi.fn(async () => new Response(JSON.stringify(detailResponse(content)), { status: 200 })) as unknown as typeof fetch
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.restoreAllMocks())

describe('ContentDetailPanel text branch (U1)', () => {
  it('renders headings, bullets, and bold as elements — never literal ##, **, or - markers', async () => {
    mockDetailFetch({
      content: { title: 'T', body: '## Big heading\n\n- first bullet\n- second bullet\n\nSome **bold** words.' },
    })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Big heading' })).toBeInTheDocument())
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    const bold = container.querySelector('strong')
    expect(bold?.textContent).toBe('bold')

    // No literal markdown syntax leaks into the rendered text.
    const text = container.textContent ?? ''
    expect(text).not.toContain('##')
    expect(text).not.toContain('**')
    expect(text).not.toMatch(/(^|\n)\s*- first bullet/)
  })

  it('renders a GFM table as a <table>', async () => {
    mockDetailFetch('| A | B |\n| - | - |\n| 1 | 2 |')
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(container.querySelector('table')).toBeInTheDocument())
    expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '1' })).toBeInTheDocument()
  })

  it('resolves and renders a bare-string body', async () => {
    mockDetailFetch('Plain **markdown** string body')
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(container.querySelector('strong')?.textContent).toBe('markdown'))
  })

  it('resolves and renders a { content: { body } } wrapper shape', async () => {
    mockDetailFetch({ content: { body: '## Nested heading\n\nNested body copy.' } })
    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Nested heading' })).toBeInTheDocument())
    expect(screen.getByText('Nested body copy.')).toBeInTheDocument()
  })

  it('resolves a `full_text` body (appendFootnoteToTextContent target)', async () => {
    mockDetailFetch({ content: { full_text: '## Full text heading' } })
    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Full text heading' })).toBeInTheDocument())
  })

  it('Edit toggles into the WYSIWYG editor (formatted, no markdown syntax) and Cancel exits', async () => {
    mockDetailFetch({ content: { body: '## Editable heading\n\nBody copy.' } })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Editable heading' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /^edit$/i }))

    // The editor mounts with formatted content and Save/Cancel controls — the h2 from the
    // rendered view is now inside the ProseMirror surface.
    await waitFor(() => expect(container.querySelector('.ProseMirror h2')?.textContent).toBe('Editable heading'))
    expect(screen.getByRole('button', { name: /save/i })).toBeInTheDocument()

    // No edits → Cancel exits without a confirm, back to the rendered view.
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Editable heading' })).toBeInTheDocument())
    expect(container.querySelector('.ProseMirror')).not.toBeInTheDocument()
  })
})

describe('ContentDetailPanel carousel review', () => {
  it('explains review reasons in plain language and retries the flagged slide', async () => {
    const detail = carouselDetailResponse()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        imageUrls: detail.generatedImageUrls,
        qaSnapshot: detail.carouselQa,
      }), { status: 200 }))
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByText('Copy needs attention')).toBeInTheDocument())
    expect(screen.getByText('AI image used')).toBeInTheDocument()
    expect(screen.getByText('No closely related photo found')).toBeInTheDocument()
    expect(screen.getByText(/return to the feed and approve/i)).toBeInTheDocument()
    expect(screen.getAllByText('Original model copy')).toHaveLength(2)
    expect(screen.getByText('Original incomplete body of')).toBeInTheDocument()
    expect(screen.getByText(/body required · 8–28 words/i)).toBeInTheDocument()
    expect(screen.getAllByText(/system catalogue · automatic match · Montserrat-Medium\.ttf/i)).toHaveLength(4)

    fireEvent.click(screen.getByRole('button', { name: 'Retry slide' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock).toHaveBeenLastCalledWith('/api/content-feed/co-1/regenerate-slide', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ slideIndex: 1 }),
    }))
  })

  it('defaults new renders to AI whole-slide while listing both existing variants', async () => {
    const detail = carouselDetailResponse()
    const htmlVariant: CarouselRenderVariant = {
      id: 'variant-html', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'html_css', status: 'failed', attemptNumber: 1, isSelected: false,
      imageUrls: [], qaSnapshot: null, renderMetadata: {},
      model: null, promptVersion: null, createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }
    const aiVariant: CarouselRenderVariant = {
      ...htmlVariant,
      id: 'variant-ai', method: 'ai_reference', status: 'needs_review',
      imageUrls: ['https://example.com/ai-1.png'], model: 'seedream-pro',
    }
    detail.renderVariants = [htmlVariant, aiVariant]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('Layered — editable text')).toBeInTheDocument())
    expect(screen.getByText('AI + selected references')).toBeInTheDocument()
    expect(screen.getByLabelText('Carousel render method')).toHaveValue('ai_reference')
    expect(screen.getByLabelText('Carousel reference guidance')).toHaveValue('raw')
    expect(screen.getByLabelText('Carousel image model')).toHaveValue('gpt-image-2')
  })

  it('renders both methods on request and lets the operator select the AI-reference output', async () => {
    const detail = carouselDetailResponse()
    const htmlVariant: CarouselRenderVariant = {
      id: 'variant-html', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'html_css', status: 'pass', attemptNumber: 1, isSelected: true,
      imageUrls: detail.generatedImageUrls, qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: null, promptVersion: null, createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }
    const aiVariant: CarouselRenderVariant = {
      ...htmlVariant,
      id: 'variant-ai', method: 'ai_reference', status: 'needs_review', isSelected: false,
      imageUrls: ['https://example.com/ai-1.png', 'https://example.com/ai-2.png'],
      model: 'gpt-image-2', promptVersion: 'carousel-ai-reference-v1',
    }
    detail.renderVariants = [htmlVariant, aiVariant]
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      if (url.endsWith('/render-carousel')) return new Response(JSON.stringify({
        success: true, method: 'compare', imageUrls: detail.generatedImageUrls, variants: [htmlVariant, aiVariant],
      }), { status: 200 })
      if (url.endsWith('/select') && options?.method === 'POST') {
        return new Response(JSON.stringify({ success: true, selectedVariantId: 'variant-ai' }), { status: 200 })
      }
      return new Response(null, { status: 404 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('AI + selected references')).toBeInTheDocument())

    fireEvent.change(screen.getByLabelText('Carousel render method'), { target: { value: 'compare' } })
    fireEvent.change(screen.getByLabelText('Carousel image model'), { target: { value: 'gpt-image-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Render both' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/content-feed/co-1/render-carousel', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        method: 'compare',
        imageModel: 'gpt-image-2',
        typographyMode: 'adapt_brand_to_reference',
        referenceMode: 'raw',
      }),
    })))

    fireEvent.click(screen.getByRole('button', { name: 'Use this output' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/content-feed/co-1/render-variants/variant-ai/select',
      { method: 'POST' },
    ))
    await waitFor(() => expect(screen.getByText('Selected output · AI + references')).toBeInTheDocument())
  })

  it('starts a Canva-ready PPTX download from the signed storage URL', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png'], qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'seedream-pro', promptVersion: 'v3', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ classification: 'layered' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        downloadUrl: 'https://storage.example/signed-deck',
        filename: 'loke-canva-editable.pptx',
        sizeBytes: 12_000_000,
        expiresAt: '2026-08-20T12:10:00.000Z',
        classification: 'layered',
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
    global.fetch = fetchMock as unknown as typeof fetch
    const objectUrl = vi.spyOn(URL, 'createObjectURL')
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)
    const download = await screen.findByRole('button', { name: 'Download Canva-ready PPTX' })
    await waitFor(() => expect(download).toBeEnabled())
    fireEvent.click(download)

    await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/content-feed/co-1/render-variants/variant-ai/export-canva',
      { method: 'POST', headers: { Accept: 'application/json' } },
    ))
    await waitFor(() => expect(click).toHaveBeenCalled())
    const clickedAnchor = click.mock.instances.at(-1) as HTMLAnchorElement | undefined
    expect(clickedAnchor?.href).toBe('https://storage.example/signed-deck')
    expect(objectUrl).not.toHaveBeenCalled()
  })

  it('keeps downloading a binary PPTX from an older route during rollout', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png'], qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ classification: 'layered' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('pptx', {
        status: 200,
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'content-disposition': 'attachment; filename="legacy-canva-editable.pptx"',
        },
      }))
    global.fetch = fetchMock as unknown as typeof fetch
    const objectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:legacy-pptx')
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)
    const download = await screen.findByRole('button', { name: 'Download Canva-ready PPTX' })
    await waitFor(() => expect(download).toBeEnabled())
    fireEvent.click(download)

    await waitFor(() => expect(click).toHaveBeenCalled())
    expect(objectUrl).toHaveBeenCalled()
  })

  it('retries a transient Canva preflight miss before disabling PPTX export', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png'], qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        classification: 'unavailable',
        reasonCodes: ['asset_unresolvable'],
        retryableAssetFailure: true,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ classification: 'layered' }), { status: 200 }))
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(await screen.findByRole('button', { name: 'Download Canva-ready PPTX' })).toBeEnabled()
    expect(screen.queryByText('Required editable assets could not be reconstructed safely.')).not.toBeInTheDocument()
  })

  it('retries two transient Canva preflight misses before retaining the unavailable state', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png'], qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    const transient = {
      classification: 'unavailable',
      reasonCodes: ['asset_unresolvable'],
      retryableAssetFailure: true,
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(transient), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(transient), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ classification: 'layered' }), { status: 200 }))
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4), { timeout: 2_000 })
    expect(await screen.findByRole('button', { name: 'Download Canva-ready PPTX' })).toBeEnabled()
    expect(screen.queryByText('Required editable assets could not be reconstructed safely.')).not.toBeInTheDocument()
  })

  it('offers asynchronous editable preparation for a selected flattened AI output', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png'], qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        classification: 'unavailable', requiresPreparation: true, preparationStatus: 'not_started',
        completedSlides: 0, expectedSlides: 1,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status: 'queued', completedSlides: 0, expectedSlides: 1,
      }), { status: 202 }))
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)
    const prepare = await screen.findByRole('button', { name: 'Prepare editable PPTX' })
    fireEvent.click(prepare)
    await waitFor(() => expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/content-feed/co-1/render-variants/variant-ai/prepare-canva',
      { method: 'POST' },
    ))
    expect(screen.queryByText('Required editable assets could not be reconstructed safely.')).not.toBeInTheDocument()
  })

  it('disables export when a layered preflight later fails during generation', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png'], qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'seedream-pro', promptVersion: 'v3', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(detail), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ classification: 'layered' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: 'Asset expired', classification: 'unavailable', reasonCodes: ['asset_unresolvable'],
      }), { status: 422 })) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)
    const download = await screen.findByRole('button', { name: 'Download Canva-ready PPTX' })
    await waitFor(() => expect(download).toBeEnabled())
    fireEvent.click(download)
    await waitFor(() => expect(screen.getByRole('button', { name: 'PPTX export unavailable' })).toBeDisabled())
    expect(screen.getByText('PPTX unavailable')).toBeInTheDocument()
  })
})
