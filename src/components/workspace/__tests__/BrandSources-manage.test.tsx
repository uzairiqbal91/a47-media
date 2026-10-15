/**
 * U6 (plan 2026-07-22-004, R15/R16/R17) — the BrandSources management surface: per-tile usable
 * toggle (soft exclusion), delete behind an inline confirm with the "past posts unaffected"
 * copy, the dimmed "AI ref off" state, and the empty state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))
// The upload path's client-side compressor is irrelevant here — keep it out of the test.
vi.mock('@/lib/ai/image-compress', () => ({
  compressToJpeg: vi.fn(),
  isHeicFile: vi.fn(async () => false),
}))

import { BrandSources } from '../BrandSources'
import { toast } from 'sonner'

const WS = 'ws-1'

const ASSETS = [
  { id: 'a-1', url: 'https://signed/a-1.jpg', kind: 'image', sourceUrl: null, uploaded: true, usable: true, width: null, height: null },
  { id: 'a-2', url: 'https://signed/a-2.jpg', kind: 'image', sourceUrl: 'https://ig.example/p/1', uploaded: false, usable: false, width: null, height: null },
]

function mockFetch() {
  const calls: Array<{ url: string; method: string; body?: unknown }> = []
  global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (method === 'GET' && u.includes('/brand-kit/assets')) {
      return new Response(JSON.stringify({ assets: ASSETS, runs: [], visualIdentity: null }), { status: 200 })
    }
    if (method === 'PATCH') {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      return new Response(
        JSON.stringify(
          Array.isArray(body.style_reference_asset_ids)
            ? {
                success: true,
                style_reference_asset_ids: body.style_reference_asset_ids,
                style_reference_slide_count: body.style_reference_slide_count,
                style_reference_complete: body.style_reference_complete,
                style_reference_kind: body.style_reference_kind,
                style_reference_assignments: body.style_reference_assignments,
              }
            : { success: true, is_usable: body.is_usable },
        ),
        { status: 200 },
      )
    }
    if (method === 'POST' && u.endsWith('/brand-kit/style-analysis')) {
      return new Response(JSON.stringify({
        status: 'ready',
        profile: {
          layoutAnalysisVersion: 6,
          referenceAnalysis: { slides: [{ components: [{ role: 'headline' }] }] },
        },
      }), { status: 200 })
    }
    if (method === 'DELETE') {
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch
  return { calls }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch()
})
afterEach(() => vi.restoreAllMocks())

describe('BrandSources management (U6)', () => {
  it('no longer offers Website — that field moved to Basics (ENG-404 R16) — and never offered YouTube', async () => {
    // Rewritten, not deleted: this case used to prove Website was offered HERE and that its ingest
    // was browser-free. The field moved to the Basics step so a client's URL is typed once and both
    // the colours ingest and the fact research read the same value; two boxes for one URL is how
    // they end up pointing at different sites. The browser-free-ingest half of the old assertion
    // moved with it, to OnboardingBasicsStep.test.tsx.
    global.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/brand-kit')) {
        return new Response(JSON.stringify({ brandKit: { id: 'kit-1' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ assets: [], runs: [], visualIdentity: null }), { status: 200 })
    }) as unknown as typeof fetch

    render(<BrandSources workspaceId={WS} />)
    expect(screen.queryByRole('button', { name: 'YouTube' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Website' })).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('https://clientwebsite.com')).not.toBeInTheDocument()
    // Instagram is untouched — the source picker still works for the channels that stayed.
    expect(screen.getByRole('button', { name: 'Instagram' })).toBeInTheDocument()
    expect(
      screen.getByPlaceholderText('@handle or instagram.com/handle'),
    ).toBeInTheDocument()
  })

  it('ENG-1332 — shows the picture and website colours once, each labelled with where it came from', async () => {
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          assets: [],
          runs: [],
          visualIdentity: {
            palette: ['#112233'],
            website_signal: {
              url: 'https://example.com',
              title: 'Example',
              description: null,
              colors: ['#aabbcc', '#ddeeff'],
              fonts: ['Sora'],
              tokens: { '--brand-primary': '#aabbcc' },
              extracted_at: '2026-08-17T10:00:00.000Z',
            },
          },
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch

    render(<BrandSources workspaceId={WS} view="identity" />)

    await waitFor(() => expect(screen.getByLabelText('#aabbcc, from their website')).toBeInTheDocument())
    expect(screen.getByLabelText('#112233, from their pictures')).toBeInTheDocument()
    expect(screen.getByText('Learned from their pictures and their website.')).toBeInTheDocument()
    expect(screen.queryByText(/Declared typefaces:/)).not.toBeInTheDocument()
    expect(screen.queryByText('Sora')).not.toBeInTheDocument()
  })

  it('ENG-1332 — says when colours set by hand earlier still apply', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ assets: [], runs: [], visualIdentity: { palette: ['#112233'] } }), { status: 200 })) as unknown as typeof fetch
    render(<BrandSources workspaceId={WS} view="identity" colorOverrides={{ primary: '#df5216', text: '#171717' }} />)
    expect(await screen.findByText(/2 colours were set by hand earlier and still apply/)).toBeInTheDocument()
  })

  it('uploads the primary logo unchanged and labels it as a logo asset', async () => {
    let uploadedForm: FormData | null = null
    global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const requestUrl = String(url)
      if ((init?.method ?? 'GET') === 'POST' && requestUrl.includes('/brand-kit/assets')) {
        uploadedForm = init?.body as FormData
        return new Response(JSON.stringify({ success: true, kind: 'logo' }), { status: 200 })
      }
      return new Response(JSON.stringify({ assets: [], runs: [], visualIdentity: null }), { status: 200 })
    }) as unknown as typeof fetch

    // ENG-1332 — the logo lives on the Identity view.
    render(<BrandSources workspaceId={WS} view="identity" />)
    // The logo input is the single-file one, not a multiple-file references input.
    const input = document.querySelector('input[type="file"][accept="image/png,image/jpeg,image/webp,image/gif"]:not([multiple])') as HTMLInputElement
    const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'brand-logo.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [logo] } })

    await waitFor(() => expect(uploadedForm).not.toBeNull())
    expect(uploadedForm!.get('kind')).toBe('logo')
    const uploadedLogo = uploadedForm!.get('file') as File
    expect(uploadedLogo.name).toBe(logo.name)
    expect(uploadedLogo.type).toBe(logo.type)
    expect(uploadedLogo.size).toBe(logo.size)
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Primary logo updated')
  })

  it('immediately reconciles a newly started scrape so localhost does not depend on a webhook', async () => {
    const calls: Array<{ url: string; method: string }> = []
    global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const requestUrl = String(url)
      const method = init?.method ?? 'GET'
      calls.push({ url: requestUrl, method })

      if (method === 'GET' && requestUrl.endsWith('/brand-kit')) {
        return new Response(JSON.stringify({ brandKit: { id: 'kit-1' } }), { status: 200 })
      }
      if (method === 'POST' && requestUrl === '/api/brand-kits/kit-1/ingest') {
        return new Response(JSON.stringify({ ingestRunId: 'run-new', externalRunId: 'apify-new' }), {
          status: 202,
        })
      }
      if (method === 'POST' && requestUrl.includes('/ingest-runs/reconcile')) {
        return new Response(JSON.stringify({ ok: true, checked: 1, active: 1 }), { status: 200 })
      }
      if (method === 'GET' && requestUrl.includes('/brand-kit/assets')) {
        return new Response(JSON.stringify({ assets: [], runs: [], visualIdentity: null }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch

    render(<BrandSources workspaceId={WS} />)
    fireEvent.change(screen.getByPlaceholderText('@handle or instagram.com/handle'), {
      target: { value: 'https://www.instagram.com/beritaks/?hl=en' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add source' }))

    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.method === 'POST' && call.url.includes('/ingest-runs/reconcile'),
        ),
      ).toBe(true),
    )
  })

  it('renders the tiles, dimming the not-usable one with an "AI ref off" badge (R15)', async () => {
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText(/2 images from 2 sources/)).toBeInTheDocument())
    expect(screen.getByText('AI ref off')).toBeInTheDocument()
    expect(screen.getByText(/1 AI refs off/)).toBeInTheDocument()
  })

  it('reports saved image count instead of the actor dataset-row count', async () => {
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          assets: [],
          runs: [
            {
              id: 'run-1',
              source_type: 'instagram',
              source_ref: 'https://www.instagram.com/beritaks/',
              status: 'completed',
              item_count: 1,
              failure_reason: null,
              image_mirrored_count: 12,
              image_reused_count: 1,
              created_at: '2026-08-04T10:00:00.000Z',
            },
          ],
          visualIdentity: null,
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch

    render(<BrandSources workspaceId={WS} />)

    await waitFor(() =>
      expect(
        screen.getByText('instagram "https://www.instagram.com/beritaks/" — 13 images saved'),
      ).toBeInTheDocument(),
    )
  })

  it('groups carousel slides in actor order without duplicating them in the flat gallery', async () => {
    const slides = [
      {
        ...ASSETS[0],
        id: 'slide-1',
        source: {
          ingestRunId: 'run-1',
          postUrl: 'https://instagram.com/p/CAROUSEL01/',
          postKey: 'post-1',
          timestamp: '2026-07-27T10:00:00.000Z',
          caption: 'Carousel',
          slideIndex: 0,
          slideCount: 2,
        },
      },
      {
        ...ASSETS[1],
        id: 'slide-2',
        usable: true,
        source: {
          ingestRunId: 'run-1',
          postUrl: 'https://instagram.com/p/CAROUSEL01/',
          postKey: 'post-1',
          timestamp: '2026-07-27T10:00:00.000Z',
          caption: 'Carousel',
          slideIndex: 1,
          slideCount: 2,
        },
      },
    ]
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          assets: slides,
          carousels: [
            {
              ingestRunId: 'run-1',
              postUrl: 'https://instagram.com/p/CAROUSEL01/',
              postKey: 'post-1',
              timestamp: '2026-07-27T10:00:00.000Z',
              caption: 'Carousel',
              slideCount: 2,
              slides,
            },
          ],
          runs: [],
          visualIdentity: null,
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch

    render(<BrandSources workspaceId={WS} />)

    await waitFor(() => expect(screen.getByText('Instagram carousel · 2 of 2 slides')).toBeInTheDocument())
    expect(screen.getAllByRole('img')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'View post' })).toHaveAttribute(
      'href',
      'https://instagram.com/p/CAROUSEL01/',
    )
    expect(screen.queryByText('Single-image styles and references')).not.toBeInTheDocument()
  })

  // ENG-706 — a reference slide with no words makes the matching output slide picture-only; the
  // Look screen says so after the scan and again on the selected style's row after a reload.
  describe('warns when a selected style has a text-free slide (ENG-706)', () => {
    const carouselSlides = () => [1, 2, 3].map((n) => ({
      ...ASSETS[0],
      id: `slide-${n}`,
      usable: true,
      source: {
        ingestRunId: 'run-1', postUrl: 'https://instagram.com/p/LOVIN01/', postKey: 'post-1',
        timestamp: '2026-07-27T10:00:00.000Z', caption: 'Lovin', slideIndex: n - 1, slideCount: 3,
      },
    }))
    const carouselPayload = (visualIdentity: unknown) => ({
      assets: carouselSlides(),
      carousels: [{
        ingestRunId: 'run-1', postUrl: 'https://instagram.com/p/LOVIN01/', postKey: 'post-1',
        timestamp: '2026-07-27T10:00:00.000Z', caption: 'Lovin', slideCount: 3, slides: carouselSlides(),
      }],
      runs: [],
      visualIdentity,
    })
    // Spelled the way the renderer reads a READY profile: a kind, a per-entry analysed layout with
    // both slots, and archetypes with both slots.
    const slots = (headline: string, body: string) => ({ headline: { presence: headline }, body: { presence: body } })
    const layout = (headline: string, body: string) => ({ headlineSlot: { presence: headline }, bodySlot: { presence: body } })
    const profileWith = (slide2: 'texted' | 'textFree') => ({
      layoutAnalysisVersion: 9,
      referenceKind: 'complete_carousel',
      referenceAssetIds: ['slide-1', 'slide-2', 'slide-3'],
      referenceAnalysis: { slides: [{ components: [{ role: 'headline' }] }] },
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover', layout: layout('required', 'optional') },
        { position: 2, archetypeId: 'slide-two', slideClass: 'content', layout: slide2 === 'textFree' ? layout('forbidden', 'forbidden') : layout('required', 'optional') },
        { position: 3, archetypeId: 'closer', slideClass: 'closing', layout: layout('forbidden', 'forbidden') },
      ],
      slideArchetypes: [
        { id: 'cover', role: 'cover', slots: slots('required', 'optional') },
        { id: 'slide-two', role: 'photo_explainer', slots: slide2 === 'textFree' ? slots('forbidden', 'forbidden') : slots('required', 'optional') },
        { id: 'closer', role: 'close_cta', slots: slots('forbidden', 'forbidden') },
      ],
    })
    const NOTE = 'Slide 2 of this style carries no text — the matching output slide will be picture-only.'

    function mockCarouselFetch(scanProfile: unknown, visualIdentity: unknown = null) {
      global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url)
        const method = init?.method ?? 'GET'
        if (method === 'GET' && u.includes('/brand-kit/assets')) {
          return new Response(JSON.stringify(carouselPayload(visualIdentity)), { status: 200 })
        }
        if (method === 'PATCH') {
          const body = init?.body ? JSON.parse(String(init.body)) : {}
          return new Response(JSON.stringify({ success: true, ...body }), { status: 200 })
        }
        if (method === 'POST' && u.endsWith('/brand-kit/style-analysis')) {
          return new Response(JSON.stringify({ status: 'ready', profile: scanProfile }), { status: 200 })
        }
        return new Response('{}', { status: 200 })
      }) as unknown as typeof fetch
    }

    it('names slide 2 under the scan result when its archetype forbids a headline', async () => {
      mockCarouselFetch(profileWith('textFree'))
      render(<BrandSources workspaceId={WS} />)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Use this style' })).toBeInTheDocument())

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use this style' })) })

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Style ready — 1 visual component detected.'))
      // Once under the status line, once on the selected style's row.
      expect(screen.getAllByRole('note').map((n) => n.textContent)).toEqual([NOTE, NOTE])
    })

    it('says nothing for a fully-texted carousel', async () => {
      mockCarouselFetch(profileWith('texted'))
      render(<BrandSources workspaceId={WS} />)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Use this style' })).toBeInTheDocument())

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use this style' })) })

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Style ready — 1 visual component detected.'))
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
    })

    it('is still there after a reload — read from the stored profile on the selected style\'s row', async () => {
      mockCarouselFetch(profileWith('textFree'), {
        style_reference_asset_ids: ['slide-1', 'slide-2', 'slide-3'],
        style_reference_kind: 'complete_carousel',
        carousel_style_profile: profileWith('textFree'),
      })
      render(<BrandSources workspaceId={WS} />)

      await waitFor(() => expect(screen.getByRole('button', { name: 'Selected style' })).toBeInTheDocument())
      // At the top of the references (the selected row sits inside a collapsed group on a reload)
      // and on the row itself; no scan-time status line.
      expect(screen.getAllByRole('note').map((n) => n.textContent)).toEqual([NOTE, NOTE])
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('names the PICTURE the operator sees and the OUTPUT slide it costs when a switched-off picture shifts the numbering', async () => {
      // Slide 2 is switched off for AI, so the selection is [slide-1, slide-3]: profile position 2
      // is the third picture in the row, and output slide 2 is the one that goes picture-only.
      const slides = carouselSlides().map((slide) => (slide.id === 'slide-2' ? { ...slide, usable: false } : slide))
      const profile = {
        ...profileWith('textFree'),
        referenceKind: 'partial_carousel',
        referenceAssetIds: ['slide-1', 'slide-3'],
        referenceSequence: [
          { position: 1, archetypeId: 'cover', slideClass: 'cover', layout: layout('required', 'optional') },
          { position: 2, archetypeId: 'slide-two', slideClass: 'content', layout: layout('forbidden', 'forbidden') },
        ],
      }
      global.fetch = vi.fn(async () => new Response(JSON.stringify({
        assets: slides,
        carousels: [{
          ingestRunId: 'run-1', postUrl: 'https://instagram.com/p/LOVIN01/', postKey: 'post-1',
          timestamp: '2026-07-27T10:00:00.000Z', caption: 'Lovin', slideCount: 3, slides,
        }],
        runs: [],
        visualIdentity: { style_reference_asset_ids: ['slide-1', 'slide-3'], style_reference_kind: 'partial_carousel', carousel_style_profile: profile },
      }), { status: 200 })) as unknown as typeof fetch
      render(<BrandSources workspaceId={WS} />)

      await waitFor(() => expect(screen.getByRole('button', { name: 'Selected style' })).toBeInTheDocument())
      for (const note of screen.getAllByRole('note')) {
        expect(note).toHaveTextContent('Picture 3 of this style carries no text — output slide 2 will be picture-only.')
      }
    })

    it('a new selection drops the previous style\'s note at once — the old profile does not outlive it', async () => {
      // A fully-texted carousel is selected while the stored profile (from an earlier style) has a
      // text-free slide; the scan for the new style then fails. No note may survive from the old one.
      global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url)
        const method = init?.method ?? 'GET'
        if (method === 'GET' && u.includes('/brand-kit/assets')) {
          return new Response(JSON.stringify(carouselPayload({
            style_reference_asset_ids: ['other-1', 'other-2'], style_reference_kind: 'complete_carousel',
            carousel_style_profile: profileWith('textFree'),
          })), { status: 200 })
        }
        if (method === 'PATCH') {
          const body = init?.body ? JSON.parse(String(init.body)) : {}
          return new Response(JSON.stringify({ success: true, ...body }), { status: 200 })
        }
        if (method === 'POST' && u.endsWith('/brand-kit/style-analysis')) {
          return new Response(JSON.stringify({ error: 'scan failed' }), { status: 422 })
        }
        return new Response('{}', { status: 200 })
      }) as unknown as typeof fetch
      render(<BrandSources workspaceId={WS} />)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Use this style' })).toBeInTheDocument())
      // Before the click the OLD style is the selected one, so its note shows once at the top of
      // the references — and not on this carousel's row, which is not the selected style.
      expect(screen.getAllByRole('note')).toHaveLength(1)

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use this style' })) })

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('layout analysis failed'))
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
    })
  })

  it('lets an ungrouped image become an explicit one-slide style', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)

    await waitFor(() =>
      expect(screen.getAllByText('Single-image styles and references')[0]).toBeInTheDocument(),
    )
    // ENG-705 — only the tile that is on offers "Use as style"; a-2 is switched off for AI.
    const styleButtons = screen.getAllByRole('button', { name: 'Use as style' })
    expect(styleButtons).toHaveLength(1)

    await act(async () => {
      fireEvent.click(styleButtons[0])
    })

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.method === 'PATCH' &&
            JSON.stringify(call.body) ===
              JSON.stringify({
                style_reference_asset_ids: ['a-1'],
                style_reference_slide_count: 1,
                style_reference_complete: true,
                style_reference_kind: 'single_image_seed',
              }),
        ),
      ).toBe(true),
    )
    expect(screen.getByRole('button', { name: 'Selected style' })).toBeInTheDocument()
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Selected style' }))
    expect(screen.getByRole('button', { name: 'Rescan' })).toBeInTheDocument()
    fireEvent.mouseLeave(screen.getByRole('button', { name: 'Rescan' }))
    expect(screen.getByRole('button', { name: 'Selected style' })).toBeInTheDocument()
    expect(calls.some((call) =>
      call.method === 'POST' && call.url.endsWith('/brand-kit/style-analysis'),
    )).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('Style ready — 1 visual component detected.')
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
      expect.stringMatching(/single-image style selected/i),
    )
  })

  it('assigns independent cover and content seeds while declaring an ending fallback', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)

    const cover = await screen.findByRole('combobox', { name: 'Style role for a-1' })
    fireEvent.change(cover, { target: { value: 'cover' } })
    await waitFor(() => expect(calls.some((call) =>
      call.method === 'PATCH' &&
      (call.body as { style_reference_kind?: string })?.style_reference_kind === 'multi_seed_set'
    )).toBe(true))

    // ENG-705 — a-2 is switched off for AI, so it has no role control until its eye is turned
    // back on; turning it on re-enables the control.
    expect(screen.queryByRole('combobox', { name: 'Style role for a-2' })).not.toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByTitle('Allow AI image generation to use this raw image'))
    })
    const content = await screen.findByRole('combobox', { name: 'Style role for a-2' })
    await waitFor(() => expect(content).not.toBeDisabled())
    fireEvent.change(content, { target: { value: 'content' } })
    await waitFor(() => expect(calls.some((call) =>
      call.method === 'PATCH' &&
      JSON.stringify((call.body as { style_reference_assignments?: unknown }).style_reference_assignments) ===
        JSON.stringify([
          { asset_id: 'a-1', slide_class: 'cover' },
          { asset_id: 'a-2', slide_class: 'content' },
        ])
    )).toBe(true))

    expect(screen.getAllByText(/Missing roles use brand-safe fallback layouts/i)[0]).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Rescan styles' })[0]).toBeInTheDocument()
  })

  it('the usable toggle PATCHes is_usable and flips the tile optimistically (R17)', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTitle('Exclude from AI image generation; HTML/CSS style analysis still uses it'))

    await act(async () => {
      fireEvent.click(screen.getByTitle('Exclude from AI image generation; HTML/CSS style analysis still uses it'))
    })

    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.method === 'PATCH' && JSON.stringify(c.body) === JSON.stringify({ id: 'a-1', is_usable: false }),
        ),
      ).toBe(true),
    )
    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/off/i)),
    )
  })

  it('delete requires the inline confirm, shows the past-posts copy, then removes the tile (R16)', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getAllByTitle('Delete this reference'))

    // First click ARMS — no DELETE yet, the confirm copy appears.
    await act(async () => {
      fireEvent.click(screen.getAllByTitle('Delete this reference')[0])
    })
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getByText(/past posts keep their images/i)).toBeInTheDocument()

    // Confirm deletes.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    })
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'DELETE' && JSON.stringify(c.body) === JSON.stringify({ id: 'a-1' })),
      ).toBe(true),
    )
    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/past posts are unaffected/i)),
    )
  })

  it('"Keep" disarms the confirm without deleting', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getAllByTitle('Delete this reference'))
    await act(async () => {
      fireEvent.click(screen.getAllByTitle('Delete this reference')[0])
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /keep/i }))
    })
    expect(screen.queryByText(/past posts keep their images/i)).not.toBeInTheDocument()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('empty state renders when the kit has no references', async () => {
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ assets: [], runs: [], visualIdentity: null }), { status: 200 }),
    ) as unknown as typeof fetch
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText(/No references yet/)).toBeInTheDocument())
  })
})

/**
 * ENG-481 round 2 — references are grouped by SOURCE, one collapsed row each, with a Remove that
 * confirms inline and names what goes. "Uploaded by you" is its own row.
 */
