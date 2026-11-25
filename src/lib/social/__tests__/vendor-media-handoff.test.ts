/**
 * The vendor client is mocked. Nothing in this file contacts Post for Me.
 * It checks the exact URLs the publisher would have sent, and that those URLs
 * were probed before the call.
 */
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  createPost: vi.fn(),
  createSignedUrl: vi.fn(),
  createMediaUpload: vi.fn(),
  uploadToSignedUrl: vi.fn(),
}))

// ENG-2382: the connection check has its own tests; here it is ok unless a test says otherwise.
vi.mock('@/lib/social/connection-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/social/connection-ownership')>()),
  verifyPostingConnection: vi.fn(async () => 'ok'),
}))
vi.mock('@/lib/net/safe-fetch', async (io) => ({
  ...(await io<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: mocks.safeFetch,
}))
vi.mock('@/lib/social/postforme-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/postforme-client')>()),
  createPost: mocks.createPost,
  createMediaUpload: mocks.createMediaUpload,
  uploadToSignedUrl: mocks.uploadToSignedUrl,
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
import { redactVendorLog } from '@/lib/social/postforme-client'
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

function stagedUrl(index: number): string {
  return `https://cdn.postforme.dev/media/${index}`
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('POSTIZ_BASE_URL', '')
  vi.stubEnv('POSTIZ_API_KEY', '')
  vi.stubEnv('POSTFORME_API_KEY', '')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
  const png = await sharp({
    create: { width: 8, height: 10, channels: 3, background: { r: 20, g: 40, b: 200 } },
  }).png().toBuffer()
  let placed = 0
  mocks.createMediaUpload.mockImplementation(async () => {
    placed += 1
    return { media_url: stagedUrl(placed), upload_url: `https://uploads.postforme.dev/put/${placed}` }
  })
  mocks.uploadToSignedUrl.mockResolvedValue(undefined)
    mocks.safeFetch.mockImplementation(async (url: string, init?: { method?: string }) => {
    const path = (() => {
      try { return new URL(url).pathname.toLowerCase() } catch { return '' }
    })()
    const video = path.endsWith('.mp4') || path.endsWith('.mov')
    const type = video ? 'video/mp4' : 'image/png'
    if (init?.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-type': type } })
    const body = video ? Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112]) : new Uint8Array(png)
    return new Response(body, { status: 200, headers: { 'content-type': type } })
  })
  mocks.createPost.mockResolvedValue({
    id: 'pfm-post-1',
    caption: '',
    status: 'processing',
    social_accounts: ['acct-1'],
  })
  mocks.createSignedUrl.mockImplementation(async (bucket: string, path: string, expiresIn: number) => {
    expect(expiresIn).toBe(VENDOR_MEDIA_TTL_SECONDS)
    const host = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://proj.supabase.co'
    return {
      data: {
        signedUrl: `${host}/storage/v1/object/sign/${bucket}/${path}?token=abc.def.ghi`,
      },
      error: null,
    }
  })
})

