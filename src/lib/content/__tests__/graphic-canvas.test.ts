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
  it('maps every shape to a 1080-wide canvas, 4:5 being the carousel slide', () => {
    expect(graphicCanvasFor('4:5')).toEqual({ width: WIDTH, height: HEIGHT })
    expect(graphicCanvasFor('1:1')).toEqual({ width: 1080, height: 1080 })
    expect(graphicCanvasFor('9:16')).toEqual({ width: 1080, height: 1920 })
  })

  it('an unnamed or unknown shape is the default', () => {
    expect(graphicAspectRatioFrom(undefined)).toBe(DEFAULT_GRAPHIC_ASPECT_RATIO)
    expect(graphicAspectRatioFrom('16:9')).toBe(DEFAULT_GRAPHIC_ASPECT_RATIO)
    expect(graphicAspectRatioFrom('9:16')).toBe('9:16')
  })

  it('only GPT Image at 4:5 paints a different (3:4) canvas and is trimmed — the carousel numbers', () => {
    expect(graphicProviderCanvasFor('gpt-image-2', '4:5')).toEqual({ aspect: { width: 3, height: 4 } })
    expect(graphicCropPxFor('gpt-image-2', '4:5')).toBe(cropPxFor('gpt-image-2'))
    expect(graphicCropPxFor('gpt-image-2', '4:5')).toBeGreaterThan(0)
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

  it('reads a variant canvas back from render_metadata, defaulting to the carousel slide', () => {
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
