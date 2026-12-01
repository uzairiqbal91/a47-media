/**
 * ENG-1544 round 3 (Fish's pick B, 24 Oct) — Brand Setup › Styles: "In use now" on top with one
 * card per kind, the library below behind a Carousels | Video switch, counts on the switch, and
 * the header action that belongs to the tab showing. Video carousels sit in the Carousels tab; the
 * Video tab is reels only; a set opens in a modal with Use this style.
 *
 * ENG-1560 (Fish's picks, 26 Oct): the top row is "Defaults"; the set in use is the image carousel
 * default; tags from the gallery contract show on the cards, filter the gallery, and are edited
 * in the open set ("Best for", Tags B).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))
vi.mock('@/lib/ai/image-compress', () => ({ compressToJpeg: vi.fn(), isHeicFile: vi.fn(async () => false) }))

import { StylesBoard } from '../StylesBoard'

const WS = 'ws-1'
const SET_A = '22222222-2222-4222-8222-222222222222'
const SET_B = '33333333-3333-4333-8333-333333333333'
const A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const B1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'

const asset = (id: string) => ({ id, url: `https://signed/${id}.jpg`, kind: 'image', sourceUrl: null, uploaded: true, usable: true, width: null, height: null, ingestRunId: null, source: null })
const set = (id: string, name: string, assetId: string) => ({
  id, name, origin: 'generated', sourcePostUrl: null, ingestRunId: null, createdAt: 't', updatedAt: 't',
  items: [{ assetId, position: 0, role: 'cover', enabled: true, restoredFromGrader: false }],
})

let calls: Array<{ url: string; tags: string[] }> = []
let coverCalls: Array<{ url: string; body: unknown }> = []
let failCover = false
let coverGate: Promise<void> | null = null
let previewFails = 0
let failTags = false
let withLook = false
const LOOK = '44444444-4444-4444-8444-444444444444'

function stubFetch() {
  calls = []
  coverCalls = []
  failCover = false
  coverGate = null
  previewFails = 0
  failTags = false
  withLook = false
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    if (url.includes('/brand-kit/assets')) {
      return reply({
        assets: [asset(A1), asset(B1)], carousels: [], runs: [], sources: [], uploads: { assetIds: [A1, B1] },
        referenceSets: [set(SET_A, 'Clean Arc', A1), set(SET_B, 'Aurum Story', B1)],
        visualIdentity: { style_reference_kind: 'reference_set', style_reference_set_id: SET_A, style_reference_asset_ids: [A1] },
      })
    }
    if (url.includes('/video-cover-preview')) {
      if (previewFails > 0) { previewFails -= 1; return new Response(JSON.stringify({ error: 'The cover could not be drawn.' }), { status: 500 }) }
      return reply({ cover: 'data:image/jpeg;base64,AAAA' })
    }
    if (url.includes('/brand-kit/style-sets')) {
      if (init?.method === 'POST') {
        coverCalls.push({ url, body: JSON.parse(String(init.body)) })
        if (coverGate) await coverGate
        if (failCover) return new Response(JSON.stringify({ error: 'nope' }), { status: 500 })
        return reply({ id: url.split('/').pop(), videoCover: true })
      }
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { tags: string[] }
        calls.push({ url, tags: body.tags })
        if (failTags) return new Response(JSON.stringify({ error: "Couldn't save the tags. Try again." }), { status: 500 })
        return reply({ id: url.split('/').pop(), tags: body.tags })
      }
      return reply({
        sets: [
          { id: SET_A, medium: 'carousel', kind: 'image_carousel', name: 'Clean Arc', cover: null, tags: ['Serious news', 'Data & numbers'], isDefault: true, suggestedTags: [], origin: 'generated', status: null, videoCover: false },
          { id: SET_B, medium: 'carousel', kind: 'image_carousel', name: 'Aurum Story', cover: null, tags: [], isDefault: false, suggestedTags: ['Business & markets'], origin: 'generated', status: null, videoCover: null },
          ...(withLook ? [{ id: LOOK, medium: 'video', kind: 'reel', name: 'Match day', cover: null, tags: [], isDefault: false, suggestedTags: ['Sports'], origin: 'learned', status: 'confirmed' }] : []),
        ],
        fixedTags: ['Breaking', 'Serious news', 'Uplifting', 'Sports', 'Business & markets', 'Tech', 'Explainer', 'Opinion', 'Lifestyle', 'Entertainment', 'Data & numbers', 'Promo'],
      })
    }
    if (url.includes('/brand-kit/video-styles')) {
      return reply({
        presets: [
          { id: 'evolving_reel', name: 'Evolving AI reel', format: 'reel', styleId: null, isDefault: true, subtitles: true, preview: null },
          { id: 'a47_reel', name: 'A47 reel', format: 'reel', styleId: null, isDefault: false, subtitles: true, preview: null },
          { id: 'cream_editorial', name: 'Cream editorial', format: 'carousel', styleId: null, isDefault: true, subtitles: false, preview: null },
        ],
        saved: withLook ? [{ id: LOOK, name: 'Match day', format: 'reel', origin: 'learned', isDefault: false, subtitles: true, preview: null }] : [],
        defaults: { carousel: { name: 'Cream editorial', styleId: null, house: true }, reel: { name: 'Evolving AI reel', styleId: null, house: true } },
      })
    }
    return reply({})
  }))
}

afterEach(() => { vi.unstubAllGlobals() })

describe('StylesBoard', () => {
  it('shows what is in use for each kind, and the library one kind at a time', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={{ providerKind: 'sample' }} />)

    await waitFor(() => expect(screen.getByTestId('in-use-carousel-card')).toHaveTextContent('Clean Arc'))
    expect(screen.getByTestId('in-use-carousel-card')).toHaveTextContent('Image carousels')
    await waitFor(() => expect(screen.getByTestId('in-use-reel-card')).toHaveTextContent('Evolving AI reel'))
    expect(screen.getByTestId('in-use-video-carousel-card')).toHaveTextContent('Cream editorial')
    expect(screen.getByTestId('in-use-video-carousel-card')).toHaveTextContent('Video carousels')

    // Carousels = 2 image sets + 1 video carousel look; Video = the 2 reel looks.
    await waitFor(() => expect(screen.getByTestId('styles-tab-carousels')).toHaveTextContent('Carousels3'))
    expect(screen.getByTestId('styles-tab-video')).toHaveTextContent('Video2')
    const carouselsPanel = document.getElementById('styles-panel-carousels')!
    expect(within(carouselsPanel).getByTestId('image-carousel-library')).toHaveTextContent('Image carousels')
    expect(within(carouselsPanel).getByTestId('video-carousel-library')).toHaveTextContent('Cream editorial')
    expect(within(document.getElementById('styles-panel-video')!).queryByText('Cream editorial')).toBeNull()
    const actions = screen.getByTestId('styles-actions')
    expect(within(actions).getByText('References')).toBeTruthy()
    expect(within(actions).getByTestId('style-set-new')).toHaveAttribute('href', `/w/${WS}/brand/style-sets`)
    expect(document.getElementById('styles-panel-video')).toHaveAttribute('hidden')

    // A set opens in a side panel with its use button.
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_B}`))
    const panel = await screen.findByTestId('open-style')
    expect(within(panel).getByRole('heading', { name: 'Aurum Story' })).toBeTruthy()
    expect(within(panel).getByRole('button', { name: 'Use as default' })).toBeTruthy()
    fireEvent.keyDown(panel, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('open-style')).toBeNull())

    // "Change" on the reel card opens the Video tab, whose header action is Learn a look.
    fireEvent.click(within(screen.getByTestId('in-use-reel-card')).getByRole('button', { name: 'Change default' }))
    expect(screen.getByTestId('styles-tab-video')).toHaveAttribute('aria-selected', 'true')
    expect(document.getElementById('styles-panel-carousels')).toHaveAttribute('hidden')
    // The hidden attribute loses to the panel's `flex`, so the class must hide it too.
    expect(document.getElementById('styles-panel-carousels')).toHaveClass('hidden')
    expect(document.getElementById('styles-panel-video')).not.toHaveClass('hidden')
    await waitFor(() => expect(within(screen.getByTestId('styles-actions')).getByTestId('video-learn-action')).toHaveTextContent('+ Learn a look'))
    expect(within(screen.getByTestId('styles-actions')).queryByText('References')).toBeNull()

    // "Change" on the video carousel card goes back to Carousels.
    fireEvent.click(within(screen.getByTestId('in-use-video-carousel-card')).getByRole('button', { name: 'Change default' }))
    expect(screen.getByTestId('styles-tab-carousels')).toHaveAttribute('aria-selected', 'true')
  })

  it('opens on the Video tab when the generator sends a reel here with #learn-reels', async () => {
    stubFetch()
    window.history.replaceState(null, '', '#learn-reels')
    try {
      render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
      await waitFor(() => expect(screen.getByTestId('styles-tab-video')).toHaveAttribute('aria-selected', 'true'))
      expect(document.getElementById('styles-panel-carousels')).toHaveClass('hidden')
    } finally {
      window.history.replaceState(null, '', window.location.pathname)
    }
  })

  it('keeps the set open when Escape cancels a rename, and shows a style reading only in its own set', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    fireEvent.click(await screen.findByTestId(`style-thumb-${SET_B}`))
    let panel = await screen.findByTestId('open-style')

    fireEvent.click(within(panel).getByTitle('Rename this set'))
    const input = within(panel).getByRole('textbox')
    input.focus()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.getByTestId('open-style')).toBeTruthy()
    expect(within(panel).queryByRole('textbox')).toBeNull()

    // Use set B: its reading shows in B, then not in A.
    fireEvent.click(within(panel).getByRole('button', { name: 'Use as default' }))
    await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('Style ready'))
    fireEvent.keyDown(panel, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('open-style')).toBeNull())
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_A}`))
    panel = await screen.findByTestId('open-style')
    expect(within(panel).getByRole('heading', { name: 'Clean Arc' })).toBeTruthy()
    expect(within(panel).queryByRole('status')).toBeNull()
  })

  it('gives a client the in-use cards without Change or library actions', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit={false} generator={null} />)
    await waitFor(() => expect(screen.getByTestId('in-use-carousel-card')).toHaveTextContent('Clean Arc'))
    expect(within(screen.getByTestId('in-use-carousel-card')).queryByRole('button', { name: 'Change default' })).toBeNull()
    expect(screen.getByTestId('styles-actions')).toBeEmptyDOMElement()
  })

  it('ENG-1553: gives a client owner who may make sets the New style set button and every saved set, but no References or editing', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit={false} generator={{ providerKind: 'sample', role: 'owner' }} />)
    await waitFor(() => expect(screen.getByTestId(`style-thumb-${SET_B}`)).toHaveTextContent('Aurum Story'))
    expect(screen.getByTestId(`style-thumb-${SET_A}`)).toHaveTextContent('Clean Arc')
    const actions = screen.getByTestId('styles-actions')
    expect(within(actions).getByRole('link', { name: '+ New style set' })).toHaveAttribute('href', `/w/${WS}/brand/style-sets`)
    expect(within(actions).queryByRole('button', { name: 'References' })).toBeNull()
    expect(within(screen.getByTestId('in-use-carousel-card')).queryByRole('button', { name: 'Change default' })).toBeNull()
  })

  it('heads the top row Defaults, marks the default set, and shows each set\'s tags', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    expect(screen.getByRole('heading', { name: 'Defaults' })).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId(`style-thumb-${SET_A}`)).toHaveTextContent('Serious news'))
    expect(screen.getByTestId(`style-thumb-${SET_A}`)).toHaveTextContent('Default')
    expect(screen.getByTestId(`style-thumb-${SET_B}`)).not.toHaveTextContent('Default')
    expect(screen.getByTestId(`style-add-tags-${SET_B}`)).toHaveTextContent('+ Add tags')
    expect(screen.getByTestId('in-use-carousel-card')).toHaveTextContent('Data & numbers')
  })

  it('filters the gallery by tag, with a count on each, and says what happens when nothing matches', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    const filters = await screen.findByTestId('style-tag-filters')
    expect(within(filters).getByTestId('style-tag-filter-#all')).toHaveTextContent('All2')
    expect(within(filters).getByTestId('style-tag-filter-Serious news')).toHaveTextContent('Serious news1')
    expect(within(filters).getByTestId('style-tag-filter-#untagged')).toHaveTextContent('No tags1')

    fireEvent.click(within(filters).getByTestId('style-tag-filter-Serious news'))
    expect(screen.getByTestId(`style-thumb-${SET_A}`)).toBeTruthy()
    expect(screen.queryByTestId(`style-thumb-${SET_B}`)).toBeNull()
    fireEvent.click(within(filters).getByTestId('style-tag-filter-#untagged'))
    expect(screen.queryByTestId(`style-thumb-${SET_A}`)).toBeNull()
    expect(screen.getByTestId(`style-thumb-${SET_B}`)).toBeTruthy()
    fireEvent.click(within(filters).getByTestId('style-tag-filter-#all'))
    expect(screen.getByTestId(`style-thumb-${SET_A}`)).toBeTruthy()
  })

  it('drops a filter whose last set lost the tag, instead of hiding the gallery', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    const filters = await screen.findByTestId('style-tag-filters')
    fireEvent.click(within(filters).getByTestId('style-tag-filter-Serious news'))
    expect(screen.queryByTestId(`style-thumb-${SET_B}`)).toBeNull()
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_A}`))
    const panel = await screen.findByTestId('open-style')
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove Serious news' }))
    await waitFor(() => expect(calls.at(-1)?.tags).toEqual(['Data & numbers']))
    expect(screen.queryByTestId('style-tag-no-match')).toBeNull()
    expect(screen.getByTestId(`style-thumb-${SET_B}`)).toBeTruthy()
  })

  it('edits Best for in the open set: a tapped suggestion and a tag of their own are saved', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    await waitFor(() => expect(screen.getByTestId(`style-add-tags-${SET_B}`)).toBeTruthy())
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_B}`))
    const panel = await screen.findByTestId('open-style')
    const tags = within(panel).getByTestId('open-style-tags')
    expect(within(tags).getByTestId('open-style-tags-count')).toHaveTextContent('0 of 8')

    fireEvent.click(within(tags).getByRole('button', { name: 'Add suggested tag Business & markets' }))
    await waitFor(() => expect(calls.at(-1)).toEqual({ url: `/api/w/${WS}/brand-kit/style-sets/${SET_B}`, tags: ['Business & markets'] }))
    expect(within(tags).getByTestId('open-style-tags-count')).toHaveTextContent('1 of 8')

    fireEvent.click(within(tags).getByTestId('open-style-tags-add'))
    fireEvent.change(within(tags).getByLabelText('Find or type your own tag'), { target: { value: 'Weather' } })
    fireEvent.click(within(tags).getByTestId('open-style-tags-custom'))
    await waitFor(() => expect(calls.at(-1)?.tags).toEqual(['Business & markets', 'Weather']))
    expect(within(tags).getByRole('button', { name: 'Remove Weather' })).toBeTruthy()

    // A fixed tag typed in any case is the fixed tag, picked from the list.
    fireEvent.click(within(tags).getByTestId('open-style-tags-add'))
    fireEvent.change(within(tags).getByLabelText('Find or type your own tag'), { target: { value: 'spo' } })
    fireEvent.click(within(tags).getByRole('button', { name: 'Sports' }))
    await waitFor(() => expect(calls.at(-1)?.tags).toEqual(['Business & markets', 'Weather', 'Sports']))
  })

  it('turns on a generated set\'s video cover and shows the cover; a set that can\'t have one has no row (ENG-1564)', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    await waitFor(() => expect(screen.getByTestId(`style-add-tags-${SET_B}`)).toBeTruthy())
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_B}`))
    expect(within(await screen.findByTestId('open-style')).queryByTestId('video-cover-row')).toBeNull()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('open-style')).toBeNull())

    fireEvent.click(screen.getByTestId(`style-thumb-${SET_A}`))
    const panel = await screen.findByTestId('open-style')
    const row = within(panel).getByTestId('video-cover-row')
    expect(within(row).queryByTestId('video-cover-preview')).toBeNull()
    fireEvent.click(within(row).getByTestId('video-cover-switch'))
    await waitFor(() => expect(coverCalls).toEqual([{ url: `/api/w/${WS}/brand-kit/style-sets/${SET_A}`, body: { action: 'video_cover', on: true } }]))
    expect(await within(row).findByAltText('Video cover')).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA')
  })

  it('moves the video cover switch back when the save fails', async () => {
    stubFetch()
    failCover = true
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    await waitFor(() => expect(screen.getByTestId(`style-add-tags-${SET_B}`)).toBeTruthy())
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_A}`))
    const row = within(await screen.findByTestId('open-style')).getByTestId('video-cover-row')
    fireEvent.click(within(row).getByTestId('video-cover-switch'))
    await waitFor(() => expect(within(row).getByTestId('video-cover-switch')).toHaveAttribute('aria-checked', 'false'))
    expect(coverCalls).toHaveLength(1)
  })

  it('holds the video cover switch while its save runs, so quick taps cannot race (review of #2136)', async () => {
    stubFetch()
    let open: () => void = () => undefined
    coverGate = new Promise((resolve) => { open = resolve })
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    await waitFor(() => expect(screen.getByTestId(`style-add-tags-${SET_B}`)).toBeTruthy())
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_A}`))
    const row = within(await screen.findByTestId('open-style')).getByTestId('video-cover-row')
    fireEvent.click(within(row).getByTestId('video-cover-switch'))
    await waitFor(() => expect(within(row).getByTestId('video-cover-switch')).toBeDisabled())
    fireEvent.click(within(row).getByTestId('video-cover-switch'))
    open()
    await waitFor(() => expect(within(row).getByTestId('video-cover-switch')).toBeEnabled())
    expect(coverCalls).toHaveLength(1)
    expect(within(row).getByTestId('video-cover-switch')).toHaveAttribute('aria-checked', 'true')
  })

  it('draws the cover afresh each time the switch goes back on, so an old error does not linger', async () => {
    stubFetch()
    previewFails = 1
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    await waitFor(() => expect(screen.getByTestId(`style-add-tags-${SET_B}`)).toBeTruthy())
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_A}`))
    const row = within(await screen.findByTestId('open-style')).getByTestId('video-cover-row')
    fireEvent.click(within(row).getByTestId('video-cover-switch'))
    expect(await within(row).findByText('The cover could not be drawn.')).toBeInTheDocument()
    await waitFor(() => expect(within(row).getByTestId('video-cover-switch')).toBeEnabled())
    fireEvent.click(within(row).getByTestId('video-cover-switch'))
    await waitFor(() => expect(within(row).getByTestId('video-cover-switch')).toBeEnabled())
    fireEvent.click(within(row).getByTestId('video-cover-switch'))
    expect(within(row).queryByText('The cover could not be drawn.')).toBeNull()
    expect(await within(row).findByAltText('Video cover')).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA')
  })

  it('puts the old tags back and says so when the save fails', async () => {
    stubFetch()
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    await waitFor(() => expect(screen.getByTestId(`style-add-tags-${SET_B}`)).toBeTruthy())
    failTags = true
    fireEvent.click(screen.getByTestId(`style-thumb-${SET_B}`))
    const panel = await screen.findByTestId('open-style')
    fireEvent.click(within(panel).getByRole('button', { name: 'Add suggested tag Business & markets' }))
    await waitFor(() => expect(within(panel).getByRole('alert')).toHaveTextContent("Couldn't save the tags. Try again."))
    expect(within(panel).getByTestId('open-style-tags-count')).toHaveTextContent('0 of 8')
  })

  it('tags a saved reel look in a small Best for modal; a house look has no tags', async () => {
    stubFetch()
    withLook = true
    render(<StylesBoard workspaceId={WS} canEdit generator={null} />)
    fireEvent.click(screen.getByTestId('styles-tab-video'))
    const add = await screen.findByTestId('look-add-tags-Match day')
    expect(screen.queryByTestId('look-add-tags-Evolving AI reel')).toBeNull()

    fireEvent.click(add)
    const dialog = await screen.findByTestId('look-tags-dialog')
    expect(within(dialog).getByRole('heading', { name: 'Match day' })).toBeTruthy()
    expect(dialog).toHaveTextContent('Morning reels whose story matches a tag are made in this look.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add suggested tag Sports' }))
    await waitFor(() => expect(calls.at(-1)).toEqual({ url: `/api/w/${WS}/brand-kit/style-sets/${LOOK}`, tags: ['Sports'] }))

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByTestId('look-tags-dialog')).toBeNull())
    expect(screen.getByTestId('look-tags-Match day')).toHaveTextContent('Sports')
  })
})
