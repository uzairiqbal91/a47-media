/**
 * Serverless-safe text rendering for the server-side content overlays.
 *
 * The overlays used to typeset copy as SVG `<text>` with named system fonts (Georgia/Arial/Helvetica/
 * DejaVu) and let sharp/librsvg rasterize them. In Vercel's serverless runtime those fonts are not
 * installed and librsvg resolves fonts ONLY via system fontconfig — and it ignores an embedded SVG
 * `@font-face` — so every glyph rendered as a `.notdef` box (the `□□□` tofu the operator saw).
 *
 * This module renders the TEXT ONLY as a transparent PNG via `next/og` (satori + resvg), which takes
 * font BYTES directly and is therefore independent of any system font — identical output locally and
 * on Vercel. The scrim/card/accent rects stay in the callers' font-free SVG (librsvg draws those
 * fine); only the glyphs move here. The face is the bundled Montserrat (embedded in `fonts/`).
 *
 * Proven serverless precedent: `src/lib/og/hero-og-image.tsx` (satori font-buffer render via next/og).
 */
import React from 'react'
import { ImageResponse } from 'next/og'
import { gunzipSync } from 'node:zlib'
import { hasRtl, layoutRtlLine, textDirection, type TextDirection } from './rtl-text'
import { MONTSERRAT_700_GZIP_B64, MONTSERRAT_400_GZIP_B64 } from './fonts/montserrat-data'
import {
  NOTO_SC_700_GZIP_B64,
  NOTO_SC_400_GZIP_B64,
  NOTO_ARABIC_700_GZIP_B64,
  NOTO_ARABIC_400_GZIP_B64,
  NOTO_BENGALI_700_GZIP_B64,
  NOTO_BENGALI_400_GZIP_B64,
  NOTO_DEVANAGARI_700_GZIP_B64,
  NOTO_DEVANAGARI_400_GZIP_B64,
  NOTO_TAMIL_700_GZIP_B64,
  NOTO_TAMIL_400_GZIP_B64,
  NOTO_SYMBOLS2_400_GZIP_B64,
} from './fonts/noto-fallback-data'

/** The primary embedded overlay family (Latin). Fallback faces resolve per-glyph from the stack. */
export const OVERLAY_FONT_FAMILY = 'Montserrat'

/**
 * U3: the full CSS family list satori resolves per-glyph, in fallback order. Montserrat (Latin,
 * incl. Bahasa Malaysia) always wins where it has the glyph; the embedded Noto subsets cover the
 * scripts the product serves (`content-languages.ts`: zh/ta/ar/ur/hi/bn) plus symbol glyphs
 * (✓★→…) — before this, every one of those codepoints rendered as a tofu box. Each family is
 * registered at 400+700 so bold fallback never tofu either (Symbols2 is Regular-only; a
 * regular-weight ✓ still beats a box).
 */
export const OVERLAY_FONT_STACK = [
  OVERLAY_FONT_FAMILY,
  'Noto Sans SC',
  'Noto Sans Arabic',
  'Noto Sans Bengali',
  'Noto Sans Devanagari',
  'Noto Sans Tamil',
  'Noto Sans Symbols 2',
].join(', ')

/**
 * satori positions a text box by its TOP edge; the callers' layout math computes an SVG BASELINE.
 * Measured Montserrat baseline offset ≈ 0.86·fontSize below the box top (stable 40–160px), so
 * `top = baseline − 0.86·fontSize` lands glyphs where the old `<text y=baseline>` did.
 */
const BASELINE_RATIO = 0.86

type OverlayFont = { name: string; data: ArrayBuffer; weight: 400 | 700; style: 'normal' }

let fontsCache: OverlayFont[] | null = null

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** Decode + cache the embedded faces once per process (the ~5MB gunzip runs lazily on first
 *  render, never at import time — the agent chat path imports this module but may never typeset).
 *
 *  CONCURRENCY WARNING: this satori build is NOT reentrant across concurrent ImageResponse
 *  renders with DIFFERENT font lists (the opentype feature cache cross-indexes between fonts
 *  and throws spurious "substFormat not supported"). Safe here because EVERY render in the
 *  process shares this one cached list — never build a second, ad-hoc font list for a render. */
