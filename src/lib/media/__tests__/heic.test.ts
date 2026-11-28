// @vitest-environment node
/**
 * ENG-1117 — an iPhone HEIC photo becomes an upright JPEG; a damaged one is refused in plain words.
 * The fixture is a real 320 × 240 HEIC: the left half blue, the right half red.
 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { HEIC_UNREADABLE_MESSAGE, HeicUnreadable, heicToJpeg, isHeicBytes } from '../heic'
import { looksLikeHeicFile } from '../heic-shared'
import { CORRUPT_HEIC, HEIC_FIXTURE } from './fixtures/heic-fixture'

describe('isHeicBytes', () => {
  it('knows a HEIC photo by its bytes, and nothing else', async () => {
    expect(isHeicBytes(HEIC_FIXTURE)).toBe(true)
    expect(isHeicBytes(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).jpeg().toBuffer())).toBe(false)
    expect(isHeicBytes(Buffer.from('not a picture at all'))).toBe(false)
    expect(isHeicBytes(Buffer.alloc(4))).toBe(false)
  })

  it('does not mistake an AVIF for HEIC, though both are HEIF files', () => {
    const avif = Buffer.from([0, 0, 0, 0x1c, ...Buffer.from('ftypmif1'), 0, 0, 0, 0, ...Buffer.from('mif1avifmiaf')])
    expect(isHeicBytes(avif)).toBe(false)
  })
})

describe('heicToJpeg', () => {
  it('turns a HEIC photo into a JPEG of the same picture', async () => {
    const out = await heicToJpeg(HEIC_FIXTURE)
    expect(out).toMatchObject({ width: 320, height: 240 })
    expect(out.bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
    const meta = await sharp(out.bytes).metadata()
    expect(meta).toMatchObject({ format: 'jpeg', width: 320, height: 240 })
    // The colours survive: blue on the left, red on the right.
    const { data, info } = await sharp(out.bytes).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3))
    const [lr, , lb] = at(40, 120)
    const [rr, , rb] = at(280, 120)
    expect(lb).toBeGreaterThan(lr + 100)
    expect(rr).toBeGreaterThan(rb + 100)
  })

  it.each([
    ['a damaged HEIC (a HEIC header and nothing readable after it)', CORRUPT_HEIC],
    ['a HEIC cut off halfway', HEIC_FIXTURE.subarray(0, Math.floor(HEIC_FIXTURE.byteLength / 2))],
    ['a file that is not HEIC at all', Buffer.from('this is not a picture at all, just words')],
  ])('refuses %s in plain words', async (_label, bytes) => {
    const err = await heicToJpeg(bytes).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HeicUnreadable)
    expect((err as Error).message).toBe(HEIC_UNREADABLE_MESSAGE)
  })
})

describe('looksLikeHeicFile', () => {
  it('goes by the browser’s type, or the name when the browser gave none', () => {
    expect(looksLikeHeicFile({ name: 'IMG_0001.HEIC', type: '' })).toBe(true)
    expect(looksLikeHeicFile({ name: 'photo', type: 'image/heif' })).toBe(true)
    expect(looksLikeHeicFile({ name: 'photo.jpg', type: 'image/jpeg' })).toBe(false)
  })
})
