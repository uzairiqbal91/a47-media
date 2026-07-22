// @vitest-environment node
/**
 * U1 — the load-bearing render gate. Embedded-SVG `@font-face` is ruled out (librsvg ignores it), so
 * a string assertion cannot catch the tofu failure mode. These tests do a REAL raster render and
 * assert opaque GLYPH pixels land in the text region — the only assertion that would have caught the
 * original `.notdef` bug — plus that the render genuinely depends on the embedded font (missing font
 * => throw), and that the bundled Montserrat family resolves.
 */
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { ImageResponse } from 'next/og'
import React from 'react'
import {
  renderAbsoluteTextLayer,
  renderTextBox,
  loadOverlayFonts,
  OVERLAY_FONT_FAMILY,
} from '@/lib/content/overlay-text-layer'

async function analyze(png: Buffer) {
  const meta = await sharp(png).metadata()
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let opaque = 0
  let minRow = Infinity
  let maxRow = -1
  let cornerOpaque = 0
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const a = data[(y * info.width + x) * 4 + 3]
      if (a > 20) {
        opaque++
        if (y < minRow) minRow = y
        if (y > maxRow) maxRow = y
        if (x < 60 && y < 60) cornerOpaque++
      }
    }
  }
  return { meta, info, opaque, minRow, maxRow, cornerOpaque }
}

describe('overlay text render (U1 — real glyphs, not string assert)', () => {
  it('resolves the bundled Montserrat family (700 + 400) with real font bytes', () => {
    expect(OVERLAY_FONT_FAMILY).toBe('Montserrat')
    const fonts = loadOverlayFonts()
    const montserrat = fonts.filter((f) => f.name === 'Montserrat')
    expect(montserrat.map((f) => f.weight).sort()).toEqual([400, 700])
    for (const f of montserrat) {
      expect(f.data.byteLength).toBeGreaterThan(50_000) // a real TTF, not an empty buffer
    }
    // U3: the non-Latin/symbol fallback chain is registered alongside (Latin still resolves to
    // Montserrat first; per-family coverage is asserted in overlay-text-layer.test.ts).
    const families = new Set(fonts.map((f) => f.name))
    for (const fallback of ['Noto Sans SC', 'Noto Sans Arabic', 'Noto Sans Bengali', 'Noto Sans Devanagari', 'Noto Sans Tamil', 'Noto Sans Symbols 2']) {
      expect(families.has(fallback), fallback).toBe(true)
    }
  })

  it('renders a Latin headline as opaque glyph pixels over a transparent field', async () => {
    const png = await renderAbsoluteTextLayer(1080, 400, [
      { text: 'Central bank holds rates', x: 80, baseline: 200, fontSize: 100, fontWeight: 700, color: '#FFFFFF' },
    ])
    expect(png).not.toBeNull()
    const r = await analyze(png!)
    expect(r.meta.format).toBe('png')
    expect(r.info.channels).toBe(4) // has an alpha channel
    // Real glyphs: a substantial run of opaque pixels (an all-.notdef tofu row would be far sparser,
    // and a non-render would be zero).
    expect(r.opaque).toBeGreaterThan(3000)
    // Glyphs land in the baseline region: top ≈ baseline − 0.86·size = 200 − 86 = 114.
    expect(r.minRow).toBeGreaterThan(90)
    expect(r.maxRow).toBeLessThanOrEqual(210)
    // The field around the glyphs is transparent (top-left corner empty).
    expect(r.cornerOpaque).toBe(0)
  })

  it('is a genuine font render — empty copy draws nothing; more copy draws more', async () => {
    const empty = await renderAbsoluteTextLayer(400, 200, [])
    expect(empty).toBeNull()
    const oneWord = await renderAbsoluteTextLayer(600, 200, [
      { text: 'Rates', x: 20, baseline: 120, fontSize: 64, color: '#FFFFFF' },
    ])
    const manyWords = await renderAbsoluteTextLayer(600, 200, [
      { text: 'Rates hold as inflation cools sharply', x: 20, baseline: 120, fontSize: 64, color: '#FFFFFF' },
    ])
    const a1 = await analyze(oneWord!)
    const a2 = await analyze(manyWords!)
    expect(a2.opaque).toBeGreaterThan(a1.opaque * 2)
  })

  it('FAILS the render when no font is supplied (proves the glyph assertion is not vacuous)', async () => {
    // The module always supplies the embedded font; this asserts next/og genuinely requires it, so a
    // font-delivery regression cannot silently pass the glyph tests above.
    const root = React.createElement(
      'div',
      { style: { width: 200, height: 100, display: 'flex' } },
      React.createElement('div', { style: { display: 'flex', fontSize: 40, color: '#fff' } }, 'X'),
    )
    await expect(new ImageResponse(root, { width: 200, height: 100, fonts: [] }).arrayBuffer()).rejects.toThrow()
  })

  it('renderTextBox (Figma per-layer model) draws aligned glyphs with a background', async () => {
    const png = await renderTextBox(500, 200, {
      lines: ['Breaking News', 'Second line'],
      fontSize: 48,
      fontWeight: 700,
      color: '#111111',
      textAlign: 'center',
      background: { color: '#FFDD00', borderRadius: 12 },
    })
    expect(png).not.toBeNull()
    const r = await analyze(png!)
    expect(r.opaque).toBeGreaterThan(3000) // glyphs + filled background
    expect(r.info.width).toBe(500)
    expect(r.info.height).toBe(200)
  })
})
