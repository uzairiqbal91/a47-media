import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
    heroImage: null,
    audioFile: null,
    videoUrl: null,
    videoStatus: null,
  }
}

/**
 * Slide images in the DESKTOP stack only.
 *
 * `jsdom` has no CSS engine, so both treatments are in the tree at once: since ENG-439 U10 the phone
 * viewer renders the current slide with the same `alt` as its desktop twin. These three assertions
 * are about the selected variant's gallery not being DUPLICATED by the comparison view — a desktop
 * concern — so they count the desktop copies and ignore the phone one.
 */
function desktopSlideImages(alt: string): HTMLImageElement[] {
  return Array.from(document.querySelectorAll<HTMLImageElement>(`img[alt="${alt}"]`)).filter(
    (img) => !img.closest('.lg\\:hidden'),
  )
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
            imageRegister: 'illustration',
            candidateCount: 12,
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
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('ContentDetailPanel text branch (U1)', () => {
  it('renders headings, bullets, and bold as elements — never literal ##, **, or - markers', async () => {
    mockDetailFetch({
      content: { title: 'T', body: '## Big heading\n\n- first bullet\n- second bullet\n\nSome **bold** words.' },
    })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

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
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(container.querySelector('table')).toBeInTheDocument())
    expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '1' })).toBeInTheDocument()
  })

  it('resolves and renders a bare-string body', async () => {
    mockDetailFetch('Plain **markdown** string body')
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(container.querySelector('strong')?.textContent).toBe('markdown'))
  })

  it('resolves and renders a { content: { body } } wrapper shape', async () => {
    mockDetailFetch({ content: { body: '## Nested heading\n\nNested body copy.' } })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Nested heading' })).toBeInTheDocument())
    expect(screen.getByText('Nested body copy.')).toBeInTheDocument()
  })

  it('resolves a `full_text` body (appendFootnoteToTextContent target)', async () => {
    mockDetailFetch({ content: { full_text: '## Full text heading' } })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Full text heading' })).toBeInTheDocument())
  })

  it('Edit toggles into the WYSIWYG editor (formatted, no markdown syntax) and Cancel exits', async () => {
    mockDetailFetch({ content: { body: '## Editable heading\n\nBody copy.' } })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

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
  it('downloads a hero image through the authorized endpoint using the server filename', async () => {
    const detail = {
      ...detailResponse({ content: { body: 'Article body.' } }),
      heroImage: { image_url: 'https://example.com/hero.png', status: 'ready' },
    }
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') {
        return new Response(JSON.stringify(detail), { status: 200 })
      }
      if (url === '/api/content-feed/co-1/images/download?kind=hero') {
        return new Response('image-bytes', {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="test-article-hero.png"' },
        })
      }
      return new Response(null, { status: 404 })
    })
    global.fetch = fetchMock as unknown as typeof fetch
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:hero')
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Download hero image' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/content-feed/co-1/images/download?kind=hero',
      { headers: { Accept: 'application/octet-stream' } },
    ))
    await waitFor(() => expect(click).toHaveBeenCalled())
    const anchor = click.mock.instances.at(-1) as HTMLAnchorElement | undefined
    expect(anchor?.download).toBe('test-article-hero.png')
  })

  it('downloads an infographic through the authorized endpoint', async () => {
    const detail = {
      ...detailResponse({}),
      formatName: 'Infographic',
      formatCategory: 'infographic',
      infographicImage: {
        image_url: 'https://example.com/graphic.png',
        status: 'ready',
        caption: null,
        error: null,
      },
    }
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') {
        return new Response(JSON.stringify(detail), { status: 200 })
      }
      if (url === '/api/content-feed/co-1/images/download?kind=infographic') {
        return new Response('graphic-bytes', {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="test-article-graphic.png"' },
        })
      }
      return new Response(null, { status: 404 })
    })
    global.fetch = fetchMock as unknown as typeof fetch
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:graphic')
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Download graphic' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/content-feed/co-1/images/download?kind=infographic',
      { headers: { Accept: 'application/octet-stream' } },
    ))
  })

  it('downloads selected slides, alternate slides, and the complete selected carousel ZIP', async () => {
    const detail = carouselDetailResponse()
    const baseVariant: CarouselRenderVariant = {
      id: 'variant-selected', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'html_css', status: 'pass', attemptNumber: 1, isSelected: true,
      imageUrls: detail.generatedImageUrls, qaSnapshot: detail.carouselQa, renderMetadata: { expected_count: 2 },
      model: null, promptVersion: 'v1', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }
    detail.renderVariants = [
      baseVariant,
      {
        ...baseVariant,
        id: 'variant-alternate', method: 'ai_reference', isSelected: false,
        imageUrls: ['https://example.com/alternate-1.png', 'https://example.com/alternate-2.png'],
      },
    ]
    const downloadUrls: string[] = []
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) {
        return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      }
      if (url.includes('/images/download')) {
        downloadUrls.push(url)
        return new Response('download', {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="download.bin"' },
        })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:carousel')
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    const zip = await screen.findByRole('button', { name: 'Download all carousel images as ZIP' })
    await waitFor(() => expect(zip).toBeEnabled())
    fireEvent.click(zip)
    fireEvent.click(screen.getByRole('button', { name: 'Download image for slide 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Download ai_reference image for slide 1' }))
    expect(screen.queryByRole('button', { name: /download slide/i })).not.toBeInTheDocument()
    expect(screen.getAllByText('Download image').length).toBeGreaterThan(0)

    await waitFor(() => expect(downloadUrls).toHaveLength(3))
    expect(downloadUrls).toContain('/api/content-feed/co-1/images/download-all?variantId=variant-selected')
    expect(downloadUrls).toContain('/api/content-feed/co-1/images/download?kind=carousel&position=1&variantId=variant-selected')
    expect(downloadUrls).toContain('/api/content-feed/co-1/images/download?kind=carousel&position=1&variantId=variant-alternate')
  })

  it('disables the carousel ZIP until every aligned slide is ready', async () => {
    const detail = carouselDetailResponse()
    detail.carouselCopy!.slides![1].content!.image_url = ''
    detail.generatedImageUrls[1] = ''
    global.fetch = vi.fn(async () => new Response(JSON.stringify(detail), { status: 200 })) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText('1 of 2 slides ready')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download all carousel images as ZIP' })).toBeDisabled()
  })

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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByText('Copy needs attention')).toBeInTheDocument())
    expect(screen.getByText('Illustrated fallback used')).toBeInTheDocument()
    expect(screen.getByText('No closely related photo found')).toBeInTheDocument()
    expect(screen.getByText(/ai_fallback · illustration · 12 candidates/i)).toBeInTheDocument()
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

  it('defaults new renders to AI whole-slide and hides a failed leftover Layered attempt', async () => {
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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('AI + selected references')).toBeInTheDocument())
    expect(screen.queryByText('Layered — editable text')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Carousel render method')).not.toBeInTheDocument()
    expect(screen.queryByText(/Layered/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Carousel reference guidance')).toHaveValue('raw')
    expect(screen.getByLabelText('Carousel image model')).toHaveValue('gpt-image-2')
  })

  it('leads the render strip with one Render action and tucks overrides into Advanced options', async () => {
    const detail = carouselDetailResponse()
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('Render slides')).toBeInTheDocument())
    expect(screen.getByText('AI whole-slide · GPT Image 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Render' })).toBeEnabled()

    const advanced = screen.getByText('Advanced options').closest('details')
    expect(advanced).not.toBeNull()
    expect(advanced).not.toHaveAttribute('open')
    for (const label of ['Carousel reference guidance', 'Carousel image model']) {
      expect(advanced).toContainElement(screen.getByLabelText(label))
    }
  })

  it('reopens a saved targeted edit in the full-screen comparison view', async () => {
    const detail = carouselDetailResponse()
    const sourceVariant: CarouselRenderVariant = {
      id: 'variant-source', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/source-1.png'], qaSnapshot: null, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1',
      createdAt: '2026-09-09T00:00:00Z', updatedAt: '2026-09-09T00:00:00Z',
    }
    const resultVariant: CarouselRenderVariant = {
      ...sourceVariant,
      id: 'variant-result',
      attemptNumber: 2,
      isSelected: false,
      imageUrls: ['https://example.com/result-1.png'],
    }
    detail.renderVariants = [resultVariant, sourceVariant]
    const detailWithEdit = {
      ...detail,
      seedreamImageEdits: [{
        id: 'edit-1',
        status: 'ready',
        instruction: 'Replace the selected chart',
        selection: { type: 'bbox', x1: 100, y1: 200, x2: 700, y2: 800 },
        protected_areas: [],
        source_variant_id: sourceVariant.id,
        source_slide_number: 1,
        result_variant_id: resultVariant.id,
        error_message: null,
        created_at: '2026-09-09T00:00:00Z',
        completed_at: '2026-09-09T00:01:00Z',
      }],
    }
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detailWithEdit), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    const editedButtons = await screen.findAllByRole('button', { name: 'Edited · slide 1' })
    expect(editedButtons.length).toBeGreaterThan(0)
    fireEvent.click(editedButtons[0])

    expect(await screen.findByRole('dialog', { name: 'Edit slide 1' })).toBeInTheDocument()
    expect(screen.getByText('Original · unchanged')).toBeInTheDocument()
    expect(screen.getByAltText('Edited result for Source slide 1')).toHaveAttribute(
      'src',
      'https://example.com/result-1.png',
    )
    expect(screen.getByRole('button', { name: 'Use edited carousel' })).toBeInTheDocument()
  })

  it('opens compose from the status-strip Create another edit, not the saved job', async () => {
    const detail = carouselDetailResponse()
    const sourceVariant: CarouselRenderVariant = {
      id: 'variant-source', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/source-1.png'], qaSnapshot: null, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1',
      createdAt: '2026-09-09T00:00:00Z', updatedAt: '2026-09-09T00:00:00Z',
    }
    const resultVariant: CarouselRenderVariant = {
      ...sourceVariant,
      id: 'variant-result',
      attemptNumber: 2,
      isSelected: false,
      imageUrls: ['https://example.com/result-1.png'],
    }
    detail.renderVariants = [resultVariant, sourceVariant]
    const detailWithEdit = {
      ...detail,
      seedreamImageEdits: [{
        id: 'edit-1',
        status: 'ready',
        instruction: 'Replace the selected chart',
        selection: { type: 'bbox', x1: 100, y1: 200, x2: 700, y2: 800 },
        protected_areas: [],
        source_variant_id: sourceVariant.id,
        source_slide_number: 1,
        result_variant_id: resultVariant.id,
        error_message: null,
        created_at: '2026-09-09T00:00:00Z',
        completed_at: '2026-09-09T00:01:00Z',
      }],
    }
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detailWithEdit), { status: 200 })
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edited · slide 1' }))[0])
    expect(await screen.findByRole('dialog', { name: 'Edit slide 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Use edited carousel' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close editor' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit slide 1' })).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Create another edit' }))
    expect(await screen.findByRole('dialog', { name: 'Edit slide 1' })).toBeInTheDocument()
    expect(screen.getByLabelText('What should change?')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Use edited carousel' })).not.toBeInTheDocument()
    expect(screen.getByAltText('Source slide 1')).toHaveAttribute('src', 'https://example.com/result-1.png')
  })

  it('shows a targeted edit as ready when the carousel refresh fails after polling', async () => {
    vi.useFakeTimers()
    const detail = carouselDetailResponse()
    const sourceVariant: CarouselRenderVariant = {
      id: 'variant-source', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/source-1.png'], qaSnapshot: null, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1',
      createdAt: '2026-09-09T00:00:00Z', updatedAt: '2026-09-09T00:00:00Z',
    }
    const resultVariant: CarouselRenderVariant = {
      ...sourceVariant,
      id: 'variant-result',
      attemptNumber: 2,
      isSelected: false,
      imageUrls: ['https://example.com/result-1.png'],
    }
    const queuedEdit = {
      id: 'edit-1',
      status: 'processing' as const,
      instruction: 'Change this to 55 years',
      selection: { type: 'bbox' as const, x1: 100, y1: 200, x2: 700, y2: 800 },
      protected_areas: [],
      source_variant_id: sourceVariant.id,
      source_slide_number: 1,
      result_variant_id: null,
      error_code: null,
      error_message: null,
      created_at: '2026-09-09T00:00:00Z',
      completed_at: null,
    }
    const readyEdit = {
      ...queuedEdit,
      status: 'ready' as const,
      result_variant_id: 'variant-result',
      completed_at: '2026-09-09T00:01:00Z',
    }
    detail.renderVariants = [sourceVariant]
    const detailWithActiveEdit = { ...detail, seedreamImageEdits: [queuedEdit] }
    const detailWithReadyEdit = { ...detail, renderVariants: [resultVariant, sourceVariant], seedreamImageEdits: [readyEdit] }
    let detailFetches = 0
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') {
        detailFetches += 1
        if (detailFetches === 1) return new Response(JSON.stringify(detailWithActiveEdit), { status: 200 })
        if (detailFetches === 2) return new Response(JSON.stringify({ error: 'refresh failed' }), { status: 500 })
        return new Response(JSON.stringify(detailWithReadyEdit), { status: 200 })
      }
      if (url === '/api/content-feed/co-1/render-variants/variant-source/edit?slide=1') {
        return new Response(JSON.stringify({ edit: readyEdit }), { status: 200 })
      }
      return new Response(null, { status: 404 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await vi.waitFor(() => expect(screen.getAllByRole('button', { name: 'Editing · slide 1' }).length).toBeGreaterThan(0))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000)
    })

    await vi.waitFor(() => expect(screen.getAllByRole('button', { name: 'Edited · slide 1' }).length).toBeGreaterThan(0))
    expect(screen.getAllByText('Edited result ready · slide 1').length).toBeGreaterThan(0)
    expect(screen.getAllByText('The edited slide is ready, but its carousel could not refresh.').length).toBeGreaterThan(0)

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Refresh carousel' })[0])
    })

    await vi.waitFor(() => expect(detailFetches).toBe(3))
    expect(fetchMock).toHaveBeenCalledWith('/api/content-feed/co-1/detail', { cache: 'no-store' })
    await vi.waitFor(() => expect(screen.getByAltText('ai_reference slide 1')).toHaveAttribute('src', 'https://example.com/result-1.png'))
    expect(screen.getByRole('button', { name: 'Use this output' })).toBeInTheDocument()
  })

  /**
   * ENG-454 — a gap in the URL array is a slide that FAILED, and the panel must say so.
   *
   * The renderer now returns a position-aligned array so surviving images stay under their own copy
   * (prod variant 52c13615 had slide 3's picture sitting under slide 1's headline). An empty entry
   * therefore reaches this component, and rendering it as `<img src="">` would ask the browser to
   * fetch the current page and draw a broken-image icon — which is how a failure came to look like a
   * styling defect in the first place.
   */
  it('renders a labelled gap for a failed slide, and reads the reason the renderer stored', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'failed', attemptNumber: 1, isSelected: false,
      imageUrls: ['https://example.com/slide-1.png', '', 'https://example.com/slide-3.png'],
      qaSnapshot: null,
      renderMetadata: {
        slides: [
          { position: 1, status: 'needs_review' },
          {
            position: 2,
            status: 'failed',
            error: 'OpenRouter Image API error: 400 - Your request was rejected by the safety system.',
          },
          { position: 3, status: 'needs_review' },
        ],
      },
      model: 'gpt-image-2', promptVersion: 'v1',
      createdAt: '2026-09-02T00:00:00Z', updatedAt: '2026-09-02T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('AI + selected references')).toBeInTheDocument())

    // The gap is described, not drawn as a broken image.
    expect(screen.getByText(/Slide 2 didn’t render/)).toBeInTheDocument()
    expect(screen.getByText(/the image provider declined this subject/)).toBeInTheDocument()
    expect(screen.queryByAltText('ai_reference slide 2')).not.toBeInTheDocument()

    // The slides that DID render still appear, at their own positions.
    expect(screen.getByAltText('ai_reference slide 1')).toBeInTheDocument()
    expect(screen.getByAltText('ai_reference slide 3')).toBeInTheDocument()
  })

  it('does not invent a gap on a variant where every slide rendered', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: false,
      imageUrls: ['https://example.com/slide-1.png', 'https://example.com/slide-2.png'],
      qaSnapshot: null, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1',
      createdAt: '2026-09-02T00:00:00Z', updatedAt: '2026-09-02T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('AI + selected references')).toBeInTheDocument())

    expect(screen.queryByText(/didn’t render/)).not.toBeInTheDocument()
    expect(screen.getByAltText('ai_reference slide 1')).toBeInTheDocument()
    expect(screen.getByAltText('ai_reference slide 2')).toBeInTheDocument()
  })

  it('does not repeat the images for a sole already-selected render variant', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: detail.generatedImageUrls, qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByText('Selected output · AI + references')).toBeInTheDocument())
    expect(desktopSlideImages('Slide 1')).toHaveLength(1)
    expect(screen.queryByAltText('ai_reference slide 1')).not.toBeInTheDocument()
    expect(screen.getByText('AI + selected references')).toBeInTheDocument()
  })

  it('opens the selected AI slides when HTML later compacted the row', async () => {
    // e700c5cf: AI variant selected with two PNGs; HTML retry wrote '' at slide 1 and
    // compacted generated_image_urls to the end-card. The open piece used to follow the
    // leftover HTML and show "Slide 1 didn't render" instead of the selected pictures.
    const detail = carouselDetailResponse()
    detail.carouselCopy = {
      slides: [
        { content: { headline: 'E311 cover', image_url: '' } },
        { content: { headline: 'End card', image_url: 'https://example.com/html-end-card.png' } },
      ],
      caption: 'Caption',
    }
    detail.generatedImageUrls = ['https://example.com/html-end-card.png']
    const htmlVariant: CarouselRenderVariant = {
      id: 'variant-html', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'html_css', status: 'failed', attemptNumber: 1, isSelected: false,
      imageUrls: ['', 'https://example.com/html-end-card.png'], qaSnapshot: null, renderMetadata: {},
      model: null, promptVersion: null, createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }
    const aiVariant: CarouselRenderVariant = {
      ...htmlVariant,
      id: 'variant-ai', method: 'ai_reference', status: 'needs_review', isSelected: true,
      imageUrls: ['https://example.com/ai-slide-1.png', 'https://example.com/ai-slide-2.png'],
      qaSnapshot: null, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1',
    }
    detail.renderVariants = [htmlVariant, aiVariant]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByText('Selected output · AI + references')).toBeInTheDocument())
    const cover = desktopSlideImages('Slide 1')
    expect(cover).toHaveLength(1)
    expect(cover[0]).toHaveAttribute('src', 'https://example.com/ai-slide-1.png')
    expect(desktopSlideImages('Slide 2')[0]).toHaveAttribute('src', 'https://example.com/ai-slide-2.png')
    // ENG-684: the gapped, failed HTML leftover is no longer shown as a comparison card.
    expect(screen.queryByText('Slide 1 didn’t render')).not.toBeInTheDocument()
  })

  it('puts Layers and Edit on the selected-output desktop slides', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: detail.generatedImageUrls, qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('Selected output · AI + references')).toBeInTheDocument())

    const gallerySlide = document.querySelector('.hidden.lg\\:block [data-carousel-slide="1"]')
    expect(gallerySlide).not.toBeNull()
    expect(within(gallerySlide as HTMLElement).getByRole('button', { name: 'Layers · slide 1', hidden: true })).toBeInTheDocument()
    expect(within(gallerySlide as HTMLElement).getByRole('button', { name: 'Edit · slide 1', hidden: true })).toBeInTheDocument()

    const comparisonSlide = screen.getByText('AI + selected references')
      .closest('section')
      ?.querySelector('[data-carousel-slide="1"]')
    expect(comparisonSlide).not.toBeNull()
    const comparisonActions = comparisonSlide!.querySelector('.lg\\:hidden')
    expect(comparisonActions).not.toBeNull()
    expect(within(comparisonActions as HTMLElement).getByRole('button', { name: 'Layers · slide 1' })).toBeInTheDocument()
    expect(within(comparisonActions as HTMLElement).getByRole('button', { name: 'Edit · slide 1' })).toBeInTheDocument()
  })

  it('copies selected variant images into the gallery after a targeted edit refresh', async () => {
    vi.useFakeTimers()
    const detail = carouselDetailResponse()
    const sourceVariant: CarouselRenderVariant = {
      id: 'variant-source', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/source-1.png', 'https://example.com/source-2.png'],
      qaSnapshot: null, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1',
      createdAt: '2026-09-09T00:00:00Z', updatedAt: '2026-09-09T00:00:00Z',
    }
    const resultVariant: CarouselRenderVariant = {
      ...sourceVariant,
      id: 'variant-result',
      attemptNumber: 2,
      isSelected: true,
      imageUrls: ['https://example.com/result-1.png', 'https://example.com/result-2.png'],
    }
    const sourceAfter = { ...sourceVariant, isSelected: false }
    const queuedEdit = {
      id: 'edit-1',
      status: 'processing' as const,
      instruction: 'Replace the skyline',
      selection: { type: 'bbox' as const, x1: 100, y1: 200, x2: 700, y2: 800 },
      protected_areas: [],
      source_variant_id: sourceVariant.id,
      source_slide_number: 1,
      result_variant_id: null,
      error_code: null,
      error_message: null,
      created_at: '2026-09-09T00:00:00Z',
      completed_at: null,
    }
    const readyEdit = {
      ...queuedEdit,
      status: 'ready' as const,
      result_variant_id: resultVariant.id,
      completed_at: '2026-09-09T00:01:00Z',
    }
    detail.generatedImageUrls = sourceVariant.imageUrls
    detail.carouselCopy = {
      ...detail.carouselCopy,
      slides: [
        { content: { headline: 'Cover', image_url: sourceVariant.imageUrls[0] } },
        { content: { headline: 'Explainer', image_url: sourceVariant.imageUrls[1] } },
      ],
    }
    detail.renderVariants = [sourceVariant]
    const detailWithActiveEdit = { ...detail, seedreamImageEdits: [queuedEdit] }
    const detailWithReadyEdit = {
      ...detail,
      renderVariants: [resultVariant, sourceAfter],
      seedreamImageEdits: [readyEdit],
    }
    let detailFetches = 0
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') {
        detailFetches += 1
        if (detailFetches === 1) return new Response(JSON.stringify(detailWithActiveEdit), { status: 200 })
        return new Response(JSON.stringify(detailWithReadyEdit), { status: 200 })
      }
      if (url === '/api/content-feed/co-1/render-variants/variant-source/edit?slide=1') {
        return new Response(JSON.stringify({ edit: readyEdit }), { status: 200 })
      }
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await vi.waitFor(() => expect(desktopSlideImages('Slide 1')[0]?.getAttribute('src')).toBe('https://example.com/source-1.png'))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000)
    })

    await vi.waitFor(() => expect(desktopSlideImages('Slide 1')[0]?.getAttribute('src')).toBe('https://example.com/result-1.png'))
    expect(desktopSlideImages('Slide 2')[0]?.getAttribute('src')).toBe('https://example.com/result-2.png')
  })

  it('does not repeat the selected gallery when a failed HTML sibling is also listed', async () => {
    const detail = carouselDetailResponse()
    const htmlVariant: CarouselRenderVariant = {
      id: 'variant-html', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'html_css', status: 'failed', attemptNumber: 1, isSelected: false,
      imageUrls: [], qaSnapshot: null, renderMetadata: {},
      model: null, promptVersion: null, createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }
    const aiVariant: CarouselRenderVariant = {
      ...htmlVariant,
      id: 'variant-ai', method: 'ai_reference', status: 'needs_review', isSelected: true,
      imageUrls: detail.generatedImageUrls, qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1',
    }
    detail.renderVariants = [htmlVariant, aiVariant]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByText('Selected output · AI + references')).toBeInTheDocument())
    expect(desktopSlideImages('Slide 1')).toHaveLength(1)
    expect(screen.queryByAltText('ai_reference slide 1')).not.toBeInTheDocument()
    expect(screen.queryByText('Layered — editable text')).not.toBeInTheDocument()
    expect(screen.queryByText(/didn’t render/)).not.toBeInTheDocument()
    expect(screen.getByText('AI + selected references')).toBeInTheDocument()
  })

  it('hides an unselected Layered attempt with a missing slide but keeps a complete one selectable', async () => {
    const detail = carouselDetailResponse()
    const htmlVariant: CarouselRenderVariant = {
      id: 'variant-html', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'html_css', status: 'needs_review', attemptNumber: 1, isSelected: false,
      imageUrls: ['', detail.generatedImageUrls[1]], qaSnapshot: null, renderMetadata: {},
      model: null, promptVersion: null, createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }
    const aiVariant: CarouselRenderVariant = {
      ...htmlVariant,
      id: 'variant-ai', method: 'ai_reference', isSelected: true,
      imageUrls: detail.generatedImageUrls, model: 'gpt-image-2', promptVersion: 'v1',
    }
    detail.renderVariants = [htmlVariant, aiVariant]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) return new Response(JSON.stringify({ classification: 'layered' }), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    const { unmount } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('AI + selected references')).toBeInTheDocument())
    expect(screen.queryByText('Layered — editable text')).not.toBeInTheDocument()
    unmount()

    detail.renderVariants = [{ ...htmlVariant, imageUrls: detail.generatedImageUrls }, aiVariant]
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('Layered — editable text')).toBeInTheDocument())
    expect(screen.getAllByRole('button', { name: 'Use this output' }).length).toBeGreaterThan(0)
    // Canva exports only the selected variant, so an unselected Layered card must not promise it.
    expect(screen.getByText(/select it to export editable layers to Canva/)).toBeInTheDocument()
    expect(screen.queryByText(/exports to Canva as editable layers/)).not.toBeInTheDocument()
  })

  it('still shows comparison images for a sole unselected variant', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: false,
      imageUrls: detail.generatedImageUrls, qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v1', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByAltText('ai_reference slide 1')).toBeInTheDocument())
    expect(desktopSlideImages('Slide 1')).toHaveLength(1)
    const firstSlide = screen.getByAltText('ai_reference slide 1').closest('[data-carousel-slide="1"]')
    const secondSlide = screen.getByAltText('ai_reference slide 2').closest('[data-carousel-slide="2"]')
    expect(firstSlide).not.toBeNull()
    expect(secondSlide).not.toBeNull()
    expect(within(firstSlide as HTMLElement).getByRole('button', { name: 'Layers · slide 1' })).toBeInTheDocument()
    expect(within(firstSlide as HTMLElement).getByRole('button', { name: 'Edit · slide 1' })).toBeInTheDocument()
    expect(within(secondSlide as HTMLElement).getByRole('button', { name: 'Layers · slide 2' })).toBeInTheDocument()
    expect(within(secondSlide as HTMLElement).getByRole('button', { name: 'Edit · slide 2' })).toBeInTheDocument()
  })

  it('starts a Canva export download from the signed storage URL', async () => {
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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    const download = await screen.findByRole('button', { name: 'Download Canva export' })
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
    expect(screen.getByText('PowerPoint file (.pptx) · import into Canva')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /pptx/i })).not.toBeInTheDocument()
  })

  it('names which slides are not fully editable in a partial Canva export', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png', 'https://example.com/ai-2.png', 'https://example.com/ai-3.png'],
      qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) {
        return new Response(JSON.stringify({
          classification: 'partial',
          reasonCodes: ['clean_source_photo_missing'],
          slideIssues: [
            { slide: 2, issues: ['whole_slide_flattened'] },
            { slide: 3, issues: ['text_kept_as_image', 'not_a_known_issue'] },
          ],
        }), { status: 200 })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText('2 slides won’t be fully editable in Canva')).toBeInTheDocument()
    expect(document.querySelector('[data-slide-issue="2"]')).toHaveTextContent('Slide 2: The slide is one flat picture with the words baked in, so those words can’t be edited in Canva.')
    expect(document.querySelector('[data-slide-issue="3"]')).toHaveTextContent('Slide 3: The headline is part of the picture, not a text box.')
    expect(screen.getByText('The other slide is fully editable.')).toBeInTheDocument()
    expect(screen.queryByText(/Flattened artwork remains/)).not.toBeInTheDocument()
  })

  it('does not warn when a partial Canva export only lacks a logo or nudged a text box', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png', 'https://example.com/ai-2.png'],
      qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva') && !init) {
        return new Response(JSON.stringify({
          classification: 'partial',
          reasonCodes: ['workspace_logo_missing', 'text_overlap_repaired', 'post_render_reconstruction_partial'],
          slideIssues: [],
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ error: 'stop' }), { status: 500 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    const download = await screen.findByRole('button', { name: 'Download Canva export' })
    await waitFor(() => expect(download).toBeEnabled())
    expect(screen.getByText('No logo was added because this workspace doesn’t have one saved yet.')).toBeInTheDocument()
    expect(screen.queryByText(/won’t be fully editable/)).not.toBeInTheDocument()
    expect(screen.queryByText(/baked in/)).not.toBeInTheDocument()

    // The server still classifies it partial, so the download must keep asking for the partial file.
    fireEvent.click(download)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/content-feed/co-1/render-variants/variant-ai/export-canva?allowPartial=1',
      { method: 'POST', headers: { Accept: 'application/json' } },
    ))
  })

  it('shows one message when every slide has the same Canva export problem', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png', 'https://example.com/ai-2.png', 'https://example.com/ai-3.png'],
      qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) {
        return new Response(JSON.stringify({
          classification: 'partial',
          reasonCodes: ['clean_source_photo_missing'],
          slideIssues: [1, 2, 3].map((slide) => ({ slide, issues: ['whole_slide_flattened'] })),
        }), { status: 200 })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText('None of the 3 slides will be fully editable in Canva')).toBeInTheDocument()
    expect(screen.getByText(/^Each slide is one flat picture with the words baked in, so those words can’t be edited in Canva\.$/)).toBeInTheDocument()
    expect(screen.getByText('Those words stay inside the picture — retype them in Canva after you import the file.')).toBeInTheDocument()
    expect(screen.queryByText(/set Method to Layered/)).not.toBeInTheDocument()
    expect(document.querySelectorAll('[data-slide-issue]')).toHaveLength(1)
  })

  it('asks for a closer look instead of claiming slides are uneditable when only fidelity notices apply', async () => {
    const detail = carouselDetailResponse()
    detail.renderVariants = [{
      id: 'variant-ai', contentOutputId: 'co-1', runId: 'run-1', clientWorkspaceId: 'ws-1',
      method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
      imageUrls: ['https://example.com/ai-1.png', 'https://example.com/ai-2.png', 'https://example.com/ai-3.png'],
      qaSnapshot: detail.carouselQa, renderMetadata: {},
      model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-08-04T00:00:00Z', updatedAt: '2026-08-04T00:00:00Z',
    }]
    global.fetch = vi.fn(async (url: string) => {
      if (url === '/api/content-feed/co-1/detail') return new Response(JSON.stringify(detail), { status: 200 })
      if (url.endsWith('/export-canva')) {
        return new Response(JSON.stringify({
          classification: 'partial',
          reasonCodes: ['post_render_reconstruction_partial'],
          slideIssues: [
            { slide: 1, issues: ['artwork_changed'] },
            { slide: 3, issues: ['background_traces', 'text_style_changed'] },
          ],
        }), { status: 200 })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText('2 slides need a closer look in Canva')).toBeInTheDocument()
    expect(screen.queryByText(/won’t be fully editable/)).not.toBeInTheDocument()
    expect(document.querySelector('[data-slide-issue="1"]')).toHaveTextContent('Slide 1: Part of the picture was repainted or may be cut off.')
    expect(document.querySelector('[data-slide-issue="3"]')).toHaveTextContent('uses the closest matching font')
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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    const download = await screen.findByRole('button', { name: 'Download Canva export' })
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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(await screen.findByRole('button', { name: 'Download Canva export' })).toBeEnabled()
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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4), { timeout: 2_000 })
    expect(await screen.findByRole('button', { name: 'Download Canva export' })).toBeEnabled()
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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    const prepare = await screen.findByRole('button', { name: 'Prepare Canva export' })
    expect(screen.getByText('PowerPoint file (.pptx) · import into Canva')).toBeInTheDocument()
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

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    const download = await screen.findByRole('button', { name: 'Download Canva export' })
    await waitFor(() => expect(download).toBeEnabled())
    fireEvent.click(download)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Canva export unavailable' })).toBeDisabled())
    expect(screen.queryByText('PowerPoint file (.pptx) · import into Canva')).not.toBeInTheDocument()
  })
})

