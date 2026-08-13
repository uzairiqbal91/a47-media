/**
 * U14 — mirroring.
 *
 * The first test in this file is the one the plan says to write first, and it is the one that
 * matters: **a stored asset path may never carry a CDN signature.** If it does, the mirror
 * silently did not happen, and the brand kit is a pile of URLs that will 403 in a month — which
 * reads as "the brand kit is broken", not as "that URL expired".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: (...args: unknown[]) => safeFetchMock(...args),
}))

import {
  BRAND_KIT_BUCKET,
  isExpiringCdnUrl,
  mirrorAll,
  mirrorImage,
  mirrorRunUpdate,
  persistAsset,
} from '../mirror-images'
import { collectImagesFromDataset } from '../collect-images'
import instagramProfileSingle from './fixtures/instagram-profile-single.json'
import instagramProfileCarousel from './fixtures/instagram-profile-carousel.json'

const BRAND_KIT = 'kit-1'
const WORKSPACE = 'ws-1'
const RUN = 'run-1'

const IG_SIGNED_URL =
  'https://scontent.cdninstagram.com/v/t51.29350-15/abc.jpg?oe=6892A1B4&oh=00_AYA'

function imageResponse(bytes = Buffer.from('fake-jpeg-bytes')) {
  return {
    ok: true,
    headers: new Headers({ 'content-type': 'image/jpeg' }),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  }
}

function makeClient() {
  const uploads: Array<{ path: string; contentType: string }> = []
  const inserted: Array<Record<string, unknown>> = []
  const sourceRows: Array<Record<string, unknown>> = []

  return {
    uploads,
    inserted,
    sourceRows,
    client: {
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, _body: unknown, opts: { contentType: string }) => {
            expect(bucket).toBe(BRAND_KIT_BUCKET)
            uploads.push({ path, contentType: opts.contentType })
            return { error: null }
          },
        }),
      },
      from: (table: string) => {
        if (table === 'brand_kit_asset_sources') {
          return {
            upsert: async (row: Record<string, unknown>) => {
              sourceRows.push(row)
              return { error: null }
            },
          }
        }
        return {
          insert: (row: Record<string, unknown>) => {
            inserted.push(row)
            return {
              select: () => ({
                maybeSingle: async () => ({
                  data: { id: `asset-${inserted.length}` },
                  error: null,
                }),
              }),
            }
          },
        }
      },
    } as unknown as SupabaseClient,
  }
}

const input = {
  brandKitId: BRAND_KIT,
  clientWorkspaceId: WORKSPACE,
  ingestRunId: RUN,
  sourceUrl: IG_SIGNED_URL,
}

beforeEach(() => {
  vi.clearAllMocks()
  safeFetchMock.mockResolvedValue(imageResponse())
})

describe('the expiring-URL guard', () => {
  it('recognises an Instagram signature', () => {
    expect(isExpiringCdnUrl(IG_SIGNED_URL)).toBe(true)
    expect(isExpiringCdnUrl('https://x.supabase.co/storage/v1/object/ws/kit/abc.jpg')).toBe(false)
  })

  it('REFUSES to persist an asset whose storage path carries a CDN signature', async () => {
    // Verified against a real signed IG URL: `403 — URL signature expired`. If one of these ever
    // reaches storage_path, the mirror did not happen. Fail at the write boundary, where it is
    // still fixable, not a month later in front of a client.
    const { client } = makeClient()

    await expect(
      persistAsset(client, input, {
        storagePath: IG_SIGNED_URL, // the mirror silently did not happen
        sha1: 'abc',
        sourceUrl: IG_SIGNED_URL,
      }),
    ).rejects.toThrow(/expiring CDN URL/i)
  })
})

describe('mirrorImage', () => {
  it('fetches through the HARDENED fetcher, not bare fetch', async () => {
    // These URLs come from a third-party scraper, and a scraper's output is attacker-influenced.
    // safeFetch re-validates on every redirect hop, so a public URL that 302s to 169.254.169.254
    // is rejected AT the hop.
    await mirrorImage(makeClient().client, input)

    expect(safeFetchMock).toHaveBeenCalledWith(IG_SIGNED_URL, expect.anything())
  })

  it('keys the stored path on the WORKSPACE, not the user', async () => {
    // The trap: `isOwnGeneratedImageUrl(url, userId)` is a `{userId}/` prefix check, and the
    // agent's generate_image inherits it. Key on the ingester and the first time a SECOND staff
    // member uses the chat, every brand-kit reference fails that check and reference
    // conditioning silently degrades to descriptor-only.
    const { client, uploads } = makeClient()

    const asset = await mirrorImage(client, input)

    expect(asset).not.toBeNull()
    expect(uploads[0].path).toMatch(new RegExp(`^${WORKSPACE}/${BRAND_KIT}/[0-9a-f]{40}\\.jpg$`))
    expect(uploads[0].path).not.toContain('user')
  })

  it('stores OUR url and keeps the origin only as provenance', async () => {
    const { client, inserted } = makeClient()

    const asset = await mirrorImage(client, input)
    await persistAsset(client, input, asset!)

    expect(inserted[0].storage_path).not.toContain('cdninstagram')
    expect(inserted[0].source_url).toBe(IG_SIGNED_URL) // provenance; nothing renders from it
  })

  it('stores carousel membership separately from the deduplicated physical asset', async () => {
    const { client, sourceRows } = makeClient()
    const carouselInput = {
      ...input,
      sourceType: 'instagram' as const,
      sourcePostUrl: 'https://www.instagram.com/p/CAROUSEL01/',
      sourcePostKey: 'https://www.instagram.com/p/CAROUSEL01/',
      sourceTimestamp: '2026-07-27T10:00:00.000Z',
      slideIndex: 1,
      slideCount: 3,
      caption: 'A three-slide carousel',
    }

    const asset = await mirrorImage(client, carouselInput)
    await persistAsset(client, carouselInput, asset!)

    expect(sourceRows).toEqual([
      expect.objectContaining({
        asset_id: 'asset-1',
        source_type: 'instagram',
        source_post_url: carouselInput.sourcePostUrl,
        source_post_key: carouselInput.sourcePostKey,
        slide_index: 1,
        slide_count: 3,
      }),
    ])
  })

  it('content-addresses by sha1, so the same image twice is one asset', async () => {
    const { client } = makeClient()

    const a = await mirrorImage(client, input)
    const b = await mirrorImage(client, { ...input, sourceUrl: `${IG_SIGNED_URL}&cachebust=1` })

    expect(a!.sha1).toBe(b!.sha1)
    expect(a!.storagePath).toBe(b!.storagePath)
  })

  it('returns null — never throws — when an image is rejected or unavailable', async () => {
    // One image failing must not take the ingest with it. A brand kit with 29 of 30 images is a
    // brand kit; a failed ingest is nothing.
    safeFetchMock.mockRejectedValueOnce(new Error('SSRF: resolves to a private IP'))
    expect(await mirrorImage(makeClient().client, input)).toBeNull()

    safeFetchMock.mockResolvedValueOnce({ ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) })
    expect(await mirrorImage(makeClient().client, input)).toBeNull()
  })

  it('refuses a response that is not an image, whatever it claims', async () => {
    safeFetchMock.mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-type': 'text/html' }),
      arrayBuffer: async () => Buffer.from('<html>').buffer,
    })

    expect(await mirrorImage(makeClient().client, input)).toBeNull()
  })
})

describe('mirrorAll', () => {
  it('keeps going when one image fails', async () => {
    safeFetchMock
      .mockResolvedValueOnce(imageResponse(Buffer.from('one')))
      .mockRejectedValueOnce(new Error('blocked'))
      .mockResolvedValueOnce(imageResponse(Buffer.from('three')))

    const { client } = makeClient()
    const result = await mirrorAll(client, [
      { ...input, sourceUrl: 'https://cdn.example.com/1.jpg' },
      { ...input, sourceUrl: 'https://cdn.example.com/2.jpg' },
      { ...input, sourceUrl: 'https://cdn.example.com/3.jpg' },
    ])

    expect(result).toEqual({
      attempted: 3,
      mirrored: 2,
      reused: 0,
      skipped: 1,
      truncated: 0,
    })
  })

  it('a webhook delivered twice mirrors once — the duplicate insert is expected, not an error', async () => {
    // Apify retries 11× over 32 hours. The sha1 unique index makes the second delivery a 23505,
    // and 23505 here means "already have it", not "something broke".
    const duplicateInsert = {
      select: () => ({
        maybeSingle: async () => ({
          data: null,
          error: { code: '23505', message: 'duplicate key' },
        }),
      }),
    }
    const existingSelect = {
      eq: () => existingSelect,
      maybeSingle: async () => ({ data: { id: 'asset-existing' }, error: null }),
    }
    const client = {
      storage: { from: () => ({ upload: async () => ({ error: null }) }) },
      from: () => ({
        insert: () => duplicateInsert,
        select: () => existingSelect,
      }),
    } as unknown as SupabaseClient

    await expect(
      mirrorAll(client, [{ ...input, sourceUrl: 'https://cdn.example.com/1.jpg' }]),
    ).resolves.toEqual({
      attempted: 1,
      mirrored: 0,
      reused: 1,
      skipped: 0,
      truncated: 0,
    })
  })

  it('bounds concurrent downloads', async () => {
    let active = 0
    let maxActive = 0
    safeFetchMock.mockImplementation(async (url: string) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active -= 1
      return imageResponse(Buffer.from(url))
    })

    await mirrorAll(
      makeClient().client,
      Array.from({ length: 8 }, (_, index) => ({
        ...input,
        sourceUrl: `https://cdn.example.com/${index}.jpg`,
      })),
      { concurrency: 3 },
    )

    expect(maxActive).toBe(3)
  })

  it('never truncates halfway through a carousel', async () => {
    const result = await mirrorAll(
      makeClient().client,
      [
        { ...input, sourceUrl: 'https://cdn/1.jpg', sourcePostKey: 'post-1', slideIndex: 0, slideCount: 2 },
        { ...input, sourceUrl: 'https://cdn/2.jpg', sourcePostKey: 'post-1', slideIndex: 1, slideCount: 2 },
        { ...input, sourceUrl: 'https://cdn/3.jpg', sourcePostKey: 'post-2', slideIndex: 0, slideCount: 2 },
        { ...input, sourceUrl: 'https://cdn/4.jpg', sourcePostKey: 'post-2', slideIndex: 1, slideCount: 2 },
      ],
      { maxDownloads: 3 },
    )

    expect(result.attempted).toBe(2)
    expect(result.truncated).toBe(2)
    expect(safeFetchMock).toHaveBeenCalledTimes(2)
    expect(mirrorRunUpdate(result)).toEqual(
      expect.objectContaining({
        status: 'partial',
        failure_reason: 'partial_images',
        image_truncated_count: 2,
      }),
    )
  })
})

describe('collectImagesFromDataset', () => {
  it('preserves every carousel slide in actor order without duplicating displayUrl', () => {
    const images = collectImagesFromDataset('instagram', [instagramProfileCarousel])
    const postImages = images.filter((image) => image.kind === 'image')

    expect(postImages.map((image) => image.url)).toEqual([
      'https://scontent.cdninstagram.com/v/carousel-cover.jpg',
      'https://scontent.cdninstagram.com/v/carousel-slide-2.jpg',
      'https://scontent.cdninstagram.com/v/carousel-slide-3.jpg',
    ])
    expect(postImages.map((image) => image.slideIndex)).toEqual([0, 1, 2])
    expect(postImages.every((image) => image.slideCount === 3)).toBe(true)
    expect(postImages.every((image) => image.sourcePostUrl === instagramProfileCarousel.latestPosts[0].url)).toBe(true)
    expect(new Set(postImages.map((image) => image.sourcePostKey))).toEqual(
      new Set([instagramProfileCarousel.latestPosts[0].url]),
    )
  })

  it('keeps a single-image post as one image when displayUrl also appears in images', () => {
    const images = collectImagesFromDataset('instagram', [instagramProfileSingle])

    expect(images.filter((image) => image.kind === 'image').map((image) => image.url)).toEqual([
      'https://scontent.cdninstagram.com/v/single-cover.jpg',
    ])
  })

  it('preserves every child from a direct post-actor carousel row', () => {
    const images = collectImagesFromDataset('instagram', [
      {
        id: 'post-1',
        type: 'Sidecar',
        shortCode: 'ABC123',
        displayUrl: 'https://scontent.cdninstagram.com/v/cover.jpg',
        images: [],
        childPosts: [
          { displayUrl: 'https://scontent.cdninstagram.com/v/cover.jpg' },
          { displayUrl: 'https://scontent.cdninstagram.com/v/slide-2.jpg' },
          { displayUrl: 'https://scontent.cdninstagram.com/v/slide-3.jpg' },
        ],
        caption: 'A direct post row',
        ownerUsername: 'beritaks',
        timestamp: '2026-08-04T10:00:00.000Z',
      },
    ])

    expect(images.map((image) => image.url)).toEqual([
      'https://scontent.cdninstagram.com/v/cover.jpg',
      'https://scontent.cdninstagram.com/v/slide-2.jpg',
      'https://scontent.cdninstagram.com/v/slide-3.jpg',
    ])
    expect(images.map((image) => image.slideIndex)).toEqual([0, 1, 2])
    expect(images.every((image) => image.slideCount === 3)).toBe(true)
    expect(images.every((image) => image.sourcePostUrl === 'https://www.instagram.com/p/ABC123/')).toBe(true)
    expect(images.every((image) => image.sourcePostKey === 'https://www.instagram.com/p/ABC123/')).toBe(true)
  })

  it('accepts a direct single-image post row without misclassifying malformed rows', () => {
    const images = collectImagesFromDataset('instagram', [
      { nonsense: true },
      {
        id: 'post-2',
        url: 'https://www.instagram.com/p/DEF456/',
        displayUrl: 'https://scontent.cdninstagram.com/v/single.jpg',
        ownerUsername: 'beritaks',
      },
    ])

    expect(images).toEqual([
      expect.objectContaining({
        url: 'https://scontent.cdninstagram.com/v/single.jpg',
        kind: 'image',
        slideIndex: 0,
        slideCount: 1,
        sourcePostUrl: 'https://www.instagram.com/p/DEF456/',
      }),
    ])
  })

  it('pulls the avatar as a logo and every post image, with its untrusted caption', () => {
    const images = collectImagesFromDataset('instagram', [
      {
        username: 'purehealthae',
        biography: 'UAE health',
        profilePicUrlHD: 'https://cdn/avatar.jpg',
        latestPosts: [
          { displayUrl: 'https://cdn/1.jpg', caption: 'first' },
          { displayUrl: 'https://cdn/2.jpg', caption: 'second' },
        ],
      },
    ])

    expect(images).toEqual([
      { url: 'https://cdn/avatar.jpg', kind: 'logo', caption: 'UAE health' },
      expect.objectContaining({
        url: 'https://cdn/1.jpg',
        kind: 'image',
        caption: 'first',
        slideIndex: 0,
        slideCount: 1,
      }),
      expect.objectContaining({
        url: 'https://cdn/2.jpg',
        kind: 'image',
        caption: 'second',
        slideIndex: 0,
        slideCount: 1,
      }),
    ])
  })

  it('SKIPS a row that does not parse rather than failing the ingest', () => {
    // Actors change their output shape without warning. One malformed row should cost us that
    // row, not the whole brand kit.
    const images = collectImagesFromDataset('instagram', [
      { nonsense: true },
      { username: 'ok', profilePicUrl: 'https://cdn/a.jpg' },
    ])

    expect(images).toEqual([{ url: 'https://cdn/a.jpg', kind: 'logo', caption: null }])
  })

  it('pulls YouTube thumbnails', () => {
    const images = collectImagesFromDataset('youtube', [
      { title: 'A video', thumbnailUrl: 'https://i.ytimg.com/x.jpg' },
      { title: 'No thumb' },
    ])

    expect(images).toEqual([
      { url: 'https://i.ytimg.com/x.jpg', kind: 'video_thumbnail', caption: 'A video' },
    ])
  })
})
