import sharp from 'sharp'

/**
 * ENG-762 (6) — the reference's photo treatment, measured from the reference image itself.
 *
 * Rest of World tints every photo into one hue (a purple/blue or teal duotone); the layered deck
 * placed the sources' photos untreated beside them (staging 43e7c6f8), and no analysis step ever
 * recorded the tint. Measuring the reference's media box at render time needs no re-scan and no
 * vision call: a tinted photo has nearly all of its saturated pixels within one hue band, an
 * untreated photo (skin, sky, cloth, walls) does not.
 */
export type CarouselPhotoTreatment =
  | { type: 'none'; confidence: number }
  | { type: 'duotone'; shadow: string; highlight: string; hue: number; confidence: number }
  // ENG-891 — a black-and-white photo spot (Archive Editorial). Only measured when asked for.
  | { type: 'monochrome'; confidence: number }

/** ENG-891 — at most this share of saturated pixels, and this mean saturation, reads as black and white. */
const MONOCHROME_SATURATED_SHARE = 0.03
const MONOCHROME_MEAN_SATURATION = 0.08

const SAMPLE_WIDTH = 96
const SATURATION_FLOOR = 0.22
const HUE_BAND_DEGREES = 32
const BAND_SHARE_FLOOR = 0.86
const SATURATED_SHARE_FLOOR = 0.3

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0))
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return { h: (h * 60) % 360, s, l }
}

function hex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/** Measure the treatment inside `mediaBox` (normalised 0–1) of a reference slide image. */
export async function measurePhotoTreatment(
  reference: Buffer,
  mediaBox: { x: number; y: number; width: number; height: number } = { x: 0, y: 0, width: 1, height: 1 },
  /** ENG-891 — also report a black-and-white photo spot (the photo window's treatment). */
  options: { monochrome?: boolean } = {},
): Promise<CarouselPhotoTreatment> {
  const meta = await sharp(reference).metadata()
  if (!meta.width || !meta.height) return { type: 'none', confidence: 0 }
  const left = Math.max(0, Math.round(mediaBox.x * meta.width))
  const top = Math.max(0, Math.round(mediaBox.y * meta.height))
  const width = Math.max(1, Math.min(meta.width - left, Math.round(mediaBox.width * meta.width)))
  const height = Math.max(1, Math.min(meta.height - top, Math.round(mediaBox.height * meta.height)))
  const { data, info } = await sharp(reference)
    .extract({ left, top, width, height })
    .resize({ width: SAMPLE_WIDTH, withoutEnlargement: false })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const pixels: Array<{ r: number; g: number; b: number; h: number; s: number; l: number }> = []
  for (let i = 0; i + 2 < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    pixels.push({ r, g, b, ...rgbToHsl(r, g, b) })
  }
  if (pixels.length === 0) return { type: 'none', confidence: 0 }
  const saturated = pixels.filter((p) => p.s >= SATURATION_FLOOR && p.l > 0.06 && p.l < 0.94)
  const saturatedShare = saturated.length / pixels.length
  if (options.monochrome && saturatedShare <= MONOCHROME_SATURATED_SHARE) {
    const meanSaturation = pixels.reduce((sum, p) => sum + p.s, 0) / pixels.length
    if (meanSaturation <= MONOCHROME_MEAN_SATURATION) {
      return { type: 'monochrome', confidence: Math.round((1 - meanSaturation / MONOCHROME_MEAN_SATURATION) * 100) / 100 }
    }
  }
  if (saturatedShare < SATURATED_SHARE_FLOOR) return { type: 'none', confidence: 1 - saturatedShare }
  // Circular mean hue of the saturated pixels, then the share within one band of it.
  let sx = 0, sy = 0
  for (const p of saturated) { sx += Math.cos((p.h * Math.PI) / 180); sy += Math.sin((p.h * Math.PI) / 180) }
  const meanHue = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360
  const inBand = saturated.filter((p) => hueDistance(p.h, meanHue) <= HUE_BAND_DEGREES).length / saturated.length
  if (inBand < BAND_SHARE_FLOOR) return { type: 'none', confidence: inBand }
  const byLightness = [...pixels].sort((a, b) => a.l - b.l)
  const tail = Math.max(1, Math.round(byLightness.length * 0.15))
  const mean = (list: typeof pixels) => {
    const n = list.length
    return hex(
      list.reduce((sum, p) => sum + p.r, 0) / n,
      list.reduce((sum, p) => sum + p.g, 0) / n,
      list.reduce((sum, p) => sum + p.b, 0) / n,
    )
  }
  return {
    type: 'duotone',
    shadow: mean(byLightness.slice(0, tail)),
    highlight: mean(byLightness.slice(-tail)),
    hue: Math.round(meanHue),
    confidence: Math.round(inBand * 100) / 100,
  }
}

/**
 * ENG-765 — which slides take the reference's tint. A real photo always. A generated picture only
 * on a deck the operator asked to be photographic (`real_photos` / `real_photos_with_people`): there
 * the other slides are tinted photographs, and a full-colour flat illustration beside them is two
 * visual languages on one deck (staging 7fed6bd5, slides 3 and 6). A deck with no photo ask keeps
 * its illustrations as the brand palette drew them; a typographic card has nothing to tint.
 */
export function takesReferenceTint(
  assetType: string | undefined,
  photoPolicy: string | undefined,
): boolean {
  if (assetType === 'real_photo') return true
  if (assetType === 'ai_fallback') return photoPolicy === 'real_photos' || photoPolicy === 'real_photos_with_people'
  return false
}

function parseHex(value: string): [number, number, number] {
  const n = parseInt(value.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Map a photo's luminance onto the shadow→highlight ramp. A `none` treatment returns the photo untouched. */
export async function applyPhotoTreatment(photo: Buffer, treatment: CarouselPhotoTreatment): Promise<Buffer> {
  // ENG-891 — black and white: the photo's own luminance, nothing else changed.
  if (treatment.type === 'monochrome') return sharp(photo).rotate().greyscale().toColourspace('srgb').png().toBuffer()
  if (treatment.type !== 'duotone') return photo
  const { data, info } = await sharp(photo).rotate().greyscale().removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const shadow = parseHex(treatment.shadow)
  const highlight = parseHex(treatment.highlight)
  const out = Buffer.alloc(info.width * info.height * 3)
  const step = info.channels
  for (let i = 0, o = 0; i < data.length; i += step, o += 3) {
    const t = data[i] / 255
    out[o] = Math.round(shadow[0] + (highlight[0] - shadow[0]) * t)
    out[o + 1] = Math.round(shadow[1] + (highlight[1] - shadow[1]) * t)
    out[o + 2] = Math.round(shadow[2] + (highlight[2] - shadow[2]) * t)
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer()
}