/**
 * ENG-370 U2 — the attention panel.
 *
 * The property under test is that a held-back piece EXPLAINS ITSELF in the publication's own words
 * and offers only doors that already exist. Half the assertions are therefore negative: no claim
 * check appears, no internal vocabulary appears, no stale sentence is quoted, no mutation fires on
 * render, and a clean piece gets no panel at all.
 */

/**
 * AE1's fixture is the LIVE record, copied verbatim from
 * `content_outputs.f4f8ca9f-68f7-441a-bace-392a76287738` (Daman Markets, verdict `violated`,
 * 2026-08-20). Inventing a plausible-looking record would test the shape this file expects rather
 * than the shape the judge actually writes — and the two have differed before.
 */
const RED_LINE = 'Use metaphors, analogies, or storytelling devices.'
const OFFENDING = 'Think of it like a reference number everyone agrees to look at'
const LIVE_REASON = `The article uses an analogy when it states '${OFFENDING}' to explain what a benchmark is.`
/** After the standing-rules check shipped (`GUIDELINE_GATE_SHIP_BOUNDARY_TS`). */
const AFTER_SHIP = '2026-08-19T00:00:00Z'

function attentionResponse(over: Record<string, unknown> = {}) {
  return {
    ...detailResponse({ content: { title: 'T', body: 'A perfectly ordinary paragraph.' } }),
    // The live AE1 row's own state — a blocked piece is normally still awaiting its decision.
    reviewStatus: 'pending_review',
    createdAt: AFTER_SHIP,
    regulated: false,
    guidelineVerdict: null,
    guidelineViolations: [],
    guidelineLengthViolations: [],
    requirementsStatus: null,
    requirementsCheck: null,
    writingRuleStatus: null,
    writingRuleCheck: null,
    sourcesGateReason: null,
    ...over,
  }
}

