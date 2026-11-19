/**
 * ENG-708 (PR C) — a Graphic's canvas follows its shape; a carousel's never moves.
 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  graphicAspectRatioFrom,
  graphicCanvasFor,
  graphicCropPxFor,
  graphicProviderCanvasFor,
  readVariantCanvas,
  seedreamSizeFor,
  variantCanvasAspect,
} from '@/lib/content/graphic-canvas'
import { cropPxFor, HEIGHT, normalizePaintedSlide, WIDTH } from '@/lib/content/render-ai-reference-carousel'
import { paintedTextSafeArea } from '@/lib/content/carousel-painted-text'
import { DEFAULT_GRAPHIC_ASPECT_RATIO } from '@/lib/content/format-intent'

describe('graphic canvas', () => {
  it('maps every shape to a 1080-wide canvas; a new carousel slide is 4:5, the same frame as a 4:5 Graphic', () => {
    expect(graphicCanvasFor('4:5')).toEqual({ width: 1080, height: 1350 })
    expect({ width: WIDTH, height: HEIGHT }).toEqual({ width: 1080, height: 1350 })
    expect(graphicCanvasFor('1:1')).toEqual({ width: 1080, height: 1080 })
    expect(graphicCanvasFor('9:16')).toEqual({ width: 1080, height: 1920 })
  })

  it('an unnamed or unknown shape is the default', () => {
    expect(graphicAspectRatioFrom(undefined)).toBe(DEFAULT_GRAPHIC_ASPECT_RATIO)
    expect(graphicAspectRatioFrom('16:9')).toBe(DEFAULT_GRAPHIC_ASPECT_RATIO)
    expect(graphicAspectRatioFrom('9:16')).toBe('9:16')
  })

  it('GPT Image at 4:5 paints a 3:4 canvas and is trimmed, including a new carousel', () => {
    expect(graphicProviderCanvasFor('gpt-image-2', '4:5')).toEqual({ aspect: { width: 3, height: 4 } })
    expect(graphicCropPxFor('gpt-image-2', '4:5')).toBe(45)
    expect(cropPxFor('gpt-image-2')).toBe(45)
    for (const shape of ['1:1', '9:16'] as const) {
      expect(graphicProviderCanvasFor('gpt-image-2', shape)).toBeUndefined()
      expect(graphicCropPxFor('gpt-image-2', shape)).toBe(0)
    }
    expect(graphicProviderCanvasFor('seedream', '4:5')).toBeUndefined()
  })

  it('the Seedream size is the exact canvas', () => {
    expect(seedreamSizeFor(graphicCanvasFor('1:1'))).toBe('1080x1080')
    expect(seedreamSizeFor(graphicCanvasFor('4:5'))).toBe('1080x1350')
  })

  it('reads a variant canvas back from render_metadata, defaulting to the 4:5 slide every older row is', () => {
    expect(readVariantCanvas({ width: 1080, height: 1920 })).toEqual({ width: 1080, height: 1920 })
    expect(readVariantCanvas({ renderer: 'html_css', legacy: true })).toEqual({ width: 1080, height: 1350 })
    expect(readVariantCanvas({ width: '1080', height: 1080 })).toEqual({ width: 1080, height: 1350 })
    expect(readVariantCanvas(null)).toEqual({ width: 1080, height: 1350 })
    expect(variantCanvasAspect({ width: 1080, height: 1080 })).toBe('1080 / 1080')
    expect(variantCanvasAspect(undefined)).toBe('1080 / 1350')
  })
})

describe('normalizePaintedSlide with a target canvas', () => {
  const contract = paintedTextSafeArea({ protectedRegions: [] })

  it('keeps a square provider image as a 1080x1080 picture (no OCR)', async () => {
    const bytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#123456' } }).png().toBuffer()
    const out = await normalizePaintedSlide({ bytes, ocr: null, contract, brandTokens: new Set(), target: { width: 1080, height: 1080 } })
    const meta = await sharp(out.png).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1080])
    expect(out.geometry.status).toBe('unmeasured')
  })

  it('cover-scales a 9:16 provider image onto 1080x1920, and without a target still yields 1080x1350', async () => {
    const tall = await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#654321' } }).png().toBuffer()
    const out = await normalizePaintedSlide({ bytes: tall, ocr: null, contract, brandTokens: new Set(), target: { width: 1080, height: 1920 } })
    const meta = await sharp(out.png).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1920])
    const slide = await normalizePaintedSlide({ bytes: tall, ocr: null, contract, brandTokens: new Set() })
    const slideMeta = await sharp(slide.png).metadata()
    expect([slideMeta.width, slideMeta.height]).toEqual([WIDTH, HEIGHT])
  })
})

describe('ENG-993 — normalizePaintedSlide keeps the painted logo (a 4:5 Graphic: GPT Image paints 3:4)', () => {
  const contract = paintedTextSafeArea({ protectedRegions: [] })
  const target = { width: 1080, height: 1350 }
  // A47's masthead slot, as the manifest hands it to the prompt (normalized on the delivered slide).
  const logoBox = { x: 0.866, y: 0.038, width: 0.093, height: 0.045 }
  // Staging deck 532f734a slide 4: copy low on the 1080x1440 canvas, the mark painted from row 62.
  const ocr = {
    recognize: async () => ({
      data: {
        blocks: [{
          paragraphs: [{
            lines: [{
              words: [
                { text: 'Emirates', confidence: 92, bbox: { x0: 112, y0: 952, x1: 500, y1: 1010 } },
                { text: 'date.', confidence: 92, bbox: { x0: 112, y0: 1320, x1: 300, y1: 1357 } },
              ],
            }],
          }],
        }],
      },
    }),
  }
  async function paintWithMark(): Promise<Buffer> {
    const mark = await sharp({ create: { width: 100, height: 88, channels: 3, background: '#ff0000' } }).png().toBuffer()
    return sharp({ create: { width: 1080, height: 1440, channels: 3, background: '#ffffff' } })
      .composite([{ input: mark, left: 940, top: 62 }])
      .png()
      .toBuffer()
  }
  async function redAt(png: Buffer, x: number, y: number): Promise<boolean> {
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    const i = (y * info.width + x) * info.channels
    return data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60
  }

  it('the whole mark is on the slide, clear of the top edge; the record says the band was kept', async () => {
    const out = await normalizePaintedSlide({
      bytes: await paintWithMark(), ocr: ocr as never, contract, brandTokens: new Set(), logoBox, target,
    })
    expect(out.geometry).toMatchObject({ crop_offset_px: 32, crop_mark_short_px: 0, status: 'inside_margin' })
    // The mark's first row (62) lands at row 30 of the slide; nothing red touches the top edge.
    expect(await redAt(out.png, 990, 62 - 32)).toBe(true)
    expect(await redAt(out.png, 990, 0)).toBe(false)
  })

  it('without the logo box the same slide is cropped as before — the mark loses its top rows', async () => {
    const out = await normalizePaintedSlide({ bytes: await paintWithMark(), ocr: ocr as never, contract, brandTokens: new Set(), target })
    expect(out.geometry.crop_offset_px).toBe(90)
    expect(out.geometry.crop_mark_short_px).toBeUndefined()
    expect(await redAt(out.png, 990, 0)).toBe(true)
  })

  it('when OCR could not read the slide, the box is not used: the centre crop, as before', async () => {
    const out = await normalizePaintedSlide({ bytes: await paintWithMark(), ocr: null, contract, brandTokens: new Set(), logoBox, target })
    expect(out.geometry.crop_offset_px).toBe(45)
    expect(out.geometry.crop_mark_short_px).toBeUndefined()
  })

  it('a new carousel centre-crops a 3:4 paint to 1080x1350', async () => {
    const out = await normalizePaintedSlide({ bytes: await paintWithMark(), ocr: null, contract, brandTokens: new Set() })
    const meta = await sharp(out.png).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1350])
    expect(out.geometry.crop_offset_px).toBe(45)
  })

  it('an explicit 3:4 target keeps every painted row', async () => {
    const out = await normalizePaintedSlide({
      bytes: await paintWithMark(),
      ocr: ocr as never,
      contract,
      brandTokens: new Set(),
      logoBox,
      target: { width: 1080, height: 1440 },
    })
    const meta = await sharp(out.png).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1440])
    expect(out.geometry.crop_offset_px ?? 0).toBe(0)
    expect(await redAt(out.png, 990, 62)).toBe(true)
  })
})
