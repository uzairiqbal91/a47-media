import sharp from 'sharp'
import { contrastRatio, relativeLuminance } from '@/lib/content/carousel-photo-full-bleed'

/**
 * ENG-2011 (Andre, 10 Nov: "remove the black box from around my logo", every brand) — a logo never
 * gets a box behind it. Where it might not read, it gets a soft halo that follows its own shape:
 * dark behind a light logo, light behind a dark one. Shared by carousels and reels (ENG-2035).
 */

/** WCAG's 3:1 for graphics: the contrast a logo's ink needs against what is under it. */
export const LOGO_PLATE_MIN_CONTRAST = 3
export const LOGO_HALO_COLOURS = [
  { hex: '#FFFFFF', rgb: [255, 255, 255] },
  { hex: '#111111', rgb: [17, 17, 17] },
] as const

const HALO_GAIN = 2.6
const HALO_MAX_ALPHA = 225

/** The halo's reach: a fifth of the logo's height, at least 6 px. PURE. */
export function logoHaloPad(logoHeight: number): number {
  return Math.max(6, Math.round(logoHeight * 0.2))
}

/**
 * The logo over a blurred, strengthened copy of its own silhouette in `rgb`, padded by `pad` on every
 * side. The halo is strongest right at the logo's edge and fades out by `pad`; never a solid fill.
 */
export async function logoHalo(
  logo: Buffer,
  fitted: { width: number; height: number },
  pad: number,
  rgb: readonly [number, number, number],
): Promise<Buffer> {
  const width = fitted.width + pad * 2
  const height = fitted.height + pad * 2
  const sigma = Math.max(1.5, pad / 2.5)
  // The logo on a transparent canvas of the padded size, then its alpha: padding is empty, never filled.
  const padded = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: logo, left: pad, top: pad }])
    .png()
    .toBuffer()
  const alpha = await sharp(padded)
    .extractChannel(3)
    .blur(sigma)
    .raw()
    .toBuffer({ resolveWithObject: true })
  const halo = Buffer.alloc(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    halo[pixel * 4] = rgb[0]
    halo[pixel * 4 + 1] = rgb[1]
    halo[pixel * 4 + 2] = rgb[2]
    // Strengthen the blurred edge so the halo reads, then cap it: soft, never a solid fill. Done here,
    // after the blur: sharp runs `linear` BEFORE `blur` whatever the chain order (review r1).
    halo[pixel * 4 + 3] = Math.min(HALO_MAX_ALPHA, Math.round(alpha.data[pixel * alpha.info.channels] * HALO_GAIN))
  }
  return sharp(halo, { raw: { width, height, channels: 4 } })
    .composite([{ input: logo, left: pad, top: pad }])
    .png()
    .toBuffer()
}

/**
 * ENG-2035 — the halo colour a logo needs when what is under it is not known (a reel's footage changes
 * every frame): the one more of its ink reaches 3:1 against, so a white wordmark gets a dark halo and
 * a navy one a light halo. Null for opaque artwork that fills its own box (it carries its own ground).
 */
export async function logoHaloColour(logo: Buffer): Promise<(typeof LOGO_HALO_COLOURS)[number] | null> {
  const ink = await sharp(logo).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const total = ink.info.width * ink.info.height
  const haloLum = LOGO_HALO_COLOURS.map(({ rgb }) => relativeLuminance(rgb[0], rgb[1], rgb[2]))
  const reads = LOGO_HALO_COLOURS.map(() => 0)
  let inkCount = 0
  for (let pixel = 0; pixel < total; pixel += 1) {
    const i = pixel * ink.info.channels
    if (ink.data[i + 3] < 128) continue
    inkCount += 1
    const lum = relativeLuminance(ink.data[i], ink.data[i + 1], ink.data[i + 2])
    haloLum.forEach((halo, index) => {
      if (contrastRatio(lum, halo) >= LOGO_PLATE_MIN_CONTRAST) reads[index] += 1
    })
  }
  if (inkCount === 0 || inkCount >= total * 0.98) return null
  return LOGO_HALO_COLOURS[reads[0] > reads[1] ? 0 : 1]
}

/**
 * ENG-2035 — a logo already sized for its spot, with its halo: the image to lay down and how far up and
 * left of the logo's own corner it starts. The plain logo (offset 0) when it needs no halo.
 */
export async function logoWithHalo(logo: Buffer): Promise<{ input: Buffer; offset: number }> {
  const meta = await sharp(logo).metadata()
  const colour = meta.width && meta.height ? await logoHaloColour(logo).catch(() => null) : null
  if (!colour || !meta.width || !meta.height) return { input: logo, offset: 0 }
  const pad = logoHaloPad(meta.height)
  return { input: await logoHalo(logo, { width: meta.width, height: meta.height }, pad, colour.rgb), offset: pad }
}

/**
 * ENG-2035 — a reel's logo layer: the logo at (left, top) with its halo, the part of the halo past the
 * canvas edge cut off (the logo never moves). Footage changes every frame, so the halo is always there.
 */
export async function haloedLogoLayer(
  logo: Buffer,
  left: number,
  top: number,
  canvas: { width: number; height: number },
): Promise<{ input: Buffer; left: number; top: number }> {
  const { input, offset } = await logoWithHalo(logo)
  if (offset === 0) return { input, left, top }
  const meta = await sharp(input).metadata()
  const x0 = Math.max(0, left - offset)
  const y0 = Math.max(0, top - offset)
  const x1 = Math.min(canvas.width, left - offset + (meta.width ?? 0))
  const y1 = Math.min(canvas.height, top - offset + (meta.height ?? 0))
  const kept = await sharp(input).extract({ left: x0 - (left - offset), top: y0 - (top - offset), width: x1 - x0, height: y1 - y0 }).png().toBuffer()
  return { input: kept, left: x0, top: y0 }
}
