import { randomFillSync } from 'node:crypto'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import * as imagePreparation from '@/lib/ai/ai-image-auto-references'
import {
  prepareAutoVideoRouterMedia,
  verifyHappyHorseR2VImages,
  verifyAutoVideoUploads,
} from '@/lib/ai/ai-video-auto-media'

vi.mock('sharp', async importOriginal => {
  const actual = await importOriginal<{ default: typeof sharp }>()
  return { ...actual, default: vi.fn(actual.default) }
})

const ORIGIN = 'https://proj.supabase.co'
const USER = 'user-123'
const reference = (type: 'image' | 'video' | 'audio', index = 1) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  type,
  url: `${ORIGIN}/storage/v1/object/public/ai_videos/${USER}/uploads/${index}`,
})
const png = (width = 20, height = 20, background = '#f00') =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
const ftyp = (brand = 'isom') => {
  const bytes = Buffer.alloc(20)
  bytes.writeUInt32BE(20)
  bytes.write('ftyp', 4)
  bytes.write(brand, 8)
  bytes.write(brand, 16)
  return bytes
}

function storage(objects: Record<string, { bytes: Buffer; mime: string; size?: number }>) {
  const cancel = vi.fn()
  const info = vi.fn(async (path: string) => {
    const object = objects[path]
    return object
      ? { data: { name: path, bucketId: 'ai_videos', size: object.size ?? object.bytes.length, contentType: object.mime }, error: null }
      : { data: null, error: new Error('missing') }
  })
  const download = vi.fn((path: string) => ({
    asStream: async () => ({
      data: new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new Uint8Array(objects[path].bytes)); controller.close() },
        cancel,
      }),
      error: null,
    }),
  }))
  const from = vi.fn((_bucket: string) => ({ info, download }))
  return { client: { storage: { from } } as unknown as Pick<SupabaseClient, 'storage'>, info, download, from, cancel }
}
const key = (index = 1) => `${USER}/uploads/${index}`
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('verifyAutoVideoUploads', () => {
  it('checks exact objects and retains order with advisory-only browser duration', async () => {
    const store = storage({
      [key(1)]: { bytes: ftyp(), mime: 'video/mp4' },
      [key(2)]: { bytes: Buffer.from('audio'), mime: 'audio/mpeg' },
    })
    const result = await verifyAutoVideoUploads(store.client, USER, [
      { ...reference('video'), durationSec: 999999, width: 1920, height: 1080 }, reference('audio', 2),
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected verified refs')
    expect(result.references.map(ref => ref.id)).toEqual([reference('video').id, reference('audio', 2).id])
    expect(result.references[0]).toMatchObject({ storagePath: key(), advisoryDurationSec: 999999, advisoryWidth: 1920, advisoryHeight: 1080 })
    expect(result.references[0]).not.toHaveProperty('durationSec')
    expect(result.references[0]).not.toHaveProperty('width')
    expect(result.references[0]).not.toHaveProperty('height')
    expect(store.info.mock.calls).toEqual([[key()], [key(2)]])
    expect(store.download.mock.calls.map(call => call[0])).toEqual([key()])
  })

  it.each([
    'https://evil.test/storage/v1/object/public/ai_videos/user-123/uploads/1',
    `${ORIGIN}/storage/v1/object/public/ai_videos/victim/uploads/1`,
  ])('rejects unsafe URL %s before storage access', async url => {
    const store = storage({})
    expect(await verifyAutoVideoUploads(store.client, USER, [reference('image'), { ...reference('image', 2), url }]))
      .toEqual({ ok: false, reason: 'unsafe_reference' })
    expect(store.from).not.toHaveBeenCalled()
  })

  it('treats a signed URL for the caller’s own upload as owned storage', async () => {
    const store = storage({})
    const url = `${ORIGIN}/storage/v1/object/sign/ai_videos/${USER}/uploads/1?token=x`
    expect(await verifyAutoVideoUploads(store.client, USER, [{ ...reference('image'), url }]))
      .toEqual({ ok: false, reason: 'metadata_failed' })
    expect(store.from).toHaveBeenCalled()
  })

  it('rejects missing objects, metadata errors, and misleading object names', async () => {
    const store = storage({})
    expect((await verifyAutoVideoUploads(store.client, USER, [reference('image')])).ok).toBe(false)
    store.info.mockRejectedValueOnce(new Error('storage unavailable'))
    expect((await verifyAutoVideoUploads(store.client, USER, [reference('image')])).ok).toBe(false)
    store.info.mockResolvedValueOnce({ data: { name: key(2), bucketId: 'ai_videos', size: 10, contentType: 'image/png' }, error: null })
    expect((await verifyAutoVideoUploads(store.client, USER, [reference('image')])).ok).toBe(false)
  })

  it.each([
    ['image', 'video/mp4', 100], ['video', 'image/png', 100], ['audio', 'audio/ogg', 100],
    ['image', 'image/png', 10 * 1024 * 1024 + 1],
    ['video', 'video/mp4', 50 * 1024 * 1024 + 1],
    ['audio', 'audio/mpeg', 15 * 1024 * 1024 + 1],
    ['image', 'image/png', 0], ['image', 'image/png', Number.NaN],
  ] as const)('rejects invalid %s metadata (%s, %s)', async (type, mime, size) => {
    const store = storage({ [key()]: { bytes: Buffer.alloc(10), mime, size } })
    expect((await verifyAutoVideoUploads(store.client, USER, [reference(type)])).ok).toBe(false)
    expect(store.download).not.toHaveBeenCalled()
  })

  it.each(['video/mp4', 'video/quicktime'])('rejects invalid container signatures for %s', async mime => {
    const store = storage({ [key()]: { bytes: Buffer.from('not really ftyp isom'), mime } })
    expect(await verifyAutoVideoUploads(store.client, USER, [reference('video')]))
      .toEqual({ ok: false, reason: 'invalid_video' })
  })

  it('accepts QuickTime and skips bounded leading container boxes', async () => {
    const free = Buffer.from([0, 0, 0, 8, 102, 114, 101, 101])
    const store = storage({ [key()]: { bytes: Buffer.concat([free, ftyp('qt  ')]), mime: 'video/quicktime' } })
    expect((await verifyAutoVideoUploads(store.client, USER, [reference('video')])).ok).toBe(true)
  })

  it('reads only the initial 64 KiB of video and cancels the remaining stream', async () => {
    const store = storage({ [key()]: { bytes: ftyp(), mime: 'video/mp4', size: 50 * 1024 * 1024 } })
    const cancel = vi.fn()
    const chunk = Buffer.alloc(64 * 1024)
    ftyp().copy(chunk)
    store.download.mockImplementationOnce(() => ({ asStream: async () => ({
      data: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(chunk) }, cancel }),
      error: null,
    }) }))
    expect((await verifyAutoVideoUploads(store.client, USER, [reference('video')])).ok).toBe(true)
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('rejects ftyp outside the prefix, image brands, and malformed or truncated boxes', async () => {
    const invalid = [ftyp('avif'), ftyp('heic'), ftyp('qt  ').subarray(0, 10)]
    const nonAsciiBox = ftyp()
    nonAsciiBox[4] |= 128
    invalid.push(nonAsciiBox)
    const oversizedBox = ftyp()
    oversizedBox.writeUInt32BE(1000)
    invalid.push(oversizedBox)
    const prefix = Buffer.alloc(64 * 1024)
    prefix.writeUInt32BE(prefix.length)
    prefix.write('free', 4)
    invalid.push(Buffer.concat([prefix, ftyp()]))
    for (const bytes of invalid) {
      const store = storage({ [key()]: { bytes, mime: 'video/mp4' } })
      expect(await verifyAutoVideoUploads(store.client, USER, [reference('video')]))
        .toEqual({ ok: false, reason: 'invalid_video' })
    }
  })

  it('rejects video download errors and stored MIME/brand mismatch', async () => {
    const store = storage({ [key()]: { bytes: ftyp('qt  '), mime: 'video/mp4' } })
    expect((await verifyAutoVideoUploads(store.client, USER, [reference('video')])).ok).toBe(false)
    store.download.mockImplementationOnce(() => ({ asStream: async () => { throw new Error('offline') } }))
    expect(await verifyAutoVideoUploads(store.client, USER, [reference('video')]))
      .toEqual({ ok: false, reason: 'download_failed' })
  })

  it('rejects malformed references and count ceilings without storage access', async () => {
    const store = storage({})
    for (const refs of [null, [reference('image'), reference('image')], Array.from({ length: 4 }, (_, i) => reference('video', i)), [{ ...reference('video'), durationSec: Infinity }], [{ ...reference('image'), url: `${reference('image').url}${'a'.repeat(4096)}` }]]) {
      expect((await verifyAutoVideoUploads(store.client, USER, refs)).ok).toBe(false)
    }
    expect(store.from).not.toHaveBeenCalled()
  })
})

describe('verifyHappyHorseR2VImages', () => {
  it('accepts decoded owned images and rejects authoritative storage drift', async () => {
    const valid = await png(300, 300)
    const validStore = storage({ [key()]: { bytes: valid, mime: 'image/png' } })
    expect(await verifyHappyHorseR2VImages(validStore.client, USER, [
      { type: 'image', url: reference('image').url },
    ])).toEqual({ ok: true })

    const oversized = storage({ [key()]: { bytes: valid, mime: 'image/png', size: 20 * 1024 * 1024 + 1 } })
    expect(await verifyHappyHorseR2VImages(oversized.client, USER, [
      { type: 'image', url: reference('image').url },
    ])).toEqual({ ok: false, reason: 'invalid_metadata' })
    expect(oversized.download).not.toHaveBeenCalled()

    const wrongMime = storage({ [key()]: { bytes: valid, mime: 'video/mp4' } })
    expect(await verifyHappyHorseR2VImages(wrongMime.client, USER, [
      { type: 'image', url: reference('image').url },
    ])).toEqual({ ok: false, reason: 'invalid_metadata' })

    const corrupt = storage({ [key()]: { bytes: Buffer.from('not an image'), mime: 'image/png' } })
    expect(await verifyHappyHorseR2VImages(corrupt.client, USER, [
      { type: 'image', url: reference('image').url },
    ])).toEqual({ ok: false, reason: 'invalid_image' })
  })

  it('accepts an image above the generic decoder ceiling when it is within the UI 6000px bounds', async () => {
    const large = await png(4097, 4097)
    const store = storage({ [key()]: { bytes: large, mime: 'image/png' } })

    expect(await verifyHappyHorseR2VImages(store.client, USER, [
      { type: 'image', url: reference('image').url },
    ])).toEqual({ ok: true })
  })

  it('decodes a repeated storage path only once per submission', async () => {
    const valid = await png(300, 300)
    const store = storage({ [key()]: { bytes: valid, mime: 'image/png' } })
    const image = { type: 'image', url: reference('image').url }

    expect(await verifyHappyHorseR2VImages(store.client, USER, [image, image])).toEqual({ ok: true })
    expect(store.download).toHaveBeenCalledOnce()
  })
})

describe('prepareAutoVideoRouterMedia', () => {
  it('distinguishes analysis failure only after the complete media set passes validation', async () => {
    const valid = await png()
    const store = storage({ [key()]: { bytes: valid, mime: 'image/png' }, [key(2)]: { bytes: valid, mime: 'image/png' } })
    const analyze = vi.spyOn(imagePreparation, 'createAutoReferenceThumbnail').mockRejectedValue(new Error('analysis unavailable'))
    expect(await prepareAutoVideoRouterMedia(store.client, USER, [reference('image'), reference('image', 2)]))
      .toEqual({ ok: false, reason: 'analysis_failed' })
    expect(store.download.mock.calls.map(call => call[0])).toEqual([key(), key(2)])
    expect(analyze).toHaveBeenCalledOnce()
  })

  it('rejects a later corrupt image before attempting analysis or permitting fallback', async () => {
    const valid = await png()
    const corrupt = Buffer.from(valid)
    corrupt[corrupt.indexOf(Buffer.from('IDAT')) + 8] ^= 255
    expect((await sharp(corrupt).metadata()).format).toBe('png')
    const store = storage({ [key()]: { bytes: valid, mime: 'image/png' }, [key(2)]: { bytes: corrupt, mime: 'image/png' } })
    const analyze = vi.spyOn(imagePreparation, 'createAutoReferenceThumbnail').mockRejectedValue(new Error('analysis unavailable'))
    expect(await prepareAutoVideoRouterMedia(store.client, USER, [reference('image'), reference('image', 2)]))
      .toEqual({ ok: false, reason: 'invalid_image' })
    expect(analyze).not.toHaveBeenCalled()
  })

  it('never processes client thumbnails for foreign, missing, or metadata-invalid video objects', async () => {
    const dataUrl = `data:image/png;base64,${(await png()).toString('base64')}`
    for (const failure of ['foreign', 'missing', 'invalid_metadata'] as const) {
      const store = storage(failure === 'invalid_metadata'
        ? { [key()]: { bytes: ftyp(), mime: 'audio/mpeg' } }
        : {})
      const ref = failure === 'foreign'
        ? { ...reference('video'), url: reference('video').url.replace(ORIGIN, 'https://foreign.test') }
        : reference('video')
      vi.mocked(sharp).mockClear()

      const result = await prepareAutoVideoRouterMedia(store.client, USER, [ref], [{ referenceId: ref.id, dataUrl }])

      expect(result).toEqual({ ok: false, reason: failure === 'foreign' ? 'unsafe_reference' : failure === 'missing' ? 'metadata_failed' : 'invalid_metadata' })
      expect(sharp).not.toHaveBeenCalled()
    }
  })

  it('supplies metadata only for audio references', async () => {
    const store = storage({ [key()]: { bytes: Buffer.from('audio'), mime: 'audio/wav' } })
    const result = await prepareAutoVideoRouterMedia(store.client, USER, [{ ...reference('audio'), durationSec: 15 }])
    expect(result).toMatchObject({ ok: true, media: [], references: [{ advisoryDurationSec: 15, mimeType: 'audio/wav' }] })
    expect(store.download).not.toHaveBeenCalled()
  })

  it('uses reference order even when video thumbnails arrive in reverse order', async () => {
    const store = storage({ [key()]: { bytes: ftyp(), mime: 'video/mp4' }, [key(2)]: { bytes: ftyp(), mime: 'video/mp4' } })
    const result = await prepareAutoVideoRouterMedia(store.client, USER, [reference('video'), reference('video', 2)], [
      { referenceId: reference('video', 2).id, dataUrl: `data:image/png;base64,${(await png(30, 40)).toString('base64')}` },
      { referenceId: reference('video').id, dataUrl: `data:image/png;base64,${(await png(10, 20)).toString('base64')}` },
    ])
    if (!result.ok) throw new Error('Expected prepared media')
    expect(await Promise.all(result.media.map(async item => (await sharp(Buffer.from(item.base64, 'base64')).metadata()).width)))
      .toEqual([10, 30])
  })

  it('bounds aggregate server-generated image thumbnails', async () => {
    const noise = await sharp(randomFillSync(Buffer.alloc(512 * 512 * 3)), { raw: { width: 512, height: 512, channels: 3 } }).png().toBuffer()
    const refs = Array.from({ length: 9 }, (_, i) => reference('image', i + 1))
    const store = storage(Object.fromEntries(refs.map((_, i) => [key(i + 1), { bytes: noise, mime: 'image/png' }])))
    expect(await prepareAutoVideoRouterMedia(store.client, USER, refs)).toEqual({ ok: false, reason: 'media_limit' })
  })

  it('downloads owned images through storage and prepares images/thumbnails in reference order', async () => {
    const red = await png(1200, 800)
    const blue = await png(40, 30, '#00f')
    const store = storage({ [key()]: { bytes: red, mime: 'image/png' }, [key(2)]: { bytes: ftyp(), mime: 'video/mp4' } })
    const result = await prepareAutoVideoRouterMedia(store.client, USER, [reference('image'), reference('video', 2)], [
      { referenceId: reference('video', 2).id, dataUrl: `data:image/png;base64,${blue.toString('base64')}` },
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected prepared media')
    expect(result.media).toHaveLength(2)
    const metadata = await Promise.all(result.media.map(item => sharp(Buffer.from(item.base64, 'base64')).metadata()))
    expect(metadata[0]).toMatchObject({ format: 'jpeg', width: 512, height: 341 })
    expect(metadata[1]).toMatchObject({ format: 'jpeg', width: 40, height: 30 })
    expect(store.from.mock.calls.every(call => call[0] === 'ai_videos')).toBe(true)
  })

  it('fails closed on image download failure and corrupt or MIME-mismatched image bytes', async () => {
    for (const bytes of [Buffer.from('bad'), await png()]) {
      const store = storage({ [key()]: { bytes, mime: 'image/jpeg' } })
      expect((await prepareAutoVideoRouterMedia(store.client, USER, [reference('image')])).ok).toBe(false)
    }
    const store = storage({ [key()]: { bytes: await png(), mime: 'image/png' } })
    store.download.mockImplementationOnce(() => ({ asStream: async () => { throw new Error('download failed') } }))
    expect(await prepareAutoVideoRouterMedia(store.client, USER, [reference('image')]))
      .toEqual({ ok: false, reason: 'download_failed' })
  })

  it('bounds actual image bytes even when stored size is dishonest', async () => {
    const store = storage({ [key()]: { bytes: Buffer.alloc(10 * 1024 * 1024 + 1), mime: 'image/png', size: 10 } })
    expect((await prepareAutoVideoRouterMedia(store.client, USER, [reference('image')])).ok).toBe(false)
  })

  it('rejects thumbnail MIME/base64/dimensions and non-video or unknown bindings', async () => {
    const small = (await png()).toString('base64')
    const wide = (await png(513, 1)).toString('base64')
    const store = storage({ [key()]: { bytes: ftyp(), mime: 'video/mp4' } })
    for (const dataUrl of [`data:audio/wav;base64,${small}`, `data:image/jpeg;base64,${small}`, 'data:image/png;base64,%%%%', `data:image/png;base64,${small}\n`, `data:image/png;base64,${wide}`]) {
      expect((await prepareAutoVideoRouterMedia(store.client, USER, [reference('video')], [{ referenceId: reference('video').id, dataUrl }])).ok).toBe(false)
    }
    expect((await prepareAutoVideoRouterMedia(store.client, USER, [reference('video')], [{ referenceId: reference('video', 2).id, dataUrl: `data:image/png;base64,${small}` }])).ok).toBe(false)
    expect((await prepareAutoVideoRouterMedia(store.client, USER, [reference('image')], [{ referenceId: reference('image').id, dataUrl: `data:image/png;base64,${small}` }])).ok).toBe(false)
  })

  it('rejects per-thumbnail, aggregate, and request-count ceilings before storage access', async () => {
    const store = storage({})
    const thumb = (i: number, length: number) => ({ referenceId: reference('video', i).id, dataUrl: `data:image/png;base64,${'A'.repeat(length)}` })
    const refs = [reference('video'), reference('video', 2), reference('video', 3)]
    for (const thumbnails of [[thumb(1, 256_001)], [thumb(1, 180_000), thumb(2, 180_000), thumb(3, 180_000)], Array.from({ length: 4 }, (_, i) => thumb(i, 4))]) {
      expect((await prepareAutoVideoRouterMedia(store.client, USER, refs, thumbnails)).ok).toBe(false)
    }
    expect(store.from).not.toHaveBeenCalled()
  })
})