export function loadOverlayFonts(): OverlayFont[] {
  if (!fontsCache) {
    const face = (name: string, b64: string, weight: 400 | 700): OverlayFont => ({
      name,
      data: toArrayBuffer(gunzipSync(Buffer.from(b64, 'base64'))),
      weight,
      style: 'normal',
    })
    fontsCache = [
      face(OVERLAY_FONT_FAMILY, MONTSERRAT_700_GZIP_B64, 700),
      face(OVERLAY_FONT_FAMILY, MONTSERRAT_400_GZIP_B64, 400),
      // The U3 fallback chain — order matches OVERLAY_FONT_STACK.
      face('Noto Sans SC', NOTO_SC_700_GZIP_B64, 700),
      face('Noto Sans SC', NOTO_SC_400_GZIP_B64, 400),
      face('Noto Sans Arabic', NOTO_ARABIC_700_GZIP_B64, 700),
      face('Noto Sans Arabic', NOTO_ARABIC_400_GZIP_B64, 400),
      face('Noto Sans Bengali', NOTO_BENGALI_700_GZIP_B64, 700),
      face('Noto Sans Bengali', NOTO_BENGALI_400_GZIP_B64, 400),
      face('Noto Sans Devanagari', NOTO_DEVANAGARI_700_GZIP_B64, 700),
      face('Noto Sans Devanagari', NOTO_DEVANAGARI_400_GZIP_B64, 400),
      face('Noto Sans Tamil', NOTO_TAMIL_700_GZIP_B64, 700),
      face('Noto Sans Tamil', NOTO_TAMIL_400_GZIP_B64, 400),
      // Symbols2 ships Regular-only; register the SAME bytes at 700 too so a bold ✓/★/→
      // resolves locally — otherwise satori "helpfully" downloads a dynamic fallback font
      // from Google Fonts mid-render (network dependency inside the render path).
      face('Noto Sans Symbols 2', NOTO_SYMBOLS2_400_GZIP_B64, 700),
      face('Noto Sans Symbols 2', NOTO_SYMBOLS2_400_GZIP_B64, 400),
    ]
  }
  return fontsCache
}

/** Snap an arbitrary requested weight to one of the two embedded faces. */
export function overlayWeight(weight: number | undefined): 400 | 700 {
  return (weight ?? 400) >= 600 ? 700 : 400
}

/**
 * Append additional faces (embedded display fonts, workspace-uploaded TTF/OTF) into the ONE cached
 * list — the reentrancy warning above is the spec: satori's glyph cache corrupts across concurrent
 * renders with DIFFERENT font lists, so extra faces must join the shared cache, never ride an
 * ad-hoc per-render list. Deduped by name+weight; safe to call repeatedly.
 */
export function registerOverlayFonts(
  faces: Array<{ name: string; data: ArrayBuffer; weight: 400 | 700; style?: 'normal' }>,
): void {
  const cache = loadOverlayFonts()
  const next = cache.slice()
  let mutated = false
  for (const face of faces) {
    if (next.some((existing) => existing.name === face.name && existing.weight === face.weight)) continue
    next.push({ name: face.name, data: face.data, weight: face.weight, style: face.style ?? 'normal' })
    mutated = true
  }
  // Copy-on-write so an in-flight ImageResponse keeps the list it was constructed with.
  if (mutated) fontsCache = next
}

/** True when a face is already registered — lets callers report an honest fallback instead of
 *  silently typesetting the default family. */
export function hasOverlayFont(name: string): boolean {
  return loadOverlayFonts().some((face) => face.name === name)
}

/** One pre-wrapped line, positioned by its SVG-style baseline (mirrors the old `<text x y>`). */
export interface AbsoluteTextItem {
  text: string
  /** Optional semantic colour runs. They remain in one flex line so the font engine, rather than
   *  caller-supplied width estimates, owns glyph advances and the spaces between adjacent runs. */
  runs?: Array<{ text: string; color: string }>
  /** Left edge (align 'left') or the center/right anchor x (align 'center'/'right', needs boxWidth). */
  x: number
  /** SVG baseline y (same value the old `<text y=…>` used). */
  baseline: number
  fontSize: number
  fontWeight?: number
  color: string
  letterSpacing?: number
  align?: 'left' | 'center' | 'right'
  /** Anchor box width — required for 'center'/'right' so the anchor resolves. */
  boxWidth?: number
  /** Preferred face, PREPENDED to the fallback stack. Must be registered via registerOverlayFonts —
   *  unregistered names silently resolve down the stack, so callers gate on hasOverlayFont. */
  fontFamily?: string
  /**
   * ENG-2337 — a right-to-left paragraph's line: the whole paragraph, and where this line starts in it. Absent, a line
   * with right-to-left letters is ordered on its own, in the direction most of its words read.
   */
  rtl?: { paragraph: string; start: number }
}

