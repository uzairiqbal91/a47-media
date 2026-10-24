/**
 * ENG-1544 round 3 (Fish's pick B, 24 Oct) — Brand Setup › Styles: "In use now" on top with one
 * card per kind, the library below behind a Carousels | Video switch, counts on the switch, and
 * the header action that belongs to the tab showing. Video carousels sit in the Carousels tab; the
 * Video tab is reels only; a set opens in a modal with Use this style.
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

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    if (url.includes('/brand-kit/assets')) {
      return reply({
        assets: [asset(A1), asset(B1)], carousels: [], runs: [], sources: [], uploads: { assetIds: [A1, B1] },
        referenceSets: [set(SET_A, 'Clean Arc', A1), set(SET_B, 'Aurum Story', B1)],
        visualIdentity: { style_reference_kind: 'reference_set', style_reference_set_id: SET_A, style_reference_asset_ids: [A1] },
      })
    }
    if (url.includes('/brand-kit/video-styles')) {
      return reply({
        presets: [
          { id: 'evolving_reel', name: 'Evolving AI reel', format: 'reel', styleId: null, isDefault: true, subtitles: true, preview: null },
          { id: 'a47_reel', name: 'A47 reel', format: 'reel', styleId: null, isDefault: false, subtitles: true, preview: null },
          { id: 'cream_editorial', name: 'Cream editorial', format: 'carousel', styleId: null, isDefault: true, subtitles: false, preview: null },
        ],
        saved: [],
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
    expect(within(panel).getByRole('button', { name: 'Use this style' })).toBeTruthy()
    fireEvent.keyDown(panel, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('open-style')).toBeNull())

    // "Change" on the reel card opens the Video tab, whose header action is Learn a look.
    fireEvent.click(within(screen.getByTestId('in-use-reel-card')).getByRole('button', { name: 'Change' }))
    expect(screen.getByTestId('styles-tab-video')).toHaveAttribute('aria-selected', 'true')
    expect(document.getElementById('styles-panel-carousels')).toHaveAttribute('hidden')
    // The hidden attribute loses to the panel's `flex`, so the class must hide it too.
    expect(document.getElementById('styles-panel-carousels')).toHaveClass('hidden')
    expect(document.getElementById('styles-panel-video')).not.toHaveClass('hidden')
    await waitFor(() => expect(within(screen.getByTestId('styles-actions')).getByTestId('video-learn-action')).toHaveTextContent('+ Learn a look'))
    expect(within(screen.getByTestId('styles-actions')).queryByText('References')).toBeNull()

    // "Change" on the video carousel card goes back to Carousels.
    fireEvent.click(within(screen.getByTestId('in-use-video-carousel-card')).getByRole('button', { name: 'Change' }))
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
    fireEvent.click(within(panel).getByRole('button', { name: 'Use this style' }))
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
    expect(within(screen.getByTestId('in-use-carousel-card')).queryByRole('button', { name: 'Change' })).toBeNull()
    expect(screen.getByTestId('styles-actions')).toBeEmptyDOMElement()
  })
})
