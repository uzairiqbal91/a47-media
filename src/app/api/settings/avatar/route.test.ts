import { describe, expect, it, vi, beforeEach } from 'vitest'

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
  createServiceClient: async () => ({}),
}))

vi.mock('@/lib/brand/personal-brand-kit', () => ({
  resolvePersonalBrandKit: async () => ({ kit: null }),
  getOrCreatePersonalBrandKitId: async () => ({ ok: true, brandKitId: 'kit-1' }),
}))

import { POST as uploadProfileAvatar } from './route'
import { POST as uploadBrandAvatar } from '../../brand-kit/avatar/route'

function forgedImageRequest() {
  const form = new FormData()
  form.append(
    'file',
    new Blob(["alert('stored script')"], { type: 'image/png' }),
    'avatar.png',
  )
  return { formData: async () => form }
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  upload.mockResolvedValue({ error: null })
})

describe('public avatar uploads', () => {
  it.each([
    ['profile avatar', uploadProfileAvatar],
    ['personal brand avatar', uploadBrandAvatar],
  ])('%s rejects JavaScript falsely declared as an image before upload', async (_name, post) => {
    const response = await post(forgedImageRequest() as never)

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({ error: expect.any(String) })
    expect(upload).not.toHaveBeenCalled()
  })
})
