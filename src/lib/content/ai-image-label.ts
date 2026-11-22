/**
 * ENG-2231 (Andre, 22 Nov) — the small "AI-generated image" label on a slide whose picture is a photo-real AI
 * likeness of a real person. The image providers' own policies ask for disclosure (OpenAI: no photo-real likeness
 * without consent; Google: no impersonation without disclosure), so the label is stamped onto the final slide
 * after it is painted, like the logo: never asked of the painter, never left to chance.
 *
 * It goes in the first corner (bottom-left, bottom-right, top-left, top-right) that covers none of the slide's
 * words or its stamped logo, and falls back to bottom-left: the label must always be there.
 */
import sharp from 'sharp'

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
  const labelWidth = Math.round(fontPx * 0.56 * AI_IMAGE_LABEL_TEXT.length + fontPx * 1.2)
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

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Stamp the label onto a finished slide PNG. Never throws: a label that cannot be drawn leaves the slide as it
 * was and says so (`stamped: false`), so the caller can record it. The slide is still held for a person.
 */
export async function stampAiImageLabel(png: Buffer, options: { avoid?: readonly AiImageLabelBox[] } = {}): Promise<{ png: Buffer; stamped: boolean; box?: AiImageLabelBox }> {
  try {
    const meta = await sharp(png).metadata()
    const width = meta.width ?? 0
    const height = meta.height ?? 0
    if (!width || !height) return { png, stamped: false }
    const box = aiImageLabelBox(width, height, options.avoid)
    const fontPx = Math.max(14, Math.round(width * 0.02))
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box.width}" height="${box.height}">`
      + `<rect x="0" y="0" width="${box.width}" height="${box.height}" rx="${Math.round(box.height / 2)}" ry="${Math.round(box.height / 2)}" fill="#000000" fill-opacity="0.62"/>`
      + `<text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${fontPx}" font-weight="600" fill="#ffffff">${escapeXml(AI_IMAGE_LABEL_TEXT)}</text>`
      + '</svg>'
    const out = await sharp(png)
      .composite([{ input: Buffer.from(svg), left: box.x, top: box.y }])
      .png()
      .toBuffer()
    return { png: out, stamped: true, box: { x: box.x, y: box.y, width: box.width, height: box.height } }
  } catch (error) {
    console.warn('[ai-image-label] label not stamped', error instanceof Error ? error.message : String(error))
    return { png, stamped: false }
  }
}
