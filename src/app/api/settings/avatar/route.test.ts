import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

const getUser = vi.fn()
const upload = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser },
    storage: {
      from: () => ({
        list: async () => ({ data: [] }),
        remove: async () => ({ error: null }),
        upload,
        getPublicUrl: () => ({ data: { publicUrl: 'https://cdn.example/avatar.png' } }),
      }),
    },
    from: () => ({
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }),
  createServiceClient: async () => ({
    from: () => ({
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }),
}))

vi.mock('@/lib/brand/personal-brand-kit', () => ({
  resolvePersonalBrandKit: async () => ({ kit: null }),
  getOrCreatePersonalBrandKitId: async () => ({ ok: true, brandKitId: 'kit-1' }),
}))

import { POST as uploadProfileAvatar } from './route'
import { POST as uploadBrandAvatar } from '../../brand-kit/avatar/route'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(64)])
const GIF_BYTES = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...Buffer.alloc(64)])

function requestWith(file: File | string): NextRequest {
  const form = new FormData()
  form.append('file', file)
  // jsdom File is not undici File, so NextRequest multipart parsing throws.
  // The routes only call formData(), so stub that — same pattern as before.
  return { formData: async () => form } as NextRequest
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  upload.mockResolvedValue({ error: null })
})

describe('avatar uploads', () => {
  it.each([
    ['profile avatar', uploadProfileAvatar, 'File must be PNG, JPEG, or WebP'],
    ['personal brand avatar', uploadBrandAvatar, 'File must be PNG, JPEG, WebP, or GIF'],
  ])('%s rejects JavaScript falsely declared as an image before upload', async (_name, post, error) => {
    const response = await post(
      requestWith(new File(["alert('stored script')"], 'avatar.png', { type: 'image/png' })),
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error })
    expect(upload).not.toHaveBeenCalled()
  })

  it.each([
    ['profile avatar', uploadProfileAvatar],
    ['personal brand avatar', uploadBrandAvatar],
  ])('%s rejects a non-file multipart field with 400', async (_name, post) => {
    const response = await post(requestWith('not-a-file'))

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: 'No file provided' })
    expect(upload).not.toHaveBeenCalled()
  })

  it.each([
    ['profile avatar', uploadProfileAvatar],
    ['personal brand avatar', uploadBrandAvatar],
  ])('%s stores the sniffed PNG type, not the declared GIF type', async (_name, post) => {
    const response = await post(
      requestWith(new File([PNG_BYTES], 'avatar.png', { type: 'image/gif' })),
    )

    expect(response.status).toBe(200)
    expect(upload).toHaveBeenCalledWith(
      'user-1/avatar.png',
      expect.any(Buffer),
      expect.objectContaining({ contentType: 'image/png' }),
    )
  })

  it('profile avatar rejects a real GIF because that route does not allow GIF', async () => {
    const response = await uploadProfileAvatar(
      requestWith(new File([GIF_BYTES], 'avatar.gif', { type: 'image/gif' })),
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: 'File must be PNG, JPEG, or WebP' })
    expect(upload).not.toHaveBeenCalled()
  })
})
