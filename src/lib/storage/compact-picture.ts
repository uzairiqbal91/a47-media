import sharp from 'sharp'

/**
 * ENG-1660 — stored pictures small enough to read back.
 *
 * Production, 25 Oct: covers (`hero-images/{run}/hero-vN.png`, `body-N.png`) were 2880×2160 PNGs with
 * an alpha channel nothing uses, at sharp's default filtering: 7–12 MB each, 2,461 of 3,584 over 5 MB.
 * Content references (`A47/…/references/slide-N-content.png`) were the source photo at its camera size
 * (up to 5712×4284) re-saved as PNG: up to 59 MB. Every reader with the 5 MB cap
 * (`downloadStoredImageAsBase64`) got null for them, silently.
 *
 * Two jobs here, both best-effort (a failure keeps the bytes as they were, never throws):
 *   - at upload, `compactPng` (covers: lossless, the same PNG at the same size) and
 *     `storableContentReference` (references: at most 2880 on the long side, a JPEG when opaque);
 *   - at read, `fitPictureUnder`, for a picture already stored too large: the same pixels, re-encoded,
 *     and only scaled down when that is still over the cap.
 */

/** Decoded-pixel ceiling (a stored 5712×4284 photo is 24 MP; a decompression bomb is far more). */
export const PICTURE_INPUT_PIXEL_LIMIT = 100_000_000
/** The longest side a content reference is stored at: twice the 1440-tall slide it is drawn into. */
export const CONTENT_REFERENCE_MAX_EDGE = 2880
const JPEG_QUALITY = 90

function input(bytes: Buffer | Uint8Array) {
  return sharp(bytes, { limitInputPixels: PICTURE_INPUT_PIXEL_LIMIT })
}

/** Whether every pixel is fully opaque (an alpha channel that hides nothing can be dropped). */
async function opaque(bytes: Buffer | Uint8Array): Promise<boolean> {
  const meta = await input(bytes).metadata()
  if (!meta.hasAlpha) return true
  return (await input(bytes).stats()).isOpaque
}

/**
 * The same PNG, losslessly smaller: an unused alpha channel dropped and adaptive filtering on. A
 * 2880×2160 cover went from 8.1 MB to 3.5 MB in about 1.4 s. Anything that is not a PNG, or that
 * fails to encode, comes back unchanged.
 */
export async function compactPng(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const meta = await input(bytes).metadata()
    if (meta.format !== 'png') return bytes
    let image = input(bytes)
    if (await opaque(bytes)) image = image.removeAlpha()
    const out = await image.png({ adaptiveFiltering: true }).toBuffer()
    return out.byteLength < bytes.byteLength ? new Uint8Array(out) : bytes
  } catch (error) {
    console.warn('[compact-picture] PNG not compacted:', error instanceof Error ? error.message : String(error))
    return bytes
  }
}

/**
 * A content reference ready to store: turned upright, at most {@link CONTENT_REFERENCE_MAX_EDGE} on its
 * long side, a JPEG when it is opaque (a 5712×4284 photo: 33.5 MB as PNG, 0.9 MB this way) and a PNG
 * when it has see-through parts (a cutout keeps them). Throws only when the bytes are not a picture.
 */
export async function storableContentReference(bytes: Buffer | Uint8Array): Promise<{ bytes: Buffer; mime: 'image/jpeg' | 'image/png'; extension: 'jpg' | 'png' }> {
  const isOpaque = await opaque(bytes)
  const image = input(bytes)
    .rotate()
    .resize({ width: CONTENT_REFERENCE_MAX_EDGE, height: CONTENT_REFERENCE_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
  if (isOpaque) {
    return { bytes: await image.removeAlpha().jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer(), mime: 'image/jpeg', extension: 'jpg' }
  }
  return { bytes: await image.png({ adaptiveFiltering: true }).toBuffer(), mime: 'image/png', extension: 'png' }
}

/**
 * A stored picture under `maxBytes` for a reader that cannot take more, or null. Within the cap it is
 * returned as it is. Over it, the same pixels are re-encoded first (a JPEG when opaque, a PNG when it
 * has see-through parts), so whatever the reader measures off the picture (its shape, a photo spot,
 * a crop) is unchanged; only when that is still too large is it scaled down, keeping its shape.
 */
export async function fitPictureUnder(
  bytes: Buffer,
  mime: string,
  maxBytes: number,
): Promise<{ bytes: Buffer; mime: string } | null> {
  if (bytes.byteLength <= maxBytes) return { bytes, mime }
  try {
    const meta = await input(bytes).metadata()
    if (!meta.width || !meta.height) return null
    const isOpaque = await opaque(bytes)
    const encode = (scale: number) => {
      let image = input(bytes)
      if (scale < 1) image = image.resize({ width: Math.max(1, Math.round(meta.width! * scale)) })
      return isOpaque
        ? image.removeAlpha().jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer()
        : image.png({ adaptiveFiltering: true }).toBuffer()
    }
    const outMime = isOpaque ? 'image/jpeg' : 'image/png'
    for (const scale of [1, 0.75, 0.5, 0.35, 0.25]) {
      const out = await encode(scale)
      if (out.byteLength <= maxBytes) return { bytes: out, mime: outMime }
    }
    return null
  } catch (error) {
    console.warn('[compact-picture] stored picture could not be fitted:', error instanceof Error ? error.message : String(error))
    return null
  }
}