describe('references grouped by source (ENG-481 round 2)', () => {
  const GROUPED = {
    assets: [
      { id: 'ig-1', url: 'https://signed/ig-1.jpg', kind: 'image', sourceUrl: null, ingestRunId: 'run-ig', uploaded: false, usable: true, width: null, height: null },
      { id: 'ig-2', url: 'https://signed/ig-2.jpg', kind: 'image', sourceUrl: null, ingestRunId: 'run-ig', uploaded: false, usable: true, width: null, height: null },
      { id: 'up-1', url: 'https://signed/up-1.jpg', kind: 'image', sourceUrl: null, ingestRunId: null, uploaded: true, usable: true, width: null, height: null },
    ],
    runs: [],
    visualIdentity: null,
    sources: [
      { key: 'instagram:@takaful', sourceType: 'instagram', sourceRef: '@takaful', runIds: ['run-ig'], assetIds: ['ig-1', 'ig-2'], latestRunAt: '2026-08-12T10:00:00.000Z', latestStatus: 'completed' },
    ],
    uploads: { assetIds: ['up-1'] },
  }

  function mockGroupedFetch(options: { inSets?: number; removed?: number; kept?: number; inStyle?: number } = {}) {
    const calls: Array<{ url: string; method: string; body?: unknown }> = []
    global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (method === 'DELETE') {
        const parsed = init?.body ? JSON.parse(String(init.body)) : {}
        // The dry run and the real removal answer the same numbers — that is the point of asking
        // the same pass twice.
        return new Response(
          JSON.stringify({ success: true, removed: options.removed ?? 2, kept: options.kept ?? 1, inSets: options.inSets ?? 0, inStyle: options.inStyle ?? 0, storageFailures: 0, ...(parsed.dryRun ? { dryRun: true } : {}) }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify(GROUPED), { status: 200 })
    }) as unknown as typeof fetch
    return { calls }
  }

  it('renders one row per source with its label and count, and one for uploads', async () => {
    mockGroupedFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('reference-group-instagram:@takaful')).toBeInTheDocument())
    expect(screen.getByTestId('reference-group-instagram:@takaful')).toHaveTextContent('@takaful')
    expect(screen.getByTestId('reference-group-instagram:@takaful')).toHaveTextContent('2 images')
    expect(screen.getByTestId('reference-group-uploads')).toHaveTextContent('Uploaded by you')
    expect(screen.getByTestId('reference-group-uploads')).toHaveTextContent('1 image')
    expect(screen.queryByTestId('reference-group-other')).toBeNull()
    // Collapsed by default: ten sources are ten short rows, not ten rows of images.
    for (const details of document.querySelectorAll('details[data-testid^="reference-group-"]')) {
      expect((details as HTMLDetailsElement).open).toBe(false)
    }
  })

  // ENG-772 — the server carries every picture up to a ceiling it names; past it the screen says
  // so, instead of presenting a page as the whole workspace ("121 images from 3 sources" over 477).
  it('says when the workspace holds more pictures than the page lists — and stays quiet otherwise', async () => {
    mockGroupedFetch()
    const { unmount } = render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByTestId('reference-group-instagram:@takaful')).toBeInTheDocument())
    expect(screen.queryByText(/more pictures than this page lists/)).toBeNull()
    unmount()

    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ...GROUPED, truncated: true }), { status: 200 }),
    ) as unknown as typeof fetch
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText(/more pictures than this page lists/)).toBeInTheDocument())
  })

  it('"Remove source" confirms inline, names the count and the past-posts rule, then sends the source', async () => {
    const { calls } = mockGroupedFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('reference-group-instagram:@takaful'))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove source' }))
    })
    // Arming asks the server what would go; it must not delete anything yet.
    const destructive = (c: { method: string; body?: unknown }) =>
      c.method === 'DELETE' && !(c.body as { dryRun?: boolean } | undefined)?.dryRun
    expect(calls.some(destructive)).toBe(false)
    expect(calls.some((c) => c.method === 'DELETE' && (c.body as { dryRun?: boolean }).dryRun)).toBe(true)
    // The count in the confirm is the SERVER's, not the gallery's.
    expect(screen.getByText(/Remove @takaful and the 2 images it brought in/)).toBeInTheDocument()
    expect(screen.getByText(/1 image shared with another source will stay/)).toBeInTheDocument()
    expect(screen.getByText(/past posts keep their images/i)).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^remove$/i }))
    })
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === 'DELETE' &&
            JSON.stringify(c.body) === JSON.stringify({ source: { sourceType: 'instagram', sourceRef: '@takaful' } }),
        ),
      ).toBe(true),
    )
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/Removed 2 references/)))
  })

  // ENG-807 — a set slide is never collateral of a bulk removal; the confirm and the toast say
  // how many stay, and how to remove them on purpose.
  it('says how many set pictures stay, in the confirm and in the toast — and stays quiet when none do', async () => {
    mockGroupedFetch({ inSets: 3 })
    const { unmount } = render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('reference-group-uploads'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove all' }))
    })
    expect(screen.getByText(/3 images in a set will stay\. To remove them, take them out of the set first\./)).toBeInTheDocument()
    // The confirm lives inside the collapsed row: arming must open it, or the text is invisible.
    expect((screen.getByTestId('reference-group-uploads') as HTMLDetailsElement).open).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^remove$/i }))
    })
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/3 images in a set stayed/)))
    unmount()

    mockGroupedFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('reference-group-uploads'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove all' }))
    })
    expect(screen.queryByText(/in a set will stay/)).toBeNull()
  })

  // ENG-804 — one button for the loose pile, with the server's count and a style warning.
  it('"Clear old loose pictures" asks the server first, warns about the chosen style, then deletes', async () => {
    const { calls } = mockGroupedFetch({ removed: 7, inStyle: 2 })
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('clear-loose'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear old loose pictures' }))
    })
    expect(calls.some((c) => c.method === 'DELETE' && JSON.stringify(c.body) === JSON.stringify({ loose: true, dryRun: true }))).toBe(true)
    expect(screen.getByText(/Delete 7 old loose pictures\? Your sets, logo and Instagram accounts stay/)).toBeInTheDocument()
    expect(screen.getByText(/2 of them are in your chosen style/)).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    })
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && JSON.stringify(c.body) === JSON.stringify({ loose: true }))).toBe(true))
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/Cleared 7 old pictures/)))
  })

  it('when there is nothing to clear or remove, says so and offers only Close', async () => {
    mockGroupedFetch({ removed: 0, kept: 0, inSets: 12 })
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('clear-loose'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear old loose pictures' }))
    })
    expect(screen.getByText(/Nothing to clear/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    })
    // ENG-807 leftover — "Remove all" with nothing to remove no longer asks "Remove 0 …?".
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove all' }))
    })
    expect(screen.getByText(/Nothing to remove here\./)).toBeInTheDocument()
    expect(screen.getByText(/12 images in a set stay/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^remove$/i })).toBeNull()
  })

  it('"Remove all" on the uploads row sends the uploads flag', async () => {
    const { calls } = mockGroupedFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('reference-group-uploads'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove all' }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^remove$/i }))
    })
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && JSON.stringify(c.body) === JSON.stringify({ uploads: true }))).toBe(true),
    )
  })

  it('"Keep" disarms without sending anything', async () => {
    const { calls } = mockGroupedFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('reference-group-instagram:@takaful'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove source' }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^keep$/i }))
    })
    expect(screen.queryByText(/it brought in/)).toBeNull()
    expect(
      calls.some((c) => c.method === 'DELETE' && !(c.body as { dryRun?: boolean } | undefined)?.dryRun),
    ).toBe(false)
  })

  it('reports the removal from the rows alone — the files go after the response and any leftover is swept (ENG-710)', async () => {
    global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method === 'DELETE') {
        return new Response(JSON.stringify({ success: true, removed: 2, kept: 0 }), { status: 200 })
      }
      return new Response(JSON.stringify(GROUPED), { status: 200 })
    }) as unknown as typeof fetch

    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTestId('reference-group-instagram:@takaful'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove source' }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^remove$/i }))
    })
    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Removed 2 references.'))
    expect(vi.mocked(toast.warning)).not.toHaveBeenCalled()
  })
})
