import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Blob as NodeBlob } from 'node:buffer'
import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { HEIC_TOO_BIG_MESSAGE, HEIC_UNREADABLE_MESSAGE, HEIC_UPLOAD_MAX_BYTES } from '@/lib/media/heic'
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
    forbidExternalUser: vi.fn(),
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
        : { download: mocks.download, upload: mocks.upload, createSignedUploadUrl: mocks.createSignedUploadUrl, getPublicUrl: mocks.getPublicUrl, createSignedUrls: mocks.createSignedUrls }),
    },
  })),
}))

vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidExternalUser: mocks.forbidExternalUser }))

import { POST } from './route'

describe('POST /api/ai-videos/upload-frame with a source creation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    process.env.STUDIO_SIGNED_PLAYBACK = '1'
    mocks.forbidExternalUser.mockResolvedValue(null)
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
    mocks.download.mockResolvedValue({ data: new NodeBlob([png], { type: 'image/png' }), error: null })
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

  describe('direct image upload completion', () => {
    let actorId: string
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])
    const uploadUrl = (path: string, origin = 'https://project.supabase.co') => `${origin}/storage/v1/object/public/ai_videos/${path}`
    const complete = (body: Record<string, unknown> = {}) => POST(new NextRequest('http://localhost/api/v1/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'complete', model: 'seedance', url: uploadUrl(`${actorId}/uploads/reference.png`), ...body }),
    }))

    beforeEach(() => {
      actorId = `completion-${crypto.randomUUID()}`
      mocks.getUser.mockResolvedValue({ data: { user: { id: actorId } }, error: null })
      mocks.download.mockResolvedValue({ data: new NodeBlob([png], { type: 'image/png' }), error: null })
    })

    it.each(['public', 'sign'])('signs an existing own image from an object/%s URL after validating its bytes', async shape => {
      const path = `${actorId}/uploads/reference.png`
      const url = `https://project.supabase.co/storage/v1/object/${shape}/ai_videos/${path}${shape === 'sign' ? '?token=expired' : ''}`
      const response = await complete({ url })

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ url: `https://signed.test/${path}` })
      expect(mocks.forbidExternalUser).toHaveBeenCalledWith(actorId, 'own_account')
      expect(mocks.download).toHaveBeenCalledWith(path)
      expect(mocks.createSignedUrls).toHaveBeenCalledWith([path], 3600)
      expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
      expect(mocks.upload).not.toHaveBeenCalled()
    })

    it('rejects an unauthenticated actor before capability or storage access', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: null }, error: null })
      expect((await complete()).status).toBe(401)
      expect(mocks.forbidExternalUser).not.toHaveBeenCalled()
      expect(mocks.download).not.toHaveBeenCalled()
    })

    it.each([403, 503])('preserves capability denial %s before storage access', async status => {
      mocks.forbidExternalUser.mockResolvedValue(NextResponse.json({ error: 'access denied' }, { status }))
      expect((await complete()).status).toBe(status)
      expect(mocks.download).not.toHaveBeenCalled()
      expect(mocks.createSignedUrls).not.toHaveBeenCalled()
    })

    it.each([
      { action: 'renew', contentType: 'image/png', fileSize: 12 },
      { action: null },
      { model: 'unknown' },
      { model: null },
      { url: null },
    ])('rejects malformed completion input %j without preparing an upload', async body => {
      expect((await complete(body)).status).toBe(400)
      expect(mocks.download).not.toHaveBeenCalled()
      expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
    })

    it.each([
      'other-owner/uploads/reference.png',
      'ACTOR/output.png',
      'ACTOR/uploads/reference.mp4',
      'ACTOR/uploads/../../other-owner/uploads/reference.png',
      'ACTOR/uploads/%2e%2e/other-owner/reference.png',
      'ACTOR/uploads/%252e%252e/other-owner/reference.png',
    ])('rejects unauthorized or unsupported object path %s before download', async candidate => {
      expect((await complete({ url: uploadUrl(candidate.replace('ACTOR', actorId)) })).status).toBe(400)
      expect(mocks.download).not.toHaveBeenCalled()
      expect(mocks.createSignedUrls).not.toHaveBeenCalled()
    })

    it('rejects a foreign origin before download', async () => {
      expect((await complete({ url: uploadUrl(`${actorId}/uploads/reference.png`, 'https://other.supabase.co') })).status).toBe(400)
      expect(mocks.download).not.toHaveBeenCalled()
    })

    it.each([
      { data: null, error: null },
      { data: null, error: { message: 'Object not found' } },
    ])('fails closed when the object is unavailable: %j', async result => {
      mocks.download.mockResolvedValue(result)
      expect((await complete()).status).toBe(404)
      expect(mocks.createSignedUrls).not.toHaveBeenCalled()
    })

    it('rejects unsupported bytes even when the object claims an image MIME type', async () => {
      mocks.download.mockResolvedValue({ data: new NodeBlob(['<script>bad</script>'], { type: 'image/png' }), error: null })
      expect((await complete()).status).toBe(400)
      expect(mocks.createSignedUrls).not.toHaveBeenCalled()
    })

    it.each([
      ['seedance', 10],
      ['happyhorse-1.1-r2v', 20],
    ])('accepts the exact %s size cap of %s MB', async (model, mb) => {
      const bytes = new Uint8Array(Number(mb) * 1024 * 1024)
      bytes.set(png)
      mocks.download.mockResolvedValue({ data: new NodeBlob([bytes]), error: null })
      expect((await complete({ model })).status).toBe(200)
      expect(mocks.createSignedUrls).toHaveBeenCalledOnce()
    })

    it.each([
      ['seedance', 10 * 1024 * 1024 + 1],
      ['happyhorse-1.1-r2v', 20 * 1024 * 1024 + 1],
      ['seedance', 0],
    ])('rejects %s object size %s before allocating its byte buffer', async (model, size) => {
      const arrayBuffer = vi.fn()
      mocks.download.mockResolvedValue({ data: { size, arrayBuffer }, error: null })
      expect((await complete({ model })).status).toBe(400)
      expect(arrayBuffer).not.toHaveBeenCalled()
      expect(mocks.createSignedUrls).not.toHaveBeenCalled()
    })

    it('fails closed if read signing fails without returning the public pointer', async () => {
      mocks.createSignedUrls.mockResolvedValue({ data: [], error: { message: 'Signing unavailable' } })
      const response = await complete()
      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({ error: 'Internal server error' })
    })

    it('limits completion downloads independently from signed upload preparation and renews the window', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
      try {
        mocks.download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
        for (let index = 0; index < 120; index++) expect((await complete()).status).toBe(404)
        expect((await complete()).status).toBe(429)
        expect(mocks.download).toHaveBeenCalledTimes(120)
        mocks.createSignedUploadUrl.mockResolvedValue({ data: { signedUrl: 'https://storage.test/signed' }, error: null })
        const prepared = await POST(new NextRequest('http://localhost/api/v1/ai-videos/upload-frame', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'seedance', fileSize: 12, contentType: 'image/png' }),
        }))
        expect(prepared.status).toBe(200)
        clock.mockReturnValue(1_800_003_600_001)
        expect((await complete()).status).toBe(404)
        expect(mocks.download).toHaveBeenCalledTimes(121)
      } finally {
        clock.mockRestore()
      }
    })
  })
})

