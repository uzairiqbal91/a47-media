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
import { haloedLogoLayer } from '@/lib/content/logo-halo'
import { paragraphLines } from '@/lib/content/rtl-text'
import { wrapTextToWidth } from '@/lib/content/text-metrics'

import type { ReelLayout, ReelTemplateId } from './brand-reel-layout'
import type { RecipeColour, ReelStyleRecipe } from './reel-style-recipe'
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
  /** Text-block height in pixels, excluding the strip's padding (the context line's, when there is one, included). */
  blockHeight: number
  /** ENG-1625 — the line of context under the headline, in the same box: smaller and lighter. */
  context?: { fontSize: number; lineHeight: number; lines: string[]; gap: number }
}

/** ENG-1625 — the context line's size for each headline size: a little over half, never under 30 px. */
const CONTEXT_SIZE_RATIO = 0.56
const MIN_CONTEXT_PX = 30
const MAX_CONTEXT_LINES = 2
const CONTEXT_WEIGHT = 400
/** The line never shrinks the headline to its smallest size: at 42 px the headline goes alone (review). */
const MIN_HEADLINE_PX_WITH_CONTEXT = 48

/**
 * ENG-1625 — each headline size with the context line under it (every word kept, at most two lines),
 * offered BEFORE the headline sizes alone: the layout takes the first that has a clear spot, so a box
 * with no room for both still carries the headline. PURE.
 */
export function withContextLine(fits: readonly ReelHeadlineFit[], context: string | null | undefined, maxWidth: number): ReelHeadlineFit[] {
  const clean = sanitizeReelHeadline(context ?? '')
  if (!clean || fits.length === 0) return [...fits]
  const withLine: ReelHeadlineFit[] = []
  for (const fit of fits) {
    if (fit.fontSize < MIN_HEADLINE_PX_WITH_CONTEXT) continue
    const fontSize = Math.max(MIN_CONTEXT_PX, Math.round(fit.fontSize * CONTEXT_SIZE_RATIO))
    const lines = wrapTextToWidth(clean, maxWidth * WRAP_SAFETY, fontSize, CONTEXT_WEIGHT)
    if (lines.length === 0 || lines.length > MAX_CONTEXT_LINES || lines.join(' ') !== clean) continue
    const lineHeight = Math.round(fontSize * LINE_HEIGHT_RATIO)
    const gap = Math.round(fit.fontSize * 0.3)
    withLine.push({ ...fit, blockHeight: fit.blockHeight + gap + lines.length * lineHeight, context: { fontSize, lineHeight, lines, gap } })
  }
  return [...withLine, ...fits]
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
  /** ENG-1174 — corner radius in pixels (a learned "rounded" box). */
  radius?: number
  /** ENG-1174 — a learned text colour (checked for contrast like the brand's ink). */
  ink?: string
}

/** The headline as a learned style writes it (an UPPERCASE style shouts). PURE. */
export function styledHeadline(text: string, recipe: ReelStyleRecipe | null | undefined): string {
  return recipe?.headline.text.case === 'upper' ? text.toUpperCase() : text
}

/** A recipe's colour role, in this brand's colours. PURE. */
export function recipeColour(role: RecipeColour, colors: ReelBrandColors): string {
  if (role === 'accent') return colors.accentHex
  if (role === 'ground') return colors.groundHex
  if (role === 'ink') return colors.inkHex
  return role === 'white' ? WHITE : NEAR_BLACK
}

/** The rounded box's radius: the team's examples (8 Oct) round about a quarter of a line. */
export const ROUNDED_BOX_RADIUS = 28

