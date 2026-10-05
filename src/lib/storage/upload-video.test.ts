import { afterEach, describe, expect, it, vi } from 'vitest'

describe('uploadVideoToStorage', () => {
  const originalProvider = process.env.VIDEO_STORAGE_PROVIDER
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  afterEach(() => {
    if (originalProvider === undefined) delete process.env.VIDEO_STORAGE_PROVIDER
    else process.env.VIDEO_STORAGE_PROVIDER = originalProvider
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl
    vi.resetModules()
  })

  it('keeps a preview fixture in Supabase when finished videos are set to BytePlus', async () => {
    process.env.VIDEO_STORAGE_PROVIDER = 'tos'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    vi.resetModules()
    const upload = vi.fn().mockResolvedValue({ error: null })
    const from = vi.fn(() => ({ upload }))
    const { uploadVideoToStorage } = await import('./upload-video')

    const result = await uploadVideoToStorage(
      Buffer.from('clip'),
      'publisher-1',
      'row-1',
      { storage: { from } } as never,
      false,
      'supabase',
    )

    expect(from).toHaveBeenCalledWith('ai_videos')
    expect(upload).toHaveBeenCalledWith('publisher-1/row-1.mp4', Buffer.from('clip'), {
      contentType: 'video/mp4',
      upsert: false,
    })
    expect(result).toEqual({
      storagePath: 'publisher-1/row-1.mp4',
      videoUrl: 'https://example.supabase.co/storage/v1/object/public/ai_videos/publisher-1/row-1.mp4',
      storageProvider: 'supabase',
    })
  })
})
