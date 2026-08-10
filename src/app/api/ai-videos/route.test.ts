import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockCreateServiceClient } = vi.hoisted(() => ({
  mockCreateServiceClient: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
  }),
  createServiceClient: mockCreateServiceClient,
}))

vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(),
  uploadVideoToStorage: vi.fn(),
}))

import { POST } from './route'

const OWN_UPLOAD = 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/frame.png'

function request(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/ai-videos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'A newsroom establishing shot', ...body }),
  })
}

describe('POST /api/ai-videos model media validation', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    mockCreateServiceClient.mockReset()
  })

  it.each([
    {
      name: 'I2V without a source image',
      body: { model: 'wan2.7-i2v', options: {} },
      error: 'An image is required for Image-to-Video',
    },
    {
      name: 'R2V without references',
      body: { model: 'wan2.7-r2v', options: {} },
      error: 'At least one reference is required for Reference-to-Video',
    },
    {
      name: 'T2V with stale I2V media',
      body: { model: 'wan2.7-t2v', options: { imgUrl: 'https://example.test/stale.png' } },
      error: 'A source image is not supported for this model mode',
    },
  ])('rejects $name before creating the credit-capable service client', async ({ body, error }) => {
    const response = await POST(request(body))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'Seedance frame', body: { model: 'seedance-1-5', options: { firstFrameUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' } } },
    { name: 'Seedance reference', body: { model: 'seedance-2-0', options: { references: [{ type: 'image', role: 'reference_image', url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' }] } } },
    { name: 'HappyHorse I2V image', body: { model: 'happyhorse-1.1-i2v', options: { imgUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' } } },
    { name: 'HappyHorse R2V media', body: { model: 'happyhorse-1.1-r2v', options: { media: [{ type: 'image', url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' }] } } },
    { name: 'Wan I2V image', body: { model: 'wan2.7-i2v', options: { imgUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' } } },
    { name: 'Wan R2V media', body: { model: 'wan2.7-r2v', options: { media: [{ type: 'image', url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.png' }] } } },
    { name: 'Wan audio', body: { model: 'wan2.7-t2v', options: { audioUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/%2e%2e/%2e%2e/victim/x.mp3' } } },
  ])('rejects traversal-shaped $name URLs before creating the service client', async ({ body }) => {
    const response = await POST(request(body))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  // Every case above asserts a 400, so a `return 'nope'` mutation in validateVideoModelMediaShape
  // — or a `return false` in isValidFrameUrl — would leave the whole suite green while refusing
  // every real generation. The newly-added cross-shape refusals can only turn accepted
  // submissions into 400s, so at least one case has to prove the accept path still exists.
  it.each([
    { name: 'T2V with no media at all', body: { model: 'wan2.7-t2v', options: {} } },
    { name: 'I2V with an owned source image', body: { model: 'wan2.7-i2v', options: { imgUrl: OWN_UPLOAD } } },
    { name: 'I2V using the img_url alias', body: { model: 'wan2.7-i2v', options: { img_url: OWN_UPLOAD } } },
    { name: 'R2V with owned reference media', body: { model: 'wan2.7-r2v', options: { media: [{ type: 'image', url: OWN_UPLOAD }] } } },
    { name: 'Seedance 2.0 with an owned reference', body: { model: 'seedance-2-0', options: { references: [{ type: 'image', role: 'reference_image', url: OWN_UPLOAD }] } } },
  ])('lets well-formed $name through to the credit path', async ({ body }) => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request(body))

    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it('checks the img_url alias when it is the one in play', async () => {
    // Persistence used to read the pair last-write-wins while the guard read it
    // first-truthy-wins, so a payload carrying BOTH keys had `imgUrl` ownership-checked and
    // `img_url` submitted to the provider. One resolver now answers both questions: the losing
    // alias is inert (next case), and the winning one is always the checked one.
    const response = await POST(request({
      model: 'wan2.7-i2v',
      options: { img_url: 'https://attacker.example/probe.jpg' },
    }))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('ignores a losing alias rather than validating one URL and sending the other', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request({
      model: 'wan2.7-i2v',
      options: { imgUrl: OWN_UPLOAD, img_url: 'https://attacker.example/probe.jpg' },
    }))

    // Accepted on the strength of the OWNED url — which is also the only one that can now be
    // persisted, because the persist step calls the same resolver.
    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it.each([
    { name: 'a null entry', references: [null] },
    { name: 'a primitive entry', references: [42] },
    { name: 'an array entry', references: [['https://example.test/x.png']] },
  ])('answers $name in references[] with a 400, never a 500', async ({ references }) => {
    const response = await POST(request({ model: 'seedance-2-0', options: { references } }))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('names the missing field when a reference has no URL', async () => {
    // An ownership-shaped message here would tell an integrator to re-upload a file for a field
    // they never sent.
    const response = await POST(request({
      model: 'seedance-2-0',
      options: { references: [{ type: 'image', role: 'reference_image' }] },
    }))

    expect(await response.json()).toEqual({ error: 'Each reference must have a URL' })
  })

  it('refuses an empty-string reference URL', async () => {
    // isValidFrameUrl treats an absent URL as nothing to check, so an ownership-only guard let
    // `url: ''` through entirely.
    const response = await POST(request({
      model: 'seedance-2-0',
      options: { references: [{ type: 'image', role: 'reference_image', url: '' }] },
    }))

    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it.each(['480p', '1080p', '4k', 720])('rejects unsupported Mini resolution %j before credits', async (resolution) => {
    const response = await POST(request({
      model: 'seedance-2-0-mini',
      options: { resolution },
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Resolution must be one of: 720p' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('rejects gated Seedance 2.5 before creating the credit-capable service client', async () => {
    const response = await POST(request({
      model: 'seedance-2-5',
      options: { resolution: '720p' },
    }))

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'This video model is not ready for submission' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('rejects inconsistent Seedance reference type and role before credits', async () => {
    const response = await POST(request({
      model: 'seedance-2-0',
      options: {
        references: [{ type: 'image', role: 'reference_video', url: OWN_UPLOAD }],
      },
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Reference type does not match its role' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('accepts harmless resolution casing for Mini', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request({
      model: 'seedance-2-0-mini',
      options: { resolution: '720P' },
    }))

    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it('accepts 1080p for Seedance 2.0 Standard before credits', async () => {
    mockCreateServiceClient.mockRejectedValue(new Error('SERVICE_CLIENT_REACHED'))

    const response = await POST(request({
      model: 'seedance-2-0',
      options: { resolution: '1080P' },
    }))

    expect(mockCreateServiceClient).toHaveBeenCalled()
    expect(response.status).not.toBe(400)
  })

  it.each([Number.NaN, -1, 1.9, 15.1, Number.POSITIVE_INFINITY, '8', null])(
    'rejects unsafe reference-video duration metadata %j before credits',
    async (durationSec) => {
      const response = await POST(request({
        model: 'seedance-2-0-mini',
        options: {
          references: [{ type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec }],
        },
      }))

      expect(response.status).toBe(400)
      expect(mockCreateServiceClient).not.toHaveBeenCalled()
    },
  )

  it('requires duration metadata for every reference video', async () => {
    const response = await POST(request({
      model: 'seedance-2-0',
      options: { references: [{ type: 'video', role: 'reference_video', url: OWN_UPLOAD }] },
    }))
    expect(response.status).toBe(400)
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })

  it('rejects reference videos whose combined duration exceeds 15 seconds', async () => {
    const response = await POST(request({
      model: 'seedance-2-0',
      options: {
        references: [
          { type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec: 8 },
          { type: 'video', role: 'reference_video', url: OWN_UPLOAD, durationSec: 8 },
        ],
      },
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Combined reference video duration must not exceed 15 seconds' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
  })
})
