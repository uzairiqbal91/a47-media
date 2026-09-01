import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.is = vi.fn(() => query)
  query.maybeSingle = vi.fn()
  return {
    query,
    getUser: vi.fn(),
    download: vi.fn(),
    upload: vi.fn(),
    getPublicUrl: vi.fn(),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: vi.fn(() => mocks.query),
  })),
  createServiceClient: vi.fn(async () => ({
    storage: {
      from: vi.fn((bucket: string) => bucket === 'ai-generated-images'
        ? { download: mocks.download }
        : { upload: mocks.upload, getPublicUrl: mocks.getPublicUrl }),
    },
  })),
}))

import { POST } from './route'

describe('POST /api/ai-videos/upload-frame with a source creation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
  })

  it('copies the authenticated user’s image into their video-upload path', async () => {
    const imageUrl = 'https://project.supabase.co/storage/v1/object/public/ai-generated-images/publisher-1/output.png'
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])
    mocks.query.maybeSingle.mockResolvedValue({ data: { image_url: imageUrl }, error: null })
    mocks.download.mockResolvedValue({ data: new Blob([png], { type: 'image/png' }), error: null })
    mocks.upload.mockResolvedValue({ error: null })
    mocks.getPublicUrl.mockReturnValue({ data: { publicUrl: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/copied.png' } })

    const response = await POST(new NextRequest('http://localhost/api/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceImageId: '44444444-4444-4444-8444-444444444444' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.query.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(mocks.download).toHaveBeenCalledWith('publisher-1/output.png')
    expect(mocks.upload).toHaveBeenCalledWith(
      expect.stringMatching(/^publisher-1\/uploads\/\d+\.png$/),
      expect.any(Uint8Array),
      { contentType: 'image/png', upsert: false },
    )
  })
})
