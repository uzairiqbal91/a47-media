/**
 * ENG-1903 / ENG-1904 (Amna, 4 Nov) — what a raw-mode painter is SHOWN of a STYLE reference.
 *
 * The painter copied what the example showed, not only how it was laid out:
 *  - the Khaleej Times post's "KT" monogram, painted on slides of A47 News (prod) piece 66038912;
 *  - the example's news photo, which made OpenAI's safety system refuse three of its seven slides,
 *    so they shipped as text-only template slides;
 *  - a saved set's painted sample pictures (a sun), copied onto later stories.
 *
 * So the copy of the reference that goes to the painter (`generateGraphicImage`'s
 * `maskReferenceText`, run after the reference is described and face-masked) has its pictures
 * blurred — where a picture goes and its light and colour, not its subject — and the publisher's
 * mark and name filled with the colour around them. Words beside a picture stay sharp: they carry
 * the typography the set is chosen for. Everything that MEASURES the reference (its description,
 * photo spots, photo treatment, window key) still reads it as it is. The style generator shows its
 * own painter the example the same way (`blankExamplePng`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import type { CarouselNormalizedBox, CarouselReferenceLayout } from '@/lib/content/carousel-style-profile'

const PICTURE_ROLES = new Set(['media', 'figure', 'screenshot', 'document'])
const WORD_ROLES = new Set(['headline', 'body', 'pill', 'footer'])
/** Words that name the publisher (a masthead line, "@khaleejtimes"): filled like its mark. */
const PUBLISHER_KINDS = new Set(['organization_name', 'source_attribution'])
/** A mark's box is padded by this share of its size: a measured box can sit a little inside the mark. */
const LOGO_PAD = 0.15
/** A box read with less confidence than this is left alone: a wrong box would erase real lettering. */
const MIN_CONFIDENCE = 0.5
/** A word box mostly over a picture is not put back sharp: it would put the photo back with it. */
const MAX_WORD_OVER_PICTURE = 0.5
/** A picture is shrunk until its blur is this many pixels: still smooth, and quick at any size. */
const SHRUNK_BLUR_SIGMA = 12
/** Boxes sharing a fractional edge overlap by a rounding pixel (floor / ceil): this deep is not an overlap. */
const EDGE_ROUNDING_PX = 2
/** JPEG quality for a cleaned reference with no transparency (the painter's references are lossy anyway). */
const CLEANED_JPEG_QUALITY = 90

/** Said last in a raw paint's prompt when its STYLE reference goes cleaned. */
export const STYLE_REFERENCE_CLEANED_CLOSING_NOTE = "PICTURES: this slide's own STYLE reference has its pictures blurred and the publisher's mark and name covered on purpose. A blurred area shows only where the reference had a picture and its light and colour: follow this slide's own picture rules for that area (no picture when they say it has none), and never paint a blur. A covered area is not a shape or block to copy: leave it as the background, or put the LOGO there where the LOGO rules say so."

/** How hard an example's picture is blurred for a painter: its subject gone, its light and colour kept. */
export function pictureBlurSigma(width: number, height: number): number {
  return Math.max(24, Math.round(Math.min(width, height) / 12))
}

export interface StyleReferenceCleaning {
  pictures: CarouselNormalizedBox[]
  /** The publisher's mark and name (`logoSlot`, logo components, words naming the publisher). */
  logos: CarouselNormalizedBox[]
  /** Word boxes put back sharp after the blur (copy beside a photo keeps its type). */
  words: CarouselNormalizedBox[]
  /** Encode losslessly at the pre-key's own level (a pre-keyed window is never re-encoded lossily). */
  window: boolean
}

function intersection(a: CarouselNormalizedBox, b: CarouselNormalizedBox): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

function padded(box: CarouselNormalizedBox, pad: number): CarouselNormalizedBox {
  return { x: box.x - box.width * pad, y: box.y - box.height * pad, width: box.width * (1 + 2 * pad), height: box.height * (1 + 2 * pad) }
}

