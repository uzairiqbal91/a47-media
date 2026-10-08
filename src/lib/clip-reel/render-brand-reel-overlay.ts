/**
 * ENG-1036 / ENG-1037 / ENG-1038 — the branded layer laid over a reel: headline strip or band, the
 * template-3 frame, the logo. One transparent 1080×1920 PNG; the compositor puts the video under it.
 *
 * ── Every character renders (Phase 0 team review) ──
 * The test reels showed emoji as empty boxes and Arabic as nothing. The text engine here carries
 * Arabic, CJK, Indic scripts and symbols (`overlay-text-layer.tsx`), but no emoji face — so emoji are
 * removed from the headline by {@link sanitizeReelHeadline} rather than drawn as boxes. Headlines are
 * written in English anyway (ENG-1038); a name in another script still renders.
 *
 * ── The text is never cut off ──
 * {@link fitReelHeadline} offers the headline at several sizes, each wrapped to the strip's width with
 * every word kept — no ellipsis, ever. A size that needs more than {@link MAX_REEL_HEADLINE_LINES}
 * lines is not offered. The layout picks the largest size that has a clear spot. Line breaks are
 * measured with the house face's metrics; a brand face can run wider, so after drawing, the text's
 * real pixels are measured and must lie inside the strip — {@link renderReelOverlay} refuses
 * otherwise, and the caller tries the next size down.
 */
import sharp from 'sharp'

import { colorContrastRatio, isBrandHex } from '@/lib/brand/brand-color-overrides'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { wrapTextToWidth } from '@/lib/content/text-metrics'

import type { ReelLayout, ReelTemplateId } from './brand-reel-layout'
import { REEL_FRAME, boxInside, type ReelBox } from './reel-safe-zone'

export const MAX_REEL_HEADLINE_LINES = 3
/**
 * The smaller sizes may take a fourth line. Measured on a real 13-word headline (6 Oct): it needed
 * four lines even at 42 px, and a three-line cap dropped it as "too long".
 */
export const MAX_REEL_HEADLINE_LINES_SMALL = 4
const SMALL_HEADLINE_PX = 48
/** Sizes offered, largest first. */
export const REEL_HEADLINE_SIZES = [64, 56, 48, 42] as const
const LINE_HEIGHT_RATIO = 1.18
/** Wrap a little narrower than the strip: a brand face can run wider than the house metrics. */
const WRAP_SAFETY = 0.94

/**
 * Emoji SEQUENCES (a pictograph shown as emoji, with its skin tone, variation selector and any
 * zero-width-joined parts), flags, subdivision-flag tags and keycap marks. Text symbols the bundled
 * symbol face draws — © ® ™ ★ ♥ ⚠ → — are kept, and a lone zero-width joiner inside a word (Bengali
 * uses one) is left alone.
 */
const EMOJI_PART = '(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F)'
const EMOJI_SEQUENCE = new RegExp(`${EMOJI_PART}(?:[\\u{1F3FB}-\\u{1F3FF}]|\\uFE0F|\\u200D${EMOJI_PART}?)*`, 'gu')
const FLAGS_AND_MARKS = /[\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}\u{FE0F}\u{20E3}]/gu

export function sanitizeReelHeadline(text: string): string {
  return text.replace(EMOJI_SEQUENCE, '').replace(FLAGS_AND_MARKS, '').replace(/\s+/g, ' ').trim()
}

export interface ReelHeadlineFit {
  fontSize: number
  lineHeight: number
  lines: string[]
  /** Text-block height in pixels, excluding the strip's padding. */
  blockHeight: number
}

/** Every size at which the whole headline fits the width in at most three lines, largest first. */
export function fitReelHeadline(text: string, maxWidth: number): ReelHeadlineFit[] {
  const clean = sanitizeReelHeadline(text)
  if (!clean) return []
  const fits: ReelHeadlineFit[] = []
  for (const fontSize of REEL_HEADLINE_SIZES) {
    const lines = wrapTextToWidth(clean, maxWidth * WRAP_SAFETY, fontSize, 700)
    // `wrapTextToWidth` shortens a single word wider than the line with an ellipsis. A headline is
    // never cut, so a size where any word had to be shortened is not offered.
    const maxLines = fontSize <= SMALL_HEADLINE_PX ? MAX_REEL_HEADLINE_LINES_SMALL : MAX_REEL_HEADLINE_LINES
    if (lines.length === 0 || lines.length > maxLines || lines.join(' ') !== clean) continue
    const lineHeight = Math.round(fontSize * LINE_HEIGHT_RATIO)
    fits.push({ fontSize, lineHeight, lines, blockHeight: lines.length * lineHeight })
  }
  return fits
}

export interface ReelBrandColors {
  /** The page colour: behind a centred clip, and template 1's band. */
  groundHex: string
  /** The brand's accent: template 2's bar, template 3's frame and strip. */
  accentHex: string
  /** The brand's preferred text colour, used where it reads clearly. */
  inkHex: string
}

const WHITE = '#ffffff'
const NEAR_BLACK = '#111111'

/** The brand's ink if it reads on `background` (WCAG AA, 4.5:1), else white or near-black. */
export function readableInk(inkHex: string, background: string): string {
  if (isBrandHex(inkHex) && (colorContrastRatio(inkHex, background) ?? 0) >= 4.5) return inkHex
  return (colorContrastRatio(WHITE, background) ?? 0) >= (colorContrastRatio(NEAR_BLACK, background) ?? 0) ? WHITE : NEAR_BLACK
}

