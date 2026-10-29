/**
 * U6 (plan 2026-07-22-004, R15/R16/R17) — the BrandSources management surface: per-tile usable
 * toggle (soft exclusion), delete behind an inline confirm with the "past posts unaffected"
 * copy, the dimmed "AI ref off" state, and the empty state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react'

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
  window.location.hash = '#sources'
  vi.clearAllMocks()
  mockFetch()
})
// ENG-1332 — the pictures live in the References panel (was "Sources & pictures"); #sources opens it.
afterEach(() => { vi.restoreAllMocks(); window.location.hash = '' })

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

  it('ENG-1566 — a slot the brand book filled is not "set by hand", before the page reloads', async () => {
    const book = {
      status: 'ready', readingId: 'r1', error: null, updatedAt: '2026-10-29T00:00:00Z',
      document: { knowledgeItemId: 'k1', title: 'Book.pdf', pageCount: 2, fileUrl: null },
      values: [{
        id: 'c0', kind: 'colour', page: 1, reliability: 'read', decision: { state: 'accepted', at: '2026-10-29T00:00:00Z' },
        colour: { name: 'Coral', hex: '#D35152', rgb: null, cmyk: null, pantone: null, role: 'primary', read: 'printed', appliedAs: 'primary' },
      }],
    }
    global.fetch = vi.fn(async (url: string | URL | Request) => String(url).includes('/brand-kit/brand-book')
      ? new Response(JSON.stringify(book), { status: 200 })
      : new Response(JSON.stringify({ assets: [], runs: [], visualIdentity: { palette: ['#112233'] } }), { status: 200 })) as unknown as typeof fetch
    // The page still carries the old hand-set primary: the book's Coral replaced it a moment ago.
    render(<BrandSources workspaceId={WS} view="identity" colorOverrides={{ primary: '#df5216', text: '#171717' }} />)
    expect(await screen.findByText(/1 colour was set by hand earlier and still applies/)).toBeInTheDocument()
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
    // The logo input is the single-file one, not a multiple-file references input. The Identity
    // view shows a loading line until the first read lands, so wait for the input.
    const LOGO_INPUT = 'input[type="file"][accept="image/png,image/jpeg,image/webp,image/gif"]:not([multiple])'
    await waitFor(() => expect(document.querySelector(LOGO_INPUT)).not.toBeNull())
    const input = document.querySelector(LOGO_INPUT) as HTMLInputElement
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
        screen.getByText('instagram "https://www.instagram.com/beritaks/": 13 images saved'),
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
  // Look screen says so after the scan and again after a reload. ENG-1332 — a style is picked
  // through a set's "Use this style"; the note sits in that set's open card, or under the gallery
  // when no card is open.
  describe('warns when a selected style has a text-free slide (ENG-706)', () => {
    const SET_ID = '22222222-2222-2222-2222-222222222222'
    const slideAssets = () => [1, 2, 3].map((n) => ({ ...ASSETS[0], id: `slide-${n}`, usable: true }))
    const styleSet = {
      id: SET_ID, name: 'Lovin', origin: 'upload', sourcePostUrl: null, ingestRunId: null, createdAt: 't', updatedAt: 't',
      items: [
        { assetId: 'slide-1', position: 0, role: 'cover', enabled: true, restoredFromGrader: false },
        { assetId: 'slide-2', position: 1, role: null, enabled: true, restoredFromGrader: false },
        { assetId: 'slide-3', position: 2, role: 'closing', enabled: true, restoredFromGrader: false },
      ],
    }
    const setPayload = (visualIdentity: unknown) => ({ assets: slideAssets(), referenceSets: [styleSet], runs: [], visualIdentity })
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
    const NOTE = 'Slide 2 of this style carries no text, so the matching output slide will be picture-only.'
    const SELECTED_SET = {
      style_reference_asset_ids: ['slide-1', 'slide-2', 'slide-3'],
      style_reference_kind: 'reference_set',
      style_reference_set_id: SET_ID,
    }

    function mockSetFetch(scan: { profile?: unknown; fail?: boolean }, visualIdentity: unknown = null) {
      global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url)
        const method = init?.method ?? 'GET'
        if (method === 'GET' && u.includes('/brand-kit/assets')) {
          return new Response(JSON.stringify(setPayload(visualIdentity)), { status: 200 })
        }
        if (method === 'PATCH') {
          // A set is selected by id; the server answers with the selection it derived.
          return new Response(JSON.stringify({ success: true, ...SELECTED_SET, style_reference_slide_count: 3, style_reference_complete: true }), { status: 200 })
        }
        if (method === 'POST' && u.endsWith('/brand-kit/style-analysis')) {
          return scan.fail
            ? new Response(JSON.stringify({ error: 'scan failed' }), { status: 422 })
            : new Response(JSON.stringify({ status: 'ready', profile: scan.profile }), { status: 200 })
        }
        return new Response('{}', { status: 200 })
      }) as unknown as typeof fetch
    }
    // The set card lives on the page itself; keep the library panel shut.
    beforeEach(() => { window.location.hash = '' })
    async function useSetAsStyle() {
      fireEvent.click(await screen.findByTestId(`style-thumb-${SET_ID}`))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use this style' })) })
    }

    it('names slide 2 in the chosen style\'s card after the scan when its archetype forbids a headline', async () => {
      mockSetFetch({ profile: profileWith('textFree') })
      render(<BrandSources workspaceId={WS} />)
      await useSetAsStyle()

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Style ready: 1 visual component detected.'))
      // Once, on the open card of the style just chosen — not again under the gallery.
      expect(screen.getAllByRole('note').map((n) => n.textContent)).toEqual([NOTE])
      expect(within(screen.getByTestId('open-style')).getByRole('note')).toHaveTextContent(NOTE)
    })

    it('says nothing for a fully-texted style', async () => {
      mockSetFetch({ profile: profileWith('texted') })
      render(<BrandSources workspaceId={WS} />)
      await useSetAsStyle()

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Style ready: 1 visual component detected.'))
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
    })

    it('is still there after a reload — under the gallery, and on the card once it is opened', async () => {
      mockSetFetch({}, { ...SELECTED_SET, carousel_style_profile: profileWith('textFree') })
      render(<BrandSources workspaceId={WS} />)

      await waitFor(() => expect(screen.getByTestId(`style-thumb-${SET_ID}`)).toHaveTextContent('In use'))
      expect(screen.getAllByRole('note').map((n) => n.textContent)).toEqual([NOTE])
      expect(screen.queryByRole('status')).not.toBeInTheDocument()

      // Opening the chosen style moves the note onto its card: still said once.
      fireEvent.click(screen.getByTestId(`style-thumb-${SET_ID}`))
      expect(screen.getAllByRole('note').map((n) => n.textContent)).toEqual([NOTE])
      expect(within(screen.getByTestId('open-style')).getByRole('note')).toHaveTextContent(NOTE)
    })

    it('names the PICTURE the operator sees and the OUTPUT slide it costs when a switched-off picture shifts the numbering', async () => {
      // A scraped carousel chosen before the gallery had sets ("Picked pictures"). Slide 2 is
      // switched off for AI, so the selection is [slide-1, slide-3]: profile position 2 is the
      // third picture in the row, and output slide 2 is the one that goes picture-only.
      const slides = [1, 2, 3].map((n) => ({
        ...ASSETS[0],
        id: `slide-${n}`,
        usable: n !== 2,
        source: {
          ingestRunId: 'run-1', postUrl: 'https://instagram.com/p/LOVIN01/', postKey: 'post-1',
          timestamp: '2026-07-27T10:00:00.000Z', caption: 'Lovin', slideIndex: n - 1, slideCount: 3,
        },
      }))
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

      const PICTURE_NOTE = 'Picture 3 of this style carries no text, so output slide 2 will be picture-only.'
      const loose = await screen.findByTestId('style-thumb-loose')
      expect(loose).toHaveTextContent('In use')
      expect(loose).toHaveTextContent('2 slides')
      await waitFor(() => expect(screen.getByRole('note')).toHaveTextContent(PICTURE_NOTE))

      // The carousel's own row in the library says the same.
      fireEvent.click(screen.getByRole('button', { name: 'References' }))
      const library = await screen.findByTestId('reference-library')
      expect(within(library).getByRole('note')).toHaveTextContent(PICTURE_NOTE)
    })

    it('a new selection drops the previous style\'s note at once — the old profile does not outlive it', async () => {
      // A fully-texted set is chosen while the stored profile (from an earlier style) has a
      // text-free slide; the scan for the new style then fails. No note may survive from the old one.
      mockSetFetch({ fail: true }, {
        style_reference_asset_ids: ['other-1', 'other-2'], style_reference_kind: 'complete_carousel',
        carousel_style_profile: profileWith('textFree'),
      })
      render(<BrandSources workspaceId={WS} />)
      // Before the click the OLD style is the chosen one, so its note shows under the gallery.
      await waitFor(() => expect(screen.getAllByRole('note')).toHaveLength(1))

      await useSetAsStyle()

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('layout analysis failed'))
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
      // Closing the card does not bring the old note back under the gallery.
      fireEvent.click(within(screen.getByTestId('open-style')).getByRole('button', { name: 'Done' }))
      expect(screen.queryByTestId('open-style')).not.toBeInTheDocument()
      expect(screen.queryByRole('note')).not.toBeInTheDocument()
    })
  })

  it('the eye turns a switched-off picture back on for AI', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTitle('Allow AI image generation to use this raw image'))

    await act(async () => {
      fireEvent.click(screen.getByTitle('Allow AI image generation to use this raw image'))
    })

    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PATCH' && JSON.stringify(c.body) === JSON.stringify({ id: 'a-2', is_usable: true }))).toBe(true),
    )
    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Reference enabled for future AI image generation'),
    )
    expect(screen.queryByText('AI ref off')).not.toBeInTheDocument()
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
    await waitFor(() => expect(screen.getByText(/No pictures yet\. Add their Instagram or a post link above/)).toBeInTheDocument())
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
    // Scoped: the References panel has its own Close (the X).
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('clear-loose')).getByRole('button', { name: 'Close' }))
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
