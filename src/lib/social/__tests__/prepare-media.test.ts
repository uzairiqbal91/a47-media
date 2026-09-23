import { beforeEach, describe, expect, it, vi } from 'vitest'

const createSignedUrl = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(async () => ({
    storage: { from: () => ({ createSignedUrl }) },
  })),
}))

import { prepareMediaForPostForMe } from '@/lib/social/prepare-media'

describe('prepareMediaForPostForMe', () => {
  beforeEach(() => {
    createSignedUrl.mockReset()
  })

  it('passes CDN URLs through without signing', async () => {
    await expect(prepareMediaForPostForMe('https://ark.example/clip.mp4')).resolves.toBe(
      'https://ark.example/clip.mp4',
    )
    expect(createSignedUrl).not.toHaveBeenCalled()
  })

  it('mints a 1h signed URL for Studio storage objects', async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.test/a' }, error: null })
    await expect(prepareMediaForPostForMe(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4',
    )).resolves.toBe('https://signed.test/a')
    expect(createSignedUrl).toHaveBeenCalledWith('user-1/a.mp4', 3600)
  })

  it('fails closed instead of posting the public pointer', async () => {
    createSignedUrl.mockResolvedValue({ data: null, error: { message: 'missing' } })
    await expect(prepareMediaForPostForMe(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4',
    )).rejects.toThrow('missing')
  })
})
