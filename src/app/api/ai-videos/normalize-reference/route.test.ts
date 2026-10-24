import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
import { verifyClipReceipt } from '@/lib/ai/reference-clip-receipt'

const OWNED = 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/clip.mp4'
const post = () => POST(new NextRequest('http://localhost/api/ai-videos/normalize-reference', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ url: OWNED }),
}))

describe('POST /api/ai-videos/normalize-reference', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null })
  })
  afterEach(() => vi.unstubAllEnvs())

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

  describe('the measured clip length (ENG-1334)', () => {
    const normalized = {
      url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/clip-720p.mp4',
      width: 1280,
      height: 720,
      durationSec: 12.2,
      trustedDurationSec: 12.06,
      storagePath: 'publisher-1/uploads/clip-720p.mp4',
      normalized: true,
    }

    it('returns the trusted length with a receipt bound to the user and the stored file', async () => {
      vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', 'test-secret')
      mocks.normalize.mockResolvedValue(normalized)
      const body = await (await post()).json()
      expect(body).toMatchObject({ url: normalized.url, width: 1280, height: 720, durationSec: 12.06 })
      expect(verifyClipReceipt({ userId: 'publisher-1', storagePath: normalized.storagePath, durationSec: 12.06, receipt: body.durationReceipt })).toBe(true)
      expect(verifyClipReceipt({ userId: 'publisher-1', storagePath: 'publisher-1/uploads/clip.mp4', durationSec: 12.06, receipt: body.durationReceipt })).toBe(false)
    })

    it('returns no length when header and track disagreed', async () => {
      vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', 'test-secret')
      mocks.normalize.mockResolvedValue({ ...normalized, trustedDurationSec: null })
      const body = await (await post()).json()
      expect(body).not.toHaveProperty('durationSec')
      expect(body).not.toHaveProperty('durationReceipt')
    })

    it('returns no length when the receipt secret is not configured', async () => {
      vi.stubEnv('REFERENCE_CLIP_RECEIPT_SECRET', '')
      mocks.normalize.mockResolvedValue(normalized)
      const body = await (await post()).json()
      expect(body).toEqual({ url: normalized.url, width: 1280, height: 720 })
    })
  })
})