describe('confirm hands the vendor signed, fetchable media', () => {
  it('probes the signed slides, then posts the public vendor urls', async () => {
    const { client, runsQueries } = service()
    const result = await submitPublish(carouselPrepared(client))

    expect(result.ok).toBe(true)
    expect(runsQueries).toEqual([[RUN]])
    const signed = SLIDE_NAMES.map(signedSlide)
    expect(probedUrls().slice(0, signed.length)).toEqual(signed)
    expect(sentUrls()).toEqual([stagedUrl(1), stagedUrl(2)])
    for (const url of sentUrls()) {
      expect(url).not.toContain('/storage/v1/object/sign/')
      expect(url).not.toContain('token=')
      expect(url).not.toContain('/object/public/')
      expect(new URL(url).search).toBe('')
    }
    expect(mocks.uploadToSignedUrl).toHaveBeenCalledTimes(2)
    expect(mocks.uploadToSignedUrl.mock.calls.every((call) => call[2] === 'image/jpeg')).toBe(true)
    const downloads = mocks.safeFetch.mock.calls.filter((call) => call[1]?.method !== 'HEAD')
    expect(downloads.length).toBe(2)
    for (const call of downloads) {
      expect(call[2]).toEqual(expect.objectContaining({ maxRedirects: 0 }))
    }
    expect(mocks.createPost).toHaveBeenCalledTimes(1)
  })

  it('places the Torchlight slides after probing the signed urls for that run', async () => {
    const host = 'https://proj.supabase.co'
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', host)
    const run = '1e35acd8-1936-4d70-9d06-f53ea02c76c9'
    const publisher = 'b10d24df-3bbe-4d67-af03-afa67bf36bcd'
    const variant = '9ca35f65-1fba-4ce4-839f-3126786e084a'
    const outputId = '7cf2c5fb-6368-4a0d-96ce-429ea17698de'
    const { client, runsQueries } = service([{ id: run, publisher_id: publisher }])
    const prepared = carouselPrepared(client)
    prepared.publisherId = publisher
    prepared.input = { ...prepared.input, contentOutputId: outputId }
    prepared.output = {
      ...prepared.output,
      id: outputId,
      run_id: run,
      generated_image_urls: [1, 2].map((slide) =>
        `${host}/storage/v1/object/public/A47/CarouselVariants/${run}/${variant}/slide-${slide}.png`),
    } as never

    const result = await submitPublish(prepared)

    expect(result.ok).toBe(true)
    expect(runsQueries).toEqual([[run]])
    const signed = [1, 2].map((slide) =>
      `${host}/storage/v1/object/sign/A47/CarouselVariants/${run}/${variant}/slide-${slide}.png?token=abc.def.ghi`)
    expect(probedUrls().slice(0, 2)).toEqual(signed)
    expect(sentUrls()).toEqual([stagedUrl(1), stagedUrl(2)])
    for (const url of sentUrls()) {
      expect(new URL(url).search).toBe('')
      expect(url).not.toContain('/object/public/')
      expect(url).not.toContain('/object/sign/')
    }
    expect(mocks.createPost).toHaveBeenCalledTimes(1)
    expect(mocks.uploadToSignedUrl).toHaveBeenCalledTimes(2)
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
    expect(sentUrls()).toEqual([stagedUrl(1), stagedUrl(2), stagedUrl(3)])
    expect(probedUrls().slice(0, 3)).toEqual([
      SIGNED_VIDEO,
      `https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/${source}/variant/slide-1.png?token=abc.def.ghi`,
      `https://proj.supabase.co/storage/v1/object/sign/A47/Graphic/${graphicRun}/html-slide-2.png?token=abc.def.ghi`,
    ])
    expect(mocks.createPost).toHaveBeenCalledTimes(1)
    expect(mocks.uploadToSignedUrl.mock.calls.map((call) => call[2])).toEqual(['video/mp4', 'image/jpeg', 'image/jpeg'])
  })

  it('refuses a signed url on another host before any upload', async () => {
    mocks.createSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://evil.example/storage/v1/object/sign/A47/CarouselVariants/' + RUN + '/slide-1.png?token=abc.def.ghi' },
      error: null,
    })
    const { client } = service()
    const prepared = carouselPrepared(client)
    prepared.output = { ...prepared.output, generated_image_urls: [publicSlide('slide-1.png')] } as never
    const result = await submitPublish(prepared)

    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(mocks.createMediaUpload).not.toHaveBeenCalled()
    expect(mocks.uploadToSignedUrl).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('media_error')
  })

  it('refuses a vendor media url that is not on a Post for Me host', async () => {
    mocks.createMediaUpload.mockResolvedValue({
      media_url: 'https://evil.example/media/1',
      upload_url: 'https://uploads.example/put/1',
    })
    const { client } = service()
    const prepared = carouselPrepared(client)
    prepared.output = { ...prepared.output, generated_image_urls: [publicSlide('slide-1.png')] } as never
    const result = await submitPublish(prepared)

    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(mocks.uploadToSignedUrl).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.code).toBe('media_error')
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
    expect(mocks.createMediaUpload).not.toHaveBeenCalled()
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

  it('keeps the vendor rejection and the redacted detail in the failure reason', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reason = 'Instagram rejected the post: Image could not be fetched; X-Amz-Signature: [redacted]. Nothing was posted.'
    const stored = 'https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/run/slide-1.png'
    mocks.createPost.mockRejectedValue(Object.assign(new Error('Post for Me API error: Invalid Request'), {
      pfmError: {
        status: 400,
        message: 'Invalid Request',
        isAuthError: false,
        details: [
          `Image could not be fetched ${stored}?X-Amz-Signature=supersecretvalue`,
          'X-Amz-Signature: supersecretvalue',
        ],
      },
    }))
    const { client, updates } = service()
    const result = await submitPublish(carouselPrepared(client))

    expect(mocks.createPost).toHaveBeenCalledTimes(1)
    expect(sentUrls()).toEqual([stagedUrl(1), stagedUrl(2)])
    expect(sentUrls().every((url) => !url.includes('/object/sign/') && !url.includes('/object/public/'))).toBe(true)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.refusal.reason).toBe(reason)
    expect(result.refusal.reason).not.toContain("couldn't load")
    expect(result.refusal.reason).not.toContain('supersecretvalue')
    expect(result.refusal.reason).not.toContain('proj.supabase.co')
    expect(result.refusal.reason).not.toContain('slide-1.png')
    expect(updates.find((row) => row.payload.status === 'failed')?.payload.error_message).toBe(reason)
    expect(updates.some((row) => row.table === 'social_connections')).toBe(false)
    const logged = JSON.stringify(spy.mock.calls)
    expect(logged).toContain('Post for Me API error: Invalid Request')
    expect(logged).toContain('Image could not be fetched')
    expect(logged).toContain(stored)
    expect(logged).not.toContain('supersecretvalue')
    expect(logged).not.toContain('X-Amz-Signature=')
    spy.mockRestore()
  })

  it('strips a query and a leftover signature before a vendor error is logged', () => {
    const raw = 'no https://cdn.example/a.png?token=abc.def.ghi&X-Amz-Signature=supersecretvalue'
    const redacted = redactVendorLog(raw)
    expect(redacted).not.toContain('supersecretvalue')
    expect(redacted).not.toContain('token=abc')
    expect(redacted).toContain('https://cdn.example/a.png')
    const colon = redactVendorLog('X-Amz-Signature: supersecretvalue')
    expect(colon).toBe('X-Amz-Signature: [redacted]')
    expect(colon).not.toContain('supersecretvalue')
    const quoted = redactVendorLog('X-Amz-Signature: "supersecretvalue"')
    expect(quoted).toBe('X-Amz-Signature: [redacted]')
    expect(quoted).not.toContain('supersecretvalue')
    const token = redactVendorLog('token="supersecretvalue"')
    expect(token).toBe('token=[redacted]')
    expect(token).not.toContain('supersecretvalue')
    const escaped = redactVendorLog('{"note":"X-Amz-Signature: \\"supersecretvalue\\""}')
    expect(escaped).toBe('{"note":"X-Amz-Signature: [redacted]"}')
    expect(escaped).not.toContain('supersecretvalue')
    const inside = redactVendorLog('see https://cdn.example/a.png?token="supersecretvalue"')
    expect(inside).toBe('see https://cdn.example/a.png')
    expect(inside).not.toContain('supersecretvalue')
  })

  it.each([
    { label: 'json token', input: '{"token":"supersecretvalue"}', expected: '{"token":[redacted]}' },
    { label: 'escaped json token', input: '{\\"token\\":\\"supersecretvalue\\"}', expected: '{\\"token\\":[redacted]}' },
    { label: 'percent-encoded equals', input: 'token%3Dsupersecretvalue', expected: 'token%3D[redacted]' },
    { label: 'authorization bearer', input: 'Authorization: Bearer supersecretvalue', expected: 'Authorization: Bearer [redacted]' },
    { label: 'json authorization bearer', input: '"authorization":"Bearer supersecretvalue"', expected: '"authorization":[redacted]' },
    { label: 'api_key', input: 'api_key=supersecretvalue', expected: 'api_key=[redacted]' },
    { label: 'json apiKey', input: '{"apiKey":"supersecretvalue"}', expected: '{"apiKey":[redacted]}' },
    { label: 'bearer in html', input: '<div>Bearer supersecretvalue</div>', expected: '<div>Bearer [redacted]</div>' },
  ])('redacts $label', ({ input, expected }) => {
    expect(redactVendorLog(input)).toBe(expected)
    expect(redactVendorLog(input)).not.toContain('supersecretvalue')
  })

  it('drops a schemeless storage host from the reply and caps the joined detail', () => {
    const reply = postingFailureForPerson('Post for Me API error: Invalid Request', {
      platform: 'instagram',
      hadMedia: true,
      noun: 'slides',
      details: [
        'see proj.supabase.co/storage/v1/object/sign/A47/slide.png',
        'also storage/v1/object/public/A47/other.png',
        'caption is required',
        'a'.repeat(280),
        'sixth detail stays out of the reply',
      ],
    })
    expect(reply).not.toMatch(/supabase|storage\/v1|slide\.png|other\.png/)
    expect(reply).toContain('caption is required')
    expect(reply).not.toContain('sixth detail')
    expect(reply.length).toBeLessThan(420)
  })

  it('signs and probes an ad video before the vendor is called', async () => {
    const { client } = service()
    await submitCreatorVideoSocialPosts(client as never, [claimedAd()])

    expect(mocks.createPost).toHaveBeenCalledTimes(1)
    expect(probedUrls()[0]).toBe(SIGNED_VIDEO)
    expect(sentUrls()).toEqual([stagedUrl(1)])
    expect(sentUrls()[0]).not.toContain('/object/public/')
    expect(sentUrls()[0]).not.toContain('token=')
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
