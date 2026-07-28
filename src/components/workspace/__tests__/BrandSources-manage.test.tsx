/**
 * U6 (plan 2026-07-22-004, R15/R16/R17) — the BrandSources management surface: per-tile usable
 * toggle (soft exclusion), delete behind an inline confirm with the "past posts unaffected"
 * copy, the dimmed "Off" state, and the empty state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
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
    if (method === 'PATCH' || method === 'DELETE') {
      return new Response(JSON.stringify({ success: true, ...(method === 'PATCH' ? { is_usable: true } : {}) }), { status: 200 })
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
  it('renders the tiles, dimming the not-usable one with an "Off" badge (R15)', async () => {
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText(/2 images in this client/)).toBeInTheDocument())
    expect(screen.getByText('Off')).toBeInTheDocument()
    expect(screen.getByText(/1 off/)).toBeInTheDocument()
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
  })

  it('the usable toggle PATCHes is_usable and flips the tile optimistically (R17)', async () => {
    const { calls } = mockFetch()
    render(<BrandSources workspaceId={WS} />)
    await waitFor(() => screen.getByTitle('Turn off — future generations skip this image'))

    await act(async () => {
      fireEvent.click(screen.getByTitle('Turn off — future generations skip this image'))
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
