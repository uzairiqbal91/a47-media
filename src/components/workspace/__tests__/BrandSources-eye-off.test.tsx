/**
 * ENG-705 — a picture switched off for AI leaves the style: switching a role-holding picture off
 * says which role it lost (the server dropped it), switching off a slide of the chosen style says
 * the style is now partial, and a style save that the scorer raced says what was left out.
 *
 * ENG-1332 — single pictures no longer carry role controls or "Use as style" (one way to pick a
 * carousel style: a set's "Use this style"), so those hints and selects are gone; the eye and the
 * toasts stay.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))
vi.mock('@/lib/ai/image-compress', () => ({
  compressImageForUpload: async (file: File) => file,
}))

import { BrandSources } from '../BrandSources'
import { toast } from 'sonner'

const WS = '11111111-1111-1111-1111-111111111111'
const SET = '22222222-2222-2222-2222-222222222222'
const ASSETS = [
  { id: 'a-on', url: 'https://signed/a-on.jpg', kind: 'image', sourceUrl: null, uploaded: true, usable: true, width: null, height: null },
  { id: 'a-off', url: 'https://signed/a-off.jpg', kind: 'image', sourceUrl: null, uploaded: true, usable: false, width: null, height: null },
]
const A_SET = {
  id: SET, name: 'Quote cards', origin: 'upload', sourcePostUrl: null, ingestRunId: null, createdAt: 't', updatedAt: 't',
  items: [{ assetId: 'a-on', position: 0, role: 'cover', enabled: true, restoredFromGrader: false }],
}

/** A scraped carousel whose every slide the scorer switched off. */
const ALL_OFF_CAROUSEL = {
  ingestRunId: 'run-1',
  postUrl: 'https://instagram.com/p/ALLOFF/',
  postKey: 'post-off',
  timestamp: '2026-09-17T00:00:00.000Z',
  caption: 'Quote cards',
  slideCount: 2,
  slides: ['s-1', 's-2'].map((id, index) => ({
    id, url: `https://signed/${id}.jpg`, kind: 'image', sourceUrl: null, uploaded: false, usable: false, width: null, height: null,
    source: { ingestRunId: 'run-1', postUrl: 'https://instagram.com/p/ALLOFF/', postKey: 'post-off', timestamp: '2026-09-17T00:00:00.000Z', caption: 'Quote cards', slideIndex: index, slideCount: 2 },
  })),
}

