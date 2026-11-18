/**
 * The vendor client is mocked. Nothing in this file contacts Post for Me.
 * It checks the exact URLs the publisher would have sent, and that those URLs
 * were probed before the call.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  createPost: vi.fn(),
  createSignedUrl: vi.fn(),
}))

vi.mock('@/lib/net/safe-fetch', async (io) => ({
  ...(await io<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: mocks.safeFetch,
}))
vi.mock('@/lib/social/postforme-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/postforme-client')>()),
  createPost: mocks.createPost,
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(async () => ({
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: (path: string, expiresIn: number) => mocks.createSignedUrl(bucket, path, expiresIn),
      }),
    },
  })),
}))

import { submitCreatorVideoSocialPosts, type ClaimedCreatorVideoPost } from '@/lib/social/creator-video-social'
import { defaultCreatorVideoSocialDraft } from '@/lib/social/creator-video-contract'
import { POST_VALIDATION_MESSAGE } from '@/lib/social/post-helpers'
import { submitPublish, type PreparedPublish } from '@/lib/social/publish-headless'
import {
  isBareVendorInvalidRequest,
  postingFailureForPerson,
  vendorUrlFetchable,
  VENDOR_MEDIA_TTL_SECONDS,
} from '@/lib/social/vendor-media'

const RUN = '1e35acd8-0000-4000-8000-000000000001'
const SLIDE_NAMES = ['slide-1.png', 'slide-2.png']
const publicSlide = (name: string) =>
  `https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/${RUN}/${name}`
const signedSlide = (name: string) =>
  `https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/${RUN}/${name}?token=abc.def.ghi`

const OWNER = '03404dfe-8092-4620-9c09-e025a3d00892'
const PUBLIC_VIDEO = `https://proj.supabase.co/storage/v1/object/public/ai_videos/${OWNER}/video.mp4`
const SIGNED_VIDEO = `https://proj.supabase.co/storage/v1/object/sign/ai_videos/${OWNER}/video.mp4?token=abc.def.ghi`

const SLIDES_SENTENCE = "Instagram couldn't load the slides. Nothing was posted."
const VIDEO_SENTENCE = "Instagram couldn't load the video. Nothing was posted."

function service(runs: Array<{ id: string; publisher_id: string }> = [{ id: RUN, publisher_id: OWNER }]) {
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
  const runsQueries: string[][] = []
  const client = {
    from(table: string) {
      if (table === 'runs') {
        const builder: Record<string, unknown> = {}
        let ids: string[] = []
        builder.select = () => builder
        builder.eq = () => builder
        builder.in = (_column: string, values: string[]) => {
          ids = [...values]
          runsQueries.push(ids)
          return builder
        }
        builder.then = (resolve: (value: { data: typeof runs; error: null }) => unknown) =>
          Promise.resolve(resolve({
            data: runs.filter((row) => ids.includes(row.id)),
            error: null,
          }))
        return builder
      }
      const builder: Record<string, unknown> = {}
      builder.update = (payload: Record<string, unknown>) => {
        updates.push({ table, payload })
        return builder
      }
      builder.insert = () => builder
      builder.eq = () => builder
      builder.is = () => builder
      builder.in = () => builder
      builder.select = () => builder
      builder.then = (resolve: (value: { data: Array<{ id: string }>; error: null }) => unknown) =>
        Promise.resolve(resolve({ data: [{ id: 'row' }], error: null }))
      return builder
    },
  }
  return { client, updates, runsQueries }
}

function carouselPrepared(client: unknown): PreparedPublish {
  return {
    ok: true,
    service: client as PreparedPublish['service'],
    input: {
      contentOutputId: '7cf2c5fb-0000-4000-8000-000000000007',
      platform: 'instagram',
      actorUserId: 'actor',
      publisherUserId: 'owner',
      reason: { kind: 'operator' },
    },
    output: {
      id: '7cf2c5fb-0000-4000-8000-000000000007',
      run_id: RUN,
      content: 'CAROUSEL_FORMAT',
      generated_image_urls: SLIDE_NAMES.map(publicSlide),
    } as never,
    gatedWorkspaceId: null,
    platform: 'instagram',
    postType: 'carousel',
    slideIndex: null,
    caption: 'Night market',
    sourcesOmitted: false,
    pfmAccountId: 'acct-1',
    postRowId: 'row-1',
    publisherId: OWNER,
  }
}

function claimedAd(): ClaimedCreatorVideoPost {
  return {
    id: 'row',
    generation_id: 'gen-1',
    publisher_id: OWNER,
    platform: 'instagram',
    attempt_id: 'attempt',
    provider_post_id: null,
    status: 'uploading',
    url: null,
    error_message: null,
    submitted_at: '',
    updated_at: '',
    payload: {
      caption: 'Caption',
      accountId: 'account',
      mediaUrl: PUBLIC_VIDEO,
      coverSeconds: 2,
      coverUrl: null,
      settings: defaultCreatorVideoSocialDraft().settings,
    },
  }
}

function sentUrls(): string[] {
  const media = mocks.createPost.mock.calls[0][0].media as Array<{ url: string }>
  return media.map((item) => item.url)
}

function probedUrls(): string[] {
  return mocks.safeFetch.mock.calls.map((call) => String(call[0]))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('POSTIZ_BASE_URL', '')
  vi.stubEnv('POSTIZ_API_KEY', '')
  vi.stubEnv('POSTFORME_API_KEY', '')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
  mocks.safeFetch.mockResolvedValue(new Response(null, { status: 200 }))
  mocks.createPost.mockResolvedValue({
    id: 'pfm-post-1',
    caption: '',
    status: 'processing',
    social_accounts: ['acct-1'],
  })
  mocks.createSignedUrl.mockImplementation(async (bucket: string, path: string, expiresIn: number) => {
    expect(expiresIn).toBe(VENDOR_MEDIA_TTL_SECONDS)
    return {
      data: {
        signedUrl: `https://proj.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=abc.def.ghi`,
      },
      error: null,
    }
  })
})

describe('confirm hands the vendor signed, fetchable media', () => {
  it('sends the signed carousel slides it just probed, not the public pointers', async () => {
    const { client, runsQueries } = service()
    const result = await submitPublish(carouselPrepared(client))

    expect(result.ok).toBe(true)
    expect(runsQueries).toEqual([[RUN]])
    const expected = SLIDE_NAMES.map(signedSlide)
    expect(sentUrls()).toEqual(expected)
    expect(probedUrls()).toEqual(expected)
    for (const url of sentUrls()) {
      expect(url).toContain('/storage/v1/object/sign/A47/')
      expect(url).toContain('token=abc.def.ghi')
      expect(url).not.toContain('/object/public/')
    }
    expect(mocks.createPost).toHaveBeenCalledTimes(1)
  })

  it('posts a video carousel whose slides live on another run of the same publisher', async () => {
    const source = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const graphicRun = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    const made = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const { client, runsQueries } = service([
      { id: source, publisher_id: OWNER },
      { id: graphicRun, publisher_id: OWNER },
    ])
    const prepared = carouselPrepared(client)
    const slide = `https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/${source}/variant/slide-1.png`
    const graphic = `https://proj.supabase.co/storage/v1/object/public/A47/Graphic/${graphicRun}/html-slide-2.png`
    prepared.output = {
      ...prepared.output,
      run_id: made,
      content: { kind: 'video_carousel' },
      video_url: PUBLIC_VIDEO,
      generated_image_urls: [slide, graphic],
    } as never
    const result = await submitPublish(prepared)

    expect(result.ok).toBe(true)
    expect(runsQueries).toEqual([[source, graphicRun]])
    expect(sentUrls()).toEqual([
      SIGNED_VIDEO,
      `https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/${source}/variant/slide-1.png?token=abc.def.ghi`,
      `https://proj.supabase.co/storage/v1/object/sign/A47/Graphic/${graphicRun}/html-slide-2.png?token=abc.def.ghi`,
    ])
    expect(mocks.createPost).toHaveBeenCalledTimes(1)
  })

  it('refuses a video carousel whose slides belong to a different publisher', async () => {
    const source = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const { client, runsQueries } = service([{ id: source, publisher_id: 'other-publisher' }])
    const prepared = carouselPrepared(client)
    prepared.output = {
      ...prepared.output,
      run_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      content: { kind: 'video_carousel' },
      video_url: PUBLIC_VIDEO,
      generated_image_urls: [
        `https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/${source}/variant/slide-1.png`,
      ],
    } as never
    const result = await submitPublish(prepared)

    expect(runsQueries).toEqual([[source]])
    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('media_error')
    expect(result.submitted).toBeUndefined()
  })

  it('refuses a video carousel whose slide run does not exist', async () => {
    const source = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const { client, runsQueries } = service([])
    const prepared = carouselPrepared(client)
    prepared.output = {
      ...prepared.output,
      run_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      content: { kind: 'video_carousel' },
      video_url: PUBLIC_VIDEO,
      generated_image_urls: [
        `https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/${source}/variant/slide-1.png`,
      ],
    } as never
    const result = await submitPublish(prepared)

    expect(runsQueries).toEqual([[source]])
    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('media_error')
    expect(result.submitted).toBeUndefined()
  })

  it('refuses another run\'s slide before the vendor, as a media error', async () => {
    const { client } = service()
    const prepared = carouselPrepared(client)
    prepared.output = {
      ...prepared.output,
      generated_image_urls: [
        'https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/other-workspace-run/variant/slide-1.png',
      ],
    }
    const result = await submitPublish(prepared)

    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(mocks.createSignedUrl).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('media_error')
    expect(result.submitted).toBeUndefined()
  })

  it('refuses before the vendor when those exact URLs are not fetchable', async () => {
    mocks.safeFetch.mockResolvedValue(new Response('Bucket not found', { status: 400 }))
    const { client } = service()
    const result = await submitPublish(carouselPrepared(client))

    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.submitted).toBeUndefined()
    expect(result.refusal.code).toBe('media_error')
    expect(result.refusal.reason).toBe(SLIDES_SENTENCE)
  })

  it('says the slides could not be loaded when the vendor returns a bare Invalid Request', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.createPost.mockRejectedValue(Object.assign(new Error('Post for Me API error: Invalid Request'), {
      pfmError: { status: 400, message: 'Invalid Request', isAuthError: false },
    }))
    const { client, updates } = service()
    const result = await submitPublish(carouselPrepared(client))

    expect(mocks.createPost).toHaveBeenCalledTimes(1)
    expect(sentUrls().every((url) => url.includes('/object/sign/') && !url.includes('/object/public/'))).toBe(true)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.reason).toBe(SLIDES_SENTENCE)
    expect(result.refusal.reason).not.toContain('Post for Me')
    expect(result.refusal.reason).not.toContain('Invalid Request')
    expect(updates.find((row) => row.payload.status === 'failed')?.payload.error_message).toBe(SLIDES_SENTENCE)
    expect(updates.some((row) => row.table === 'social_connections')).toBe(false)
    expect(JSON.stringify(spy.mock.calls)).toContain('Post for Me API error: Invalid Request')
    spy.mockRestore()
  })

  it('signs and probes an ad video before the vendor is called', async () => {
    const { client } = service()
    await submitCreatorVideoSocialPosts(client as never, [claimedAd()])

    expect(mocks.createPost).toHaveBeenCalledTimes(1)
    expect(sentUrls()).toEqual([SIGNED_VIDEO])
    expect(probedUrls()).toEqual([SIGNED_VIDEO])
    expect(SIGNED_VIDEO).not.toContain('/object/public/')
  })

  it('does not call the vendor when the ad video cannot be fetched', async () => {
    mocks.safeFetch.mockResolvedValue(new Response('Bucket not found', { status: 400 }))
    const { client, updates } = service()
    const sent = await submitCreatorVideoSocialPosts(client as never, [claimedAd()])

    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(sent.mediaRefusedAttemptIds).toEqual(['attempt'])
    expect(updates.find((row) => row.payload.status === 'failed')?.payload.error_message).toBe(VIDEO_SENTENCE)
  })

  it('does not treat a vendor Invalid Request as a media check the preview can retry', async () => {
    mocks.createPost.mockRejectedValue(Object.assign(new Error('Post for Me API error: Invalid Request'), {
      pfmError: { status: 400, message: 'Invalid Request', isAuthError: false },
    }))
    const { client } = service()
    const sent = await submitCreatorVideoSocialPosts(client as never, [claimedAd()])

    expect(mocks.createPost).toHaveBeenCalledTimes(1)
    expect(sent.mediaRefusedAttemptIds).toEqual([])
  })

  it('keeps a caption Invalid Request on the caption sentence', () => {
    expect(isBareVendorInvalidRequest('Post for Me API error: Invalid Request')).toBe(true)
    expect(isBareVendorInvalidRequest('Post for Me API error: Invalid Request: caption is too long')).toBe(false)
    expect(postingFailureForPerson('Post for Me API error: Invalid Request: caption is too long', {
      platform: 'instagram',
      hadMedia: true,
      noun: 'slides',
    })).toBe(POST_VALIDATION_MESSAGE)
  })

  it('uses a ranged GET when a CDN rejects HEAD, and still refuses a signed storage miss', async () => {
    mocks.safeFetch.mockImplementation(async (_url: string, init?: { method?: string; headers?: { Range?: string } }) => {
      if (init?.method === 'HEAD') return new Response(null, { status: 403 })
      expect(init?.headers?.Range).toBe('bytes=0-0')
      return new Response(null, { status: 206 })
    })
    await expect(vendorUrlFetchable('https://cdn.example/clip.mp4')).resolves.toBe(true)
    expect(mocks.safeFetch.mock.calls.map((call) => call[1]?.method)).toEqual(['HEAD', 'GET'])

    mocks.safeFetch.mockReset()
    mocks.safeFetch.mockResolvedValue(new Response('Bucket not found', { status: 400 }))
    await expect(vendorUrlFetchable(SIGNED_VIDEO)).resolves.toBe(false)
    expect(mocks.safeFetch).toHaveBeenCalledTimes(1)
    expect(mocks.safeFetch.mock.calls[0]?.[1]?.method).toBe('HEAD')
  })
})
