import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
  buildSeedreamCanvaManifest,
  buildSeedreamMissingPhotoLayer,
  buildSeedreamShadeLayer,
  fitLayerToBox,
  findSeedreamAccentShapes,
  fitSeedreamCanvaFonts,
  inkBands,
  measureSeedreamTextLayer,
  parseSeedreamLayerAssetSrc,
  seedreamLayerAssetSrc,
  snapColor,
  splitSeedreamShapeLayer,
  type SeedreamTextGeometry,
} from './seedream-canva-manifest'
import { seedreamCanvaFontHeights, seedreamCanvaTextWidthPx } from './seedream-canva-fonts'
import { editableCarouselManifestSchema } from './editable-carousel-manifest'
import type { SeedreamTextLayerSpec } from './carousel-seedream-canva-vision'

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

  it('leaves out ink the model did not point at, so a graphic in the layer stops the reading', () => {
    const width = 400
    const height = 200
    const rgba = layer(width, height, [
      { x: 0, y: 10, w: 300, h: 40, rgb: [255, 255, 255] },
      // A tall bar beside the words, in the same cut-out: it runs through the line of ink, so the
      // lettering measures as tall as the bar.
      { x: 380, y: 10, w: 20, h: 120, rgb: [255, 255, 255] },
    ])
    const measured = { rgba, width, height, box: [100, 200, 500, 400] as [number, number, number, number], canvas: { width: 1080, height: 1350 }, lines: ['HELLO'], align: 'left' as const }
    const withGraphic = measureSeedreamTextLayer(measured)!
    // The bar is read as part of the line: the lettering measures wider than it is.
    expect(withGraphic.fontLines![0].inkWidthPx).toBeGreaterThan(380)
    const pointed = measureSeedreamTextLayer({ ...measured, inkBox: [100, 208, 402, 252] })!
    expect(pointed.fontLines![0].inkWidthPx).toBeCloseTo(300, 0)
    expect(pointed.fontSizePx).toBeCloseTo(55.6, 1)
  })

  it('reads the whole layer when the model points somewhere the ink is not', () => {
    const width = 400
    const height = 80
    const rgba = layer(width, height, [{ x: 20, y: 12, w: 320, h: 44, rgb: [255, 255, 255] }])
    const geometry = measureSeedreamTextLayer({
      rgba, width, height,
      box: [100, 200, 500, 280],
      // Nowhere near the words: keeping it would leave nothing to measure.
      inkBox: [900, 1200, 1000, 1300],
      canvas: { width: 1080, height: 1350 },
      lines: ['What'],
      align: 'left',
    })!
    expect(geometry.box.y * 1350).toBeCloseTo(200 + 12 - geometry.fontSizePx * 0.04, 0)
  })

  it('uses a tight single-line box that follows the ink band, not a multi-line text frame', () => {
    const width = 400
    const height = 80
    const rgba = layer(width, height, [{ x: 20, y: 12, w: 320, h: 44, rgb: [255, 255, 255] }])
    const geometry = measureSeedreamTextLayer({
      rgba, width, height,
      box: [100, 200, 500, 280],
      canvas: { width: 1080, height: 1350 },
      lines: ['What'],
      align: 'left',
    })!
    expect(geometry.box.height * 1350).toBeLessThan(120)
    expect(geometry.box.y * 1350).toBeCloseTo(200 + 12 - geometry.fontSizePx * 0.04, 0)
  })

  it('measures a lowercase line from its top to its baseline, not to the tails below it', () => {
    const width = 320
    const height = 70
    const rgba = layer(width, height, [
      { x: 0, y: 10, w: 300, h: 40, rgb: [255, 255, 255] },
      // A descender: a narrow tail under the baseline.
      { x: 20, y: 50, w: 12, h: 14, rgb: [255, 255, 255] },
    ])
    const geometry = measureSeedreamTextLayer({
      rgba, width, height,
      box: [0, 0, 320, 70],
      canvas: { width: 1080, height: 1350 },
      lines: ['held a gym'],
      align: 'left',
    })!
    expect(geometry.fontLines).toEqual([{ text: 'held a gym', inkWidthPx: 300, sizePx: expect.any(Number), ascentPx: 40 }])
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

describe('findSeedreamAccentShapes', () => {
  const black: [number, number, number] = [10, 10, 10]
  const red: [number, number, number] = [220, 30, 40]

  /** Four lines of lettering: short bars for letters, with gaps between them. */
  function paragraph(x: number) {
    const lines: Array<{ x: number; y: number; w: number; h: number; rgb: [number, number, number] }> = []
    for (let line = 0; line < 4; line += 1) {
      for (let letter = 0; letter < 8; letter += 1) {
        lines.push({ x: x + letter * 34, y: 10 + line * 60, w: 26, h: 36, rgb: black })
      }
    }
    return lines
  }

  it('rebuilds a rule drawn down the side of a paragraph and wipes it from the pixels', () => {
    const rgba = layer(360, 250, [{ x: 0, y: 8, w: 6, h: 230, rgb: red }, ...paragraph(30)])
    const found = findSeedreamAccentShapes({ rgba, width: 360, height: 250, box: [76, 668, 436, 918] })
    expect(found).not.toBeNull()
    expect(found!.shapes).toEqual([
      { box: { x: 76, y: 676, width: 6, height: 230 }, fill: '#dc1e28', borderRadiusPx: 0 },
    ])
    // The rule is gone from the pixels handed to the measuring, and the lettering is untouched.
    expect(found!.textRgba[(8 * 360 + 2) * 4 + 3]).toBe(0)
    expect(found!.textRgba[(12 * 360 + 40) * 4 + 3]).toBe(255)
  })

  it('takes an underline under a heading', () => {
    const rgba = layer(360, 120, [
      ...Array.from({ length: 8 }, (_, letter) => ({ x: 10 + letter * 34, y: 10, w: 26, h: 40, rgb: black })),
      { x: 10, y: 70, w: 280, h: 8, rgb: red },
    ])
    const found = findSeedreamAccentShapes({ rgba, width: 360, height: 120, box: [0, 0, 360, 120] })
    expect(found?.shapes).toEqual([{ box: { x: 10, y: 70, width: 280, height: 8 }, fill: '#dc1e28', borderRadiusPx: 0 }])
  })

  it('leaves plain lettering alone, tall thin letters included', () => {
    // Letter stems are flat blocks too; what makes them letters is the letters beside them.
    const rgba = layer(360, 250, paragraph(30))
    expect(findSeedreamAccentShapes({ rgba, width: 360, height: 250, box: [0, 0, 360, 250] })).toBeNull()
    const stems = layer(300, 90, [
      { x: 20, y: 10, w: 8, h: 70, rgb: black },
      { x: 44, y: 10, w: 8, h: 70, rgb: black },
      { x: 68, y: 10, w: 60, h: 70, rgb: black },
    ])
    expect(findSeedreamAccentShapes({ rgba: stems, width: 300, height: 90, box: [0, 0, 300, 90] })).toBeNull()
  })

  it('leaves a picture layer alone', () => {
    const noisy = new Uint8Array(200 * 200 * 4)
    for (let index = 0; index < 200 * 200; index += 1) {
      noisy.set([index % 256, (index * 7) % 256, (index * 13) % 256, 255], index * 4)
    }
    expect(findSeedreamAccentShapes({ rgba: noisy, width: 200, height: 200, box: [0, 0, 200, 200] })).toBeNull()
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

  it('keeps a rule that was drawn into a text layer', () => {
    const manifest = buildSeedreamCanvaManifest({
      position: 1,
      sourceVariantId: 'variant-1',
      canvas: { width: 1080, height: 1350, background: '#ffffff' },
      baseUrl: 'https://assets.example/base.jpg',
      layers: [{ zIndex: 4, url: 'https://assets.example/z04.png', name: 'Body copy', box: [76, 668, 494, 1046] }],
      text: new Map([[4, {
        spec: {
          zIndex: 4, fontFamily: 'Inter', fontWeight: 400, align: 'left' as const,
          lines: [[{ text: 'Your pay dropped.', color: '#111111' }]],
        },
        geometry: { box: { x: 0.09, y: 0.5, width: 0.35, height: 0.28 }, fontSizePx: 37, lineSpacingPx: 48, palette: ['#111111'] },
        accents: [{ box: { x: 77, y: 669, width: 4, height: 374 }, fill: '#fe0a1c', borderRadiusPx: 0 }],
      }]]),
    })
    expect(manifest.elements.map((element) => element.id)).toEqual([
      'slide-1-seedream-background',
      'slide-1-seedream-z4-accent-1',
      'slide-1-seedream-z4-text',
    ])
    const rule = manifest.elements[1]
    expect(rule.type).toBe('rectangle')
    if (rule.type !== 'rectangle') return
    expect(rule.fill).toBe('#fe0a1c')
    expect(rule.box.x).toBeCloseTo(77 / 1080, 4)
    expect(rule.box.height).toBeCloseTo(374 / 1350, 4)
  })

  it('lays a recovered shade over the pictures and keeps text above it', () => {
    const manifest = buildSeedreamCanvaManifest({
      position: 1,
      sourceVariantId: 'variant-1',
      canvas: { width: 1080, height: 1350, background: '#ffffff' },
      baseUrl: 'https://assets.example/base.jpg',
      layers: [
        { zIndex: 1, url: 'https://assets.example/z01.png', name: 'Person', box: [100, 0, 1000, 1000] },
        { zIndex: 2, url: 'https://assets.example/z02.png', name: 'Headline', box: [100, 1000, 1000, 1100] },
        { zIndex: 3, url: 'https://assets.example/z03.png', name: 'Logo', box: [900, 0, 1000, 100] },
      ],
      text: new Map([[2, {
        spec: {
          zIndex: 2, fontFamily: 'Inter', fontWeight: 800, align: 'center' as const,
          lines: [[{ text: 'HELLO', color: '#ffffff' }]],
        },
        geometry: { box: { x: 0.1, y: 0.74, width: 0.8, height: 0.08 }, fontSizePx: 80, lineSpacingPx: 96, palette: ['#ffffff'] },
      }]]),
      shade: { src: 'data:image/png;base64,AAAA', box: [0, 700, 1080, 1100] },
    })
    const z = Object.fromEntries(manifest.elements.map((element) => [element.id, element.zIndex]))
    expect(z['slide-1-seedream-shade']).toBeGreaterThan(z['slide-1-seedream-z3-image'])
    expect(z['slide-1-seedream-z2-text']).toBeGreaterThan(z['slide-1-seedream-shade'])
  })


})

describe('fitSeedreamCanvaFonts', () => {
  const entry = (zIndex: number, text: string, inkWidthPx: number): {
    spec: SeedreamTextLayerSpec
    geometry: SeedreamTextGeometry
  } => ({
    spec: {
      zIndex, fontFamily: 'Montserrat', fontWeight: 900, align: 'center' as const,
      lines: [[{ text, color: '#ffffff' }]],
    },
    geometry: {
      box: { x: 0.1, y: 0.1, width: 0.8, height: 0.1 },
      fontSizePx: 100,
      lineSpacingPx: 120,
      palette: ['#ffffff'],
      fontLines: [{ text, inkWidthPx, sizePx: 100, ascentPx: 72 }],
    },
  })

  const canvas = { width: 1080, height: 1350 }

  it('sizes a headline from its lettering height and gives every line a box wide enough not to wrap', () => {
    const fitted = fitSeedreamCanvaFonts(new Map([
      [5, entry(5, 'ZAHID HAMIDI', 671)],
      [6, entry(6, 'BERI DUA PILIHAN', 816)],
      [7, entry(7, 'KEPADA RAKAN KOALISI', 938)],
    ]), canvas)
    for (const { geometry } of fitted.values()) {
      const line = geometry.fontLines![0]
      const rendered = seedreamCanvaTextWidthPx(geometry.fontFamily!, geometry.fontWeight!, line.text, geometry.fontSizePx)!
      expect(geometry.box.width * canvas.width).toBeGreaterThanOrEqual(rendered)
      // The lettering is 72px from baseline to cap; the Canva font is set close to that, only
      // shrinking where a line that wide would run off the slide.
      const capHeightEm = seedreamCanvaFontHeights(geometry.fontFamily!, geometry.fontWeight!)!.capHeightEm
      expect(geometry.fontSizePx * capHeightEm).toBeGreaterThan(72 * 0.8)
    }
  })

  it('opens the gaps between a layer\'s lines when its font is set larger than it was measured', () => {
    // One headline cut into two layers: the top line alone, and the two lines under it drawn smaller
    // in the picture. The block settles on one size, so the pair has to gain the leading to match.
    const top = entry(6, 'Dh1,000 gets', 780)
    const pair = {
      spec: {
        ...entry(5, 'you Dh253', 700).spec,
        lines: [[{ text: 'you Dh253', color: '#ffffff' }], [{ text: 'over five years', color: '#ffffff' }]],
      },
      geometry: {
        box: { x: 0.1, y: 0.26, width: 0.8, height: 0.16 },
        fontSizePx: 86,
        lineSpacingPx: 99,
        palette: ['#ffffff'],
        fontLines: [
          { text: 'you Dh253', inkWidthPx: 560, sizePx: 86, ascentPx: 62 },
          { text: 'over five years', inkWidthPx: 700, sizePx: 86, ascentPx: 62 },
        ],
      },
    }
    const fitted = fitSeedreamCanvaFonts(new Map([[6, top], [5, pair]]), canvas)
    const fittedPair = fitted.get(5)!.geometry
    // The two lines no longer print into each other, and the box is tall enough to hold them both.
    expect(fittedPair.lineSpacingPx).toBeGreaterThanOrEqual(fittedPair.fontSizePx)
    expect(fittedPair.box.height * canvas.height).toBeGreaterThanOrEqual(fittedPair.lineSpacingPx)
    // The first of the two lines stays where the picture has it, so only the gap below it opens.
    expect(fittedPair.box.y * canvas.height).toBeLessThanOrEqual(0.26 * canvas.height)
  })

  it('keeps a headline inside the margin it is drawn with instead of filling the slide', () => {
    // A headline drawn from 13% across the slide, with lines almost as wide as the room it leaves.
    const wide = (zIndex: number, text: string, inkWidthPx: number) => {
      const built = entry(zIndex, text, inkWidthPx)
      return {
        spec: { ...built.spec, align: 'left' as const },
        geometry: { ...built.geometry, box: { x: 0.13, y: 0.18, width: 0.84, height: 0.1 } },
      }
    }
    const fitted = fitSeedreamCanvaFonts(new Map([
      [4, wide(4, 'Dh50,000 gets', 880)],
      [5, wide(5, 'you Dh12,650', 890)],
      [6, wide(6, 'over five years', 900)],
    ]), canvas)
    for (const { geometry } of fitted.values()) {
      expect(geometry.box.x).toBeGreaterThanOrEqual(0.12)
      expect(geometry.box.x + geometry.box.width).toBeLessThanOrEqual(1)
      const line = geometry.fontLines![0]
      const rendered = seedreamCanvaTextWidthPx(geometry.fontFamily!, geometry.fontWeight!, line.text, geometry.fontSizePx)!
      // The words still fit in the room the margin leaves them.
      expect(rendered).toBeLessThanOrEqual((1 - 0.13) * canvas.width)
    }
  })

  it('gives every line of one headline the same font, weight and size', () => {
    const fitted = fitSeedreamCanvaFonts(new Map([
      [5, entry(5, 'ZAHID HAMIDI', 671)],
      [6, entry(6, 'BERI DUA PILIHAN', 816)],
      [7, entry(7, 'KEPADA RAKAN KOALISI', 938)],
    ]), canvas)
    const faces = [...fitted.values()].map(({ geometry }) => (
      `${geometry.fontFamily}|${geometry.fontWeight}|${geometry.fontSizePx}`
    ))
    expect(new Set(faces).size).toBe(1)
  })

  it('sets a headline the model read two ways in one font, the one its letters bear out', () => {
    // Production slide 3 of the sukuk carousel (ENG-823): Seedream drew one bold headline as four
    // layers, and the layer pass named two of them Urbanist Bold and the other two Inter Regular,
    // so half the headline came out in the wrong face at the wrong weight.
    const drawn = { family: 'Urbanist', weight: 700, sizePx: 116 }
    const heights = seedreamCanvaFontHeights(drawn.family, drawn.weight)!
    // Only a line with a capital or a tall lowercase letter has a top to measure an ascent from, and
    // that top is the ascender where the line has one. `gets you` and `over five years` have neither,
    // so the pixels give them no ascent at all — exactly as on the slide.
    const ascent = (text: string) => (/[bdhkl]/.test(text)
      ? drawn.sizePx * heights.ascenderEm
      : /[A-Z0-9]/.test(text) ? drawn.sizePx * heights.capHeightEm : null)
    const misread = (zIndex: number, text: string, family: string, weight: number): {
      spec: SeedreamTextLayerSpec
      geometry: SeedreamTextGeometry
    } => {
      const inkWidthPx = seedreamCanvaTextWidthPx(drawn.family, drawn.weight, text, drawn.sizePx)!
      const ascentPx = ascent(text)
      return {
        spec: {
          zIndex, fontFamily: family, fontWeight: weight, align: 'left' as const,
          lines: [[{ text, color: '#ffffff' }]],
        },
        geometry: {
          box: { x: 0.08, y: 0.1 + zIndex * 0.09, width: 0.5, height: 0.08 },
          fontSizePx: drawn.sizePx,
          lineSpacingPx: drawn.sizePx * 1.2,
          palette: ['#ffffff'],
          // A line with nothing tall to measure keeps only the rough size its ink height suggests,
          // which runs about a fifth short — the reading the block's measured lines must override.
          fontLines: [{ text, inkWidthPx, sizePx: ascentPx ? drawn.sizePx : drawn.sizePx * 0.78, ...(ascentPx ? { ascentPx } : {}) }],
        },
      }
    }
    const fitted = fitSeedreamCanvaFonts(new Map([
      [4, misread(4, 'Dh10,000', 'Urbanist', 700)],
      [5, misread(5, 'gets you', 'Inter', 400)],
      [6, misread(6, 'Dh2,530', 'Urbanist', 700)],
      [7, misread(7, 'over five years', 'Inter', 400)],
    ]), canvas)
    const faces = [...fitted.values()].map(({ geometry }) => `${geometry.fontFamily}|${geometry.fontWeight}`)
    expect(new Set(faces).size).toBe(1)
    // The lettering is bold, so the regular reading must not be the one that wins.
    expect([...fitted.values()][0].geometry.fontWeight).toBeGreaterThanOrEqual(600)
    // Every line of the headline is set at one size, including the two the pixels could not measure:
    // they take the size from the lines that could be, not from their own rough reading.
    const sizes = [...fitted.values()].map(({ geometry }) => geometry.fontSizePx!)
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeLessThan(1.05)
  })

  it('sets a whole slide in one family when the lettering cannot tell two sans faces apart', () => {
    // Production slide 4 of the sukuk carousel (ENG-823): the headline came back in Poppins and the
    // standfirst under it in Urbanist, because those two set the same words to within a few percent
    // and the measurement's noise decided between them.
    const layer = (
      zIndex: number,
      lines: string[],
      drawn: { family: string; weight: number },
      sizePx: number,
      read: { family: string; weight: number } = drawn,
    ): { spec: SeedreamTextLayerSpec; geometry: SeedreamTextGeometry } => {
      const capHeightEm = seedreamCanvaFontHeights(drawn.family, drawn.weight)!.capHeightEm
      return {
        spec: {
          zIndex, fontFamily: read.family, fontWeight: read.weight, align: 'left' as const,
          lines: lines.map((line) => [{ text: line, color: '#ffffff' }]),
        },
        geometry: {
          box: { x: 0.07, y: 0.1 + zIndex * 0.08, width: 0.6, height: 0.1 * lines.length },
          fontSizePx: sizePx,
          lineSpacingPx: sizePx * 1.2,
          palette: ['#ffffff'],
          fontLines: lines.map((text) => ({
            text,
            inkWidthPx: seedreamCanvaTextWidthPx(drawn.family, drawn.weight, text, sizePx)!,
            sizePx,
            ascentPx: sizePx * capHeightEm,
          })),
        },
      }
    }
    const fitted = fitSeedreamCanvaFonts(new Map([
      [4, layer(4, ['Dh50,000 gets', 'you Dh12,650', 'over five years'], { family: 'Poppins', weight: 700 }, 128)],
      // Drawn in the same font as the headline, but read as another sans of near-identical widths.
      [2, layer(2, [
        'A Dh50,000 investment',
        'generates Dh2,530 per year,',
        'or Dh1,265 every six months.',
      ], { family: 'Poppins', weight: 400 }, 45, { family: 'Urbanist', weight: 400 })],
    ]), canvas)
    const families = [...fitted.values()].map(({ geometry }) => geometry.fontFamily)
    expect(new Set(families).size).toBe(1)
    // Still two sizes: one slide, one font, but a headline is not set at standfirst size.
    expect(new Set([...fitted.values()].map(({ geometry }) => geometry.fontSizePx)).size).toBe(2)
  })

  it('keeps the measured lettering height even when the model reads the slide short', () => {
    // Production, ENG-802: the pixels read 73px capitals on this headline and the model said 45px.
    const headline = entry(5, 'What a', 325)
    headline.geometry.fontLines = [{ text: 'What a', inkWidthPx: 325, sizePx: 101.4, ascentPx: 73 }]
    headline.spec.capHeightPx = 45
    const [fitted] = [...fitSeedreamCanvaFonts(new Map([[5, headline]]), canvas).values()]
    // `What a` carries an `h`, so the 73px the pixels read is the ascender, not the capital.
    const ascenderEm = seedreamCanvaFontHeights(fitted.geometry.fontFamily!, fitted.geometry.fontWeight!)!.ascenderEm
    expect(fitted.geometry.fontSizePx * ascenderEm).toBeGreaterThan(73 * 0.85)
  })

  it('stands the model reading in where no line of ink could be measured', () => {
    const merged = entry(4, 'Discounts available for kids,', 691)
    // Seven lines of body copy ran together into one band, so no line has a lettering height.
    merged.geometry.fontLines = [{ text: 'Discounts available for kids,', inkWidthPx: 691, sizePx: 30 }]
    merged.spec.capHeightPx = 26
    const [fitted] = [...fitSeedreamCanvaFonts(new Map([[4, merged]]), canvas).values()]
    const capHeightEm = seedreamCanvaFontHeights(fitted.geometry.fontFamily!, fitted.geometry.fontWeight!)!.capHeightEm
    expect(fitted.geometry.fontSizePx * capHeightEm).toBeGreaterThan(26 * 0.8)
    expect(fitted.geometry.fontSizePx * capHeightEm).toBeLessThan(26 * 1.2)
  })

  it('ignores a model reading that is nowhere near the pixels', () => {
    const merged = entry(4, 'Discounts available for kids,', 691)
    merged.geometry.fontLines = [{ text: 'Discounts available for kids,', inkWidthPx: 691, sizePx: 30 }]
    merged.spec.capHeightPx = 4
    const [fitted] = [...fitSeedreamCanvaFonts(new Map([[4, merged]]), canvas).values()]
    expect(fitted.geometry.fontSizePx).toBeGreaterThan(20)
  })

  it('leaves a caption its own size instead of forcing the headline size on it', () => {
    const caption = entry(2, '22 September 2026', 284)
    caption.geometry.fontLines = [{ text: '22 September 2026', inkWidthPx: 284, sizePx: 30, ascentPx: 22 }]
    const fitted = fitSeedreamCanvaFonts(new Map([
      [2, caption],
      [5, entry(5, 'ZAHID HAMIDI', 671)],
    ]), canvas)
    expect(fitted.get(2)!.geometry.fontSizePx).toBeLessThan(fitted.get(5)!.geometry.fontSizePx / 2)
  })

  it('keeps a widened box inside the slide, so a line near the right edge does not lose its slide', () => {
    // ENG-820: a wide left-aligned line starting well to the right needs more width than the slide
    // has left. Slide the box left so the letters keep the height the picture measured — do not
    // shrink them into the sliver on the right.
    const edge = entry(5, 'KEPADA RAKAN KOALISI', 938)
    edge.spec.align = 'left'
    edge.geometry.box = { x: 0.72, y: 0.1, width: 0.26, height: 0.1 }
    const [fitted] = [...fitSeedreamCanvaFonts(new Map([[5, edge]]), canvas).values()]
    const box = fitted.geometry.box
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x).toBeLessThan(0.72)
    expect(box.x + box.width).toBeLessThanOrEqual(1)
    const capHeightEm = seedreamCanvaFontHeights(fitted.geometry.fontFamily!, fitted.geometry.fontWeight!)!.capHeightEm
    expect(fitted.geometry.fontSizePx * capHeightEm).toBeGreaterThan(72 * 0.8)

    const manifest = buildSeedreamCanvaManifest({
      position: 1,
      sourceVariantId: 'variant-1',
      canvas: { width: canvas.width, height: canvas.height, background: '#ffffff' },
      baseUrl: 'https://assets.example/base.jpg',
      layers: [{ zIndex: 5, url: 'https://assets.example/z05.png', name: 'Headline', box: [778, 135, 1058, 270] }],
      text: new Map([[5, fitted]]),
    })
    expect(() => editableCarouselManifestSchema.parse(manifest)).not.toThrow()
  })

  it('shortens a box that reaches into the box below it', () => {
    const top = entry(5, 'ZAHID HAMIDI', 671)
    const bottom = entry(6, 'BERI DUA PILIHAN', 816)
    top.geometry.box = { x: 0.1, y: 0.1, width: 0.8, height: 0.2 }
    bottom.geometry.box = { x: 0.1, y: 0.22, width: 0.8, height: 0.1 }
    const fitted = fitSeedreamCanvaFonts(new Map([[5, top], [6, bottom]]), canvas)
    const fittedTop = fitted.get(5)!.geometry.box
    expect(fittedTop.y + fittedTop.height).toBeLessThanOrEqual(0.22)
  })
})

describe('buildSeedreamShadeLayer', () => {
  const grey = (width: number, height: number, level: number) => sharp({
    create: { width, height, channels: 3, background: { r: level, g: level, b: level } },
  }).png().toBuffer()

  it('recovers a fade the layer above covers in the stack', async () => {
    const canvas = { width: 200, height: 200 }
    const background = await grey(200, 200, 40)
    const person = await grey(200, 120, 200)
    // The original shows the lower part of that layer faded to half.
    const original = await sharp(await grey(200, 200, 40))
      .composite([{ input: person, left: 0, top: 0 }, { input: await grey(200, 40, 100), left: 0, top: 80 }])
      .png()
      .toBuffer()
    const shade = await buildSeedreamShadeLayer({ original, background, layers: [{ bytes: person, box: [0, 0, 200, 120] }], canvas })
    expect(shade).not.toBeNull()
    expect(shade!.src.startsWith('data:image/png;base64,')).toBe(true)
    const [, y1, , y2] = shade!.box
    expect(y1).toBeGreaterThanOrEqual(60)
    expect(y2).toBeLessThanOrEqual(140)
  })

  it('finds nothing when the layers already stack into the original', async () => {
    const canvas = { width: 200, height: 200 }
    const background = await grey(200, 200, 40)
    const person = await grey(200, 120, 200)
    const original = await sharp(background).composite([{ input: person, left: 0, top: 0 }]).png().toBuffer()
    expect(await buildSeedreamShadeLayer({ original, background, layers: [{ bytes: person, box: [0, 0, 200, 120] }], canvas })).toBeNull()
  })
})

describe('buildSeedreamMissingPhotoLayer', () => {
  const solid = (width: number, height: number, rgb: { r: number; g: number; b: number }) => sharp({
    create: { width, height, channels: 3, background: rgb },
  }).png().toBuffer()
  const varied = (width: number, height: number) => {
    const raw = Buffer.alloc(width * height * 3)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 3
        raw[index] = (x * 13 + y * 7) % 256
        raw[index + 1] = (x * 3 + y * 19) % 256
        raw[index + 2] = (x * 17 + y * 5) % 256
      }
    }
    return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer()
  }

  it('puts back a photograph Seedream replaced with the brand background', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const sky = { r: 240, g: 120, b: 70 }
    const train = { r: 180, g: 200, b: 210 }
    const background = await solid(200, 200, navy)
    const trainCutout = await solid(120, 50, train)
    const original = await sharp(await solid(200, 200, navy))
      .composite([
        { input: await solid(120, 90, sky), left: 70, top: 100 },
        { input: trainCutout, left: 70, top: 140 },
      ])
      .png()
      .toBuffer()
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [{ zIndex: 1, bytes: trainCutout, box: [70, 140, 190, 190] }],
      canvas,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.src.startsWith('data:image/png;base64,')).toBe(true)
    expect(recovered!.absorbedZIndexes).toEqual([])
    const [x1, y1, x2, y2] = recovered!.box
    expect(x1).toBeLessThanOrEqual(80)
    expect(y1).toBeLessThanOrEqual(110)
    expect(x2).toBeGreaterThanOrEqual(180)
    expect(y2).toBeGreaterThan(130)
    expect(y2).toBeLessThanOrEqual(145)
  })

  it('does not copy original lettering that Canva will redraw as live text', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const sky = { r: 240, g: 120, b: 70 }
    const train = { r: 180, g: 200, b: 210 }
    const lettering = { r: 250, g: 250, b: 255 }
    const background = await solid(200, 200, navy)
    const trainCutout = await solid(120, 50, train)
    const original = await sharp(await solid(200, 200, navy))
      .composite([
        { input: await solid(80, 50, lettering), left: 8, top: 8 },
        { input: await solid(120, 90, sky), left: 70, top: 100 },
        { input: trainCutout, left: 70, top: 140 },
      ])
      .png()
      .toBuffer()
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [
        { bytes: trainCutout, box: [70, 140, 190, 190] },
        { bytes: await solid(80, 50, { r: 20, g: 30, b: 60 }), box: [8, 8, 88, 58], editable: true },
      ],
      canvas,
    })
    expect(recovered).not.toBeNull()
    const [x1, y1, x2, y2] = recovered!.box
    expect(x1).toBeGreaterThan(50)
    expect(y1).toBeGreaterThan(80)
    expect(x2).toBeGreaterThanOrEqual(180)
    expect(y2).toBeGreaterThan(130)
    expect(y2).toBeLessThanOrEqual(145)
  })

  it('still recovers the photograph when Seedream gives live text a full-slide box', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const sky = { r: 240, g: 120, b: 70 }
    const train = { r: 180, g: 200, b: 210 }
    const lettering = { r: 250, g: 250, b: 255 }
    const background = await solid(200, 200, navy)
    const trainCutout = await solid(120, 50, train)
    const original = await sharp(await solid(200, 200, navy))
      .composite([
        { input: await solid(80, 50, lettering), left: 8, top: 8 },
        { input: await solid(120, 90, sky), left: 70, top: 100 },
        { input: trainCutout, left: 70, top: 140 },
      ])
      .png()
      .toBuffer()
    const textLayer = await sharp({
      create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .composite([{ input: await solid(80, 50, lettering), left: 8, top: 8 }])
      .png()
      .toBuffer()
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [
        { bytes: trainCutout, box: [70, 140, 190, 190] },
        { bytes: textLayer, box: [0, 0, 200, 200], editable: true },
      ],
      canvas,
      letterBoxes: [[8, 8, 88, 58]],
    })
    expect(recovered).not.toBeNull()
    const [x1, y1, x2, y2] = recovered!.box
    expect(x1).toBeGreaterThan(50)
    expect(y1).toBeGreaterThan(80)
    expect(x2).toBeGreaterThanOrEqual(180)
    expect(y2).toBeGreaterThan(130)
    expect(y2).toBeLessThanOrEqual(145)
  })

  it('leaves the original letters out of the photo when the text layer is one opaque block', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const sky = { r: 240, g: 120, b: 70 }
    const train = { r: 180, g: 200, b: 210 }
    const lettering = { r: 250, g: 250, b: 255 }
    const background = await solid(200, 200, navy)
    const trainCutout = await solid(120, 50, train)
    const original = await sharp(await solid(200, 200, navy))
      .composite([
        { input: await solid(80, 50, lettering), left: 8, top: 8 },
        { input: await solid(120, 90, sky), left: 70, top: 100 },
        { input: trainCutout, left: 70, top: 140 },
      ])
      .png()
      .toBuffer()
    // Bigger than a fifth of the slide, so the layer mask is thrown away and only the word box can protect the letters.
    const opaqueBlock = await solid(160, 70, navy)
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [
        { bytes: trainCutout, box: [70, 140, 190, 190] },
        { bytes: opaqueBlock, box: [0, 0, 160, 70], editable: true },
      ],
      canvas,
      letterBoxes: [[8, 8, 88, 58]],
    })
    expect(recovered).not.toBeNull()
    const [x1, y1] = recovered!.box
    const png = Buffer.from(recovered!.src.replace(/^data:image\/png;base64,/, ''), 'base64')
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => {
      const localX = x - x1
      const localY = y - y1
      if (localX < 0 || localY < 0 || localX >= info.width || localY >= info.height) return null
      const index = (localY * info.width + localX) * 4
      return { r: data[index], g: data[index + 1], b: data[index + 2], a: data[index + 3] }
    }
    const ghost = pixel(20, 20)
    expect(ghost === null || ghost.a < 16 || ghost.r < 200).toBe(true)
    const skyPixel = pixel(100, 120)
    expect(skyPixel).not.toBeNull()
    expect(skyPixel!.a).toBeGreaterThan(200)
    expect(skyPixel!.r).toBeGreaterThan(200)
  })

  it('clips a circular photo window instead of leaving a rectangle of sky', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const sky = { r: 240, g: 120, b: 70 }
    const train = { r: 180, g: 200, b: 210 }
    const originalSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
        <rect width="200" height="200" fill="rgb(12,18,48)"/>
        <circle cx="140" cy="155" r="72" fill="rgb(240,120,70)"/>
        <rect x="90" y="140" width="100" height="40" fill="rgb(180,200,210)"/>
      </svg>`,
    )
    const original = await sharp(originalSvg).png().toBuffer()
    const background = await solid(200, 200, navy)
    const trainCutout = await varied(100, 40)
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [{ zIndex: 1, bytes: trainCutout, box: [90, 140, 190, 180] }],
      canvas,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.absorbedZIndexes).toEqual([1])
    const [x1, y1, x2, y2] = recovered!.box
    const png = Buffer.from(recovered!.src.replace(/^data:image\/png;base64,/, ''), 'base64')
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alpha = (x: number, y: number) => data[(y * info.width + x) * 4 + 3]
    // Corners of the recovered box sit outside a circle and must stay empty.
    expect(alpha(2, 2)).toBeLessThan(32)
    expect(alpha(info.width - 3, 2)).toBeLessThan(32)
    const insideX = Math.min(info.width - 1, Math.max(0, 140 - x1))
    const insideY = Math.min(info.height - 1, Math.max(0, 100 - y1))
    expect(alpha(insideX, insideY)).toBeGreaterThan(200)
    expect(x2 - x1).toBeGreaterThan(80)
    expect(y2 - y1).toBeGreaterThan(80)
  })

  it('keeps a circular window when the cut-out opens onto the slide edge', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const train = { r: 180, g: 200, b: 210 }
    const mark = { r: 220, g: 40, b: 60 }
    const originalSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
        <rect width="200" height="200" fill="rgb(12,18,48)"/>
        <circle cx="200" cy="170" r="120" fill="rgb(240,120,70)"/>
        <rect x="90" y="130" width="110" height="50" fill="rgb(180,200,210)"/>
        <polygon points="168,70 200,70 200,108" fill="rgb(220,40,60)"/>
        <rect x="8" y="170" width="40" height="28" fill="rgb(220,40,60)"/>
      </svg>`,
    )
    const original = await sharp(originalSvg).png().toBuffer()
    const background = await solid(200, 200, navy)
    const trainCutout = await varied(110, 50)
    const shapeMark = await solid(32, 38, mark)
    const logoMark = await solid(40, 28, mark)
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [
        { zIndex: 1, bytes: trainCutout, box: [90, 130, 200, 180] },
        { zIndex: 2, bytes: shapeMark, box: [168, 70, 200, 108] },
        { zIndex: 3, bytes: logoMark, box: [8, 170, 48, 198] },
      ],
      canvas,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.absorbedZIndexes).toEqual([1])
    const [x1, y1, x2, y2] = recovered!.box
    const png = Buffer.from(recovered!.src.replace(/^data:image\/png;base64,/, ''), 'base64')
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alpha = (x: number, y: number) => data[(y * info.width + x) * 4 + 3]
    expect(alpha(2, 2)).toBeLessThan(32)
    expect(x2).toBeGreaterThan(190)
    expect(y2).toBeGreaterThan(170)
    expect(x2 - x1).toBeGreaterThan(100)
    expect(y2 - y1).toBeGreaterThan(90)
    const insideX = Math.min(info.width - 1, Math.max(0, 150 - x1))
    const insideY = Math.min(info.height - 1, Math.max(0, 150 - y1))
    expect(alpha(insideX, insideY)).toBeGreaterThan(200)
  })

  it('joins the straight cut back into the original circle and leaves the shape layer alone', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const train = { r: 180, g: 200, b: 210 }
    const mark = { r: 220, g: 40, b: 60 }
    const originalSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
        <rect width="200" height="200" fill="rgb(12,18,48)"/>
        <circle cx="190" cy="150" r="80" fill="rgb(240,120,70)"/>
        <rect x="120" y="115" width="80" height="55" fill="rgb(180,200,210)"/>
        <rect x="155" y="78" width="45" height="36" fill="rgb(220,40,60)"/>
        <rect x="8" y="170" width="40" height="28" fill="rgb(220,40,60)"/>
      </svg>`,
    )
    const original = await sharp(originalSvg).png().toBuffer()
    const background = await solid(200, 200, navy)
    const trainCutout = await varied(80, 55)
    const shapeMark = await solid(45, 36, mark)
    const logoMark = await solid(40, 28, mark)
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [
        { zIndex: 1, bytes: trainCutout, box: [120, 115, 200, 170] },
        { zIndex: 2, bytes: shapeMark, box: [155, 78, 200, 114] },
        { zIndex: 3, bytes: logoMark, box: [8, 170, 48, 198] },
      ],
      canvas,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.absorbedZIndexes).toEqual([1])
    const [x1, y1] = recovered!.box
    const png = Buffer.from(recovered!.src.replace(/^data:image\/png;base64,/, ''), 'base64')
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alpha = (x: number, y: number) => {
      const localX = x - x1
      const localY = y - y1
      if (localX < 0 || localY < 0 || localX >= info.width || localY >= info.height) return 0
      return data[(localY * info.width + localX) * 4 + 3]
    }
    // Behind the straight cut, still inside the original circle.
    expect(alpha(160, 140)).toBeGreaterThan(200)
    // Left side of the same circle.
    expect(alpha(115, 150)).toBeGreaterThan(200)
    // The red shape stays its own layer, so the photo is empty there.
    expect(alpha(170, 90)).toBeLessThan(32)
    // Outside the circle.
    expect(alpha(40, 40)).toBeLessThan(32)
  })

  it('does not fold a logo or a shape sitting on the photograph into the recovered image', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const train = { r: 180, g: 200, b: 210 }
    const mark = { r: 220, g: 40, b: 60 }
    const originalSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
        <rect width="200" height="200" fill="rgb(12,18,48)"/>
        <circle cx="140" cy="155" r="72" fill="rgb(240,120,70)"/>
        <rect x="90" y="140" width="100" height="40" fill="rgb(180,200,210)"/>
        <rect x="175" y="100" width="28" height="28" fill="rgb(220,40,60)"/>
        <rect x="8" y="170" width="40" height="28" fill="rgb(220,40,60)"/>
      </svg>`,
    )
    const original = await sharp(originalSvg).png().toBuffer()
    const background = await solid(200, 200, navy)
    const trainCutout = await varied(100, 40)
    const shapeMark = await solid(28, 28, mark)
    const logoMark = await solid(40, 28, mark)
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [
        { zIndex: 1, bytes: trainCutout, box: [90, 140, 190, 180] },
        { zIndex: 2, bytes: shapeMark, box: [175, 100, 203, 128] },
        { zIndex: 3, bytes: logoMark, box: [8, 170, 48, 198] },
      ],
      canvas,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.absorbedZIndexes).toEqual([1])
  })

  it('does not fold a logo outside the photograph into the recovered image', async () => {
    const canvas = { width: 200, height: 200 }
    const navy = { r: 12, g: 18, b: 48 }
    const sky = { r: 240, g: 120, b: 70 }
    const train = { r: 180, g: 200, b: 210 }
    const logo = { r: 220, g: 40, b: 60 }
    const background = await solid(200, 200, navy)
    const trainCutout = await solid(120, 50, train)
    const logoMark = await solid(40, 28, logo)
    const original = await sharp(await solid(200, 200, navy))
      .composite([
        { input: await solid(120, 90, sky), left: 70, top: 100 },
        { input: trainCutout, left: 70, top: 140 },
        { input: logoMark, left: 8, top: 170 },
      ])
      .png()
      .toBuffer()
    const recovered = await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [
        { zIndex: 1, bytes: trainCutout, box: [70, 140, 190, 190] },
        { zIndex: 3, bytes: logoMark, box: [8, 170, 48, 198] },
      ],
      canvas,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.absorbedZIndexes).toEqual([])
  })

  it('finds nothing when the stacked layers already match the original', async () => {
    const canvas = { width: 200, height: 200 }
    const background = await solid(200, 200, { r: 12, g: 18, b: 48 })
    const trainCutout = await solid(120, 50, { r: 180, g: 200, b: 210 })
    const original = await sharp(background).composite([{ input: trainCutout, left: 70, top: 140 }]).png().toBuffer()
    expect(await buildSeedreamMissingPhotoLayer({
      original,
      background,
      layers: [{ bytes: trainCutout, box: [70, 140, 190, 190] }],
      canvas,
    })).toBeNull()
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
