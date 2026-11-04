import { createHash } from 'node:crypto'
import sharp from 'sharp'

import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

/**
 * ENG-1822 (staging 5c140015, 3 Nov: a Chris Williamson podcast cover painted "VIBE CODING YOUR
 * PORTFOLIO" — a line of the STYLE reference's own post — under its real headline) — the painter
 * copies a reference's words when they are still in its pixels, whatever the prompt says. A repaint
 * bought for stray words is handed the slide's own STYLE/LAYOUT references with their words blurred.
 *
 * The words are found by the render's OCR session (no paid call). A lower confidence floor than the
 * slide gate's (`PAINTED_WORD_MIN_CONFIDENCE`, 55) because a missed word is the failure here, and a
 * blurred patch of texture costs nothing. The look of the reference is still described in words from
 * its unblurred pixels (`describeStyleReferences`), so its lettering is not lost to the painter.
 */
export const REFERENCE_TEXT_MIN_CONFIDENCE = 30
/** A box is grown by this share of its height on every side, so ascenders and descenders go too. */
const BOX_PADDING = 0.35
const MAX_BOXES = 120
/** The reference is read at most this size: a 4,000 px reference would hold the render's one OCR queue. */
const OCR_LONG_EDGE_PX = 1600
/** A read slower than this leaves the reference as it was: the repaint never waits on its mask. */
export const REFERENCE_TEXT_MASK_TIMEOUT_MS = 8_000

export interface ReferenceTextBox { x0: number; y0: number; x1: number; y1: number }

/** The word boxes worth blurring in one OCR read, in the read image's pixels. PURE. */
export function referenceTextBoxes(result: Awaited<ReturnType<CarouselOcrWorker['recognize']>>): ReferenceTextBox[] {
  const boxes: ReferenceTextBox[] = []
  for (const block of result.data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words ?? []) {
          if (word.confidence < REFERENCE_TEXT_MIN_CONFIDENCE) continue
          if (word.text.replace(/[^\p{L}\p{N}]/gu, '').length < 2) continue
          const { x0, y0, x1, y1 } = word.bbox
          if (x1 > x0 && y1 > y0) boxes.push({ x0, y0, x1, y1 })
        }
      }
    }
  }
  return boxes.slice(0, MAX_BOXES)
}

/** Blur each box of `png` (its own pixels) past reading; the rest of the picture is untouched. */
export async function blurTextBoxes(png: Buffer, boxes: ReferenceTextBox[]): Promise<{ bytes: Buffer; blurred: number }> {
  if (boxes.length === 0) return { bytes: png, blurred: 0 }
  const meta = await sharp(png).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (width < 2 || height < 2) return { bytes: png, blurred: 0 }
  const composites: sharp.OverlayOptions[] = []
  for (const box of boxes) {
    const pad = (box.y1 - box.y0) * BOX_PADDING
    const left = Math.max(0, Math.floor(box.x0 - pad))
    const top = Math.max(0, Math.floor(box.y0 - pad))
    const right = Math.min(width, Math.ceil(box.x1 + pad))
    const bottom = Math.min(height, Math.ceil(box.y1 + pad))
    if (right - left < 2 || bottom - top < 2) continue
    // Strong enough that no letter survives at any size: about half the line's height.
    const sigma = Math.max(4, Math.min(60, (bottom - top) / 2))
    const region = await sharp(png)
      .extract({ left, top, width: right - left, height: bottom - top })
      .blur(sigma)
      .png()
      .toBuffer()
    composites.push({ input: region, left, top })
  }
  if (composites.length === 0) return { bytes: png, blurred: 0 }
  return { bytes: await sharp(png).composite(composites).png().toBuffer(), blurred: composites.length }
}

type Masked = { bytes: Buffer; mimeType: string; masked: number }

/**
 * The reference with its words blurred, for `generateGraphicImage`'s `maskReferenceText`. With no OCR
 * session, a read that fails or one slower than {@link REFERENCE_TEXT_MASK_TIMEOUT_MS}, the reference
 * goes as it was (`masked: 0`), and the painter is not told of a blur (the note rides on `masked`).
 * Read at {@link OCR_LONG_EDGE_PX} at most, the boxes scaled back to the reference; one read per
 * reference per render. The output is a JPEG unless the reference has transparency.
 */
export function createReferenceTextMask(worker: () => CarouselOcrWorker | null, timeoutMs = REFERENCE_TEXT_MASK_TIMEOUT_MS) {
  const done = new Map<string, Promise<Masked>>()
  const maskOnce = async (bytes: Buffer, mimeType: string, ocr: CarouselOcrWorker): Promise<Masked> => {
    const { hasAlpha } = await sharp(bytes).metadata()
    // Upright (EXIF orientation applied), as the painter sees it.
    const png = await sharp(bytes).rotate().png().toBuffer()
    const meta = await sharp(png).metadata()
    const longEdge = Math.max(meta.width ?? 0, meta.height ?? 0)
    const scale = longEdge > OCR_LONG_EDGE_PX ? OCR_LONG_EDGE_PX / longEdge : 1
    const read = scale < 1 ? await sharp(png).resize({ width: Math.round((meta.width ?? 0) * scale) }).png().toBuffer() : png
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = await Promise.race([
      ocr.recognize(read, {}, { blocks: true }),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) }),
    ]).finally(() => clearTimeout(timer))
    if (!result) return { bytes, mimeType, masked: 0 }
    const boxes = referenceTextBoxes(result).map((box) => ({ x0: box.x0 / scale, y0: box.y0 / scale, x1: box.x1 / scale, y1: box.y1 / scale }))
    const { bytes: blurredPng, blurred } = await blurTextBoxes(png, boxes)
    if (blurred === 0) return { bytes, mimeType, masked: 0 }
    return hasAlpha
      ? { bytes: blurredPng, mimeType: 'image/png', masked: blurred }
      : { bytes: await sharp(blurredPng).jpeg({ quality: 90 }).toBuffer(), mimeType: 'image/jpeg', masked: blurred }
  }
  return async (bytes: Buffer, mimeType: string): Promise<Masked> => {
    const ocr = worker()
    if (!ocr) return { bytes, mimeType, masked: 0 }
    const id = createHash('sha1').update(bytes).digest('hex')
    let pending = done.get(id)
    if (!pending) {
      pending = maskOnce(bytes, mimeType, ocr)
      done.set(id, pending)
      // A read that failed is not remembered: a later repaint may try again.
      pending.catch(() => done.delete(id))
    }
    return pending
  }
}