/**
 * What to clean on one reference, from its measured layout. Null when there is nothing to clean.
 * `window` — the reference is a pre-keyed photo window (ENG-891): nothing on or beside its keyed
 * spots is touched (a fill or blur there would spread the key), only what lies clear of them. PURE.
 */
export function styleReferenceCleaning(
  layout: CarouselReferenceLayout | undefined,
  options: { window?: boolean } = {},
): StyleReferenceCleaning | null {
  if (!layout) return null
  const elements = (layout.semanticElements ?? []).filter((element) => element.confidence >= MIN_CONFIDENCE)
  // The spot as the pixels read it (`withPixelReadPhotoSpots`: the photo running on under a tint),
  // and the analysed one it grew from: the whole photo is blurred, or kept, never a part of it.
  const spots = (layout.photoSpots ?? []).flatMap((spot) => [spot.box, ...(spot.pixelReading ? [spot.pixelReading.analysedBox] : [])])
  const mediaBox = layout.mediaBox && layout.mediaBoxOrigin !== 'photo_ask' ? layout.mediaBox : undefined
  // A window can be keyed on the media box (a picture-box window): it is kept too.
  const keep = options.window ? [...spots, ...(mediaBox ? [mediaBox] : [])].map((box) => padded(box, LOGO_PAD)) : []
  const clear = (box: CarouselNormalizedBox) => keep.every((kept) => intersection(kept, padded(box, LOGO_PAD)) === 0)
  const pictures = [
    ...(options.window ? [] : spots),
    // `photo_ask` boxes are placed for one render in free space: no picture there to blur.
    ...(mediaBox ? [mediaBox] : []),
    ...elements.filter((element) => PICTURE_ROLES.has(element.role)).map((element) => element.box),
  ].filter(clear)
  const logos = [
    ...(layout.logoSlot && layout.logoSlot.confidence >= MIN_CONFIDENCE ? [layout.logoSlot.box] : []),
    ...elements.filter((element) => element.role === 'logo' || (WORD_ROLES.has(element.role) && PUBLISHER_KINDS.has(element.kind))).map((element) => element.box),
  ].filter(clear)
  const words = [
    ...[layout.headlineSlot, layout.bodySlot, layout.secondaryBodySlot].flatMap((slot) => (slot ? [slot.box] : [])),
    ...elements.filter((element) => WORD_ROLES.has(element.role) && !PUBLISHER_KINDS.has(element.kind)).map((element) => element.box),
  ]
  if (pictures.length === 0 && logos.length === 0) return null
  return { pictures, logos, words, window: Boolean(options.window) }
}

type PixelBox = { left: number; top: number; width: number; height: number }

function toPixels(box: CarouselNormalizedBox, width: number, height: number, pad = 0): PixelBox | null {
  const left = Math.max(0, Math.floor((box.x - box.width * pad) * width))
  const top = Math.max(0, Math.floor((box.y - box.height * pad) * height))
  const right = Math.min(width, Math.ceil((box.x + box.width * (1 + pad)) * width))
  const bottom = Math.min(height, Math.ceil((box.y + box.height * (1 + pad)) * height))
  if (right - left < 2 || bottom - top < 2) return null
  return { left, top, width: right - left, height: bottom - top }
}

function contains(outer: PixelBox, inner: PixelBox): boolean {
  return outer.left <= inner.left && outer.top <= inner.top
    && outer.left + outer.width >= inner.left + inner.width && outer.top + outer.height >= inner.top + inner.height
}

/** No pixel of the area is see-through (or the picture has no alpha). */
function isOpaqueArea(raw: { data: Buffer; width: number; channels: number }, area: PixelBox): boolean {
  if (raw.channels !== 2 && raw.channels !== 4) return true
  for (let y = area.top; y < area.top + area.height; y += 1) {
    for (let x = area.left; x < area.left + area.width; x += 1) {
      if (raw.data[(y * raw.width + x) * raw.channels + raw.channels - 1] !== 255) return false
    }
  }
  return true
}

