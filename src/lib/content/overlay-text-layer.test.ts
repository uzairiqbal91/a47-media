// @vitest-environment node
/**
 * U3 font-fallback tests for the overlay text layer (R4 / AE3b): non-Latin scripts and symbol
 * glyphs must resolve through the embedded Noto chain instead of tofu-ing, while Latin —
 * including Bahasa Malaysia — renders EXACTLY as before (Montserrat first in the stack).
 *
 * NOT-TOFU PROOF: satori draws the SAME .notdef outline for every unsupported codepoint, so two
 * different strings render byte-identically when they tofu. Rendering two different strings per
 * script and asserting the buffers DIFFER proves real per-glyph typesetting — no pixel heuristics.
 *
 * CONTROL CONSTRAINT: never render non-Latin text with a Montserrat-only font list. next/og's
 * satori responds to uncovered glyphs by DOWNLOADING a full Noto face from Google Fonts
 * mid-render (its `loadDynamicAsset`), and the full Arabic face carries a GSUB lookup
 * (type 5 format 3) that crashes the bundled opentype.js shaper. The production stack covers the
 * served scripts locally so that path never fires; a Montserrat-only control triggers it.
 *
 * Runs in the node environment: jsdom breaks sharp's native input handling.
 */
import React from 'react'
import { describe, it, expect } from 'vitest'
import { ImageResponse } from 'next/og'
import sharp from 'sharp'
import {
  hasOverlayFont,
  loadOverlayFonts,
  overlayWeight,
  registerOverlayFonts,
  renderAbsoluteTextLayer,
  OVERLAY_FONT_FAMILY,
  OVERLAY_FONT_STACK,
} from './overlay-text-layer'

const W = 1400
const H = 160
const SIZE = 72

/** Count of visible (alpha > 128) pixels in a rendered text-layer PNG. */
async function inkCoverage(buf: Buffer): Promise<number> {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let ink = 0
  for (let i = 3; i < data.length; i += info.channels) {
    if (data[i] > 128) ink++
  }
  return ink
}

async function inkBounds(buf: Buffer): Promise<{ left: number; right: number }> {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let left = info.width
  let right = -1
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * info.channels + 3] <= 128) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
    }
  }
  return { left, right }
}

/** One-line render through the production layer (full embedded fallback stack). */
async function renderProduction(text: string, fontWeight = 700): Promise<Buffer> {
  const out = await renderAbsoluteTextLayer(W, H, [
    { text, x: 10, baseline: 110, fontSize: SIZE, fontWeight, color: '#FFFFFF' },
  ])
  expect(out, 'text layer should render').not.toBeNull()
  return out!
}

/** The SAME one-line render restricted to the Montserrat faces — safe for LATIN text only
 *  (non-Latin would trigger satori's dynamic Google-Fonts download; see the header note). */
async function renderMontserratOnly(text: string, fontWeight = 700): Promise<Buffer> {
  const fonts = loadOverlayFonts().filter((f) => f.name === OVERLAY_FONT_FAMILY)
  const top = Math.round(110 - 0.86 * SIZE)
  const root = React.createElement(
    'div',
    { style: { width: W, height: H, display: 'flex', position: 'relative' } },
    React.createElement(
      'div',
      {
        style: {
          position: 'absolute',
          display: 'flex',
          top,
          left: 10,
          fontFamily: OVERLAY_FONT_FAMILY,
          fontSize: SIZE,
          fontWeight: overlayWeight(fontWeight),
          color: '#FFFFFF',
          lineHeight: 1,
          whiteSpace: 'pre',
        } as React.CSSProperties,
      },
      text,
    ),
  )
  const resp = new ImageResponse(root, { width: W, height: H, fonts })
  return Buffer.from(await resp.arrayBuffer())
}

