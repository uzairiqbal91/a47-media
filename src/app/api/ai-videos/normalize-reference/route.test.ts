import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  normalize: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}))

vi.mock('@/lib/ai/normalize-reference-video', () => ({
  normalizeOwnedReferenceVideo: mocks.normalize,
}))

import { POST } from './route'

describe('POST /api/ai-videos/normalize-reference', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
  })

  it('refuses a video that is not in the caller uploads folder', async () => {
    const response = await POST(new NextRequest('http://localhost/api/ai-videos/normalize-reference', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/other-user/uploads/clip.mp4',
      }),
    }))
    expect(response.status).toBe(400)
    expect(mocks.normalize).not.toHaveBeenCalled()
  })

  it('returns the normalized playback url for an owned upload', async () => {
    mocks.normalize.mockResolvedValue({
      url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/clip-720p.mp4',
      width: 1280,
      height: 720,
      normalized: true,
    })
    const response = await POST(new NextRequest('http://localhost/api/ai-videos/normalize-reference', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/clip.mp4',
      }),
    }))
    expect(response.status).toBe(200)
    expect(mocks.normalize).toHaveBeenCalledWith('publisher-1/uploads/clip.mp4')
    expect(await response.json()).toEqual({
      url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/clip-720p.mp4',
      width: 1280,
      height: 720,
    })
  })
})
