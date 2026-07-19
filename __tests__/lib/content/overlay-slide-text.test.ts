// @vitest-environment node
/**
 * U2 — the three server-side overlays render real glyphs (no `.notdef` tofu) in serverless. Each
 * assertion is a REAL raster render that counts near-white glyph pixels standing out over a dark
 * base in the text region — the only check that would have caught the original librsvg tofu, where
 * the copy silently rendered as `□` boxes. Plus the pure slide-layout builder.
 */
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { overlaySlideText, buildSlideTextLayer } from '@/lib/content/overlay-slide-text'
import { overlayInfographicText } from '@/lib/content/infographic-image'
import { composeSlideServer } from '@/lib/figma/compose-slide-server'
import type { GraphicStructure } from '@/types/database'

async function darkField(w: number, h: number): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 4, background: { r: 18, g: 22, b: 34, alpha: 1 } } })
    .png()
    .toBuffer()
}

/** Count near-white pixels (glyph fill) within an optional vertical band [y0,y1). */
async function whitePixels(png: Buffer, y0 = 0, y1 = Infinity): Promise<{ white: number; w: number; h: number; format?: string }> {
  const meta = await sharp(png).metadata()
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const hi = Math.min(info.height, y1)
  let white = 0
  for (let y = y0; y < hi; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4
      if (data[i] > 205 && data[i + 1] > 205 && data[i + 2] > 205 && data[i + 3] > 200) white++
    }
  }
  return { white, w: info.width, h: info.height, format: meta.format }
}

describe('U2 — overlaySlideText (native slide) renders legible glyphs', () => {
  it('draws white headline/body glyphs over the bottom scrim, no tofu', async () => {
    const out = await overlaySlideText(await darkField(400, 500), {
      headline: 'Central bank holds rates as inflation cools',
      body: 'The committee held its benchmark rate steady, citing a softer price outlook.',
      credit: 'Berita KS',
      palette: ['#D96C2C'],
      width: 1080,
      height: 1350,
    })
    const r = await whitePixels(out, Math.floor(1350 * 0.55))
    expect(r.format).toBe('png')
    expect(r.w).toBe(1080)
    expect(r.h).toBe(1350)
    expect(r.white).toBeGreaterThan(2500) // real glyph coverage in the text band
  })

  it('returns the plain image (no glyphs) when there is no copy', async () => {
    const out = await overlaySlideText(await darkField(200, 250), { width: 400, height: 500 })
    const r = await whitePixels(out)
    expect(r.white).toBe(0) // nothing drawn; base is dark
    expect(r.w).toBe(400)
  })
})

describe('buildSlideTextLayer (pure)', () => {
  it('stacks headline → body → credit with increasing baselines; credit is upcased + accent-tinted', () => {
    const { items, scrimTop } = buildSlideTextLayer(
      { headline: 'Rates hold steady', body: 'A softer outlook.', credit: 'Berita KS', palette: ['#22AA55'] },
      1080,
      1350,
    )
    expect(items.length).toBeGreaterThanOrEqual(3)
    const baselines = items.map((i) => i.baseline)
    for (let i = 1; i < baselines.length; i++) expect(baselines[i]).toBeGreaterThan(baselines[i - 1])
    const credit = items[items.length - 1]
    expect(credit.text).toBe('BERITA KS')
    expect(credit.color).toBe('#22AA55')
    expect(credit.letterSpacing).toBe(1.5)
    expect(scrimTop).toBeLessThan(1350)
  })

  it('emits no items for empty copy', () => {
    const { items, scrimTop } = buildSlideTextLayer({}, 1080, 1350)
    expect(items).toEqual([])
    expect(scrimTop).toBe(1350)
  })
})

describe('U2 — overlayInfographicText renders legible glyphs', () => {
  const structure: GraphicStructure = {
    visual_hierarchy: { entry_point: 'x', primary_focal_point: 'y', flow_direction: 'top to bottom' },
    slides_or_sections: [
      { section_name: 'Title', headline: 'GCC Fintech Rising', body_text: 'A record year.' },
      { section_name: 'Stat', headline: '$3.5B invested', body_text: 'Across 120 deals.' },
      { section_name: 'Takeaway', headline: 'Regulation is the unlock' },
    ],
    design_specs: { color_palette: ['#0E2A47', '#D96C2C'], typography: 'Editorial', icon_style: 'flat line' },
  } as GraphicStructure

  it('typesets white title/section glyphs over the field, no tofu', async () => {
    const out = await overlayInfographicText(await darkField(360, 640), {
      graphicStructure: structure,
      width: 1080,
      height: 1920,
      palette: ['#D96C2C'],
      credit: 'Berita KS',
    })
    const r = await whitePixels(out)
    expect(r.format).toBe('png')
    expect(r.w).toBe(1080)
    expect(r.white).toBeGreaterThan(2000)
  })
})

describe('U2 — composeSlideServer (Figma twin) renders legible glyphs', () => {
  it('renders a text layer with the embedded face regardless of requested family', async () => {
    const out = await composeSlideServer({
      width: 800,
      height: 600,
      background: { type: 'solid', color: '#101418' },
      layers: [
        {
          id: 't1',
          type: 'text',
          x: 40,
          y: 220,
          width: 720,
          height: 160,
          visible: true,
          textContent: 'BREAKING: markets rally on rate pause',
          fontFamily: 'SomeUninstalledFontThatWouldTofu',
          fontWeight: 700,
          fontSize: 56,
          textColor: '#FFFFFF',
          textAlign: 'left',
        } as never,
      ],
      values: {},
    })
    const r = await whitePixels(out, 180, 420)
    expect(r.format).toBe('png')
    expect(r.w).toBe(800)
    expect(r.white).toBeGreaterThan(1500)
  })
})