describe('U3 font fallback (R4)', () => {
  it('keeps semantic colour runs inline without adding a word gap', async () => {
    const text = 'Market Demand Dynamics Shape'
    const plain = await renderAbsoluteTextLayer(W, H, [
      { text, x: 10, baseline: 110, fontSize: SIZE, fontWeight: 700, color: '#FFFFFF' },
    ])
    const colored = await renderAbsoluteTextLayer(W, H, [
      {
        text,
        runs: [
          { text: 'Market Demand', color: '#E5BE4B' },
          { text: ' Dynamics Shape', color: '#FFFFFF' },
        ],
        x: 10,
        baseline: 110,
        fontSize: SIZE,
        fontWeight: 700,
        color: '#FFFFFF',
      },
    ])

    expect(plain).not.toBeNull()
    expect(colored).not.toBeNull()
    const [plainBounds, coloredBounds] = await Promise.all([inkBounds(plain!), inkBounds(colored!)])
    expect(coloredBounds.left).toBe(plainBounds.left)
    expect(Math.abs(coloredBounds.right - plainBounds.right)).toBeLessThanOrEqual(1)
  })

  it('registers the full fallback chain at both weights', () => {
    const fonts = loadOverlayFonts()
    const byName = new Map<string, number[]>()
    for (const f of fonts) byName.set(f.name, [...(byName.get(f.name) ?? []), f.weight])
    expect(byName.get('Montserrat')).toEqual([700, 400])
    for (const name of ['Noto Sans SC', 'Noto Sans Arabic', 'Noto Sans Bengali', 'Noto Sans Devanagari', 'Noto Sans Tamil']) {
      expect(byName.get(name), `${name} at 400+700`).toEqual([700, 400])
    }
    // Regular-only face double-registered so bold symbols never hit the dynamic-download path.
    expect(byName.get('Noto Sans Symbols 2')).toEqual([700, 400])
  })

  it('exposes a CSS stack with Montserrat first', () => {
    expect(OVERLAY_FONT_STACK.startsWith('Montserrat, ')).toBe(true)
  })

  it('registerOverlayFonts copy-on-writes so in-flight renders keep their font list', () => {
    const snapshot = loadOverlayFonts()
    const lengthBefore = snapshot.length
    const name = `CacheIsolationFace-${lengthBefore}`
    registerOverlayFonts([{ name, data: snapshot[0]!.data, weight: 400 }])
    expect(snapshot.length).toBe(lengthBefore)
    expect(hasOverlayFont(name)).toBe(true)
    expect(loadOverlayFonts()).not.toBe(snapshot)
    expect(loadOverlayFonts().length).toBe(lengthBefore + 1)
  })

  it.each([
    ['Chinese', '预算案重点', '经济改革'],
    ['Arabic', 'الماليزية', 'الإمارات'],
    ['Arabic (lam-alef + marks)', 'لا إِلٰه', 'بسم الله'],
    ['Tamil', 'தமிழ் செய்தி', 'நாடு இன்று'],
    ['Bengali (conjunct)', 'বাংলা ক্ষণেক সংবাদ', 'ঢাকা শহর আজ'],
    ['Devanagari (conjunct)', 'हिंदी क्षत्रिय समाचार', 'मुंबई शहर आज'],
    ['symbols', '✓ ★ → ●', '✗ ☆ ← ○'],
  ])('renders %s glyphs as real glyphs, not tofu', async (_label, text, other) => {
    const a = await renderProduction(text)
    const b = await renderProduction(other)
    // Two different strings in the same script MUST render differently — under tofu they
    // would be the same repeated .notdef box (byte-identical buffers).
    expect(a.equals(b)).toBe(false)
    // And a real render never equals the shape of an entirely unsupported run (Ext-B probe).
    const tofu = await renderProduction(
      Array.from({ length: [...text].length }, (_, i) => String.fromCodePoint(0x20001 + i)).join(''),
    )
    expect(a.equals(tofu)).toBe(false)
    // Sanity: real glyphs drew a non-trivial amount of ink.
    expect(await inkCoverage(a)).toBeGreaterThan(500)
  })

  it('renders bold non-Latin through the fallback chain too (no weight-strict tofu)', async () => {
    const bold = await renderProduction('预算案 ✓', 700)
    const ink = await inkCoverage(bold)
    expect(ink).toBeGreaterThan(2000)
  })

  it.each([['Bahasa Malaysia', 'Pembangunan Ekonomi Digital 2026'], ['English', 'The Quick Brown Fox 123']])(
    'leaves %s (Latin) rendering byte-identical to the pre-U3 stack',
    async (_label, text) => {
      const withFallback = await renderProduction(text)
      const montserratOnly = await renderMontserratOnly(text)
      expect(withFallback.equals(montserratOnly)).toBe(true)
    },
  )

  it('embedded Noto data modules are real font payloads (bundling proxy)', async () => {
    const mod = await import('./fonts/noto-fallback-data')
    for (const [key, value] of Object.entries(mod)) {
      expect(typeof value).toBe('string')
      // gzip magic bytes at the start of every payload (H4sI…), and a non-toy size.
      expect((value as string).startsWith('H4sI'), key).toBe(true)
      expect((value as string).length, key).toBeGreaterThan(20_000)
    }
  })
})
