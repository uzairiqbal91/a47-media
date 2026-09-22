import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
  buildSeedreamCanvaManifest,
  fitLayerToBox,
  inkBands,
  measureSeedreamTextLayer,
  parseSeedreamLayerAssetSrc,
  seedreamLayerAssetSrc,
  snapColor,
  splitSeedreamShapeLayer,
} from './seedream-canva-manifest'

/** A transparent layer with solid rectangles standing in for lines of lettering. */
function layer(width: number, height: number, rects: Array<{ x: number; y: number; w: number; h: number; rgb: [number, number, number] }>) {
  const rgba = new Uint8Array(width * height * 4)
  for (const rect of rects) {
    for (let y = rect.y; y < rect.y + rect.h; y += 1) {
      for (let x = rect.x; x < rect.x + rect.w; x += 1) {
        const index = (y * width + x) * 4
        rgba.set([...rect.rgb, 255], index)
      }
    }
  }
  return rgba
}

describe('inkBands', () => {
  it('finds one band per line and folds a small dot band into its line', () => {
    const width = 20
    const height = 60
    const alpha = new Uint8Array(width * height)
    const fill = (top: number, bottom: number) => {
      for (let y = top; y < bottom; y += 1) alpha.fill(255, y * width, y * width + width)
    }
    fill(2, 5) // i-dot
    fill(6, 26)
    fill(40, 60)
    expect(inkBands(alpha, width, height)).toEqual([{ top: 2, bottom: 26 }, { top: 40, bottom: 60 }])
  })
})

describe('measureSeedreamTextLayer', () => {
  it('derives font size, baseline-to-baseline spacing, box, and palette from the pixels', () => {
    const width = 400
    const height = 140
    const rgba = layer(width, height, [
      { x: 0, y: 10, w: 300, h: 40, rgb: [255, 255, 255] },
      { x: 0, y: 90, w: 380, h: 40, rgb: [200, 40, 40] },
    ])
    const geometry = measureSeedreamTextLayer({
      rgba, width, height,
      box: [100, 200, 500, 340],
      canvas: { width: 1080, height: 1350 },
      lines: ['HELLO', 'WORLD'],
      align: 'left',
    })!
    expect(geometry.fontSizePx).toBeCloseTo(55.6, 1)
    expect(geometry.lineSpacingPx).toBeCloseTo(80, 0)
    // First baseline sits at 200 + 50 = 250; the box top is 0.8 line spacing above it.
    expect(geometry.box.y * 1350).toBeCloseTo(250 - 64, 0)
    expect(geometry.box.x * 1080).toBeLessThan(100)
    expect(geometry.palette).toEqual(expect.arrayContaining(['#ffffff', '#c82828']))
  })

  it('returns null for an empty layer', () => {
    expect(measureSeedreamTextLayer({
      rgba: new Uint8Array(40 * 40 * 4), width: 40, height: 40,
      box: [0, 0, 40, 40], canvas: { width: 1080, height: 1350 }, lines: ['x'], align: 'left',
    })).toBeNull()
  })
})

