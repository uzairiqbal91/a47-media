'use client'

/**
 * Client-side image preparation before upload. Re-encodes as a downscaled JPEG so the POST stays
 * well under Vercel's 4.5MB API body limit, and (optionally) center-crops to a target aspect.
 * HEIC is rejected up front (most browsers can't decode it) so the user gets a clear message.
 *
 * Two shapes, via `opts`:
 *  - AVATAR uploads (default): center-crop to a vertical 9:16 frame so HeyGen Avatar IV gets a true
 *    9:16 source and renders full-bleed vertical (a non-9:16 source is padded → looks "square").
 *  - BRAND REFERENCE uploads (`{ cropAspect: null }`): PRESERVE the source aspect — a reference image
 *    must keep its real composition; cropping it distorts what we're asking the model to echo.
 */

const TARGET_BYTES = 1.5 * 1024 * 1024
const DEFAULT_CROP_ASPECT = 9 / 16 // width / height — the avatar render frame
const DEFAULT_MAX_EDGE = 1280 // output long edge — plenty for a talking-head source
const QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5]

export interface CompressOptions {
  /**
   * Center-crop (cover) the source to this width/height ratio before encoding. `null` preserves the
   * source aspect (no crop). Default `9/16` (the avatar frame).
   */
  cropAspect?: number | null
  /** Longest output edge, in px (never upscales). Default `1280`. */
  maxEdge?: number
}

/** True if the file is HEIC/HEIF (ISO-BMFF `ftyp` box with a HEIC brand). */
export async function isHeicFile(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const ftyp = String.fromCharCode(...head.slice(4, 8))
  const brand = String.fromCharCode(...head.slice(8, 12))
  return ftyp === 'ftyp' && /heic|heif|mif1|msf1|hevc/.test(brand)
}

/**
 * Re-encode a selected image as a JPEG Blob, downscaled so the longest edge is
 * ≤ MAX_DIMENSION and the file is ~≤ TARGET_BYTES. Throws if the browser can't
 * decode the file (e.g. HEIC) so callers can show a friendly message.
 */
export async function compressToJpeg(file: File, opts: CompressOptions = {}): Promise<Blob> {
  const { cropAspect = DEFAULT_CROP_ASPECT, maxEdge = DEFAULT_MAX_EDGE } = opts
  const bitmap = await loadBitmap(file)
  const sw = bitmap.width
  const sh = bitmap.height

  // Source crop rectangle. With a target aspect, center-crop (cover) to it — keep full height and
  // crop the sides if it's too wide, or keep full width and crop top/bottom if too tall. With
  // `cropAspect: null`, take the whole frame (preserve the source aspect).
  let cropW = sw
  let cropH = sh
  if (cropAspect != null) {
    if (sw / sh > cropAspect) {
      cropW = Math.round(sh * cropAspect)
    } else {
      cropH = Math.round(sw / cropAspect)
    }
  }
  const cropX = Math.round((sw - cropW) / 2)
  const cropY = Math.round((sh - cropH) / 2)

  // Downscale so the longest edge is <= maxEdge (never upscale). For the default 9:16 crop the long
  // edge is the height, so this reproduces the old `min(cropH, 1280)` behavior exactly.
  const scale = Math.min(1, maxEdge / Math.max(cropW, cropH))
  const width = Math.max(1, Math.round(cropW * scale))
  const height = Math.max(1, Math.round(cropH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not supported in this browser')
  ctx.drawImage(bitmap as CanvasImageSource, cropX, cropY, cropW, cropH, 0, 0, width, height)
  if (bitmap instanceof ImageBitmap) bitmap.close()

  let last: Blob | null = null
  for (const quality of QUALITIES) {
    const blob = await toBlob(canvas, quality)
    if (blob.size <= TARGET_BYTES) return blob
    last = blob
  }
  return last as Blob
}

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if ('createImageBitmap' in window) {
    // Rejects on undecodable formats (HEIC on most browsers) — surfaces as an error.
    return createImageBitmap(file)
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Could not read this image'))
      img.src = url
    })
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('Image encoding failed'))),
      'image/jpeg',
      quality,
    )
  })
}
