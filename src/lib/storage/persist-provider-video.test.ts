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

import { COPY_NOT_SAVED, persistProviderVideo, providerVideoStillSaveable, SOURCE_EXPIRED } from './persist-provider-video'
import {
  commitReuploadRun,
  dropOwnUpload,
  REUPLOAD_CLAIM_STALE_MS,
  releaseObservedStaleClaim,
  releaseReuploadRun,
} from './reupload-claim'

type Row = Record<string, unknown> & { id: string; reupload_status: string | null }

function memoryClient(initial: Row) {
  let row: Row = { ...initial }
  const selects: string[] = []
  const client = {
    row: () => row,
    selects,
    from: () => {
      const filters: Record<string, unknown> = {}
      let payload: Record<string, unknown> | null = null
      const matches = () => Object.entries(filters).every(([key, value]) => row[key] === value)
      const b: Record<string, unknown> = {}
      b.select = (columns?: string) => {
        if (typeof columns === 'string') selects.push(columns)
        return b
      }
      b.update = (next: Record<string, unknown>) => {
        payload = next
        return b
      }
      b.eq = (col: string, value: unknown) => {
        filters[col] = value
        return b
      }
      b.is = (col: string, value: unknown) => {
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
    reupload_claim_token: null,
    error_message: null,
    storage_path: null,
    storage_provider: 'supabase',
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    client_workspace_id: null,
    options: null,
    ...overrides,
  }
}

type UploadParams = { replaceExisting?: () => Promise<boolean> }

/** What the real upload does when a file is already at the row's path (ENG-1497). */
function alreadyStored(meanwhile?: () => void) {
  return async (params: UploadParams) => {
    meanwhile?.()
    if (params.replaceExisting && (await params.replaceExisting())) return stored
    throw new Error('The resource already exists')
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

  it('ENG-1688: releases the portraits on the BytePlus account that holds them', async () => {
    const options = { virtualPortraitRelease: 'pending', references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }] }
    const client = memoryClient(pendingRow({ options, account_index: 1 }))
    await persistProviderVideo(client as never, 'vid-1')

    expect(client.selects.some(columns => columns.split(',').map(c => c.trim()).includes('account_index'))).toBe(true)
    expect(releaseVirtualPortraits).toHaveBeenCalledWith(client, 'user-1', 'vid-1', options, 1)
  })

  it('marks a dead provider link failed so the next call does not download it again', async () => {
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'Failed to download video (HTTP 403)' })

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: SOURCE_EXPIRED })
    expect(client.row().reupload_status).toBe('failed')
    expect(client.row().error_message).toBe(SOURCE_EXPIRED)
    expect(client.row().video_url).toBe('https://cdn.example/clip.mp4')
    downloadAndUploadVideo.mockClear()

    const again = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(again).toEqual({ ok: false, reason: SOURCE_EXPIRED })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it.each([404, 410])('marks HTTP %s as a dead source on the first miss', async (status) => {
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: `Failed to download video (HTTP ${status})` })

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: SOURCE_EXPIRED })
    expect(client.row().reupload_status).toBe('failed')
    expect(client.row().error_message).toBe(SOURCE_EXPIRED)
    expect(client.row().reupload_claim_token).toBeNull()
  })

  it('leaves a 500 pending so a later read can retry it', async () => {
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'Failed to download video (HTTP 500)' })

    const first = await persistProviderVideo(client as never, 'vid-1')
    const second = await persistProviderVideo(client as never, 'vid-1')

    expect(first).toEqual({ ok: false, reason: 'Failed to download video (HTTP 500)' })
    expect(second).toEqual({ ok: false, reason: 'Failed to download video (HTTP 500)' })
    expect(client.row().reupload_status).toBe('pending')
    expect(client.row().error_message).not.toBe(SOURCE_EXPIRED)
    expect(downloadAndUploadVideo).toHaveBeenCalledTimes(2)
  })

  it('does not download a clip past the save window', async () => {
    const client = memoryClient(pendingRow({
      completed_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: COPY_NOT_SAVED })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
    expect(client.row().reupload_status).toBe('failed')
    expect(client.row().error_message).toBe(COPY_NOT_SAVED)
  })

  it('fails a pending row past the retry window and does not fetch', async () => {
    const client = memoryClient(pendingRow({
      completed_at: new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString(),
    }))

    const result = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(result).toEqual({ ok: false, reason: COPY_NOT_SAVED })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
    expect(client.row().reupload_status).toBe('failed')
    expect(client.row().error_message).toBe(COPY_NOT_SAVED)
    expect(client.row().reupload_claim_token).toBeNull()

    const again = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(again).toEqual({ ok: false, reason: COPY_NOT_SAVED })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it('copies a row that is still inside the retry window', async () => {
    const client = memoryClient(pendingRow({
      completed_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    }))

    const result = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(result.ok).toBe(true)
    expect(downloadAndUploadVideo).toHaveBeenCalledOnce()
    expect(client.row().reupload_status).toBe('completed')
  })

  it('does not copy a failed clip unless asked', async () => {
    const client = memoryClient(pendingRow({ reupload_status: 'failed' }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'not pending' })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it('copies a failed clip when asked, and a second copy does not upload', async () => {
    const client = memoryClient(pendingRow({
      reupload_status: 'failed',
      completed_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      updated_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    }))
    downloadAndUploadVideo.mockImplementation(async () => {
      const again = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })
      expect(again).toEqual({ ok: false, reason: 'in progress' })
      return stored
    })

    const result = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(result.ok).toBe(true)
    expect(downloadAndUploadVideo).toHaveBeenCalledOnce()
    expect(client.row().reupload_status).toBe('completed')
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
  })

  it('copies a clip with no save state when asked', async () => {
    const client = memoryClient(pendingRow({
      reupload_status: null,
      completed_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    }))

    const result = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(result.ok).toBe(true)
    expect(downloadAndUploadVideo).toHaveBeenCalledOnce()
  })

  it('refuses a saved row that has no file', async () => {
    const client = memoryClient(pendingRow({
      reupload_status: 'completed',
      storage_path: null,
      video_url: 'https://cdn.example/clip.mp4',
    }))

    const result = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(result).toEqual({ ok: false, reason: 'saved without a file' })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it('downloads the playback url when the provider url is missing', async () => {
    const client = memoryClient(pendingRow({
      completed_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      provider_video_url: null,
      video_url: 'https://cdn.example/fallback.mp4',
    }))

    const result = await persistProviderVideo(client as never, 'vid-1', { pastWindow: true })

    expect(result.ok).toBe(true)
    expect(downloadAndUploadVideo).toHaveBeenCalledWith(expect.objectContaining({
      videoUrl: 'https://cdn.example/fallback.mp4',
    }))
    expect(client.row().storage_path).toBe('user-1/vid-1.mp4')
  })

  it('does not start a second copy while one is already running', async () => {
    const client = memoryClient(pendingRow({ reupload_status: 'uploading' }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'in progress' })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it('leaves a claim alone while it is still inside the caller limit', async () => {
    const client = memoryClient(pendingRow({
      reupload_status: 'uploading',
      reupload_claim_token: '11111111-1111-4111-8111-111111111111',
      updated_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'in progress' })
    expect(downloadAndUploadVideo).not.toHaveBeenCalled()
    expect(client.row().reupload_claim_token).toBe('11111111-1111-4111-8111-111111111111')
  })

  it('retries a copy that stalled', async () => {
    const client = memoryClient(pendingRow({
      reupload_status: 'uploading',
      updated_at: new Date(Date.now() - REUPLOAD_CLAIM_STALE_MS - 1_000).toISOString(),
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

  it('ENG-1497: a clip another request stored during our copy is finished, not put back in the queue', async () => {
    // The row already plays our stored file but was left pending; our upload then hits it.
    const client = memoryClient(pendingRow({
      storage_path: 'user-1/vid-1.mp4',
      video_url: stored.videoUrl,
    }))
    downloadAndUploadVideo.mockImplementationOnce(alreadyStored())

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: true, videoUrl: stored.videoUrl, alreadyStored: true })
    expect(client.row().reupload_status).toBe('completed')
    expect(client.row().reupload_completed_at).toEqual(expect.any(String))
  })

  it('ENG-1497: a save another request finished mid-copy stays saved', async () => {
    const client = memoryClient(pendingRow())
    // The MCP gallery copies the same clip and marks it saved while we hold the claim.
    downloadAndUploadVideo.mockImplementationOnce(alreadyStored(() => {
      Object.assign(client.row(), {
        reupload_status: 'completed',
        storage_path: 'user-1/vid-1.mp4',
        video_url: stored.videoUrl,
      })
    }))

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: true, videoUrl: stored.videoUrl, alreadyStored: true })
    expect(client.row().reupload_status).toBe('completed')
  })

  it('ENG-1497: a leftover file the row does not play is replaced from the one download', async () => {
    // A copy that died before its row update left the file behind.
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockImplementationOnce(alreadyStored())

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(downloadAndUploadVideo).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ ok: true, videoUrl: stored.videoUrl, alreadyStored: false })
    expect(client.row()).toMatchObject({ reupload_status: 'completed', storage_path: 'user-1/vid-1.mp4' })
  })

  it('ENG-1497: a replacement that fails goes back in the queue', async () => {
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockImplementationOnce(async (params: UploadParams) => {
      await params.replaceExisting?.()
      throw new Error('storage down')
    })

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'storage down' })
    expect(client.row().reupload_status).toBe('pending')
  })

  it('ENG-1497: losing the claim keeps the file when the row already plays it', async () => {
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockImplementationOnce(async () => {
      Object.assign(client.row(), {
        reupload_status: 'completed',
        storage_path: 'user-1/vid-1.mp4',
        video_url: stored.videoUrl,
      })
      return stored
    })

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'lost claim' })
    expect(deleteVideoFromStorage).not.toHaveBeenCalled()
  })

  it('losing the claim to a row that no longer points at the file removes the orphan', async () => {
    const client = memoryClient(pendingRow())
    downloadAndUploadVideo.mockImplementationOnce(async () => {
      Object.assign(client.row(), { reupload_status: 'pending' })
      return stored
    })

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result).toEqual({ ok: false, reason: 'lost claim' })
    expect(deleteVideoFromStorage).toHaveBeenCalledWith('user-1/vid-1.mp4', 'supabase', client)
  })

  it('a stale reset during a takeover does not drop the new file or clear the row', async () => {
    const oldToken = '11111111-1111-4111-8111-111111111111'
    const claimedAt = new Date(Date.now() - REUPLOAD_CLAIM_STALE_MS - 5_000).toISOString()
    const client = memoryClient(pendingRow({
      reupload_status: 'uploading',
      reupload_claim_token: oldToken,
      updated_at: claimedAt,
    }))
    const observed = { id: 'vid-1', token: oldToken, claimedAt }
    downloadAndUploadVideo.mockImplementation(async (params: { objectName?: string }) => {
      expect(await releaseObservedStaleClaim(client as never, observed)).toBe(false)
      expect(await releaseReuploadRun(client as never, 'vid-1', oldToken, 'pending')).toBe(false)
      expect(await releaseReuploadRun(client as never, 'vid-1', oldToken, 'failed')).toBe(false)
      expect(client.row().reupload_status).toBe('uploading')
      expect(client.row().storage_path).toBeNull()
      const storagePath = `user-1/${params.objectName}.mp4`
      return {
        ok: true as const,
        videoUrl: `https://example.supabase.co/storage/v1/object/public/ai_videos/${storagePath}`,
        storagePath,
        storageProvider: 'supabase' as const,
        fileSizeBytes: 10,
      }
    })

    const result = await persistProviderVideo(client as never, 'vid-1')

    expect(result.ok).toBe(true)
    expect(client.row().reupload_status).toBe('completed')
    const winner = client.row().storage_path
    expect(winner).toEqual(expect.stringMatching(/^user-1\/vid-1-/))
    expect(winner).not.toContain(oldToken)
    expect(deleteVideoFromStorage).not.toHaveBeenCalled()

    const late = await commitReuploadRun(client as never, 'vid-1', oldToken, {
      video_url: 'https://example.supabase.co/storage/v1/object/public/ai_videos/user-1/stale.mp4',
      storage_path: 'user-1/stale.mp4',
      storage_provider: 'supabase',
    })
    expect(late).toBe(false)
    expect(client.row().storage_path).toBe(winner)
    await dropOwnUpload(client as never, 'vid-1', { storagePath: 'user-1/stale.mp4', storageProvider: 'supabase' })
    expect(deleteVideoFromStorage).toHaveBeenCalledTimes(1)
    expect(deleteVideoFromStorage).toHaveBeenCalledWith('user-1/stale.mp4', 'supabase', client)
    expect(deleteVideoFromStorage).not.toHaveBeenCalledWith(winner, 'supabase', client)
  })

  it('a cron reset only releases the claim token it observed', async () => {
    const token = '11111111-1111-4111-8111-111111111111'
    const claimedAt = new Date(Date.now() - REUPLOAD_CLAIM_STALE_MS - 5_000).toISOString()
    const client = memoryClient(pendingRow({
      reupload_status: 'uploading',
      reupload_claim_token: token,
      updated_at: claimedAt,
      storage_path: 'user-1/vid-1-current.mp4',
    }))
    const replaced = {
      id: 'vid-1',
      token: '22222222-2222-4222-8222-222222222222',
      claimedAt,
    }

    expect(await releaseObservedStaleClaim(client as never, replaced)).toBe(false)
    expect(client.row().reupload_status).toBe('uploading')
    expect(client.row().storage_path).toBe('user-1/vid-1-current.mp4')
    expect(deleteVideoFromStorage).not.toHaveBeenCalled()

    expect(await releaseObservedStaleClaim(client as never, { id: 'vid-1', token, claimedAt })).toBe(true)
    expect(client.row().reupload_status).toBe('pending')
    expect(client.row().reupload_claim_token).toBeNull()
    expect(client.row().storage_path).toBe('user-1/vid-1-current.mp4')
    expect(deleteVideoFromStorage).not.toHaveBeenCalled()
  })
})

