/**
 * ENG-2231 (Andre, 22 Nov) — the small "AI-generated image" label on every slide whose picture is an AI (photo-real or drawn)
 * likeness of a real person. The image providers' own policies ask for disclosure (OpenAI: no photo-real likeness
 * without consent; Google: no impersonation without disclosure), so the label is stamped onto the final slide
 * after it is painted, like the logo: never asked of the painter, never left to chance.
 *
 * ENG-2431 (Andre, 27 Nov) — and on every slide whose AI picture is photo-style (realistic): it reads as a real photo,
 * so it says it is not one. A drawn picture stays unlabelled, unless it is a likeness.
 *
 * It goes in the first corner (bottom-left, bottom-right, top-left, top-right) that covers none of the slide's
 * words or its stamped logo, and falls back to bottom-left: the label must always be there.
 */
import sharp from 'sharp'

import { renderTextBox } from '@/lib/content/overlay-text-layer'

export const AI_IMAGE_LABEL_TEXT = 'AI-generated image'

/** A box in the slide's pixels. */
export interface AiImageLabelBox {
  x: number
  y: number
  width: number
  height: number
}

type Corner = 'bottom_left' | 'bottom_right' | 'top_left' | 'top_right'
const CORNERS: readonly Corner[] = ['bottom_left', 'bottom_right', 'top_left', 'top_right']

