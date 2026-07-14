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
  persistAsset,
} from '../mirror-images'
import { collectImagesFromDataset } from '../collect-images'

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

  return {
    uploads,
    inserted,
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
      from: () => ({
        insert: async (row: Record<string, unknown>) => {
          inserted.push(row)
          return { error: null }
        },
      }),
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

    expect(result).toEqual({ mirrored: 2, skipped: 1 })
  })

  it('a webhook delivered twice mirrors once — the duplicate insert is expected, not an error', async () => {
    // Apify retries 11× over 32 hours. The sha1 unique index makes the second delivery a 23505,
    // and 23505 here means "already have it", not "something broke".
    const client = {
      storage: { from: () => ({ upload: async () => ({ error: null }) }) },
      from: () => ({ insert: async () => ({ error: { code: '23505', message: 'duplicate key' } }) }),
    } as unknown as SupabaseClient

    await expect(
      mirrorAll(client, [{ ...input, sourceUrl: 'https://cdn.example.com/1.jpg' }]),
    ).resolves.toEqual({ mirrored: 1, skipped: 0 })
  })
})

describe('collectImagesFromDataset', () => {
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
      { url: 'https://cdn/1.jpg', kind: 'image', caption: 'first' },
      { url: 'https://cdn/2.jpg', kind: 'image', caption: 'second' },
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
