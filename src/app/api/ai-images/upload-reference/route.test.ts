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
