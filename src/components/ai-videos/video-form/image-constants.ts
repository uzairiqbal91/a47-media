import { HEIC_ACCEPT, looksLikeHeicFile } from '@/lib/media/heic-shared'

// ── Image constraints (shared by VideoGeneratorForm upload paths) ──

export const MIN_IMAGE_PX = 300
export const MAX_IMAGE_PX = 6000
export const MAX_FILE_SIZE_MB_BYTEPLUS = 4
/** Seedance / BytePlus stills. Signed PUT bypasses the 4.5 MB Vercel body limit. */
export const MAX_FILE_SIZE_MB_SEEDANCE = 10
export const MAX_FILE_SIZE_MB_DASHSCOPE = 10
/** Current application ceiling for Wan image uploads (not the provider API maximum). */
export const MAX_FILE_SIZE_MB_WAN = 4
/** HEIC is converted to JPEG by the upload route (ENG-1117). */
export const ACCEPTED_IMAGE_TYPES = `image/jpeg,image/png,image/webp,${HEIC_ACCEPT}`
export const ACCEPTED_VIDEO_TYPES = 'video/mp4,video/quicktime,.mp4,.mov'
export const ACCEPTED_AUDIO_TYPES = 'audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav'

/**
 * Validate an uploaded image's pixel dimensions against the min/max bounds.
 * Loads the file into an offscreen <img> to read naturalWidth/Height.
 * A HEIC photo passes unmeasured: most browsers cannot decode it, and the upload route stores it as
 * a JPEG of at most 4096 px on its long edge, inside these bounds for any phone photo (ENG-1117).
 */
export function validateImageDimensions(file: File): Promise<{ valid: boolean; error?: string; width?: number; height?: number }> {
  if (looksLikeHeicFile(file)) return Promise.resolve({ valid: true })
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      const { naturalWidth: w, naturalHeight: h } = img
      if (w < MIN_IMAGE_PX || h < MIN_IMAGE_PX) {
        resolve({ valid: false, error: `Image too small (${w}×${h}). Minimum ${MIN_IMAGE_PX}×${MIN_IMAGE_PX} pixels required.` })
      } else if (w > MAX_IMAGE_PX || h > MAX_IMAGE_PX) {
        resolve({ valid: false, error: `Image too large (${w}×${h}). Maximum ${MAX_IMAGE_PX}×${MAX_IMAGE_PX} pixels allowed.` })
      } else {
        resolve({ valid: true, width: w, height: h })
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve({ valid: false, error: 'Could not read image. Please use a JPEG or PNG file.' })
    }
    img.src = url
  })
}