const ARABIC_FAMILY = 'Noto Sans Arabic'

/** How far satori sets a face's baseline under the top of a line of height 1 (its own rule, from the face's `hhea`). */
function satoriBaseline(family: string, weight: 400 | 700, fontSize: number): number {
  const faces = loadOverlayFonts()
  const face = faces.find((font) => font.name === family && font.weight === weight)
    ?? faces.find((font) => font.name === family)
    ?? faces[0]
  const view = new DataView(face.data)
  const tableAt = (tag: string) => {
    for (let record = 12; record < 12 + view.getUint16(4) * 16; record += 16) {
      if (view.getUint32(record) === [...tag].reduce((value, char) => value * 256 + char.charCodeAt(0), 0)) return view.getUint32(record + 8)
    }
    return null
  }
  const [head, hhea] = [tableAt('head'), tableAt('hhea')]
  if (head === null || hhea === null) return Math.round(fontSize * BASELINE_RATIO)
  const unitsPerEm = view.getUint16(head + 18)
  const ascent = view.getInt16(hhea + 4) / unitsPerEm
  const descent = view.getInt16(hhea + 6) / unitsPerEm
  return Math.round(fontSize * (ascent + (1 - (ascent - descent)) / 2))
}

/**
 * ENG-2337 — a line with right-to-left text, as satori children in drawing order (`layoutRtlLine`). Arabic stretches are
 * set in Noto Sans Arabic by name (the face the joined forms and marks are measured on), on the line's own baseline, and
 * never letter-spaced (that would break the joins). A mark is laid over its stretch; satori draws no text of zero width,
 * so it rides on a no-break space.
 */
function rtlChildren(
  runs: ReadonlyArray<{ text: string; color: string }>,
  options: { direction: TextDirection; paragraph?: string; start?: number; fontSize: number; fontWeight?: number; fontFamily?: string },
): React.ReactElement[] {
  const weight = overlayWeight(options.fontWeight)
  const { fontSize } = options
  const family = options.fontFamily && hasOverlayFont(options.fontFamily) ? options.fontFamily : OVERLAY_FONT_FAMILY
  const drop = satoriBaseline(family, weight, fontSize) - satoriBaseline(ARABIC_FAMILY, weight, fontSize)
  const stack = `${ARABIC_FAMILY}, ${options.fontFamily ? `${options.fontFamily}, ` : ''}${OVERLAY_FONT_STACK}`
  return layoutRtlLine({ ...options, runs, weight }).map((segment, key) => segment.arabic
    ? React.createElement(
        'div',
        { key, style: { position: 'relative', display: 'flex', flexShrink: 0, top: drop, fontFamily: stack, letterSpacing: 0, color: segment.color } },
        segment.text,
        ...segment.marks.map((mark, index) => React.createElement(
          'div',
          { key: `mark-${index}`, style: { position: 'absolute', display: 'flex', left: (mark.x - ARABIC_NBSP) * fontSize, top: -mark.y * fontSize, color: segment.color } },
          `\u00a0${mark.char}`,
        )),
      )
    : React.createElement('span', { key, style: { color: segment.color, flexShrink: 0 } }, segment.text))
}

/** Noto Sans Arabic's no-break space (em). */
const ARABIC_NBSP = 0.26

function absoluteChild(it: AbsoluteTextItem, key: number): React.ReactElement {
  const top = Math.round(it.baseline - BASELINE_RATIO * it.fontSize)
  const style: React.CSSProperties = {
    position: 'absolute',
    display: 'flex',
    top,
    fontFamily: it.fontFamily ? `${it.fontFamily}, ${OVERLAY_FONT_STACK}` : OVERLAY_FONT_STACK,
    fontSize: it.fontSize,
    fontWeight: overlayWeight(it.fontWeight),
    color: it.color,
    lineHeight: 1,
    whiteSpace: 'pre',
  }
  if (it.letterSpacing) style.letterSpacing = it.letterSpacing
  const align = it.align ?? 'left'
  if (align === 'left' || it.boxWidth == null) {
    style.left = Math.round(it.x)
  } else if (align === 'center') {
    style.left = Math.round(it.x - it.boxWidth / 2)
    style.width = Math.round(it.boxWidth)
    style.justifyContent = 'center'
  } else {
    style.left = Math.round(it.x - it.boxWidth)
    style.width = Math.round(it.boxWidth)
    style.justifyContent = 'flex-end'
  }
  const content = it.rtl || hasRtl(it.text)
    ? rtlChildren(it.runs?.length ? it.runs : [{ text: it.text, color: it.color }], {
        direction: it.rtl ? 'rtl' : textDirection(it.text), ...it.rtl,
        fontSize: it.fontSize, fontWeight: it.fontWeight, fontFamily: it.fontFamily,
      })
    : it.runs?.length
    ? it.runs.map((run, index) => React.createElement('span', { key: index, style: { color: run.color } }, run.text))
    : it.text
  return React.createElement('div', { key, style }, content)
}