function mockFetch(options: {
  carousels?: unknown[]
  referenceSets?: unknown[]
  /** The toggled picture was a slide of the selection, not a role: the server returns the changed kit and no roles. */
  slideNotRole?: boolean
  /** The server left these out of a saved selection (switched off between the check and the write). */
  leftOutOfSave?: string[]
} = {}) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = []
  global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url: u, method, body })
    if (method === 'GET' && u.includes('/brand-kit/assets')) {
      return new Response(JSON.stringify({
        assets: ASSETS,
        carousels: options.carousels ?? [],
        referenceSets: options.referenceSets ?? [],
        runs: [],
        visualIdentity: {
          style_reference_asset_ids: ['a-on'],
          style_reference_slide_count: 3,
          style_reference_complete: false,
          style_reference_kind: 'multi_seed_set',
          style_reference_assignments: [{ asset_id: 'a-on', slide_class: 'cover' }],
        },
      }), { status: 200 })
    }
    if (method === 'PATCH' && body && typeof body.style_reference_set_id === 'string') {
      return new Response(JSON.stringify({
        success: true,
        style_reference_asset_ids: [],
        style_reference_slide_count: 0,
        style_reference_complete: true,
        style_reference_kind: 'reference_set',
        style_reference_assignments: [],
        style_reference_set_id: body.style_reference_set_id,
        style_reference_set_name: 'Quote cards',
        ...(options.leftOutOfSave ? { switched_off_asset_ids: options.leftOutOfSave } : {}),
      }), { status: 200 })
    }
    if (method === 'POST' && u.endsWith('/brand-kit/style-analysis')) {
      return new Response(JSON.stringify({ status: 'ready', profile: { referenceAnalysis: { slides: [] } } }), { status: 200 })
    }
    if (method === 'PATCH' && body && typeof body.is_usable === 'boolean') {
      // The server drops the role on the way off, names it, and returns the kit as it now is.
      return new Response(JSON.stringify({
        success: true,
        is_usable: body.is_usable,
        dropped_roles: body.is_usable || options.slideNotRole ? [] : [{ asset_id: body.id, slide_class: 'cover', label: 'Cover' }],
        ...(body.is_usable ? {} : { visual_identity: {} }),
      }), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch
  return { calls }
}

const EXCLUDE = 'Exclude from AI image generation; HTML/CSS style analysis still uses it'

// ENG-1332 — the pictures live in the Sources & pictures panel; #sources opens it.
beforeEach(() => { vi.clearAllMocks(); window.location.hash = '#sources' })
afterEach(() => { vi.restoreAllMocks(); window.location.hash = '' })

describe('BrandSources — switched off for AI means no style role (ENG-705)', () => {
  it('switching a role-holding picture off says which role it lost, and the style it held leaves the gallery', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    // The picked picture is the style in use, before the gallery had sets.
    await waitFor(() => expect(screen.getByTestId('style-thumb-loose')).toHaveTextContent('In use'))

    // The eye on the picture that is on (the other tile's eye says "Allow…").
    const eyeOff = screen.getAllByTitle(EXCLUDE)[0]
    await act(async () => { fireEvent.click(eyeOff) })

    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PATCH' && JSON.stringify(c.body) === JSON.stringify({ id: 'a-on', is_usable: false }))).toBe(true),
    )
    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Reference off — its Cover style role was removed'),
    )
    // The kit the server returned has no selection left, so nothing reads as In use any more.
    await waitFor(() => expect(screen.queryByTestId('style-thumb-loose')).not.toBeInTheDocument())
  })

  it('switching off a slide of the selected style (no role) says the style is now partial', async () => {
    mockFetch({ slideNotRole: true })
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getAllByTitle(EXCLUDE)).toHaveLength(1))

    await act(async () => { fireEvent.click(screen.getAllByTitle(EXCLUDE)[0]) })

    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Reference off — it was part of your selected style, which is now partial'),
    )
  })

  it('a set style save whose picture the scorer switched off meanwhile says it was left out', async () => {
    window.location.hash = ''
    const { calls } = mockFetch({ referenceSets: [A_SET], leftOutOfSave: ['a-on'] })
    render(<BrandSources workspaceId={WS} />)
    fireEvent.click(await screen.findByTestId(`style-thumb-${SET}`))
    const card = screen.getByTestId(`reference-set-${SET}`)

    fireEvent.click(within(card).getByRole('button', { name: 'Use this style' }))

    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ style_reference_set_id: SET }))
    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/1 picture was just switched off for AI and left out$/)),
    )
  })

  it('a carousel with every slide switched off is never shown as the style in use, and its row offers no way to pick it', async () => {
    mockFetch({ carousels: [ALL_OFF_CAROUSEL] })
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText('Instagram carousel · 2 of 2 slides')).toBeInTheDocument())

    // The style in use is the picked picture (a-on) — one slide, not this carousel, so the
    // gallery tile offers no "Save as a style" for it.
    const loose = screen.getByTestId('style-thumb-loose')
    expect(loose).toHaveTextContent('1 slide')
    expect(within(loose).queryByRole('button', { name: 'Save as a style', hidden: true })).toBeNull()
    // ENG-1332 — a source row no longer picks a style; it can only be saved as one.
    const library = screen.getByTestId('reference-library')
    expect(within(library).queryByRole('button', { name: /Use this style|Selected style|All slides off for AI/ })).toBeNull()
    expect(within(library).getByRole('button', { name: 'Save as a style' })).toBeInTheDocument()
  })
})
