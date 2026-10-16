import sharp from 'sharp'
import { MAX_REFERENCE_IMAGE_SIZE } from '@/lib/ai/ai-image-models'
import { isOwnAiImageReferenceUrl } from '@/lib/ai/upload-url-guard'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

const REFERENCE_DOWNLOAD_TIMEOUT_MS = 5_000

/** Shared server-side raster transformation for bounded Auto router context. */
export async function createAutoReferenceThumbnail(original: Buffer): Promise<Buffer> {
  return sharp(original)
    .rotate()
    .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 70 })
    .toBuffer()
}

export type AutoImageReferencePreparation =
  | { ok: true; thumbnails: string[] }
  | { ok: false; reason: 'unsafe_reference' | 'download_failed' | 'image_processing_failed' }

async function downloadBounded(url: string): Promise<Buffer> {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(REFERENCE_DOWNLOAD_TIMEOUT_MS),
  })
  if (!response.ok || !response.body) throw new Error('Reference download failed')

  const contentLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_REFERENCE_IMAGE_SIZE) {
    await response.body.cancel()
    throw new Error('Reference download exceeds byte ceiling')
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > MAX_REFERENCE_IMAGE_SIZE) {
        await reader.cancel()
        throw new Error('Reference download exceeds byte ceiling')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), totalBytes)
}

/** Validate every reference before any network access, then create small ordered router inputs. */
export async function prepareAutoImageReferenceThumbnails(
  urls: readonly string[],
  userId: string,
): Promise<AutoImageReferencePreparation> {
  if (!urls.every(url => isOwnAiImageReferenceUrl(url, userId))) {
    return { ok: false, reason: 'unsafe_reference' }
  }

  const thumbnails: string[] = []
  for (const url of urls) {
    let original: Buffer
    try {
      // The image bucket is private: a public-shaped link answers 400, so sign it first.
      original = await downloadBounded(await studioUrlForVendorFetch(url))
    } catch {
      return { ok: false, reason: 'download_failed' }
    }

    try {
      const thumbnail = await createAutoReferenceThumbnail(original)
      thumbnails.push(`data:image/jpeg;base64,${thumbnail.toString('base64')}`)
    } catch {
      return { ok: false, reason: 'image_processing_failed' }
    }
  }

  return { ok: true, thumbnails }
}