/**
 * ENG-2370 — one picture, blurred as `pictureBlurSigma` asks, but on a shrunk copy: a blur's cost grows with its
 * radius, and on A47 News' 3277 px examples it took the paint's whole time and held up the network calls beside it.
 * Nothing smaller than the blur survives it, so shrinking by less than the blur loses nothing.
 */
async function blurredPicture(picture: sharp.Sharp, area: PixelBox): Promise<Buffer> {
  const sigma = pictureBlurSigma(area.width, area.height)
  const shrink = Math.max(1, sigma / SHRUNK_BLUR_SIGMA)
  const width = Math.max(1, Math.round(area.width / shrink))
  const height = Math.max(1, Math.round(area.height / shrink))
  const small = await picture.resize(width, height, { fit: 'fill' }).blur(sigma / shrink).png().toBuffer()
  return sharp(small).resize(area.width, area.height, { fit: 'fill', kernel: 'cubic' }).png().toBuffer()
}

/** More than a shared edge's rounding: deeper than a couple of pixels both ways. */
function reallyOverlaps(a: PixelBox, b: PixelBox): boolean {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  return w > EDGE_ROUNDING_PX && h > EDGE_ROUNDING_PX
}

/** The share of `area` under any of `boxes`, each pixel counted once (the spot, media box and media
 *  component are often the same picture). Sampled every other pixel. */
function shareCovered(area: PixelBox, boxes: PixelBox[]): number {
  let covered = 0
  let total = 0
  for (let y = area.top; y < area.top + area.height; y += 2) {
    for (let x = area.left; x < area.left + area.width; x += 2) {
      total += 1
      if (boxes.some((box) => x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height)) covered += 1
    }
  }
  return total ? covered / total : 0
}

/** The colour just outside a box: the median of a thin ring around it, read from the decoded pixels. */
function ringColour(raw: { data: Buffer; width: number; height: number; channels: number }, area: PixelBox): { r: number; g: number; b: number } {
  const ring = Math.max(4, Math.round(Math.min(raw.width, raw.height) * 0.01))
  const channels: [number[], number[], number[]] = [[], [], []]
  for (let y = Math.max(0, area.top - ring); y < Math.min(raw.height, area.top + area.height + ring); y += 1) {
    for (let x = Math.max(0, area.left - ring); x < Math.min(raw.width, area.left + area.width + ring); x += 1) {
      if (x >= area.left && x < area.left + area.width && y >= area.top && y < area.top + area.height) continue
      const o = (y * raw.width + x) * raw.channels
      for (let c = 0; c < 3; c += 1) channels[c]!.push(raw.data[o + c]!)
    }
  }
  const median = (values: number[]) => (values.length === 0 ? 0 : values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!)
  return { r: median(channels[0]), g: median(channels[1]), b: median(channels[2]) }
}

/**
 * The reference as the painter sees it: pictures blurred; the words beside them put back sharp (a
 * word box mostly over a picture stays blurred, so the photo does not come back with it); then each
 * mark filled with the colour round it. A mark is never drawn over a word box: its padding is
 * dropped there, and a box that still reaches a word is left as it is. Decoded once.
 */
