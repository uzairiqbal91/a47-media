import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { PRODUCT_IMAGE_MAX_EDGE, productPhotoFits } from '@/lib/mcp/product-reference'

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, sum])
}

/** A PNG header that claims a huge picture and carries no pixels. */
function claimedPng(width: number, height: number): Uint8Array {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IEND', Buffer.alloc(0)),
  ]))
}

describe('product photo limits', () => {
  it('keeps a normal photo and refuses a huge claimed size or a file over 10MB', async () => {
    const small = await sharp({
      create: { width: 32, height: 24, channels: 3, background: { r: 10, g: 20, b: 30 } },
    }).png().toBuffer()
    expect(await productPhotoFits(new Uint8Array(small))).toBe(true)

    const huge = claimedPng(PRODUCT_IMAGE_MAX_EDGE + 1, 10)
    expect(huge.byteLength).toBeLessThan(10 * 1024 * 1024)
    expect(await productPhotoFits(huge)).toBe(false)

    const overBytes = new Uint8Array(10 * 1024 * 1024 + 1)
    overBytes.set(small.subarray(0, 8))
    expect(await productPhotoFits(overBytes)).toBe(false)
  })
})
