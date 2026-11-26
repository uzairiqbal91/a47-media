/**
 * ENG-1117 — iPhone photos arrive as HEIC. The image models' reference fetch does not reliably
 * decode HEIC (see `sniffRasterImage` in `src/lib/agent/chat-attachments.ts`), and the storage
 * buckets accept only JPEG, PNG, WebP and GIF, so a HEIC upload is converted to JPEG on arrival
 * and only the JPEG is stored.
 *
 * The bundled `sharp` build has no HEVC decoder (it reads AVIF only), so `heic-decode` (libheif
 * compiled to WebAssembly) reads the picture and `sharp` writes the JPEG.
 */

import sharp from 'sharp'
import { HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES } from './heic-shared'

export { HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES }

/** Long edge of the stored JPEG: what every model and Studio's reference bound accept. */
export const HEIC_JPEG_MAX_EDGE = 4096
const JPEG_QUALITY = 88

export const HEIC_UNREADABLE_MESSAGE = 'We couldn’t read that HEIC photo. It may be damaged. Export it as a JPEG and try again.'

/** The person's file could not be read: shown to them as it is, never a failure of ours. */
export class HeicUnreadable extends Error {
  constructor(message = HEIC_UNREADABLE_MESSAGE) {
    super(message)
    this.name = 'HeicUnreadable'
  }
}

// HEIF still-image brands (ISO/IEC 23008-12). `mif1`/`msf1` are generic and also head some AVIF
// files, so an `avif`/`avis` compatible brand rules those out.
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1'])

/** True when the bytes are a HEIC/HEIF picture (an ISO-BMFF `ftyp` box with a HEIF brand). */
export function isHeicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false
  const ascii = (from: number) => String.fromCharCode(bytes[from], bytes[from + 1], bytes[from + 2], bytes[from + 3])
  if (ascii(4) !== 'ftyp') return false
  if (!HEIC_BRANDS.has(ascii(8))) return false
  const boxSize = Math.min(bytes.length, ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0)
  // Compatible brands start after the 4-byte minor version.
  for (let at = 16; at + 4 <= boxSize; at += 4) {
    const brand = ascii(at)
    if (brand === 'avif' || brand === 'avis') return false
  }
  return true
}

/**
 * The HEIC picture as an upright JPEG, at most 4096 px on its long edge. Throws `HeicUnreadable`
 * when the bytes are not a HEIC picture libheif can read (a corrupt or truncated file).
 */
export async function heicToJpeg(bytes: Uint8Array): Promise<{ bytes: Buffer; width: number; height: number }> {
  if (!isHeicBytes(bytes)) throw new HeicUnreadable()
  const { default: decode } = await import('heic-decode')
  let image: Awaited<ReturnType<typeof decode>>
  try {
    // libheif applies the photo's rotation and mirroring while decoding, so the pixels are upright.
    image = await decode({ buffer: bytes })
  } catch {
    throw new HeicUnreadable()
  }
  const { width, height, data } = image
  if (!width || !height || data.byteLength !== width * height * 4) throw new HeicUnreadable()
  const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const { data: jpeg, info } = await sharp(raw, { raw: { width, height, channels: 4 } })
    .resize({ width: HEIC_JPEG_MAX_EDGE, height: HEIC_JPEG_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    .toBuffer({ resolveWithObject: true })
  return { bytes: jpeg, width: info.width, height: info.height }
}
