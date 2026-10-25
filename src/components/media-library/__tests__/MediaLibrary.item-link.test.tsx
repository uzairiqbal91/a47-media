/**
 * ENG-1639 — a `/dashboard/library?item=<id>` link opens that item even when it is not on the first
 * page the Library loads, and says so plainly when the person has no such item.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { MediaLibrary } from '../MediaLibrary'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const now = new Date().toISOString()
const NEWEST: MediaLibraryItem = { key: 'image:11111111-1111-4111-8111-111111111111', id: '11111111-1111-4111-8111-111111111111', type: 'image', title: 'Newest picture', prompt: 'new', createdAt: now, status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/new.png', durationSeconds: null, model: 'gpt-image-2' }
const OLD_ID = '44444444-4444-4444-8444-444444444444'
const OLD_VIDEO: MediaLibraryItem = { key: `video:${OLD_ID}`, id: OLD_ID, type: 'video', title: 'Two-week-old video', prompt: 'old', createdAt: new Date(Date.now() - 14 * 86_400_000).toISOString(), status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/old.mp4', durationSeconds: 8, model: 'seedance-2-0' }

function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }
function fetchMock() { return global.fetch as unknown as ReturnType<typeof vi.fn> }
const itemCalls = () => fetchMock().mock.calls.filter(([url]) => String(url).startsWith('/api/media-library?item='))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  window.history.replaceState({}, '', `/dashboard/library?item=${OLD_ID}`)
})
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); vi.restoreAllMocks() })

describe('MediaLibrary ?item= link (ENG-1639)', () => {
  it('reads an item that is not on the first page by id, once, opens it, and drops the link from the address', async () => {
    fetchMock().mockImplementation(async (url: string) => String(url).startsWith('/api/media-library?item=')
      ? response({ items: [OLD_VIDEO], nextCursor: null })
      : response({ items: [NEWEST], nextCursor: 'more' }))
    render(<MediaLibrary />)
    expect(await screen.findByRole('dialog', { name: OLD_VIDEO.title })).toBeInTheDocument()
    expect(itemCalls()).toHaveLength(1)
    expect(itemCalls()[0][0]).toBe(`/api/media-library?item=${OLD_ID}`)
    expect(new URL(window.location.href).searchParams.has('item')).toBe(false)
  })

  it('accepts an upper-case id in the link', async () => {
    window.history.replaceState({}, '', `/dashboard/library?item=${OLD_ID.toUpperCase()}`)
    fetchMock().mockImplementation(async (url: string) => String(url).startsWith('/api/media-library?item=')
      ? response({ items: [OLD_VIDEO], nextCursor: null })
      : response({ items: [NEWEST], nextCursor: null }))
    render(<MediaLibrary />)
    expect(await screen.findByRole('dialog', { name: OLD_VIDEO.title })).toBeInTheDocument()
    expect(itemCalls()[0][0]).toBe(`/api/media-library?item=${OLD_ID}`)
  })

  it.each([
    ['not_ready', 'This is still being made. Check back in a minute.'],
    ['failed', 'This one didn’t finish, so there’s nothing to open.'],
  ])('says why a %s item cannot be opened', async (missing, message) => {
    fetchMock().mockImplementation(async (url: string) => String(url).startsWith('/api/media-library?item=')
      ? response({ items: [], nextCursor: null, missing })
      : response({ items: [NEWEST], nextCursor: null }))
    render(<MediaLibrary />)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByText(/isn’t in your library/)).not.toBeInTheDocument()
  })

  it('clears the "could not be opened" message when the item then turns up on a later page', async () => {
    fetchMock().mockImplementation(async (url: string) => {
      const text = String(url)
      if (text.startsWith('/api/media-library?item=')) return response({ error: 'Failed to load media library' }, 500)
      if (text.includes('cursor=more')) return response({ items: [OLD_VIDEO], nextCursor: null })
      return response({ items: [NEWEST], nextCursor: 'more' })
    })
    render(<MediaLibrary />)
    expect(await screen.findByText('That item could not be opened. Try the link again.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('dialog', { name: OLD_VIDEO.title })).toBeInTheDocument()
    expect(screen.queryByText('That item could not be opened. Try the link again.')).not.toBeInTheDocument()
  })

  it('drops a read still in flight when the view changes, so the item never lands in a view it does not fit', async () => {
    let finish: (value: Response) => void = () => {}
    fetchMock().mockImplementation((url: string) => String(url).startsWith('/api/media-library?item=')
      ? new Promise<Response>(resolve => { finish = resolve })
      : Promise.resolve(response({ items: [NEWEST], nextCursor: null })))
    render(<MediaLibrary />)
    await waitFor(() => expect(itemCalls()).toHaveLength(1))
    const signal = (itemCalls()[0][1] as RequestInit).signal as AbortSignal
    fireEvent.click(screen.getByRole('tab', { name: 'Images' }))
    await waitFor(() => expect(signal.aborted).toBe(true))
    finish(response({ items: [OLD_VIDEO], nextCursor: null }))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not read by id when the item is already on the first page', async () => {
    fetchMock().mockResolvedValue(response({ items: [NEWEST, OLD_VIDEO], nextCursor: null }))
    render(<MediaLibrary />)
    expect(await screen.findByRole('dialog', { name: OLD_VIDEO.title })).toBeInTheDocument()
    expect(itemCalls()).toHaveLength(0)
  })

  it('says plainly when the person has no such item (not theirs, or deleted)', async () => {
    fetchMock().mockImplementation(async (url: string) => String(url).startsWith('/api/media-library?item=')
      ? response({ items: [], nextCursor: null })
      : response({ items: [NEWEST], nextCursor: null }))
    render(<MediaLibrary />)
    expect(await screen.findByText(/That item isn’t in your library/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(itemCalls()).toHaveLength(1))
  })

  it('treats a malformed id the same as a missing item', async () => {
    window.history.replaceState({}, '', '/dashboard/library?item=not-an-id')
    fetchMock().mockImplementation(async (url: string) => String(url).startsWith('/api/media-library?item=')
      ? response({ error: 'Invalid item' }, 400)
      : response({ items: [NEWEST], nextCursor: null }))
    render(<MediaLibrary />)
    expect(await screen.findByText(/That item isn’t in your library/)).toBeInTheDocument()
  })

  it('says the item could not be opened when the read fails', async () => {
    fetchMock().mockImplementation(async (url: string) => String(url).startsWith('/api/media-library?item=')
      ? response({ error: 'Failed to load media library' }, 500)
      : response({ items: [NEWEST], nextCursor: null }))
    render(<MediaLibrary />)
    expect(await screen.findByText('That item could not be opened. Try the link again.')).toBeInTheDocument()
  })
})