interface StripStyle {
  fill: string
  opacity: number
  /** A bar of accent colour down the strip's left edge (template 2). */
  bar: string | null
}

/** How each template paints the headline's strip or band. */
export function stripStyleFor(template: ReelTemplateId, layout: ReelLayout, colors: ReelBrandColors): StripStyle {
  // ENG-1153 — a band over the clip's own caption is SOLID and in the brand's colour (Andre, 8 Oct),
  // so none of the creator's words show through ours.
  if (layout.headline?.coversClipText) {
    if (template === 'headline_strip') return { fill: colors.groundHex, opacity: 1, bar: colors.accentHex }
    if (template === 'brand_frame') return { fill: colors.accentHex, opacity: 1, bar: null }
    return { fill: colors.groundHex, opacity: 1, bar: null }
  }
  if (template === 'headline_strip') return { fill: '#000000', opacity: 0.68, bar: colors.accentHex }
  if (template === 'brand_frame') return { fill: colors.accentHex, opacity: layout.mode === 'full' ? 0.94 : 1, bar: null }
  // Template 1: the brand's ground colour — a band over a full-screen clip, the page itself when centred.
  return { fill: colors.groundHex, opacity: layout.mode === 'full' ? 0.92 : 1, bar: null }
}

export interface RenderReelOverlayParams {
  layout: ReelLayout
  fit: ReelHeadlineFit | null
  colors: ReelBrandColors
  /** A registered face for the headline, or undefined for the house face. */
  fontFamily?: string
  /** The logo, already sized to `layout.logo`. */
  logoPng?: Buffer | null
}

export type RenderReelOverlayResult =
  | { ok: true; png: Buffer; textBounds: ReelBox | null }
  /** The drawn text ran outside its strip — try a smaller size. */
  | { ok: false; reason: 'text_outside_strip'; textBounds: ReelBox }

const rect = (box: ReelBox, fill: string, opacity = 1) =>
  `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="${fill}" fill-opacity="${opacity}"/>`

export async function renderReelOverlay(params: RenderReelOverlayParams): Promise<RenderReelOverlayResult> {
  const { layout, fit, colors } = params
  const shapes: string[] = []

  // Template 3's frame: four bars around the clip, so the clip itself shows through.
  if (layout.frame) {
    const f = layout.frame
    const v = layout.video
    shapes.push(
      rect({ x: f.x, y: f.y, width: f.width, height: v.y - f.y }, colors.accentHex),
      rect({ x: f.x, y: v.y + v.height, width: f.width, height: f.y + f.height - (v.y + v.height) }, colors.accentHex),
      rect({ x: f.x, y: v.y, width: v.x - f.x, height: v.height }, colors.accentHex),
      rect({ x: v.x + v.width, y: v.y, width: f.x + f.width - (v.x + v.width), height: v.height }, colors.accentHex),
    )
  }

  let textBounds: ReelBox | null = null
  let textLayer: Buffer | null = null
  if (layout.headline && fit) {
    const style = stripStyleFor(layout.template, layout, colors)
    shapes.push(rect(layout.headline.box, style.fill, style.opacity))
    if (style.bar) shapes.push(rect({ ...layout.headline.box, width: 10 }, style.bar))

    const ink = readableInk(colors.inkHex, style.fill)
    const text = layout.headline.textBox
    const top = text.y + Math.round((text.height - fit.blockHeight) / 2)
    const items: AbsoluteTextItem[] = fit.lines.map((line, index) => ({
      text: line,
      x: text.x + text.width / 2,
      boxWidth: text.width,
      align: 'center',
      // Baseline of each line, centred in its line box (0.86 = the house face's baseline ratio).
      baseline: top + index * fit.lineHeight + Math.round((fit.lineHeight - fit.fontSize) / 2) + Math.round(0.86 * fit.fontSize),
      fontSize: fit.fontSize,
      fontWeight: 700,
      color: ink,
      ...(params.fontFamily ? { fontFamily: params.fontFamily } : {}),
    }))
    textLayer = await renderAbsoluteTextLayer(REEL_FRAME.width, REEL_FRAME.height, items)
    if (textLayer) {
      textBounds = await opaqueBounds(textLayer)
      if (textBounds && !boxInside(textBounds, layout.headline.box)) {
        return { ok: false, reason: 'text_outside_strip', textBounds }
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${REEL_FRAME.width}" height="${REEL_FRAME.height}">${shapes.join('')}</svg>`
  const layers: sharp.OverlayOptions[] = []
  if (textLayer) layers.push({ input: textLayer, left: 0, top: 0 })
  if (params.logoPng && layout.logo) layers.push({ input: params.logoPng, left: layout.logo.x, top: layout.logo.y })

  const png = await sharp(Buffer.from(svg)).composite(layers).png().toBuffer()
  return { ok: true, png, textBounds }
}

/** The box around every pixel that is not fully transparent, or null when nothing was drawn. */
export async function opaqueBounds(png: Buffer): Promise<ReelBox | null> {
  const { data, info } = await sharp(png).ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < info.height; y++) {
    const row = y * info.width
    for (let x = 0; x < info.width; x++) {
      if (data[row + x] > 8) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}