/** Serializes ALL satori renders in-process (the reentrancy warning above): Fluid compute runs
 *  concurrent requests in one instance, and registerOverlayFonts means the shared list can GROW
 *  between renders — a ~100ms queue beats a corrupted glyph cache. */
let renderChain: Promise<unknown> = Promise.resolve()

async function toPng(root: React.ReactElement, width: number, height: number): Promise<Buffer> {
  const run = async () => {
    const fonts = loadOverlayFonts().slice()
    const resp = new ImageResponse(root, { width, height, fonts })
    return Buffer.from(await resp.arrayBuffer())
  }
  const next = renderChain.then(run, run)
  renderChain = next.catch(() => undefined)
  return next
}

/**
 * Render `items` as a transparent `width`×`height` PNG the caller composites over its base image.
 * Returns null when there is nothing to draw (caller skips the composite). Each item is one already-
 * wrapped line, so satori never re-wraps (`whiteSpace: 'pre'`).
 */
export async function renderAbsoluteTextLayer(
  width: number,
  height: number,
  items: AbsoluteTextItem[],
): Promise<Buffer | null> {
  if (!items.length) return null
  const root = React.createElement(
    'div',
    { style: { width, height, display: 'flex', position: 'relative' } },
    ...items.map(absoluteChild),
  )
  return toPng(root, width, height)
}

export interface TextBoxOptions {
  lines: string[]
  fontSize: number
  fontWeight?: number
  color: string
  textAlign?: 'left' | 'center' | 'right'
  /** Line-height multiplier (as in CSS). */
  lineHeight?: number
  letterSpacingEm?: number
  opacity?: number
  background?: { color: string; borderRadius?: number }
  /** Registered face to render first. Falls back through the normal multilingual stack. */
  fontFamily?: string
}

/**
 * Render a self-contained `width`×`height` text box (top-anchored line stack, optional filled
 * background) as a transparent PNG — the per-layer model the Figma slide compositor uses. The caller
 * composites the returned buffer at the layer's (x, y). Returns null for empty copy.
 */
export async function renderTextBox(
  width: number,
  height: number,
  opts: TextBoxOptions,
): Promise<Buffer | null> {
  const lines = opts.lines.filter((l) => l.length > 0)
  if (!lines.length) return null
  const align = opts.textAlign ?? 'left'
  const alignItems = align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'
  const lineHeight = opts.lineHeight ?? 1.3
  const rootStyle: React.CSSProperties = {
    width,
    height,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'flex-start',
    alignItems,
    overflow: 'hidden',
  }
  if (opts.opacity != null && opts.opacity < 1) rootStyle.opacity = opts.opacity
  if (opts.background) {
    rootStyle.backgroundColor = opts.background.color
    if (opts.background.borderRadius) rootStyle.borderRadius = opts.background.borderRadius
  }
  const children = lines.map((line, i) =>
    React.createElement(
      'div',
      {
        key: i,
        style: {
          display: 'flex',
          fontFamily: opts.fontFamily ? `${opts.fontFamily}, ${OVERLAY_FONT_STACK}` : OVERLAY_FONT_STACK,
          fontSize: opts.fontSize,
          fontWeight: overlayWeight(opts.fontWeight),
          color: opts.color,
          lineHeight,
          letterSpacing: `${opts.letterSpacingEm ?? 0}em`,
          whiteSpace: 'pre',
        } as React.CSSProperties,
      },
      hasRtl(line)
        ? rtlChildren([{ text: line, color: opts.color }], {
            direction: textDirection(line), fontSize: opts.fontSize, fontWeight: opts.fontWeight, fontFamily: opts.fontFamily,
          })
        : line,
    ),
  )
  const root = React.createElement('div', { style: rootStyle }, ...children)
  return toPng(root, width, height)
}
