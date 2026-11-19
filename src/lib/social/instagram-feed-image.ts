/**
 * Instagram feed pictures must be JPEG, between 4:5 and 1.91:1, and at most 8 MB.
 * Every slide uses the same rule: center-crop to 4:5, then scale to 1080x1350.
 * A 3:4 slide loses a strip at the top and bottom. A square loses a strip on each side.
 * A picture that is already 4:5 is only scaled. Nothing is padded.
 */

import sharp from 'sharp'

export const INSTAGRAM_FEED_WIDTH = 1080
export const INSTAGRAM_FEED_HEIGHT = 1350
export const INSTAGRAM_IMAGE_BYTE_CAP = 8 * 1024 * 1024
/** Reels and other video files. Images stay on the 8 MB cap. */
export const INSTAGRAM_VIDEO_BYTE_CAP = 100 * 1024 * 1024

const MEDIA_PATH_ERROR = 'Cannot prepare media: storage path is missing'
const MAX_INPUT_PIXELS = 40_000_000

export type PreparedVendorBytes = {
  bytes: Buffer
  contentType: 'image/jpeg' | 'video/mp4' | 'video/quicktime'
}

function looksLikeHtml(bytes: Uint8Array): boolean {
  const sample = Buffer.from(bytes.subarray(0, 64)).toString('utf8').trim().toLowerCase()
  return sample.startsWith('<!doctype') || sample.startsWith('<html') || sample.startsWith('<svg') || sample.startsWith('<?xml')
}

function sniffedImage(bytes: Uint8Array): 'jpeg' | 'png' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  return null
}

function headerType(header: string | null): string {
  return header?.split(';')[0]?.trim().toLowerCase() ?? ''
}

function pathnameExt(url: string): string | null {
  try {
    const path = new URL(url).pathname.toLowerCase()
    const slash = path.lastIndexOf('/')
    const name = slash >= 0 ? path.slice(slash + 1) : path
    const dot = name.lastIndexOf('.')
    if (dot <= 0 || dot === name.length - 1) return null
    return name.slice(dot + 1)
  } catch {
    return null
  }
}

/** ftyp at byte 4. Brand `qt  ` is QuickTime. A query string never counts. */
function containerBrand(bytes: Uint8Array): 'mov' | 'mp4' | null {
  if (bytes.length < 8) return null
  if (bytes[4] !== 0x66 || bytes[5] !== 0x74 || bytes[6] !== 0x79 || bytes[7] !== 0x70) return null
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'qt  ') return 'mov'
  return 'mp4'
}

function videoType(url: string, bytes: Uint8Array): 'video/mp4' | 'video/quicktime' | null {
  const ext = pathnameExt(url)
  if (ext !== 'mp4' && ext !== 'mov') return null
  const brand = containerBrand(bytes)
  if (!brand) return null
  if (ext === 'mov' || brand === 'mov') return 'video/quicktime'
  return 'video/mp4'
}

/**
 * Cap chosen before any byte is read.
 * The 100 MB cap is only a `.mp4` or `.mov` pathname.
 * Every other path stays on 8 MB, even when the header says video or the query says .mp4.
 */
export function vendorReadCap(_header: string | null, url: string): number {
  const ext = pathnameExt(url)
  if (ext === 'mp4' || ext === 'mov') return INSTAGRAM_VIDEO_BYTE_CAP
  return INSTAGRAM_IMAGE_BYTE_CAP
}

/**
 * Turn downloaded bytes into a file Instagram can take.
 * Images are center-cropped to 1080x1350 JPEG. Video is passed through when the type is one we post.
 * HTML, and any other type, is refused.
 */
export async function prepareVendorMediaBytes(
  bytes: Uint8Array,
  header: string | null,
  url: string,
): Promise<PreparedVendorBytes> {
  const declared = headerType(header)
  if (declared === 'text/html' || declared === 'application/xhtml+xml' || looksLikeHtml(bytes)) {
    throw new Error(MEDIA_PATH_ERROR)
  }
  const image = sniffedImage(bytes)
  if (image) {
    if (declared && declared !== 'image/png' && declared !== 'image/jpeg' && declared !== 'image/jpg') {
      throw new Error(MEDIA_PATH_ERROR)
    }
    if ((image === 'png' && declared === 'image/jpeg') || (image === 'jpeg' && declared === 'image/png')) {
      throw new Error(MEDIA_PATH_ERROR)
    }
    if (bytes.byteLength > INSTAGRAM_IMAGE_BYTE_CAP) throw new Error(MEDIA_PATH_ERROR)
    return { bytes: await fitInstagramFeedImage(bytes), contentType: 'image/jpeg' }
  }
  const video = videoType(url, bytes)
  if (video) {
    if (bytes.byteLength > INSTAGRAM_VIDEO_BYTE_CAP) throw new Error(MEDIA_PATH_ERROR)
    return { bytes: Buffer.from(bytes), contentType: video }
  }
  throw new Error(MEDIA_PATH_ERROR)
}

/** Center-crop to 4:5 and scale to 1080x1350 JPEG. Refuses a file sharp cannot read. */
export async function fitInstagramFeedImage(bytes: Uint8Array): Promise<Buffer> {
  if (bytes.byteLength === 0 || bytes.byteLength > INSTAGRAM_IMAGE_BYTE_CAP) {
    throw new Error(MEDIA_PATH_ERROR)
  }
  try {
    const source = sharp(bytes, { failOn: 'error', animated: false, limitInputPixels: MAX_INPUT_PIXELS })
    const meta = await source.metadata()
    if (!meta.width || !meta.height) throw new Error(MEDIA_PATH_ERROR)
    const fitted = await sharp(bytes, { failOn: 'error', animated: false, limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(INSTAGRAM_FEED_WIDTH, INSTAGRAM_FEED_HEIGHT, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 90 })
      .toBuffer()
    if (fitted.byteLength === 0 || fitted.byteLength > INSTAGRAM_IMAGE_BYTE_CAP) {
      throw new Error(MEDIA_PATH_ERROR)
    }
    return fitted
  } catch (error) {
    if (error instanceof Error && error.message === MEDIA_PATH_ERROR) throw error
    throw new Error(MEDIA_PATH_ERROR)
  }
}
