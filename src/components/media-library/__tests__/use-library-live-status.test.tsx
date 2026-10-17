import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { useLibraryLiveStatus } from '../use-library-live-status'

const VIDEO = '33333333-3333-4333-8333-333333333333'
const item = (overrides: Partial<MediaLibraryItem>): MediaLibraryItem => ({
  key: `video:${VIDEO}`, id: VIDEO, type: 'video', title: 'My title', createdAt: new Date().toISOString(), status: 'processing', refunded: false,
  isFavorite: true, mediaUrl: null, durationSeconds: null, prompt: 'Sneaker', model: 'seedance-2-5', ...overrides,
})

function useLibrary(initial: MediaLibraryItem[], onFailed?: (item: MediaLibraryItem) => void) {
  const [items, setItems] = useState(initial)
  useLibraryLiveStatus(items, setItems, onFailed)
  return items
}

describe('useLibraryLiveStatus', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('checks a generating video every 10 s and merges the finished video in place', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ status: 'completed', video_url: 'https://cdn.example/v.mp4', duration_sec: 5, credits_refunded: false })))
    vi.stubGlobal('fetch', fetcher)
    const { result } = renderHook(() => useLibrary([item({})]))

    await act(async () => { await vi.advanceTimersByTimeAsync(9_000) })
    expect(fetcher).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(fetcher).toHaveBeenCalledWith(`/api/v1/ai-videos/${VIDEO}`, expect.anything())
    expect(result.current[0]).toMatchObject({ status: 'completed', mediaUrl: 'https://cdn.example/v.mp4', title: 'My title', isFavorite: true })

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('leaves items older than 30 minutes and AI Avatar videos alone', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    renderHook(() => useLibrary([
      item({ createdAt: new Date(Date.now() - 31 * 60_000).toISOString() }),
      item({ key: 'video:avatar', id: 'avatar', model: 'AI Avatar' }),
    ]))
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('removes an item the check finds failed and reports it once (ENG-1308)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      status: 'failed',
      credits_refunded: true,
      credit_cost: 45,
      error_message: 'The request failed because the output audio may be related to copyright restrictions. Request id: 021429secret',
    }))))
    const onFailed = vi.fn()
    const { result } = renderHook(() => useLibrary([item({})], onFailed))
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(result.current).toEqual([])
    expect(onFailed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: 'My title',
      status: 'failed',
      refunded: true,
      creditsCharged: 45,
      errorMessage: 'The request failed because the output audio may be related to copyright restrictions. Request id: 021429secret',
    }))
  })

  it('splits image checks into groups of 50 and stops after a signed-out response', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`)
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ items: [] }), { status: 401 }))
    vi.stubGlobal('fetch', fetcher)
    renderHook(() => useLibrary(ids.map(id => item({ key: `image:${id}`, id, type: 'image', model: 'seedream' }))))

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    const urls = fetcher.mock.calls.map(call => String(call[0]))
    expect(urls).toHaveLength(2)
    expect(urls.every(url => url.startsWith('/api/media-library/status?keys='))).toBe(true)
    expect(new URL(`http://localhost${urls[0]}`).searchParams.get('keys')?.split(',')).toHaveLength(50)
    expect(new URL(`http://localhost${urls[1]}`).searchParams.get('keys')?.split(',')).toHaveLength(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('does not check while the tab is hidden, and checks again when it is shown', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ status: 'processing' })))
    vi.stubGlobal('fetch', fetcher)
    const visibility = { state: 'hidden' as DocumentVisibilityState }
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility.state })
    try {
      renderHook(() => useLibrary([item({})]))
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
      expect(fetcher).not.toHaveBeenCalled()

      visibility.state = 'visible'
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(fetcher).toHaveBeenCalledOnce()
    } finally {
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })
})
