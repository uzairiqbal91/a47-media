/**
 * ENG-1117 — HEIC rules shared by the browser and the server. The server converts a HEIC photo to
 * JPEG on arrival (`src/lib/media/heic.ts`); the storage buckets never take HEIC itself, so a HEIC
 * photo always goes through a form upload, which Vercel caps at 4.5 MB per request.
 */

export const HEIC_UPLOAD_MAX_BYTES = 4 * 1024 * 1024

export const HEIC_TOO_BIG_MESSAGE =
  'HEIC photos can be up to 4 MB. Export this one as a JPEG, or on iPhone choose Settings > Camera > Formats > Most Compatible.'

/** HEIC or HEIF by the browser's type or, when the browser gave none (common on Windows), its name. */
export function looksLikeHeicFile(file: { name?: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase()
  if (type === 'image/heic' || type === 'image/heif' || type === 'image/heic-sequence' || type === 'image/heif-sequence') return true
  return /\.(heic|heif)$/i.test(file.name ?? '')
}

/** What a file picker should offer for a HEIC photo, next to the JPEG, PNG and WebP types. */
export const HEIC_ACCEPT = 'image/heic,image/heif,.heic,.heif'