function overlaps(a: AiImageLabelBox, b: AiImageLabelBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Where the label sits on a slide of this size, clear of `avoid` when a corner allows. Pure, for its tests. */
export function aiImageLabelBox(width: number, height: number, avoid: readonly AiImageLabelBox[] = []): AiImageLabelBox & { corner: Corner } {
  const fontPx = Math.max(14, Math.round(width * 0.02))
  // Montserrat Bold runs about 0.66 em a character: the pill fits the words with room either side.
  const labelWidth = Math.round(fontPx * 0.66 * AI_IMAGE_LABEL_TEXT.length + fontPx * 1.6)
  const labelHeight = Math.round(fontPx * 1.8)
  const margin = Math.round(width * 0.03)
  const boxAt = (corner: Corner): AiImageLabelBox & { corner: Corner } => ({
    corner,
    x: corner.endsWith('left') ? margin : width - margin - labelWidth,
    y: corner.startsWith('top') ? margin : height - margin - labelHeight,
    width: labelWidth,
    height: labelHeight,
  })
  return CORNERS.map(boxAt).find((box) => !avoid.some((other) => overlaps(box, other))) ?? boxAt('bottom_left')
}

/**
 * The words and the logo of a template-composed slide, in its pixels, for the label to keep clear of: each text
 * line (its anchor, baseline and size, as the compositor set it) and the logo's normalized box.
 */
export function composedSlideLabelAvoid(params: {
  width: number
  height: number
  textItems?: ReadonlyArray<{ text: string; x: number; baseline: number; fontSize: number; align?: 'left' | 'center' | 'right'; boxWidth?: number }>
  logoBox?: { x: number; y: number; width: number; height: number }
}): AiImageLabelBox[] {
  const lines = (params.textItems ?? []).map((item) => {
    const width = item.boxWidth ?? Math.round(item.text.length * item.fontSize * 0.6)
    const left = item.align === 'center' && item.boxWidth ? item.x - item.boxWidth / 2
      : item.align === 'right' && item.boxWidth ? item.x - item.boxWidth
        : item.x
    return { x: Math.round(left), y: Math.round(item.baseline - item.fontSize), width, height: Math.round(item.fontSize * 1.3) }
  })
  const logo = params.logoBox
    ? [{ x: params.logoBox.x * params.width, y: params.logoBox.y * params.height, width: params.logoBox.width * params.width, height: params.logoBox.height * params.height }]
    : []
  return [...lines, ...logo]
}

/**
 * ENG-2294 — the words and the logo of a PAINTED slide, from its stored record, for a label stamped after the paint (a
 * box edit's) to keep clear of: the copy block the painter measured (`text_geometry.gaps_px`, the space between the
 * words and each edge) and the stamped logo's normalized box. A box edit leaves the words where they were painted.
 * Empty when the record measured neither.
 */
export function paintedSlideLabelAvoid(params: { width: number; height: number; slide: unknown }): AiImageLabelBox[] {
  const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
  const slide = record(params.slide)
  const gaps = record(record(slide.text_geometry).gaps_px)
  const [top, left, right, bottom] = [gaps.top, gaps.left, gaps.right, gaps.bottom].map((value) => (typeof value === 'number' && Number.isFinite(value) ? value : null))
  const words = top !== null && left !== null && right !== null && bottom !== null
    && params.width - left - right > 0 && params.height - top - bottom > 0
    ? [{ x: left, y: top, width: params.width - left - right, height: params.height - top - bottom }]
    : []
  const logo = record(record(slide.logo_stamp).box)
  const logoBox = [logo.x, logo.y, logo.width, logo.height].every((value) => typeof value === 'number' && Number.isFinite(value))
    ? [{ x: Math.round(Number(logo.x) * params.width), y: Math.round(Number(logo.y) * params.height), width: Math.round(Number(logo.width) * params.width), height: Math.round(Number(logo.height) * params.height) }]
    : []
  return [...words, ...logoBox]
}

/**
 * Stamp the label onto a finished slide PNG. Never throws: a label that cannot be drawn leaves the slide as it
 * was and says so (`stamped: false`), so the caller can record it. The slide is still held for a person.
 *
 * The words are drawn with the bundled Montserrat through satori (`renderTextBox`), never as SVG `<text>`:
 * Vercel's runtime has no system fonts and librsvg ignores embedded ones, so SVG text ships as empty boxes
 * (`overlay-text-layer.tsx`), which would make the disclosure unreadable.
 */
/**
 * Whether a composed slide gets the label: it shows a picture, that picture is a likeness of a real person
 * (photo-real or drawn: a "drawn" one can still come out photo-real), and the composer did not drop it.
 */
export function likenessLabelApplies(slide: { resolvedImageUrl?: string | null; personLikeness?: unknown; photoDropped?: boolean }): boolean {
  return Boolean(slide.resolvedImageUrl && slide.personLikeness && !slide.photoDropped)
}

/** ENG-2431 — the slide's picture is an AI photo-style (realistic) picture, and the composer drew it. */
export function photoStyleLabelApplies(slide: { resolvedImageUrl?: string | null; asset?: { assetType?: string; imageRegister?: string } | null; photoDropped?: boolean }): boolean {
  return Boolean(slide.resolvedImageUrl && !slide.photoDropped && slide.asset?.assetType === 'ai_fallback' && slide.asset.imageRegister === 'photographic')
}

export async function stampAiImageLabel(png: Buffer, options: { avoid?: readonly AiImageLabelBox[] } = {}): Promise<{ png: Buffer; stamped: boolean; box?: AiImageLabelBox }> {
  try {
    const meta = await sharp(png).metadata()
    const width = meta.width ?? 0
    const height = meta.height ?? 0
    if (!width || !height) return { png, stamped: false }
    const box = aiImageLabelBox(width, height, options.avoid)
    const fontPx = Math.max(14, Math.round(width * 0.02))
    const pill = await renderTextBox(box.width, box.height, {
      lines: [AI_IMAGE_LABEL_TEXT],
      fontSize: fontPx,
      fontWeight: 700,
      color: '#ffffff',
      textAlign: 'center',
      // One line filling the pill's height sits in its middle.
      lineHeight: box.height / fontPx,
      background: { color: 'rgba(0, 0, 0, 0.62)', borderRadius: Math.round(box.height / 2) },
    })
    if (!pill) return { png, stamped: false }
    const out = await sharp(png)
      .composite([{ input: pill, left: box.x, top: box.y }])
      .png()
      .toBuffer()
    return { png: out, stamped: true, box: { x: box.x, y: box.y, width: box.width, height: box.height } }
  } catch (error) {
    console.warn('[ai-image-label] label not stamped', error instanceof Error ? error.message : String(error))
    return { png, stamped: false }
  }
}
