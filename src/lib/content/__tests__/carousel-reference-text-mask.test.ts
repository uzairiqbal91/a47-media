/**
 * ENG-1822 (staging 5c140015) — a stray-words repaint is handed its STYLE reference with the words
 * blurred: only the OCR's word boxes change, and a reference with no OCR goes as it was.
 */
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { blurTextBoxes, createReferenceTextMask, referenceTextBoxes } from '@/lib/content/carousel-reference-text-mask'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

/** A grey picture with a black-and-white striped "word" at x 20–80, y 20–40. */
async function reference(): Promise<Buffer> {
  const stripes = await sharp({ create: { width: 60, height: 20, channels: 3, background: { r: 255, g: 255, b: 255 } } })
    .composite(Array.from({ length: 15 }, (_, i) => ({
      input: { create: { width: 2, height: 20, channels: 3 as const, background: { r: 0, g: 0, b: 0 } } },
      left: i * 4,
      top: 0,
    })))
    .png()
    .toBuffer()
  return sharp({ create: { width: 200, height: 120, channels: 3, background: { r: 128, g: 128, b: 128 } } })
    .composite([{ input: stripes, left: 20, top: 20 }])
    .removeAlpha()
    .png()
    .toBuffer()
}

const read = (words: Array<{ text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }>) => ({
  data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, lines: [{ text: '', words }] }] }] },
})

async function pixel(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  const at = (y * info.width + x) * info.channels
  return [data[at], data[at + 1], data[at + 2]]
}

describe('reference text mask', () => {
  it('keeps word boxes of two or more letters read at confidence 30 or more', () => {
    const boxes = referenceTextBoxes(read([
      { text: 'VIBE', confidence: 40, bbox: { x0: 20, y0: 20, x1: 80, y1: 40 } },
      { text: 'x', confidence: 99, bbox: { x0: 1, y0: 1, x1: 5, y1: 5 } },
      { text: 'CODING', confidence: 12, bbox: { x0: 90, y0: 20, x1: 150, y1: 40 } },
    ]))
    expect(boxes).toEqual([{ x0: 20, y0: 20, x1: 80, y1: 40 }])
  })

  it('blurs the boxes past reading and leaves the rest of the picture as it was', async () => {
    const png = await reference()
    const { bytes, blurred } = await blurTextBoxes(png, [{ x0: 20, y0: 20, x1: 80, y1: 40 }])
    expect(blurred).toBe(1)
    // A black stripe and the white gap beside it come out near the same grey.
    const [stripe, gap] = [await pixel(bytes, 40, 30), await pixel(bytes, 42, 30)]
    expect(Math.abs(stripe[0] - gap[0])).toBeLessThan(40)
    expect(await pixel(bytes, 150, 100)).toEqual([128, 128, 128])
  })

  it('reads the reference with the render\'s OCR; with none, or nothing read, the reference goes untouched', async () => {
    const png = await reference()
    const recognize = vi.fn(async () => read([{ text: 'VIBE', confidence: 80, bbox: { x0: 20, y0: 20, x1: 80, y1: 40 } }]))
    const masked = await createReferenceTextMask(() => ({ recognize } as unknown as CarouselOcrWorker))(png, 'image/png')
    expect(recognize).toHaveBeenCalledTimes(1)
    expect(masked).toMatchObject({ mimeType: 'image/jpeg', masked: 1 })
    expect(await createReferenceTextMask(() => null)(png, 'image/png')).toEqual({ bytes: png, mimeType: 'image/png', masked: 0 })
    // One read per reference per render: the second repaint takes the first's blur.
    await createReferenceTextMask(() => ({ recognize } as unknown as CarouselOcrWorker))(png, 'image/png')
    const shared = createReferenceTextMask(() => ({ recognize } as unknown as CarouselOcrWorker))
    recognize.mockClear()
    await shared(png, 'image/png')
    await shared(png, 'image/png')
    expect(recognize).toHaveBeenCalledTimes(1)
    // A read slower than the mask's limit leaves the reference as it was.
    const slow = vi.fn(() => new Promise(() => {}))
    expect(await createReferenceTextMask(() => ({ recognize: slow } as unknown as CarouselOcrWorker), 20)(png, 'image/png')).toEqual({ bytes: png, mimeType: 'image/png', masked: 0 })
    const empty = vi.fn(async () => read([]))
    expect(await createReferenceTextMask(() => ({ recognize: empty } as unknown as CarouselOcrWorker))(png, 'image/png')).toEqual({ bytes: png, mimeType: 'image/png', masked: 0 })
  })
})
