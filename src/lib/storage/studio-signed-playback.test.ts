import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_VIDEO_BUCKET,
  imageObjectPathForSign,
  studioDurablePointer,
  studioDurableValue,
  studioObjectPathFromPublicUrl,
  studioSignedPlaybackEnabled,
  studioSignedResponseUrl,
  studioUrlForVendorFetch,
  signStudioObjectUrls,
  videoObjectPathForSign,
  withStudioVideoPlayback,
  withStudioImagePlayback,
} from './studio-signed-playback'

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(),
}))

describe('owned image thumbnail playback', () => {
  it('signs an existing sibling thumbnail with the original in one expiring batch', async () => {
    const createSignedUrls = vi.fn().mockResolvedValue({ data: [
      { path: 'publisher/image.png', signedUrl: 'https://signed/original', error: null },
      { path: 'publisher/image.png.thumb.webp', signedUrl: 'https://signed/thumbnail', error: null },
    ], error: null })
    const rows = await withStudioImagePlayback({ storage: { from: () => ({ createSignedUrls }) } } as never, { id: 'publisher' }, [{ publisher_id: 'publisher', storage_path: 'publisher/image.png', image_url: 'original' }])
    expect(createSignedUrls).toHaveBeenCalledOnce()
    expect(createSignedUrls).toHaveBeenCalledWith(['publisher/image.png', 'publisher/image.png.thumb.webp'], 600)
    expect(rows[0]).toMatchObject({ image_url: 'https://signed/original', thumbnail_url: 'https://signed/thumbnail' })
  })

  it('keeps originals when a legacy image has no thumbnail and never signs foreign rows', async () => {
    const createSignedUrls = vi.fn().mockResolvedValue({ data: [
      { path: 'publisher/image.png', signedUrl: 'https://signed/original', error: null },
      { path: 'publisher/image.png.thumb.webp', signedUrl: null, error: 'Object not found' },
    ], error: null })
    const rows = await withStudioImagePlayback({ storage: { from: () => ({ createSignedUrls }) } } as never, { id: 'publisher' }, [
      { publisher_id: 'publisher', storage_path: 'publisher/image.png', image_url: 'original' },
      { publisher_id: 'other', storage_path: 'other/private.png', image_url: 'foreign' },
    ])
    expect(createSignedUrls).toHaveBeenCalledWith(['publisher/image.png', 'publisher/image.png.thumb.webp'], 600)
    expect(rows[0]).toMatchObject({ image_url: 'https://signed/original', thumbnail_url: null })
    expect(rows[1].image_url).toBe('foreign')
  })
})

import { createServiceClient } from '@/lib/supabase/service'

describe('studioSignedPlaybackEnabled', () => {
  const prev = process.env.STUDIO_SIGNED_PLAYBACK

  afterEach(() => {
    if (prev === undefined) delete process.env.STUDIO_SIGNED_PLAYBACK
    else process.env.STUDIO_SIGNED_PLAYBACK = prev
  })

  it('enables every logged-in Studio user', () => {
    delete process.env.STUDIO_SIGNED_PLAYBACK
    expect(studioSignedPlaybackEnabled({ id: 'other', email: 'someone@example.com' })).toBe(true)
    expect(studioSignedPlaybackEnabled({ id: 'ken', email: 'ken@a47.ae' })).toBe(true)
  })

  it('can be rolled back with STUDIO_SIGNED_PLAYBACK=0', () => {
    process.env.STUDIO_SIGNED_PLAYBACK = '0'
    expect(studioSignedPlaybackEnabled({ id: 'other', email: 'someone@example.com' })).toBe(false)
  })
})

describe('path extraction', () => {
  const owner = 'a69e93c4-894f-4cb3-8c49-24660d58f41e'

  it('takes a video storage_path owned by the publisher', () => {
    expect(videoObjectPathForSign({
      publisher_id: owner,
      storage_path: `${owner}/clip.mp4`,
      storage_provider: 'supabase',
      video_url: 'https://cdn.example/ignore.mp4',
    })).toBe(`${owner}/clip.mp4`)
  })

  it('does not sign TOS rows', () => {
    expect(videoObjectPathForSign({
      publisher_id: owner,
      storage_path: `${owner}/clip.mp4`,
      storage_provider: 'tos',
    })).toBeNull()
  })

  it('parses a signed Supabase image URL for the owner folder', () => {
    const url = `https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/${owner}/pic.png?token=abc`
    expect(imageObjectPathForSign({ publisher_id: owner, image_url: url })).toBe(`${owner}/pic.png`)
  })

  it('prefers a stored image storage_path over the public URL', () => {
    expect(imageObjectPathForSign({
      publisher_id: owner,
      storage_path: `${owner}/stored.png`,
      image_url: 'https://cdn.example/ignore.png',
    })).toBe(`${owner}/stored.png`)
  })

  it('refuses another user folder', () => {
    const url = 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/someone-else/pic.png'
    expect(studioObjectPathFromPublicUrl(url, 'ai-generated-images', owner)).toBeNull()
  })
})

