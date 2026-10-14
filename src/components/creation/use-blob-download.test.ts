import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { imageDownloadName, useBlobDownload, videoDownloadName } from './use-blob-download'
import { canRecreateLibraryItem } from '@/lib/dashboard/saved-recreation'

describe('useBlobDownload', () => {
  const clicked: string[] = []
  beforeEach(() => {
    clicked.length = 0
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(`${this.getAttribute('href')} → ${this.download}`) })
    URL.createObjectURL = vi.fn(() => 'blob:file')
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('locks each item on its own, so two cards download at once', async () => {
    let finish!: () => void
    const gate = new Promise<void>((resolve) => { finish = resolve })
    vi.stubGlobal('fetch', vi.fn(() => gate.then(() => new Response('x'))))
    const { result } = renderHook(() => useBlobDownload())

    let first!: Promise<void>, second!: Promise<void>
    act(() => {
      first = result.current.download('a', 'https://cdn.test/a.png', 'a.png')
      second = result.current.download('b', 'https://cdn.test/b.png', 'b.png')
      void result.current.download('a', 'https://cdn.test/a.png', 'a.png')
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect([...result.current.busyKeys]).toEqual(['a', 'b'])

    await act(async () => { finish(); await Promise.all([first, second]) })
    expect(result.current.busyKeys.size).toBe(0)
    expect(clicked).toEqual(['blob:file → a.png', 'blob:file → b.png'])
  })

  it('saves through the media proxy when the direct fetch fails', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 403 }))
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useBlobDownload())

    await act(() => result.current.download('a', 'https://cdn.test/old.mp4?token=1', 'ai-video-1.mp4'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(clicked).toEqual([`/api/media/download?url=${encodeURIComponent('https://cdn.test/old.mp4?token=1')}&filename=ai-video-1.mp4 → ai-video-1.mp4`])
  })

  it('asks once for a fresh Studio link, then saves that file', async () => {
    const expired = 'https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/user/photo.png?token=old'
    const fresh = 'https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/user/photo.png?token=fresh'
    const fetchMock = vi.fn(async (input: RequestInfo) => {
      const url = String(input)
      if (url === '/api/power-studio/resign-previews') {
        return new Response(JSON.stringify({ urls: { [expired]: fresh } }), { headers: { 'Content-Type': 'application/json' } })
      }
      if (url === fresh) return new Response('png')
      return new Response('', { status: 400 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useBlobDownload())

    await act(() => result.current.download('a', expired, 'ai-image-1a2b3c4d.png'))
    expect(clicked).toEqual(['blob:file → ai-image-1a2b3c4d.png'])
    const resigns = fetchMock.mock.calls.filter(([input]) => String(input) === '/api/power-studio/resign-previews')
    expect(resigns).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledWith(fresh, expect.objectContaining({ credentials: 'omit' }))
  })

  it('does not refresh a second time when the fresh link also fails', async () => {
    const expired = 'https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/user/photo.png?token=old'
    const fresh = 'https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/user/photo.png?token=fresh'
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo) => {
      const url = String(input)
      if (url === '/api/power-studio/resign-previews') {
        return new Response(JSON.stringify({ urls: { [expired]: fresh } }), { headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('', { status: 400 })
    }))
    const { result } = renderHook(() => useBlobDownload())

    await act(() => result.current.download('a', expired, 'ai-image-1a2b3c4d.png'))
    const proxy = `/api/media/download?url=${encodeURIComponent(fresh)}&filename=${encodeURIComponent('ai-image-1a2b3c4d.png')}`
    expect(clicked).toEqual([`${proxy} → ai-image-1a2b3c4d.png`])
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === '/api/power-studio/resign-previews')).toHaveLength(1)
  })
})

describe('download names', () => {
  it('takes the image extension from the URL and names videos as MP4', () => {
    expect(imageDownloadName('1a2b3c4d-rest', 'https://cdn.test/out/photo.WEBP?token=x')).toBe('ai-image-1a2b3c4d.webp')
    expect(imageDownloadName('1a2b3c4d-rest', 'https://cdn.test/out/photo')).toBe('ai-image-1a2b3c4d.png')
    expect(videoDownloadName('9f8e7d6c-rest')).toBe('ai-video-9f8e7d6c.mp4')
  })
})

describe('canRecreateLibraryItem', () => {
  it('leaves out AI Avatar, story narration and reel voiceover', () => {
    expect(canRecreateLibraryItem({ type: 'video', model: 'AI Avatar' })).toBe(false)
    expect(canRecreateLibraryItem({ type: 'voice', model: null, audioSourceKind: 'story-voice' })).toBe(false)
    expect(canRecreateLibraryItem({ type: 'voice', model: null, audioSourceKind: 'reel-voice' })).toBe(false)
    expect(canRecreateLibraryItem({ type: 'video', model: 'seedance-2.0' })).toBe(true)
    expect(canRecreateLibraryItem({ type: 'voice', model: null, audioSourceKind: 'music' })).toBe(true)
    expect(canRecreateLibraryItem({ type: 'image', model: null })).toBe(true)
  })
})