describe('POST /api/ai-videos/upload-frame with an iPhone HEIC photo (ENG-1117)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    process.env.STUDIO_SIGNED_PLAYBACK = '1'
    mocks.forbidExternalUser.mockResolvedValue(null)
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
    mocks.upload.mockResolvedValue({ error: null })
    mocks.createSignedUrls.mockImplementation(async (paths: string[]) => ({
      data: paths.map(path => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    }))
  })

  function formUpload(bytes: Uint8Array, name: string, type: string) {
    const form = new FormData()
    form.append('file', new File([new Uint8Array(bytes)], name, { type }))
    return new NextRequest('http://localhost/api/ai-videos/upload-frame', { method: 'POST', body: form })
  }

  it.each([
    ['as the browser labels it', 'IMG_0001.HEIC', 'image/heic'],
    ['with no browser type, as Windows sends it', 'IMG_0001.heic', ''],
  ])('converts a HEIC photo %s to JPEG and stores only the JPEG', async (_label, name, type) => {
    const response = await POST(formUpload(HEIC_FIXTURE, name, type))

    expect(response.status).toBe(200)
    expect(mocks.upload).toHaveBeenCalledTimes(1)
    const [path, stored, opts] = mocks.upload.mock.calls[0] as [string, Uint8Array, { contentType: string }]
    expect(path).toMatch(/^publisher-1\/uploads\/\d+\.jpg$/)
    expect(opts).toEqual({ contentType: 'image/jpeg', upsert: false })
    expect(await sharp(Buffer.from(stored)).metadata()).toMatchObject({ format: 'jpeg', width: 320, height: 240 })
    expect(await response.json()).toEqual({ url: expect.stringMatching(/^https:\/\/signed\.test\/publisher-1\/uploads\/\d+\.jpg$/) })
  })

  it('refuses a damaged HEIC in plain words and stores nothing', async () => {
    const response = await POST(formUpload(CORRUPT_HEIC, 'IMG_0002.HEIC', 'image/heic'))

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe(HEIC_UNREADABLE_MESSAGE)
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  it('refuses a HEIC over 4 MB with what to do instead', async () => {
    const big = new Uint8Array(HEIC_UPLOAD_MAX_BYTES + 1)
    big.set(HEIC_FIXTURE)
    const response = await POST(formUpload(big, 'IMG_0003.HEIC', 'image/heic'))

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe(HEIC_TOO_BIG_MESSAGE)
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  it('never hands out a direct storage slot for HEIC, which storage does not take', async () => {
    // A person the rate-limit tests above have not used up.
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-heic' } }, error: null })
    const response = await POST(new NextRequest('http://localhost/api/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'seedance', fileSize: 2_000_000, contentType: 'image/heic' }),
    }))

    expect(response.status).toBe(400)
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })
})
