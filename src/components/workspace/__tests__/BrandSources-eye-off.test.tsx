/**
 * ENG-705 — on the Look screen, a picture switched off for AI cannot be given a Cover / Content /
 * Ending role: its role controls are replaced by a hint, and switching a role-holding picture off
 * says which role it lost (the server dropped it; the screen stops showing it).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))
vi.mock('@/lib/ai/image-compress', () => ({
  compressImageForUpload: async (file: File) => file,
}))

import { BrandSources } from '../BrandSources'
import { toast } from 'sonner'

const WS = '11111111-1111-1111-1111-111111111111'
const ASSETS = [
  { id: 'a-on', url: 'https://signed/a-on.jpg', kind: 'image', sourceUrl: null, uploaded: true, usable: true, width: null, height: null },
  { id: 'a-off', url: 'https://signed/a-off.jpg', kind: 'image', sourceUrl: null, uploaded: true, usable: false, width: null, height: null },
]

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
  assignments?: Array<{ asset_id: string; slide_class: string }>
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
        runs: [],
        visualIdentity: {
          style_reference_asset_ids: ['a-on'],
          style_reference_slide_count: 3,
          style_reference_complete: false,
          style_reference_kind: 'multi_seed_set',
          style_reference_assignments: options.assignments ?? [{ asset_id: 'a-on', slide_class: 'cover' }],
        },
      }), { status: 200 })
    }
    if (method === 'PATCH' && body && Array.isArray(body.style_reference_asset_ids)) {
      return new Response(JSON.stringify({ success: true, ...body, ...(options.leftOutOfSave ? { switched_off_asset_ids: options.leftOutOfSave } : {}) }), { status: 200 })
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

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.restoreAllMocks())

describe('BrandSources — switched off for AI means no style role (ENG-705)', () => {
  it('replaces the role controls of a switched-off picture with the hint, and keeps them on the other', async () => {
    mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByLabelText('Style role for a-on')).toBeInTheDocument())

    expect(screen.queryByLabelText('Style role for a-off')).not.toBeInTheDocument()
    expect(screen.getByTestId('style-controls-off-a-off')).toHaveTextContent(
      'Switched off for AI — turn it on to use it as a style',
    )
    // The picture that is on still shows its Cover role.
    expect((screen.getByLabelText('Style role for a-on') as HTMLSelectElement).value).toBe('cover')
  })

  it('switching a role-holding picture off removes its role from the screen and says so', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByLabelText('Style role for a-on')).toBeInTheDocument())

    // The eye on the picture that is on (the other tile's eye says "Allow…").
    const eyeOff = screen.getAllByTitle('Exclude from AI image generation; HTML/CSS style analysis still uses it')[0]
    await act(async () => { fireEvent.click(eyeOff) })

    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PATCH' && JSON.stringify(c.body) === JSON.stringify({ id: 'a-on', is_usable: false }))).toBe(true),
    )
    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Reference off — its Cover style role was removed'),
    )
    // The controls are gone and the hint is there; no role is shown for it any more.
    await waitFor(() => expect(screen.getByTestId('style-controls-off-a-on')).toBeInTheDocument())
    expect(screen.queryByLabelText('Style role for a-on')).not.toBeInTheDocument()
  })

  it('switching off a slide of the selected style (no role) says the style is now partial', async () => {
    mockFetch({ slideNotRole: true })
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByLabelText('Style role for a-on')).toBeInTheDocument())

    const eyeOff = screen.getAllByTitle('Exclude from AI image generation; HTML/CSS style analysis still uses it')[0]
    await act(async () => { fireEvent.click(eyeOff) })

    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Reference off — it was part of your selected style, which is now partial'),
    )
  })

  it('a style save whose picture the scorer switched off meanwhile says it was left out', async () => {
    mockFetch({ leftOutOfSave: ['a-on'] })
    render(<BrandSources workspaceId={WS} />)
    const cover = await screen.findByRole('combobox', { name: 'Style role for a-on' })

    fireEvent.change(cover, { target: { value: 'closing' } })

    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/1 picture was just switched off for AI and left out$/)),
    )
  })

  it('a role still stored on a switched-off picture is left out of the next role save, and the toast says which', async () => {
    const { calls } = mockFetch({ assignments: [{ asset_id: 'a-on', slide_class: 'cover' }, { asset_id: 'a-off', slide_class: 'content' }] })
    render(<BrandSources workspaceId={WS} />)
    const cover = await screen.findByRole('combobox', { name: 'Style role for a-on' })

    fireEvent.change(cover, { target: { value: 'closing' } })

    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && Array.isArray((c.body as { style_reference_asset_ids?: unknown }).style_reference_asset_ids))).toBe(true))
    const save = calls.find((c) => c.method === 'PATCH' && Array.isArray((c.body as { style_reference_asset_ids?: unknown }).style_reference_asset_ids))
    expect((save?.body as { style_reference_assignments: unknown }).style_reference_assignments).toEqual([{ asset_id: 'a-on', slide_class: 'closing' }])
    await waitFor(() =>
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/the Content role on a switched-off picture was removed/)),
    )
  })

  it('a carousel with every slide switched off cannot be chosen as a style, and never reads as the selected one', async () => {
    mockFetch({ carousels: [ALL_OFF_CAROUSEL] })
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByLabelText('Style role for a-on')).toBeInTheDocument())

    const button = screen.getByRole('button', { name: 'All slides off for AI' })
    expect(button).toBeDisabled()
    // The only "Selected style" on the screen is the single picture the kit actually selects (a-on).
    expect(screen.getAllByRole('button', { name: 'Selected style' })).toHaveLength(1)
  })
})
