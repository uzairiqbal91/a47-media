/**
 * A finished video that still points at BytePlus must be copied into ai_videos,
 * and the player must receive a signed link for that file, not the one-day provider link.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const USER_ID = 'user-1'
const VIDEO_ID = 'vid-1'
const BYTEPLUS = 'https://sample.volces.com/clip.mp4'
const STORED = `https://project.supabase.co/storage/v1/object/public/ai_videos/${USER_ID}/${VIDEO_ID}.mp4`
const SIGNED = `https://project.supabase.co/storage/v1/object/sign/ai_videos/${USER_ID}/${VIDEO_ID}.mp4?token=assigned`

const { downloadAndUploadVideo, rowBox } = vi.hoisted(() => ({
  downloadAndUploadVideo: vi.fn(),
  rowBox: { current: {} as Record<string, unknown> },
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  }),
  createServiceClient: async () => serviceClient(),
}))

vi.mock('@/lib/storage/upload-video', () => ({
  downloadAndUploadVideo,
  deleteVideoFromStorage: vi.fn(),
}))

import { GET } from './route'

function serviceClient() {
  return {
    from() {
      const filters: Record<string, unknown> = {}
      let payload: Record<string, unknown> | null = null
      const matches = () => Object.entries(filters).every(([key, value]) => rowBox.current[key] === value)
      const apply = () => {
        if (!payload || !matches()) return false
        rowBox.current = { ...rowBox.current, ...payload }
        return true
      }
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.update = (next: Record<string, unknown>) => {
        payload = next
        return chain
      }
      chain.eq = (col: string, value: unknown) => {
        filters[col] = value
        return chain
      }
      chain.maybeSingle = async () => {
        const applied = apply()
        if (!applied && !matches()) return { data: null, error: null }
        return { data: { ...rowBox.current }, error: null }
      }
      chain.then = (resolve: (value: unknown) => unknown) => {
        apply()
        return Promise.resolve(resolve({ data: null, error: null }))
      }
      return chain
    },
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map(path => ({ path, signedUrl: SIGNED, error: null })),
          error: null,
        }),
      }),
    },
  }
}

describe('GET /api/ai-videos/[id] provider copy and signed playback', () => {
  beforeEach(() => {
    downloadAndUploadVideo.mockReset()
    downloadAndUploadVideo.mockResolvedValue({
      ok: true,
      videoUrl: STORED,
      storagePath: `${USER_ID}/${VIDEO_ID}.mp4`,
      storageProvider: 'supabase',
      fileSizeBytes: 1200,
    })
    rowBox.current = {
      id: VIDEO_ID,
      publisher_id: USER_ID,
      status: 'completed',
      reupload_status: 'pending',
      video_url: BYTEPLUS,
      provider_video_url: BYTEPLUS,
      storage_path: null,
      storage_provider: 'supabase',
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      client_workspace_id: null,
      options: null,
    }
  })

  it('copies a BytePlus clip into ai_videos and returns a signed link', async () => {
    const response = await GET(
      new NextRequest(`http://localhost/api/ai-videos/${VIDEO_ID}`),
      { params: Promise.resolve({ id: VIDEO_ID }) },
    )
    const body = await response.json() as { video_url?: string; reupload_status?: string; storage_path?: string }

    expect(response.status).toBe(200)
    expect(downloadAndUploadVideo).toHaveBeenCalledOnce()
    expect(body.video_url).toBe(SIGNED)
    expect(body.video_url).not.toContain('volces.com')
    expect(body.storage_path).toBe(`${USER_ID}/${VIDEO_ID}.mp4`)
    expect(body.reupload_status).toBe('completed')
    expect(rowBox.current.video_url).toBe(STORED)
  })
})
