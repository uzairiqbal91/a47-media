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
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'failed', credits_refunded: true }))))
    const onFailed = vi.fn()
    const { result } = renderHook(() => useLibrary([item({})], onFailed))
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(result.current).toEqual([])
    expect(onFailed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'My title', status: 'failed', refunded: true }))
  })
})