describe('splitSeedreamShapeLayer', () => {
  const red: [number, number, number] = [200, 60, 50]
  const white: [number, number, number] = [255, 255, 255]

  it('separates a flat date badge into its box and the letters on it', () => {
    // A 300x60 red badge with two white "words", placed at (40, 700) on the canvas.
    const rgba = layer(300, 60, [
      { x: 0, y: 0, w: 300, h: 60, rgb: red },
      { x: 30, y: 18, w: 100, h: 24, rgb: white },
      { x: 150, y: 18, w: 120, h: 24, rgb: white },
    ])
    const split = splitSeedreamShapeLayer({ rgba, width: 300, height: 60, box: [40, 700, 340, 760] })
    expect(split).not.toBeNull()
    expect(split!.box).toEqual({ x: 40, y: 700, width: 300, height: 60 })
    expect(split!.fill).toBe('#c83c32')
    expect(split!.borderRadiusPx).toBe(0)
    // Only the letters stay opaque, so the text measures like plain lettering.
    const geometry = measureSeedreamTextLayer({
      rgba: split!.textRgba, width: 300, height: 60, box: [40, 700, 340, 760],
      canvas: { width: 1080, height: 1350 }, lines: ['22 SEPTEMBER'], align: 'center',
    })
    expect(geometry?.palette).toEqual(['#ffffff'])
    expect(geometry!.fontSizePx).toBeCloseTo(24 / 0.72, 0)
  })

  it('reads the corner radius of a pill', () => {
    const rgba = layer(200, 40, [
      { x: 10, y: 0, w: 180, h: 40, rgb: red },
      { x: 0, y: 10, w: 200, h: 20, rgb: red },
      { x: 40, y: 12, w: 120, h: 16, rgb: white },
    ])
    expect(splitSeedreamShapeLayer({ rgba, width: 200, height: 40, box: [0, 0, 200, 40] })?.borderRadiusPx).toBe(10)
  })

  it('keeps a layer as a picture when it is not one flat box', () => {
    // Loose letters with no box behind them.
    const loose = layer(300, 60, [{ x: 0, y: 0, w: 80, h: 60, rgb: white }, { x: 200, y: 0, w: 80, h: 60, rgb: white }])
    expect(splitSeedreamShapeLayer({ rgba: loose, width: 300, height: 60, box: [0, 0, 300, 60] })).toBeNull()
    // A stepped gradient: no single colour covers most of it.
    const stripes = layer(300, 60, Array.from({ length: 6 }, (_, index) => ({
      x: index * 50, y: 0, w: 50, h: 60, rgb: [40 * index, 100, 200 - 30 * index] as [number, number, number],
    })))
    expect(splitSeedreamShapeLayer({ rgba: stripes, width: 300, height: 60, box: [0, 0, 300, 60] })).toBeNull()
  })
})

describe('snapColor', () => {
  it('snaps a model colour guess to the nearest measured ink colour', () => {
    expect(snapColor('#d14141', ['#ffffff', '#c82828'])).toBe('#c82828')
    expect(snapColor('#ABCDEF', [])).toBe('#abcdef')
  })
})

