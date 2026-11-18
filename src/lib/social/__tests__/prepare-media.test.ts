import { beforeEach, describe, expect, it, vi } from 'vitest'

const createSignedUrl = vi.fn()
const from = vi.fn((bucket: string) => {
  signedBuckets.push(bucket)
  return { createSignedUrl }
})
const signedBuckets: string[] = []

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(async () => ({
    storage: { from },
  })),
}))

import { prepareMediaForPostForMe } from '@/lib/social/prepare-media'
import { VENDOR_MEDIA_TTL_SECONDS } from '@/lib/social/vendor-media'

const SIGNED = 'https://proj.supabase.co/storage/v1/object/sign/ai_videos/user-1/a.mp4?token=aaa.bbb.ccc'

const ORIGIN = 'https://proj.supabase.co'
const VICTIM = 'victim-user/secret.mp4'

describe('prepareMediaForPostForMe', () => {
  beforeEach(() => {
    createSignedUrl.mockReset()
    from.mockClear()
    signedBuckets.length = 0
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  })

  it('passes CDN URLs through without signing', async () => {
    await expect(prepareMediaForPostForMe('https://ark.example/clip.mp4')).resolves.toBe(
      'https://ark.example/clip.mp4',
    )
    expect(createSignedUrl).not.toHaveBeenCalled()
  })

  it('mints a signed URL with the shared vendor expiry', async () => {
    createSignedUrl.mockResolvedValue({ data: { signedUrl: SIGNED }, error: null })
    await expect(prepareMediaForPostForMe(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4',
    )).resolves.toBe(SIGNED)
    expect(createSignedUrl).toHaveBeenCalledWith('user-1/a.mp4', VENDOR_MEDIA_TTL_SECONDS)
    expect(VENDOR_MEDIA_TTL_SECONDS).toBeGreaterThan(60 * 60)
  })

  it('signs a private carousel slide, including one saved without /storage/v1', async () => {
    createSignedUrl.mockImplementation(async (path: string) => ({
      data: {
        signedUrl: `https://proj.supabase.co/storage/v1/object/sign/A47/${path}?token=aaa.bbb.ccc`,
      },
      error: null,
    }))
    const path = 'CarouselVariants/1e35acd8/slide-1.png'
    const signed = `https://proj.supabase.co/storage/v1/object/sign/A47/${path}?token=aaa.bbb.ccc`
    await expect(prepareMediaForPostForMe(
      `https://proj.supabase.co/storage/v1/object/public/A47/${path}`,
    )).resolves.toBe(signed)
    await expect(prepareMediaForPostForMe(
      `https://proj.supabase.co/object/public/A47/${path}`,
    )).resolves.toBe(signed)
    expect(createSignedUrl).toHaveBeenCalledWith(path, VENDOR_MEDIA_TTL_SECONDS)
    expect(signed).not.toContain('/object/public/')
  })

  it('fails closed instead of posting the public pointer', async () => {
    createSignedUrl.mockResolvedValue({ data: null, error: { message: 'missing' } })
    await expect(prepareMediaForPostForMe(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4',
    )).rejects.toThrow('Failed to sign media URL for posting')
    createSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4' },
      error: null,
    })
    await expect(prepareMediaForPostForMe(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/a.mp4',
    )).rejects.toThrow('Failed to sign media URL for posting')
  })

  it('signs a real slide on this project and refuses the other three', async () => {
    createSignedUrl.mockImplementation(async (path: string) => ({
      data: { signedUrl: `${ORIGIN}/storage/v1/object/sign/A47/${path}?token=aaa.bbb.ccc` },
      error: null,
    }))
    const path = 'CarouselVariants/1e35acd8/slide-1.png'
    await expect(prepareMediaForPostForMe(
      `${ORIGIN}/storage/v1/object/public/A47/${path}`,
    )).resolves.toContain('/object/sign/A47/')
    expect(signedBuckets).toEqual(['A47'])
    expect(createSignedUrl).toHaveBeenCalledWith(path, VENDOR_MEDIA_TTL_SECONDS)

    const attacks = [
      `https://evil.example/storage/v1/object/public/ai_videos/${VICTIM}`,
      `https://other.supabase.co/storage/v1/object/public/ai_videos/${VICTIM}`,
      `${ORIGIN}/storage/v1/object/public/ai_videos/me/../../${VICTIM}`,
      `${ORIGIN}/storage/v1/object/public/ai_videos/me/%2e%2e/%2e%2e/${VICTIM}`,
    ]
    for (const url of attacks) {
      createSignedUrl.mockClear()
      from.mockClear()
      signedBuckets.length = 0
      await expect(prepareMediaForPostForMe(url)).rejects.toThrow('storage path is missing')
      expect(createSignedUrl).not.toHaveBeenCalled()
      expect(signedBuckets).not.toContain('victim-user')
      expect(from).not.toHaveBeenCalled()
    }
  })

  it('does not sign another publisher folder in a studio bucket', async () => {
    const publisher = '03404dfe-8092-4620-9c09-e025a3d00892'
    await expect(prepareMediaForPostForMe(
      `${ORIGIN}/storage/v1/object/public/ai_videos/${VICTIM}`,
      { publisherId: publisher },
    )).rejects.toThrow('storage path is missing')
    expect(createSignedUrl).not.toHaveBeenCalled()

    createSignedUrl.mockResolvedValue({
      data: { signedUrl: `${ORIGIN}/storage/v1/object/sign/ai_videos/${publisher}/video.mp4?token=aaa.bbb.ccc` },
      error: null,
    })
    await expect(prepareMediaForPostForMe(
      `${ORIGIN}/storage/v1/object/public/ai_videos/${publisher}/video.mp4`,
      { publisherId: publisher },
    )).resolves.toContain(`/ai_videos/${publisher}/video.mp4`)
    expect(createSignedUrl).toHaveBeenCalledWith(`${publisher}/video.mp4`, VENDOR_MEDIA_TTL_SECONDS)
  })

  it('signs only this output\'s own slide, hero and video', async () => {
    const runId = '1e35acd8-0000-4000-8000-000000000001'
    const publisher = '03404dfe-8092-4620-9c09-e025a3d00892'
    const own = { content: true, runId, publisherId: publisher }
    createSignedUrl.mockImplementation(async (path: string) => ({
      data: { signedUrl: `${ORIGIN}/storage/v1/object/sign/bucket/${path}?token=aaa.bbb.ccc` },
      error: null,
    }))

    const ownSlide = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/${runId}/variant/slide-1.png`
    const ownGraphic = `${ORIGIN}/storage/v1/object/public/A47/Graphic/${runId}/html-slide-1.png`
    const ownHero = `${ORIGIN}/storage/v1/object/public/hero-images/${runId}/hero-v1.png`
    const ownVideo = `${ORIGIN}/storage/v1/object/public/ai_videos/${publisher}/secret.mp4`
    await expect(prepareMediaForPostForMe(ownSlide, own)).resolves.toContain('/object/sign/')
    await expect(prepareMediaForPostForMe(ownGraphic, own)).resolves.toContain('/object/sign/')
    await expect(prepareMediaForPostForMe(ownHero, own)).resolves.toContain('/object/sign/')
    await expect(prepareMediaForPostForMe(ownVideo, own)).resolves.toContain('/object/sign/')
    expect(createSignedUrl).toHaveBeenCalledWith(`CarouselVariants/${runId}/variant/slide-1.png`, VENDOR_MEDIA_TTL_SECONDS)
    expect(createSignedUrl).toHaveBeenCalledWith(`Graphic/${runId}/html-slide-1.png`, VENDOR_MEDIA_TTL_SECONDS)
    expect(createSignedUrl).toHaveBeenCalledWith(`${runId}/hero-v1.png`, VENDOR_MEDIA_TTL_SECONDS)
    expect(createSignedUrl).toHaveBeenCalledWith(`${publisher}/secret.mp4`, VENDOR_MEDIA_TTL_SECONDS)
    expect(signedBuckets).toEqual(['A47', 'A47', 'hero-images', 'ai_videos'])

    const foreign = [
      `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/other-workspace-run/variant/slide-1.png`,
      `${ORIGIN}/storage/v1/object/public/hero-images/other-run/hero-v1.png`,
      `${ORIGIN}/storage/v1/object/public/ai_videos/victim-user/secret.mp4`,
    ]
    for (const url of foreign) {
      createSignedUrl.mockClear()
      from.mockClear()
      await expect(prepareMediaForPostForMe(url, own)).rejects.toThrow('storage path is missing')
      expect(createSignedUrl).not.toHaveBeenCalled()
      expect(from).not.toHaveBeenCalled()
    }
  })

  it('signs a slide or hero from another run only when that run was allowed', async () => {
    const runId = '1e35acd8-0000-4000-8000-000000000001'
    const source = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const publisher = '03404dfe-8092-4620-9c09-e025a3d00892'
    const owner = { content: true, runId, publisherId: publisher, allowedRunIds: new Set([source]) }
    createSignedUrl.mockImplementation(async (path: string) => ({
      data: { signedUrl: `${ORIGIN}/storage/v1/object/sign/bucket/${path}?token=aaa.bbb.ccc` },
      error: null,
    }))

    const slide = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/${source}/variant/slide-1.png`
    const hero = `${ORIGIN}/storage/v1/object/public/hero-images/${source}/hero-v1.png`
    await expect(prepareMediaForPostForMe(slide, owner)).resolves.toContain('/object/sign/')
    await expect(prepareMediaForPostForMe(hero, owner)).resolves.toContain('/object/sign/')

    const refused = [
      `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/${source}-evil/variant/slide-1.png`,
      `${ORIGIN}/storage/v1/object/public/A47/carouselvariants/${source}/variant/slide-1.png`,
      `${ORIGIN}/storage/v1/object/public/hero-images/${source}-evil/hero-v1.png`,
    ]
    for (const url of refused) {
      createSignedUrl.mockClear()
      await expect(prepareMediaForPostForMe(url, owner)).rejects.toThrow('storage path is missing')
      expect(createSignedUrl).not.toHaveBeenCalled()
    }
  })
})
