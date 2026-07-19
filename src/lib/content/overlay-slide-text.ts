/**
 * Draw a slide's copy onto a natively-generated background image — the "clean brand-derived text
 * layer" that replaces the A47 Figma template compositor for the agent's graphics.
 *
 * This is deliberately NOT the template/layer system (`compose-slide-server.ts`): there is no
 * template DB, no positioned layers. It full-bleeds the AI image (cover-crop), lays a bottom
 * legibility scrim, and stacks headline → body → credit anchored to the bottom, coloured from the
 * client's brand palette. AI models garble baked-in text, so the visual is generated text-free and
 * the words are drawn here where they stay crisp.
 *
 * The scrim is a font-free SVG rasterized by sharp; the TEXT is rendered by `next/og`/satori with a
 * bundled font buffer (`overlay-text-layer.ts`) so it can never fall back to an uninstalled system
 * font and tofu in serverless (the original bug — librsvg had no `Georgia`/`Arial` on Vercel).
 */

import sharp from 'sharp'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'

/** Standard 4:5 Instagram portrait — a good default for a news carousel slide. */
export const NATIVE_SLIDE_WIDTH = 1080
export const NATIVE_SLIDE_HEIGHT = 1350

const PAD = 80
const HEAD_SIZE = 64
const BODY_SIZE = 34
const CREDIT_SIZE = 26
const GAP = 24
const DEFAULT_ACCENT = '#B8451E' // editorial rust — the house accent when the client has no palette

export interface OverlaySlideTextOptions {
  headline?: string
  body?: string
  credit?: string
  /** Client brand palette (hex strings); the first usable colour tints the credit. */
  palette?: string[]
  width?: number
  height?: number
}

/** Escape XML special characters for SVG text. (Shared with the infographic overlay.) */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Rough word-wrap for SVG text (no text-measuring in sharp). `charFactor` ≈ avg glyph width / size. */
export function wrapText(text: string, maxWidth: number, fontSize: number, charFactor: number): string[] {
  const clean = text.trim().replace(/\s+/g, ' ')
  if (!clean) return []
  const charsPerLine = Math.max(1, Math.floor(maxWidth / (fontSize * charFactor)))
  const words = clean.split(' ')
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const test = current ? `${current} ${word}` : word
    if (test.length > charsPerLine && current) {
      lines.push(current)
      current = word
    } else {
      current = test
    }
  }
  if (current) lines.push(current)
  return lines
}

/** Append one block's lines as baseline-positioned text items starting at `top`; return its bottom. */
function pushBlock(
  items: AbsoluteTextItem[],
  lines: string[],
  top: number,
  fontSize: number,
  lineHeight: number,
  style: { fontWeight: number; color: string; letterSpacing?: number },
): number {
  let baseline = top + fontSize
  for (const line of lines) {
    items.push({
      text: line,
      x: PAD,
      baseline: Math.round(baseline),
      fontSize,
      fontWeight: style.fontWeight,
      color: style.color,
      letterSpacing: style.letterSpacing,
    })
    baseline += fontSize * lineHeight
  }
  return top + fontSize * lineHeight * lines.length
}

/** Pick a palette colour with enough saturation/contrast to read on the dark scrim, else the accent. */
export function pickAccent(palette: string[] | undefined): string {
  for (const c of palette ?? []) {
    if (/^#[0-9a-fA-F]{6}$/.test(c)) {
      const r = parseInt(c.slice(1, 3), 16)
      const g = parseInt(c.slice(3, 5), 16)
      const b = parseInt(c.slice(5, 7), 16)
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
      if (lum > 40 && lum < 235) return c // skip near-black / near-white
    }
  }
  return DEFAULT_ACCENT
}

export interface SlideTextLayer {
  items: AbsoluteTextItem[]
  /** Top of the legibility scrim, in canvas px; `height` when there is no copy. */
  scrimTop: number
}

/**
 * Pure layout: turn a slide's copy into bottom-anchored, baseline-positioned text items plus the
 * scrim top. Exported for unit tests (mirrors the old SVG layout math exactly). No rendering.
 */
export function buildSlideTextLayer(
  opts: OverlaySlideTextOptions,
  width: number,
  height: number,
): SlideTextLayer {
  const innerW = width - PAD * 2
  const headline = (opts.headline ?? '').trim()
  const body = (opts.body ?? '').trim()
  const credit = (opts.credit ?? '').trim()
  const accent = pickAccent(opts.palette)

  const headLines = headline ? wrapText(headline, innerW, HEAD_SIZE, 0.56) : []
  const bodyLines = body ? wrapText(body, innerW, BODY_SIZE, 0.5) : []

  const hHead = headLines.length * HEAD_SIZE * 1.12
  const hBody = bodyLines.length ? GAP + bodyLines.length * BODY_SIZE * 1.32 : 0
  const hCredit = credit ? GAP + CREDIT_SIZE * 1.3 : 0
  const totalH = hHead + hBody + hCredit
  if (totalH === 0) return { items: [], scrimTop: height }

  const blockTop = Math.max(height * 0.32, height - PAD - totalH)
  const scrimTop = Math.max(0, blockTop - 90)

  const items: AbsoluteTextItem[] = []
  const headBottom = pushBlock(items, headLines, blockTop, HEAD_SIZE, 1.12, {
    fontWeight: 800,
    color: '#FFFFFF',
  })
  const bodyTop = headBottom + (bodyLines.length ? GAP : 0)
  const bodyBottom = pushBlock(items, bodyLines, bodyTop, BODY_SIZE, 1.32, {
    fontWeight: 400,
    color: '#F2F2F2',
  })
  const creditTop = bodyBottom + (credit ? GAP : 0)
  if (credit) {
    pushBlock(items, [credit.toUpperCase()], creditTop, CREDIT_SIZE, 1.3, {
      fontWeight: 700,
      color: accent,
      letterSpacing: 1.5,
    })
  }
  return { items, scrimTop }
}

/**
 * Cover-crop the AI image to the slide frame and draw headline/body/credit over a bottom scrim.
 * Returns a PNG buffer. Never throws for empty copy — an image with no text is still a valid slide.
 */
export async function overlaySlideText(
  imageBuffer: Buffer,
  opts: OverlaySlideTextOptions,
): Promise<Buffer> {
  const width = opts.width ?? NATIVE_SLIDE_WIDTH
  const height = opts.height ?? NATIVE_SLIDE_HEIGHT

  const base = await sharp(imageBuffer)
    .resize(width, height, { fit: 'cover', position: 'attention' })
    .png()
    .toBuffer()

  const { items, scrimTop } = buildSlideTextLayer(opts, width, height)

  // If there's no copy at all, return the plain full-bleed image.
  if (!items.length) return base

  // Font-free scrim (librsvg renders gradients fine; only fonts were the tofu risk).
  const scrimSvg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(0,0,0,0)"/>
        <stop offset="55%" stop-color="rgba(0,0,0,0.45)"/>
        <stop offset="100%" stop-color="rgba(0,0,0,0.82)"/>
      </linearGradient>
    </defs>
    <rect x="0" y="${Math.round(scrimTop)}" width="${width}" height="${height - Math.round(scrimTop)}" fill="url(#scrim)"/>
  </svg>`

  const textLayer = await renderAbsoluteTextLayer(width, height, items)
  const composites: sharp.OverlayOptions[] = [{ input: Buffer.from(scrimSvg), left: 0, top: 0 }]
  if (textLayer) composites.push({ input: textLayer, left: 0, top: 0 })

  return sharp(base).composite(composites).png().toBuffer()
}