export async function cleanStyleReferencePng(bytes: Buffer, cleaning: StyleReferenceCleaning): Promise<{ bytes: Buffer; mimeType: string; cleaned: number }> {
  // Upright (EXIF orientation applied), as the boxes were measured and the painter sees it.
  const { hasAlpha, format } = await sharp(bytes).metadata()
  const { data, info } = await sharp(bytes).rotate().raw().toBuffer({ resolveWithObject: true })
  const raw = { data, width: info.width, height: info.height, channels: info.channels }
  const decoded = () => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
  const layers: sharp.OverlayOptions[] = []
  const blurredAreas: PixelBox[] = []
  const pictureAreas = cleaning.pictures.map((picture) => toPixels(picture, raw.width, raw.height)).filter((area): area is PixelBox => Boolean(area))
  for (const [index, area] of pictureAreas.entries()) {
    blurredAreas.push(area)
    const opaque = isOpaqueArea(raw, area)
    // The photo spot, media box and media component are often one picture: one a later box covers whole is never seen
    // (bar see-through pixels, where every blur adds to the one under it).
    if (opaque && pictureAreas.slice(index + 1).some((later) => contains(later, area))) continue
    // An opaque picture is blurred without its alpha: a resized alpha falls a little short of solid, and the sharp
    // picture under the blur would show through it.
    const picture = decoded().extract(area)
    layers.push({ input: await blurredPicture(opaque ? picture.removeAlpha() : picture, area), left: area.left, top: area.top })
  }
  const wordAreas = cleaning.words.map((word) => toPixels(word, raw.width, raw.height)).filter((area): area is PixelBox => Boolean(area))
  for (const area of wordAreas) {
    const overPicture = shareCovered(area, blurredAreas)
    if (overPicture === 0 || overPicture > MAX_WORD_OVER_PICTURE) continue
    layers.push({ input: await decoded().extract(area).png().toBuffer(), left: area.left, top: area.top })
  }
  let marks = 0
  for (const logo of cleaning.logos) {
    const wide = toPixels(logo, raw.width, raw.height, LOGO_PAD)
    const tight = toPixels(logo, raw.width, raw.height)
    const area = [wide, tight].find((candidate) => candidate && wordAreas.every((word) => !reallyOverlaps(word, candidate)))
    if (!area) continue
    layers.push({ input: { create: { width: area.width, height: area.height, channels: 3, background: ringColour(raw, area) } }, left: area.left, top: area.top })
    marks += 1
  }
  const cleaned = blurredAreas.length + marks
  if (cleaned === 0) return { bytes, mimeType: `image/${format ?? 'png'}`, cleaned }
  const composed = decoded().composite(layers)
  // A pre-keyed window keeps its lossless level-9 encoding (`prekeyReference`): JPEG would smear the key.
  // Anything else without transparency goes as a JPEG: compositing adds an alpha channel, and a
  // full-size RGBA PNG of a photo is past the provider's size cap (`capReferenceBytes` keeps PNGs with alpha).
  if (cleaning.window || hasAlpha) {
    const png = await (hasAlpha ? composed : composed.removeAlpha()).png({ compressionLevel: 9 }).toBuffer()
    return { bytes: png, mimeType: 'image/png', cleaned }
  }
  return { bytes: await composed.removeAlpha().jpeg({ quality: CLEANED_JPEG_QUALITY }).toBuffer(), mimeType: 'image/jpeg', cleaned }
}

/**
 * ENG-1904 — a saved style set's own PAINTED samples (`adoptVariation` stores them under
 * `style-sets/<round>/<letter>/v<n>/`). Their photos were painted by us in the brand's colours, so
 * their colour cast is not a treatment the example asked for.
 */
export function isPaintedSamplePath(path: string | null | undefined): boolean {
  return Boolean(path && /\/style-sets\/[0-9a-f-]{36}\/[A-E]\/v\d+\//i.test(path))
}

/**
 * ENG-2411 — everything a style round stores (every letter's painted slides, every version) lives
 * under a `style-sets/` folder, and a brand photo never does. Such a row is the round's own
 * preview, never a brand photo, whether or not its letter was saved as a set.
 * `STYLE_SET_STORAGE_LIKE` is the same rule as a SQL `LIKE` pattern.
 */
export const STYLE_SET_STORAGE_LIKE = '%/style-sets/%'
export function isStyleSetStoragePath(path: string | null | undefined): boolean {
  return Boolean(path && path.includes('/style-sets/'))
}

/** The ids among `assetIds` that are painted samples ({@link isPaintedSamplePath}). Empty on a read error. */
export async function paintedSampleAssetIds(client: SupabaseClient, assetIds: string[]): Promise<Set<string>> {
  if (assetIds.length === 0) return new Set()
  const { data, error } = await client.from('brand_kit_assets').select('id, storage_path').in('id', assetIds)
  if (error) return new Set()
  return new Set(((data ?? []) as Array<{ id: string; storage_path: string | null }>)
    .filter((row) => isPaintedSamplePath(row.storage_path))
    .map((row) => row.id))
}
