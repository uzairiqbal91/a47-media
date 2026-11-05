/**
 * ENG-1273 (V9) — a small picture of a video style in the brand's own colours, logo and fonts, for
 * the Brand setup cards: one page (a carousel's story page, or the reel) with sample words, and soft
 * grey panels where the clip and the photo go. Server-only (satori + sharp).
 */
import sharp from 'sharp'

import { renderKitPage, type PixelBox } from './render-kit-page'
import type { ReelBranding } from './reel-brand'
import { VIDEO_CANVAS, fullFrameKitPage, kitPageFor, type VideoKit } from './video-kit'
import { ensureVideoKitFonts } from './video-kit-fonts'

const PREVIEW_WIDTH = 240

/** A grey "clip goes here" panel, clipped to the page (a box may run off its edge). */
function panel(raw: PixelBox, canvas: { width: number; height: number }): sharp.OverlayOptions | null {
  const left = Math.max(0, Math.round(raw.x))
  const top = Math.max(0, Math.round(raw.y))
  const box = { x: left, y: top, width: Math.min(canvas.width - left, Math.round(raw.x + raw.width) - left), height: Math.min(canvas.height - top, Math.round(raw.y + raw.height) - top) }
  if (box.width < 2 || box.height < 2) return null
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box.width}" height="${box.height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b5f66"/><stop offset="1" stop-color="#2c2f34"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <polygon points="${box.width / 2 - 40},${box.height / 2 - 48} ${box.width / 2 - 40},${box.height / 2 + 48} ${box.width / 2 + 52},${box.height / 2}" fill="#ffffff" fill-opacity="0.55"/>
  </svg>`
  return { input: Buffer.from(svg), left: box.x, top: box.y }
}

/** ENG-1906 — a reel style whose page has a photo box draws differently with no story photo. PURE. */
export function reelHasNoPhotoLook(kit: VideoKit): boolean {
  return kit.format === 'reel' && Boolean(kitPageFor(kit, 'reel').still)
}

/** The style's preview as a JPEG data URL. Throws when the page cannot be drawn. */
export async function renderVideoKitPreview(
  kit: VideoKit,
  branding: ReelBranding,
  brandName: string,
  /**
   * ENG-1549 — a set's video cover is previewed on its cover page. ENG-1548 — a reel style's wide page.
   * ENG-1906 — `reel_no_photo`: the reel page as a reel with no story photo draws it (a morning clip
   * reel): the clip fills the page, the words where the style puts them (`fullFrameKitPage`).
   */
  role: 'cover' | 'inside' | 'reel_wide' | 'reel_no_photo' = 'inside',
): Promise<string> {
  await ensureVideoKitFonts()
  const canvas = VIDEO_CANVAS[kit.format]
  const page = kit.format === 'reel'
    ? role === 'reel_no_photo'
      ? fullFrameKitPage(kitPageFor(kit, 'reel'), { keepWords: true })
      : (role === 'reel_wide' && kit.pages.reel_wide) || kitPageFor(kit, 'reel')
    : kitPageFor(kit, role === 'reel_wide' || role === 'reel_no_photo' ? 'inside' : role)
  const drawn = await renderKitPage({
    page,
    format: kit.format,
    colours: { accent: branding.colors.accentHex, ground: branding.colors.groundHex, ink: branding.colors.inkHex },
    text: {
      headline: 'Your story\'s headline goes here',
      body: 'Two short sentences of the story sit here, written from its research.',
      kicker: '13 OCT · LAUNCH',
      stat: '13 OCT · LAUNCH',
      brandName,
      page: { index: 2, total: 6 },
    },
    logo: branding.logo?.png ?? null,
    brandHeadingFont: branding.fontFamily,
  })
  const layers = [drawn.mediaBox, drawn.stillBox]
    .filter((b): b is PixelBox => Boolean(b))
    .map((b) => panel(b, canvas))
    .filter((l): l is sharp.OverlayOptions => l !== null)
  // Composite at full size first: sharp resizes before it composites within one pipeline.
  const full = await sharp({ create: { width: canvas.width, height: canvas.height, channels: 3, background: branding.colors.groundHex } })
    .composite([...layers, { input: drawn.png, left: 0, top: 0 }])
    .png()
    .toBuffer()
  const jpeg = await sharp(full).resize({ width: PREVIEW_WIDTH }).jpeg({ quality: 72 }).toBuffer()
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`
}