/** ENG-1174 — how a learned style paints the headline's box. PURE. */
export function stripStyleForRecipe(recipe: ReelStyleRecipe, layout: ReelLayout, colors: ReelBrandColors): StripStyle {
  const box = recipe.headline.box
  const fill = recipeColour(box.fill, colors)
  const radius = box.shape === 'rounded' ? ROUNDED_BOX_RADIUS : 0
  const ink = recipe.headline.text.colour === 'auto' ? undefined : recipeColour(recipe.headline.text.colour, colors)
  // Over the clip's own caption the box is solid, whatever the style says (ENG-1153).
  if (layout.headline?.coversClipText) return { fill, opacity: 1, bar: box.bar === 'none' ? null : recipeColour(box.bar, colors), radius, ink }
  // "No box" still keeps a faint one: bare text over moving video is not reliably readable. A faint
  // box is always DARK, so its (white) text reads over a bright picture too.
  const opacity = box.shape === 'none' ? 0.35 : layout.mode === 'full' ? box.opacity : 1
  return { fill: opacity < 0.6 ? NEAR_BLACK : fill, opacity, bar: box.bar === 'none' ? null : recipeColour(box.bar, colors), radius, ink }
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
  /** ENG-1174 — a learned style paints the headline's box instead of the template. */
  recipe?: ReelStyleRecipe | null
}

export type RenderReelOverlayResult =
  | { ok: true; png: Buffer; textBounds: ReelBox | null }
  /** The drawn text ran outside its strip — try a smaller size. */
  | { ok: false; reason: 'text_outside_strip'; textBounds: ReelBox }

const rect = (box: ReelBox, fill: string, opacity = 1, radius = 0) =>
  `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}"${radius > 0 ? ` rx="${radius}" ry="${radius}"` : ''} fill="${fill}" fill-opacity="${opacity}"/>`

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
    const style = params.recipe ? stripStyleForRecipe(params.recipe, layout, colors) : stripStyleFor(layout.template, layout, colors)
    shapes.push(rect(layout.headline.box, style.fill, style.opacity, style.radius ?? 0))
    if (style.bar) {
      // On a rounded box the bar is clipped to its corners.
      const b = layout.headline.box
      shapes.push((style.radius ?? 0) > 0
        ? `<clipPath id="hb"><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${style.radius}" ry="${style.radius}"/></clipPath><rect x="${b.x}" y="${b.y}" width="10" height="${b.height}" fill="${style.bar}" clip-path="url(#hb)"/>`
        : rect({ ...b, width: 10 }, style.bar))
    }

    // A faint box (no box in the style) reads against the video, so the text is white or black for it.
    const ink = readableInk(style.ink ?? colors.inkHex, style.opacity < 0.6 ? NEAR_BLACK : style.fill)
    const text = layout.headline.textBox
    const top = text.y + Math.round((text.height - fit.blockHeight) / 2)
    const lineItem = (line: string, lineTop: number, size: { fontSize: number; lineHeight: number }, fontWeight: number): AbsoluteTextItem => ({
      text: line,
      x: text.x + text.width / 2,
      boxWidth: text.width,
      align: 'center',
      // Baseline of each line, centred in its line box (0.86 = the house face's baseline ratio).
      baseline: lineTop + Math.round((size.lineHeight - size.fontSize) / 2) + Math.round(0.86 * size.fontSize),
      fontSize: size.fontSize,
      fontWeight,
      color: ink,
      ...(params.fontFamily ? { fontFamily: params.fontFamily } : {}),
    })
    const bidi = paragraphLines(fit.lines)
    const items: AbsoluteTextItem[] = fit.lines.map((line, index) => ({ ...lineItem(line, top + index * fit.lineHeight, fit, 700), ...bidi[index] }))
    if (fit.context) {
      const contextTop = top + fit.lines.length * fit.lineHeight + fit.context.gap
      const contextBidi = paragraphLines(fit.context.lines)
      items.push(...fit.context.lines.map((line, index) => ({ ...lineItem(line, contextTop + index * fit.context!.lineHeight, fit.context!, CONTEXT_WEIGHT), ...contextBidi[index] })))
    }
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
  // ENG-2035 — the logo with a soft halo, so a white logo still reads on pale footage (never a box).
  if (params.logoPng && layout.logo) layers.push(await haloedLogoLayer(params.logoPng, layout.logo.x, layout.logo.y, REEL_FRAME))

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
