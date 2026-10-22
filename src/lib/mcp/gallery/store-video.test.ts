import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { downloadAndUploadVideo } = vi.hoisted(() => ({ downloadAndUploadVideo: vi.fn() }))

vi.mock('@/lib/storage/upload-video', () => ({ downloadAndUploadVideo }))
vi.mock('@/lib/ai/ai-video-providers', () => ({
  isAllowedClientVideoDownloadUrl: (url: string) => url.startsWith('https://cdn.example/'),
}))
vi.mock('@/lib/mcp/preview-fetch', () => ({ isAllowedMediaPreviewUrl: () => false }))

import { storeReachableProviderVideos } from './store-video'

function client(row: Record<string, unknown>) {
  const updates: unknown[] = []
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.select = () => b
  b.eq = () => b
  b.maybeSingle = async () => ({ data: row, error: null })
  b.update = (payload: unknown) => {
    updates.push(payload)
    return { eq: () => ({ eq: async () => ({ error: null }) }) }
  }
  return { client: b, updates }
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
  downloadAndUploadVideo.mockResolvedValue({
    ok: true,
    videoUrl: 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/v1.mp4',
    storagePath: 'u1/v1.mp4',
    storageProvider: 'supabase',
    fileSizeBytes: 10,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('storeReachableProviderVideos', () => {
  it('ENG-1497: leaves a clip alone while the reupload cron or status check is copying it', async () => {
    const { client: supabase, updates } = client(videoRow('uploading'))

    const saved = await storeReachableProviderVideos(supabase as never, 'u1', [item])

    expect(saved).toEqual([])
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it('copies a finished clip nobody is copying', async () => {
    const { client: supabase, updates } = client(videoRow('pending'))

    const saved = await storeReachableProviderVideos(supabase as never, 'u1', [item])

    expect(saved).toEqual(['v1'])
    expect(downloadAndUploadVideo).toHaveBeenCalledTimes(1)
    expect(updates).toEqual([expect.objectContaining({ reupload_status: 'completed', storage_path: 'u1/v1.mp4' })])
  })
})