describe('buildSeedreamCanvaManifest', () => {
  it('stacks the base, image layers, and editable text in Seedream z-order', () => {
    const manifest = buildSeedreamCanvaManifest({
      position: 3,
      sourceVariantId: 'variant-1',
      canvas: { width: 1080, height: 1350, background: '#ffffff' },
      baseUrl: 'https://assets.example/base.jpg',
      layers: [
        { zIndex: 2, url: 'https://assets.example/z02.png', name: 'Headline', box: [100, 200, 500, 340] },
        { zIndex: 1, url: 'https://assets.example/z01.png', name: 'Shirt artwork', box: [0, 600, 1200, 1400] },
      ],
      text: new Map([[2, {
        spec: {
          zIndex: 2, fontFamily: 'Inter', fontWeight: 800, align: 'left' as const,
          lines: [[{ text: 'HELLO', color: '#fefefe' }], [{ text: 'WORLD', color: '#d14141' }]],
        },
        geometry: { box: { x: 0.09, y: 0.14, width: 0.4, height: 0.13 }, fontSizePx: 55.6, lineSpacingPx: 80, palette: ['#ffffff', '#c82828'] },
      }]]),
    })
    expect(manifest.elements.map((element) => element.id)).toEqual([
      'slide-3-seedream-background',
      'slide-3-seedream-z1-image',
      'slide-3-seedream-z2-text',
    ])
    const artwork = manifest.elements[1]
    // A layer box that runs past the canvas is clipped to it.
    expect(artwork.box.x + artwork.box.width).toBeLessThanOrEqual(1)
    expect(artwork.box.y + artwork.box.height).toBeLessThanOrEqual(1)
    const text = manifest.elements[2]
    expect(text.type).toBe('text')
    if (text.type !== 'text') return
    expect(text.text).toBe('HELLO\nWORLD')
    expect(text.spans).toEqual([{ text: 'HELLO\n', color: '#ffffff' }, { text: 'WORLD', color: '#c82828' }])
    expect(text.lineSpacingPx).toBe(80)
    expect(text.maxLines).toBe(2)
  })

  it('puts an editable box under text that sat on a shape', () => {
    const manifest = buildSeedreamCanvaManifest({
      position: 1,
      sourceVariantId: 'variant-1',
      canvas: { width: 1080, height: 1350, background: '#ffffff' },
      baseUrl: 'https://assets.example/base.jpg',
      layers: [{ zIndex: 4, url: 'https://assets.example/z04.png', name: 'Date badge', box: [60, 1000, 400, 1060] }],
      text: new Map([[4, {
        spec: {
          zIndex: 4, fontFamily: 'Montserrat', fontWeight: 700, align: 'center' as const, onShape: true,
          lines: [[{ text: '22 September 2026', color: '#ffffff' }]],
        },
        geometry: { box: { x: 0.07, y: 0.745, width: 0.3, height: 0.035 }, fontSizePx: 30, lineSpacingPx: 36, palette: ['#ffffff'] },
        shape: { box: { x: 60, y: 1000, width: 340, height: 60 }, fill: '#c83c32', borderRadiusPx: 4, textRgba: new Uint8Array(0) },
      }]]),
    })
    expect(manifest.elements.map((element) => element.id)).toEqual([
      'slide-1-seedream-background',
      'slide-1-seedream-z4-shape',
      'slide-1-seedream-z4-text',
    ])
    const box = manifest.elements[1]
    expect(box.type).toBe('rectangle')
    if (box.type !== 'rectangle') return
    expect(box.fill).toBe('#c83c32')
    expect(box.borderRadiusPx).toBe(4)
    expect(box.box.x).toBeCloseTo(60 / 1080, 4)
  })
})

describe('fitLayerToBox', () => {
  const noisy = async (width: number, height: number) => {
    const raw = Buffer.alloc(width * height * 4)
    for (let index = 0; index < raw.length; index += 1) raw[index] = Math.floor(Math.random() * 256)
    return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer()
  }

  it('stores an oversized Seedream layer at the size of the box it fills', async () => {
    const fitted = await fitLayerToBox(await noisy(400, 200), [10, 20, 210, 120])
    expect(await sharp(fitted).metadata()).toMatchObject({ width: 200, height: 100 })
  })

  it('never enlarges a layer that is already smaller than its box', async () => {
    const small = await noisy(100, 50)
    expect(await fitLayerToBox(small, [0, 0, 200, 100])).toBe(small)
  })
})

describe('seedream layer asset links', () => {
  const decompositionId = '0f8fad5b-d9cb-469f-a165-70867728950e'

  it('round-trips a private layer link with and without a box size', () => {
    for (const ref of [
      { decompositionId, zIndex: 0, fit: null },
      { decompositionId, zIndex: 12, fit: { width: 640, height: 180 } },
    ]) {
      expect(parseSeedreamLayerAssetSrc(seedreamLayerAssetSrc(ref))).toEqual(ref)
    }
  })

  it('rejects anything that is not exactly a layer link', () => {
    for (const src of [
      `https://example.com/${decompositionId}/1`,
      'a47-layer-asset:not-a-uuid/1',
      `a47-layer-asset:${decompositionId}/1/2`,
      `a47-layer-asset:${decompositionId}/123`,
      `a47-layer-asset:${decompositionId}/1@0x10`,
      `a47-layer-asset:${decompositionId}/1@10x10x10`,
      `a47-layer-asset:${decompositionId}/../1`,
    ]) {
      expect(parseSeedreamLayerAssetSrc(src)).toBeNull()
    }
  })
})
