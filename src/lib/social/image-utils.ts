import sharp from 'sharp'

/**
 * Download an image from a URL and return it as a Buffer.
 * Used by social posting routes that need raw binary data (e.g. LinkedIn).
 */
export async function downloadImageBuffer(imageUrl: string): Promise<Buffer> {
  const res = await fetch(imageUrl)
  if (!res.ok) {
    throw new Error(`Failed to download image: ${res.status} ${res.statusText}`)
  }

  const arrayBuffer = await res.arrayBuffer()
  return Buffer.from(arrayBuffer)
}

/**
 * Ensure the given image URL resolves to JPEG bytes.
 *
 * - If the source is already JPEG, returns the original buffer.
 * - If PNG/WebP/etc, converts to high-quality JPEG via sharp.
 */
export async function ensureJpeg(imageUrl: string): Promise<Buffer> {
  const buffer = await downloadImageBuffer(imageUrl)
  const image = sharp(buffer)
  const metadata = await image.metadata()

  if (metadata.format === 'jpeg' || metadata.format === 'jpg') {
    return buffer
  }

  return image.jpeg({ quality: 90 }).toBuffer()
}