function mockAttentionFetch(over: Record<string, unknown> = {}) {
  // The second parameter is declared even though the GET never passes one: the assertions below
  // read it back to prove the panel's approve is a POST to the existing endpoint, and a one-element
  // tuple signature makes that read a type error rather than a check.
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    void init
    if (typeof url === 'string' && url.includes('/review')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    return new Response(JSON.stringify(attentionResponse(over)), { status: 200 })
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

const VIOLATED = {
  guidelineVerdict: 'violated',
  guidelineViolations: [{ redLine: RED_LINE, reason: LIVE_REASON, category: 'things_we_never_do' }],
}

describe('ContentDetailPanel attention panel (ENG-370)', () => {
  it('AE1: names the rule, shows the offending sentence, and offers the two existing actions', async () => {
    mockAttentionFetch(VIOLATED)
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(RED_LINE)).toBeTruthy()
    expect(screen.getByText(LIVE_REASON)).toBeTruthy()
    expect(screen.getByText(/edit that sentence, or approve it as OK/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /edit the piece/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /approve as OK/i })).toBeTruthy()
  })

  it('R2: renders none of the internal vocabulary the records are written in', async () => {
    mockAttentionFetch(VIOLATED)
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await screen.findByText(RED_LINE)

    const rendered = (container.textContent ?? '').toLowerCase()
    for (const word of ['lens', '§15', 'verdict', 'gate', 'predicate', 'red line', 'red_lines']) {
      expect(rendered, `the panel leaked "${word}"`).not.toContain(word)
    }
  })

  it('AE2: shows no claim-check line — that check has no stored result and lives at publish time', async () => {
    mockAttentionFetch(VIOLATED)
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await screen.findByText(RED_LINE)

    expect((container.textContent ?? '').toLowerCase()).not.toContain('claim')
  })

  it('AE4: rendering the panel fires no mutation at all', async () => {
    const fetchMock = mockAttentionFetch(VIOLATED)
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await screen.findByText(RED_LINE)

    // The one request is the GET that loaded the piece. Nothing about showing someone a reason may
    // change what the piece IS.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[1]).toBeUndefined()
  })

  it('AE4: approving calls the EXISTING review endpoint and reports the change upward', async () => {
    const fetchMock = mockAttentionFetch(VIOLATED)
    const onReviewChanged = vi.fn()
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} onReviewChanged={onReviewChanged} />)
    await screen.findByText(RED_LINE)

    fireEvent.click(screen.getByRole('button', { name: /approve as OK/i }))

    await waitFor(() => expect(onReviewChanged).toHaveBeenCalledWith('co-1', 'approved'))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/content-feed/co-1/review')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(init?.body as string)).toEqual({ action: 'approve' })
  })

  it('rejecting hands off to the feed’s existing reason dialog — no second one is built here', async () => {
    mockAttentionFetch(VIOLATED)
    const onRequestReject = vi.fn()
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} onRequestReject={onRequestReject} />)
    await screen.findByText(RED_LINE)

    fireEvent.click(screen.getByRole('button', { name: /^reject$/i }))
    expect(onRequestReject).toHaveBeenCalledWith('co-1')
  })

  it('a REGULATED workspace gets edit only — the review call 403s there by design', async () => {
    mockAttentionFetch({ ...VIOLATED, regulated: true })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} onRequestReject={() => {}} />)
    await screen.findByText(RED_LINE)

    expect(screen.getByRole('button', { name: /edit the piece/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /approve as OK/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^reject$/i })).toBeNull()
    // …and the action sentence stops offering a door that is not there.
    expect(screen.queryByText(/approve it as OK/i)).toBeNull()
  })

  it('a piece already decided keeps its explanation and loses the buttons that would do nothing', async () => {
    // The card does not offer Approve on an already-approved piece either. Re-offering a decision
    // that has been made is a control whose effect nobody can predict from looking at it — but the
    // REASON the piece is flagged still has to be readable, which is the whole point of the panel.
    mockAttentionFetch({ ...VIOLATED, reviewStatus: 'approved' })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} onRequestReject={() => {}} />)

    expect(await screen.findByText(RED_LINE)).toBeTruthy()
    expect(screen.getByRole('button', { name: /edit the piece/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /approve as OK/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^reject$/i })).toBeNull()
    expect(screen.queryByText(/or approve it as OK/i)).toBeNull()
  })

  it('KTD5: an edited-after-block piece names the rule but never quotes the old sentence', async () => {
    mockAttentionFetch({
      guidelineVerdict: 'stale_after_violation',
      guidelineViolations: [{ redLine: RED_LINE, reason: LIVE_REASON, category: 'things_we_never_do' }],
    })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await screen.findByText(RED_LINE)

    expect(screen.getByText(/text was edited afterwards/i)).toBeTruthy()
    // The sentence may no longer exist. Quoting it sends someone hunting for prose that is gone.
    expect(container.textContent).not.toContain(OFFENDING)
  })

  it('KTD5: a cap breach whose record cannot vouch for the current text shows the measure, not the text', async () => {
    mockAttentionFetch({
      writingRuleStatus: 'flagged',
      writingRuleCheck: {
        status: 'flagged',
        capsCounted: true,
        violations: [{ rule: 'sentence_length', measured: 28, limit: 20, text: OFFENDING }],
        sourceCount: null,
        sourceMinimum: null,
        describesBody: 'something_else',
        failureReason: null,
      },
    })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(/sentences stay under 20 words/i)).toBeTruthy()
    expect(screen.getByText(/runs to 28 words/i)).toBeTruthy()
    expect(screen.getByText(/text has changed since this was checked/i)).toBeTruthy()
    expect(container.textContent).not.toContain(OFFENDING)
  })

  it('a cap breach that DOES describe the shipping body quotes the sentence', async () => {
    mockAttentionFetch({
      writingRuleStatus: 'flagged',
      writingRuleCheck: {
        status: 'flagged',
        capsCounted: true,
        violations: [{ rule: 'sentence_length', measured: 28, limit: 20, text: OFFENDING }],
        sourceCount: 1,
        sourceMinimum: 3,
        describesBody: 'shipping',
        failureReason: null,
      },
    })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(OFFENDING)).toBeTruthy()
    // …and the source minimum is its own line, in its own words (KTD6).
    expect(screen.getByText(/at least 3 independent sources/i)).toBeTruthy()
    expect(screen.getByText(/cites 1/i)).toBeTruthy()
  })

  it('KTD6: the structure checker’s wording never describes the cap counter’s record', async () => {
    mockAttentionFetch({
      requirementsStatus: 'repair_failed',
      requirementsCheck: {
        status: 'repair_failed',
        initialViolations: [],
        remainingViolations: [{ code: 'paragraph_words', index: 2, actual: 140, max: 90 }],
        describesBody: 'original',
        failureReason: null,
      },
    })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(/paragraphs stay under 90 words/i)).toBeTruthy()
    expect(screen.getByText(/paragraph 3 runs to 140 words/i)).toBeTruthy()
    // The cap counter measures paragraphs in SENTENCES; this record is about words. Two systems,
    // two sentences, never one borrowed for the other.
    expect(screen.queryByText(/sentences\./i)).toBeNull()
  })

  it('KTD6: a LEGACY block with nothing named is the word band, and says so in its own words', async () => {
    // Only reachable on a row from before 2026-08-22, when a band breach still refused and the
    // measure was not yet stored. Rendering nothing for it would leave a blocked piece with no
    // explanation anywhere on the screen.
    mockAttentionFetch({ guidelineVerdict: 'violated', guidelineViolations: [] })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(/outside the article length/i)).toBeTruthy()
    // The measure is genuinely not stored — the panel says so instead of inventing a number.
    expect(screen.getByText(/were not saved alongside the result/i)).toBeTruthy()
    // …and it never borrows the other two length systems' wording.
    expect(screen.queryByText(/stay under/i)).toBeNull()
  })

  it('a word-band miss WARNS on a piece the verdict passed — the regression that would un-warn everyone', async () => {
    // The whole point of the 2026-08-22 warn decision. These lines used to render only inside
    // `guidelineVerdict === 'violated'`; once length stopped producing that verdict, keying off it
    // would have made every length warning silently vanish while still being measured and stored.
    mockAttentionFetch({
      guidelineVerdict: 'compliant',
      guidelineViolations: [],
      guidelineLengthViolations: [{
        redLine: 'Article length: at most 400 words',
        reason: 'This piece is 749 words — 349 over the cap this publication confirmed.',
      }],
    })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(/at most 400 words/i)).toBeTruthy()
    expect(screen.getByText(/349 over the cap/i)).toBeTruthy()
    // It asks for a trim, not for a rule to be honoured — this is not a blocking finding.
    expect(screen.getByText(/Trim or extend it to fit/i)).toBeTruthy()
    // …and it never claims the piece is held up: no legacy "measure was not saved" line either.
    expect(screen.queryByText(/were not saved alongside the result/i)).toBeNull()
  })

  it('an unrunnable check reads as "not a pass", never as silence', async () => {
    mockAttentionFetch({ requirementsStatus: 'unchecked', requirementsCheck: { status: 'unchecked' } })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(/could not be checked/i)).toBeTruthy()
    expect(screen.getByText(/this is not a pass/i)).toBeTruthy()
  })

  it('the sources line is the stored reason itself, with a fix that is not "edit the text"', async () => {
    mockAttentionFetch({
      sourcesGateReason: 'this piece is research-derived but has no sources attached — regenerate it so its research sources are captured before publishing',
    })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText(/no sources attached/i)).toBeTruthy()
    expect(screen.getByText(/cannot add sources that were never captured/i)).toBeTruthy()
  })

  it('R6: an eligible piece with no result shows the not-checked note', async () => {
    mockAttentionFetch({ createdAt: AFTER_SHIP, guidelineVerdict: null })
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText('Not checked yet')).toBeTruthy()
    expect(screen.getByText(/neither passed nor failed/i)).toBeTruthy()
  })

  it('R6: a pre-ship piece and a clean pass both show nothing', async () => {
    // `reviewStatus: 'draft'` throughout — a piece that is not awaiting a decision either, so
    // "clean" here means genuinely nothing to say rather than "nothing except the review hold".
    mockAttentionFetch({ createdAt: '2026-07-01T00:00:00Z', guidelineVerdict: null, reviewStatus: 'draft' })
    const legacy = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(legacy.container.textContent).toContain('perfectly ordinary'))
    expect(legacy.queryByText('Not checked yet')).toBeNull()
    expect(legacy.queryByText('What needs attention')).toBeNull()

    mockAttentionFetch({ guidelineVerdict: 'compliant', reviewStatus: 'draft' })
    const clean = render(<ContentDetailPanel contentOutputId="co-2" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(clean.container.textContent).toContain('perfectly ordinary'))
    expect(clean.queryByText('Not checked yet')).toBeNull()
    expect(clean.queryByText('What needs attention')).toBeNull()
  })

  it('the review hold is CONTEXT beneath a finding, never a panel of its own', async () => {
    // Awaiting review is the normal state of a fresh draft — most of the live table sits in it. If
    // it could raise the panel alone, an amber "needs attention" box would sit on nearly every card
    // in the feed and the colour would stop meaning anything. A clean piece that is merely waiting
    // gets nothing here; the card already says "Review needed" and already carries both buttons.
    mockAttentionFetch({ guidelineVerdict: 'compliant', reviewStatus: 'pending_review' })
    const clean = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} onRequestReject={() => {}} />)
    await waitFor(() => expect(clean.container.textContent).toContain('perfectly ordinary'))
    expect(clean.queryByText('What needs attention')).toBeNull()
    expect(clean.queryByText(/waiting for a decision/i)).toBeNull()

    // …but the moment there IS a reason, the hold is stated beneath it and the decision is reachable
    // from the piece itself — today those buttons exist only on the card you had to leave to read it.
    mockAttentionFetch({ ...VIOLATED, reviewStatus: 'pending_review' })
    render(<ContentDetailPanel contentOutputId="co-2" workspaceId="ws-1" onClose={() => {}} onRequestReject={() => {}} />)
    expect(await screen.findByText(/waiting for a decision/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /approve as OK/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^reject$/i })).toBeTruthy()
  })

  it('a payload from a deployment that sends none of these fields renders no panel', async () => {
    // The columns ride hand-applied migrations, so an older response is a real state, not a
    // hypothetical. Missing must mean "nothing to say" — never a fabricated finding.
    mockDetailFetch({ content: { title: 'T', body: 'A perfectly ordinary paragraph.' } })
    const { container, queryByText } = render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    await waitFor(() => expect(container.textContent).toContain('perfectly ordinary'))
    expect(queryByText('What needs attention')).toBeNull()
  })

  it('a carousel gets its existing render-details panel and no second one (R3)', async () => {
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ...carouselDetailResponse(), ...VIOLATED, createdAt: AFTER_SHIP }), { status: 200 }),
    ) as unknown as typeof fetch
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)

    expect(await screen.findByText('Render details')).toBeTruthy()
    expect(screen.queryByText('What needs attention')).toBeNull()
  })
})
