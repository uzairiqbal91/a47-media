import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import sharp from 'sharp'
import { HEIC_UNREADABLE_MESSAGE } from '@/lib/media/heic'
import { CORRUPT_HEIC, HEIC_FIXTURE } from '@/lib/media/__tests__/fixtures/heic-fixture'

const mocks = vi.hoisted(() => {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.is = vi.fn(() => query)
  query.maybeSingle = vi.fn()
  return {
    query,
    getUser: vi.fn(),
    createServiceClient: vi.fn(),
    createSignedUrls: vi.fn(),
    upload: vi.fn(),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: vi.fn(() => mocks.query),
  })),
  createServiceClient: mocks.createServiceClient,
}))

import { POST } from './route'

describe('POST /api/ai-images/upload-reference with a source creation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
    mocks.createSignedUrls.mockImplementation(async (paths: string[]) => ({
      data: paths.map(path => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    }))
    mocks.createServiceClient.mockResolvedValue({
      storage: {
        from: () => ({
          createSignedUrls: mocks.createSignedUrls,
          upload: mocks.upload,
        }),
      },
    })
  })

  it('returns only the authenticated user’s persisted image URL', async () => {
    const imageUrl = 'https://project.supabase.co/storage/v1/object/public/ai-generated-images/publisher-1/output.webp'
    mocks.query.maybeSingle.mockResolvedValue({ data: { image_url: imageUrl }, error: null })

    const response = await POST(new NextRequest('http://localhost/api/ai-images/upload-reference', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceImageId: '44444444-4444-4444-8444-444444444444' }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ url: 'https://signed.test/publisher-1/output.webp' })
    expect(mocks.query.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
  })
})

describe('POST /api/ai-images/upload-reference with an iPhone HEIC photo (Power Studio, ENG-1117)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
    mocks.upload.mockResolvedValue({ error: null })
    mocks.createSignedUrls.mockImplementation(async (paths: string[]) => ({
      data: paths.map(path => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    }))
    mocks.createServiceClient.mockResolvedValue({
      storage: { from: () => ({ createSignedUrls: mocks.createSignedUrls, upload: mocks.upload }) },
    })
  })

  function formUpload(bytes: Uint8Array, name: string, type: string) {
    const form = new FormData()
    form.append('file', new File([new Uint8Array(bytes)], name, { type }))
    return new NextRequest('http://localhost/api/ai-images/upload-reference', { method: 'POST', body: form })
  }

  it('converts the photo to JPEG and stores only the JPEG', async () => {
    const response = await POST(formUpload(HEIC_FIXTURE, 'IMG_0001.HEIC', 'image/heic'))

    expect(response.status).toBe(200)
    const [path, stored, opts] = mocks.upload.mock.calls[0] as [string, Uint8Array, { contentType: string }]
    expect(path).toMatch(/^publisher-1\/ref_\d+\.jpg$/)
    expect(opts).toEqual({ contentType: 'image/jpeg', upsert: false })
    expect(await sharp(Buffer.from(stored)).metadata()).toMatchObject({ format: 'jpeg', width: 320, height: 240 })
    expect(await response.json()).toEqual({ url: expect.stringMatching(/^https:\/\/signed\.test\/publisher-1\/ref_\d+\.jpg$/) })
  })

  it('refuses a damaged HEIC in plain words and stores nothing', async () => {
    const response = await POST(formUpload(CORRUPT_HEIC, 'IMG_0002.heic', ''))

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe(HEIC_UNREADABLE_MESSAGE)
    expect(mocks.upload).not.toHaveBeenCalled()
  })
})