describe('signStudioObjectUrls', () => {
  it('maps signed URLs and skips failures', async () => {
    const createSignedUrls = vi.fn(async () => ({
      data: [
        { path: 'a/one.mp4', signedUrl: 'https://signed/one', error: null },
        { path: 'a/two.mp4', signedUrl: '', error: 'missing' },
      ],
      error: null,
    }))
    const signed = await signStudioObjectUrls(
      { storage: { from: () => ({ createSignedUrls }) } } as never,
      AI_VIDEO_BUCKET,
      ['a/one.mp4', 'a/one.mp4', 'a/two.mp4'],
      3600,
    )
    expect(createSignedUrls).toHaveBeenCalledWith(['a/one.mp4', 'a/two.mp4'], 3600)
    expect(signed.get('a/one.mp4')).toBe('https://signed/one')
    expect(signed.has('a/two.mp4')).toBe(false)
  })

  it('returns empty and keeps public fallback when signing errors', async () => {
    const signed = await signStudioObjectUrls(
      { storage: { from: () => ({ createSignedUrls: async () => ({ data: null, error: { message: 'nope' } }) }) } } as never,
      AI_VIDEO_BUCKET,
      ['a/one.mp4'],
      3600,
    )
    expect(signed.size).toBe(0)
  })
})

describe('studioSignedResponseUrl', () => {
  const prev = process.env.STUDIO_SIGNED_PLAYBACK
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  afterEach(() => {
    if (prev === undefined) delete process.env.STUDIO_SIGNED_PLAYBACK
    else process.env.STUDIO_SIGNED_PLAYBACK = prev
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl
  })

  it('fails closed when signing returns nothing', async () => {
    delete process.env.STUDIO_SIGNED_PLAYBACK
    await expect(studioSignedResponseUrl(
      { storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } } as never,
      AI_VIDEO_BUCKET,
      'user-1/a.mp4',
      3600,
    )).rejects.toThrow('Failed to sign')
  })

  it('returns a public URL when playback is rolled back', async () => {
    process.env.STUDIO_SIGNED_PLAYBACK = '0'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    await expect(studioSignedResponseUrl(
      { storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } } as never,
      AI_VIDEO_BUCKET,
      'user-1/a.mp4',
      3600,
    )).resolves.toBe('https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4')
  })
})

describe('studioDurablePointer', () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  afterEach(() => {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl
  })

  it('strips token from a signed Studio URL', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    expect(studioDurablePointer(
      'https://proj.supabase.co/storage/v1/object/sign/ai_videos/user-1/uploads/a.png?token=secret',
    )).toBe('https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/a.png')
  })

  it('leaves CDN URLs unchanged', () => {
    expect(studioDurablePointer('https://ark.example/clip.mp4')).toBe('https://ark.example/clip.mp4')
  })

  it('leaves public-shaped Studio URLs unchanged without rewriting', () => {
    const publicUrl = 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4'
    expect(studioDurablePointer(publicUrl)).toBe(publicUrl)
  })

  it('rewrites nested option URLs and leaves numbers alone', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    expect(studioDurableValue({
      duration: 5,
      firstFrameUrl: 'https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/user-1/a.png?token=x',
      references: [{ url: 'https://cdn.example/keep.png', role: 'image' }],
    })).toEqual({
      duration: 5,
      firstFrameUrl: 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/a.png',
      references: [{ url: 'https://cdn.example/keep.png', role: 'image' }],
    })
  })
})

describe('studioUrlForVendorFetch', () => {
  const prev = process.env.STUDIO_SIGNED_PLAYBACK
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  afterEach(() => {
    if (prev === undefined) delete process.env.STUDIO_SIGNED_PLAYBACK
    else process.env.STUDIO_SIGNED_PLAYBACK = prev
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl
    vi.mocked(createServiceClient).mockReset()
  })

  it('passes CDN URLs through', async () => {
    await expect(studioUrlForVendorFetch('https://ark.example/clip.mp4')).resolves.toBe('https://ark.example/clip.mp4')
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('re-mints a signed Studio URL at submit', async () => {
    delete process.env.STUDIO_SIGNED_PLAYBACK
    vi.mocked(createServiceClient).mockResolvedValue({
      storage: {
        from: () => ({
          createSignedUrls: async () => ({
            data: [{ path: 'user-1/a.png', signedUrl: 'https://signed/fresh', error: null }],
            error: null,
          }),
        }),
      },
    } as never)
    await expect(studioUrlForVendorFetch(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.png',
    )).resolves.toBe('https://signed/fresh')
  })

  it('returns public-shaped URLs when playback is rolled back', async () => {
    process.env.STUDIO_SIGNED_PLAYBACK = '0'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    await expect(studioUrlForVendorFetch(
      'https://proj.supabase.co/storage/v1/object/sign/ai_videos/user-1/a.png?token=old',
    )).resolves.toBe('https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.png')
    expect(createServiceClient).not.toHaveBeenCalled()
  })
})

describe('withStudioVideoPlayback', () => {
  it('mints signed URLs for any logged-in user', async () => {
    const rows = [{
      publisher_id: 'user-1',
      storage_path: 'user-1/a.mp4',
      storage_provider: 'supabase' as const,
      video_url: 'https://public.example/a.mp4',
    }]
    const createSignedUrls = vi.fn(async () => ({
      data: [{ path: 'user-1/a.mp4', signedUrl: 'https://signed/a', error: null }],
      error: null,
    }))
    const out = await withStudioVideoPlayback(
      { storage: { from: () => ({ createSignedUrls }) } } as never,
      { id: 'user-1', email: 'other@example.com' },
      rows,
    )
    expect(createSignedUrls).toHaveBeenCalled()
    expect(out[0].video_url).toBe('https://signed/a')
  })
})
