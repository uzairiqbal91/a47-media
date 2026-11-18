import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { persistProviderVideo, safeFetch } = vi.hoisted(() => ({
  persistProviderVideo: vi.fn(),
  safeFetch: vi.fn((url: string, init: RequestInit) => fetch(url, init)),
}))

vi.mock('@/lib/storage/persist-provider-video', () => ({
  persistProviderVideo: (...args: unknown[]) => persistProviderVideo(...args),
}))
vi.mock('@/lib/ai/ai-video-providers', () => ({
  isAllowedClientVideoDownloadUrl: (url: string) => url.startsWith('https://cdn.example/'),
}))
vi.mock('@/lib/mcp/preview-fetch', () => ({ isAllowedMediaPreviewUrl: () => false }))
// ENG-2124: the provider probe goes through the SSRF-safe fetch, which re-checks every redirect hop.
vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: (url: string, init: RequestInit) => safeFetch(url, init),
}))

import { storeReachableProviderVideos } from './store-video'

function client(row: Record<string, unknown>) {
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.select = () => b
  b.eq = () => b
  b.maybeSingle = async () => ({ data: row, error: null })
  return b
}

const item = { id: 'v1', type: 'video', status: 'completed', mediaUrl: 'https://cdn.example/v.mp4' }

function videoRow(reupload_status: string | null) {
  return {
    id: 'v1',
    publisher_id: 'u1',
    status: 'completed',
    video_url: 'https://cdn.example/v.mp4',
    provider_video_url: 'https://cdn.example/v.mp4',
    storage_path: null,
    reupload_status,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {
    status: 206,
    headers: { 'content-type': 'video/mp4' },
  })))
  persistProviderVideo.mockResolvedValue({ ok: false, reason: 'in progress' })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('storeReachableProviderVideos', () => {
  it('copies through the shared claim and reports nothing while that claim is busy', async () => {
    const saved = await storeReachableProviderVideos(client(videoRow('uploading')) as never, 'u1', [item])

    expect(saved).toEqual([])
    expect(persistProviderVideo).toHaveBeenCalledWith(expect.anything(), 'v1', { pastWindow: true })
    expect(safeFetch).toHaveBeenCalledWith('https://cdn.example/v.mp4', expect.objectContaining({ headers: { range: 'bytes=0-0' } }))
  })

  it('reports a clip the claim path stored', async () => {
    persistProviderVideo.mockResolvedValue({
      ok: true,
      videoUrl: 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/v1.mp4',
      alreadyStored: false,
    })

    const saved = await storeReachableProviderVideos(client(videoRow('pending')) as never, 'u1', [item])

    expect(saved).toEqual(['v1'])
    expect(persistProviderVideo).toHaveBeenCalledTimes(1)
  })

  it('does not report a clip that was already stored', async () => {
    persistProviderVideo.mockResolvedValue({
      ok: true,
      videoUrl: 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/v1.mp4',
      alreadyStored: true,
    })

    const saved = await storeReachableProviderVideos(client(videoRow('completed')) as never, 'u1', [item])

    expect(saved).toEqual([])
  })

  it('does not fetch a provider file once the retry window has passed', async () => {
    const fetchSpy = vi.fn(async () => new Response(null, { status: 206, headers: { 'content-type': 'video/mp4' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const row = {
      ...videoRow('pending'),
      completed_at: new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString(),
    }

    const saved = await storeReachableProviderVideos(client(row) as never, 'u1', [item])

    expect(saved).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(persistProviderVideo).toHaveBeenCalledWith(expect.anything(), 'v1', { pastWindow: true })
  })
})
