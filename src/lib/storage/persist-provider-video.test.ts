import { beforeEach, describe, expect, it, vi } from 'vitest'

const { downloadAndUploadVideo, deleteVideoFromStorage, syncGenerationFeedRow, releaseVirtualPortraits } = vi.hoisted(() => ({
  downloadAndUploadVideo: vi.fn(),
  deleteVideoFromStorage: vi.fn(),
  syncGenerationFeedRow: vi.fn(),
  releaseVirtualPortraits: vi.fn(),
}))

vi.mock('@/lib/storage/upload-video', () => ({
  downloadAndUploadVideo,
  deleteVideoFromStorage,
}))
vi.mock('@/lib/ai/ai-video-providers', () => ({
  isAllowedVideoUrl: (url: string) => url.startsWith('https://cdn.example/'),
}))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow }))
vi.mock('@/lib/ai/byteplus-library', () => ({ releaseVirtualPortraits }))

import { persistProviderVideo, providerVideoStillSaveable } from './persist-provider-video'

type Row = Record<string, unknown> & { id: string; reupload_status: string | null }

function memoryClient(initial: Row) {
  let row: Row = { ...initial }
  const client = {
    row: () => row,
    from: () => {
      const filters: Record<string, unknown> = {}
      let payload: Record<string, unknown> | null = null
      const matches = () => Object.entries(filters).every(([key, value]) => row[key] === value)
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.update = (next: Record<string, unknown>) => {
        payload = next
        return b
      }
      b.eq = (col: string, value: unknown) => {
        filters[col] = value
        return b
      }
      const apply = () => {
        if (!payload || !matches()) return false
        row = { ...row, ...payload }
        return true
      }
      b.maybeSingle = async () => {
        const applied = apply()
        if (!applied && !matches()) return { data: null, error: null }
        return { data: { ...row }, error: null }
      }
      b.then = (resolve: (value: unknown) => unknown) => {
        apply()
        return Promise.resolve(resolve({ data: null, error: null }))
      }
      return b
    },
  }
  return client
}

const stored = {
  ok: true as const,
  videoUrl: 'https://example.supabase.co/storage/v1/object/public/ai_videos/user-1/vid-1.mp4',
  storagePath: 'user-1/vid-1.mp4',
  storageProvider: 'supabase' as const,
  fileSizeBytes: 1000,
}

function pendingRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'vid-1',
    publisher_id: 'user-1',
    provider_video_url: 'https://cdn.example/clip.mp4',
    video_url: 'https://cdn.example/clip.mp4',
    reupload_status: 'pending',
    storage_path: null,
    storage_provider: 'supabase',
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    client_workspace_id: null,
    options: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  downloadAndUploadVideo.mockResolvedValue(stored)
  syncGenerationFeedRow.mockResolvedValue({ synced: true })
  releaseVirtualPortraits.mockResolvedValue(undefined)
})

describe('providerVideoStillSaveable', () => {
  it('accepts a clip finished inside the provider window', () => {
    expect(providerVideoStillSaveable(new Date().toISOString())).toBe(true)
  })

  it('rejects a clip whose provider link has expired', () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    expect(providerVideoStillSaveable(yesterday)).toBe(false)
  })
})

describe('persistProviderVideo', () => {
  it('copies a pending clip into Supabase and swaps the playback url', async () => {
    const client = memoryClient(pendingRow())
    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: true, videoUrl: stored.videoUrl, alreadyStored: false })
    expect(client.row().reupload_status).toBe('completed')
    expect(client.row().video_url).toBe(stored.videoUrl)
    expect(client.row().storage_path).toBe(stored.storagePath)
    expect(downloadAndUploadVideo).toHaveBeenCalledOnce()
  })

  it('leaves the clip pending when the provider link is already dead', async () => {
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'Failed to download video (HTTP 403)' })

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result.ok).toBe(false)
    expect(client.row().reupload_status).toBe('pending')
    expect(client.row().video_url).toBe('https://cdn.example/clip.mp4')
  })

  it('does not download a clip past the save window', async () => {
    const client = memoryClient(pendingRow({
      completed_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'provider link expired' })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
    expect(client.row().reupload_status).toBe('pending')
  })

  it('does not start a second copy while one is already running', async () => {
    const client = memoryClient(pendingRow({ reupload_status: 'uploading' }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'in progress' })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it('retries a copy that stalled', async () => {
    const client = memoryClient(pendingRow({
      reupload_status: 'uploading',
      updated_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result.ok).toBe(true)
    expect(client.row().reupload_status).toBe('completed')
  })

  it('returns the stored file when the copy already finished', async () => {
    const client = memoryClient(pendingRow({
      reupload_status: 'completed',
      storage_path: 'user-1/vid-1.mp4',
      video_url: stored.videoUrl,
    }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: true, videoUrl: stored.videoUrl, alreadyStored: true })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
  })
})
