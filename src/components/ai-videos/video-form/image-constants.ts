// ── Image constraints (shared by VideoGeneratorForm upload paths) ──

export const MIN_IMAGE_PX = 300
export const MAX_IMAGE_PX = 6000
export const MAX_FILE_SIZE_MB_BYTEPLUS = 4
export const MAX_FILE_SIZE_MB_DASHSCOPE = 10
export const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp'

/**
 * Validate an uploaded image's pixel dimensions against the min/max bounds.
 * Loads the file into an offscreen <img> to read naturalWidth/Height.
 */
export function validateImageDimensions(file: File): Promise<{ valid: boolean; error?: string }> {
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
        resolve({ valid: true })
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve({ valid: false, error: 'Could not read image. Please use a JPEG or PNG file.' })
    }
    img.src = url
  })
}
