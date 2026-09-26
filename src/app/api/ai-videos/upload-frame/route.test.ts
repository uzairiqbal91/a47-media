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
    createSignedUploadUrl: vi.fn(),
    getPublicUrl: vi.fn(),
    createSignedUrls: vi.fn(),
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
        : { upload: mocks.upload, createSignedUploadUrl: mocks.createSignedUploadUrl, getPublicUrl: mocks.getPublicUrl, createSignedUrls: mocks.createSignedUrls }),
    },
  })),
}))

import { POST } from './route'

describe('POST /api/ai-videos/upload-frame with a source creation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
    mocks.createSignedUrls.mockImplementation(async (paths: string[]) => ({
      data: paths.map(path => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    }))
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
    expect(await response.json()).toEqual({
      url: expect.stringMatching(/^https:\/\/signed\.test\/publisher-1\/uploads\/\d+\.png$/),
    })
  })

  it('creates a direct upload for a HappyHorse reference image up to 20 MB', async () => {
    mocks.createSignedUploadUrl.mockResolvedValue({ data: { signedUrl: 'https://storage.test/signed', token: 'token' }, error: null })
    mocks.getPublicUrl.mockReturnValue({ data: { publicUrl: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/reference.png' } })

    const response = await POST(new NextRequest('http://localhost/api/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'happyhorse-1.1-r2v',
        fileSize: 20 * 1024 * 1024,
        contentType: 'image/png',
      }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.createSignedUploadUrl).toHaveBeenCalledWith(expect.stringMatching(/^publisher-1\/uploads\/reference-\d+\.png$/))
    expect(mocks.createSignedUrls).not.toHaveBeenCalled()
    expect(await response.json()).toEqual(expect.objectContaining({
      signedUrl: 'https://storage.test/signed',
      publicUrl: expect.stringMatching(/^https:\/\/project\.supabase\.co\/storage\/v1\/object\/public\/ai_videos\/publisher-1\/uploads\/reference-\d+\.png$/),
    }))
  })

  it('rejects a HappyHorse reference image above 20 MB before creating a storage client', async () => {
    const response = await POST(new NextRequest('http://localhost/api/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'happyhorse-1.1-r2v',
        fileSize: 20 * 1024 * 1024 + 1,
        contentType: 'image/png',
      }),
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'File must be 20 MB or smaller' })
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('creates a direct upload for a Seedance reference image up to 10 MB', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-seedance' } }, error: null })
    mocks.createSignedUploadUrl.mockResolvedValue({ data: { signedUrl: 'https://storage.test/signed', token: 'token' }, error: null })
    mocks.getPublicUrl.mockReturnValue({ data: { publicUrl: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-seedance/uploads/reference.png' } })

    const response = await POST(new NextRequest('http://localhost/api/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'seedance', fileSize: 10 * 1024 * 1024, contentType: 'image/jpeg' }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.createSignedUploadUrl).toHaveBeenCalledWith(expect.stringMatching(/^publisher-seedance\/uploads\/reference-\d+\.jpg$/))
  })

  it('rejects a Seedance reference image above 10 MB before creating a storage client', async () => {
    const response = await POST(new NextRequest('http://localhost/api/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'seedance', fileSize: 10 * 1024 * 1024 + 1, contentType: 'image/jpeg' }),
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'File must be 10 MB or smaller' })
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('rate-limits repeated HappyHorse signed-upload requests', async () => {
    mocks.createSignedUploadUrl.mockResolvedValue({ data: { signedUrl: 'https://storage.test/signed' }, error: null })
    mocks.getPublicUrl.mockReturnValue({ data: { publicUrl: 'https://storage.test/reference.png' } })
    const makeRequest = () => POST(new NextRequest('http://localhost/api/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'happyhorse-1.1-r2v', fileSize: 1024, contentType: 'image/png' }),
    }))

    let response: Response | undefined
    for (let index = 0; index < 61; index++) response = await makeRequest()

    expect(response?.status).toBe(429)
  })
})
