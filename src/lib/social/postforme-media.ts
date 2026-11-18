/**
 * Post for Me rejects a signed storage URL (a long `?token=` query) with a bare
 * Invalid Request, even when that URL itself returns the image. Their upload
 * endpoint gives back a public media URL with no query. That URL is what createPost gets.
 * The vendor client stays mocked in tests. This module does not call createPost.
 */

import { safeFetch } from '@/lib/net/safe-fetch'
import { prepareVendorMediaBytes, vendorReadCap } from '@/lib/social/instagram-feed-image'
import { createMediaUpload, uploadToSignedUrl, type PostMediaItem } from '@/lib/social/postforme-client'
import { vendorSignedDownloadAllowed } from '@/lib/social/prepare-media'
import { isOurPublicStorageUrl, isSignedVendorUrl } from '@/lib/social/vendor-media'

const PLACE_TIMEOUT_MS = 60_000
const MEDIA_PATH_ERROR = 'Cannot prepare media: storage path is missing'

function postForMeHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'postforme.dev' || host.endsWith('.postforme.dev')
  } catch {
    return false
  }
}

/** A URL Post for Me can store on the post: https, no query, on their host, not one of our storage pointers. */
export function vendorCanStore(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
    if (parsed.search || parsed.hash) return false
    if (!postForMeHost(url)) return false
    if (isOurPublicStorageUrl(url) || isSignedVendorUrl(url)) return false
    return true
  } catch {
    return false
  }
}

function refuseHop(url: string): void {
  if (!vendorSignedDownloadAllowed(url)) throw new Error(MEDIA_PATH_ERROR)
}

/** Read the body ourselves. Content-Length is ignored. Over the cap, stop. */
export async function readCapped(body: ReadableStream<Uint8Array>, cap: number): Promise<Uint8Array> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const step = await reader.read()
      if (step.done) break
      total += step.value.byteLength
      if (total > cap) {
        await reader.cancel().catch(() => undefined)
        throw new Error(MEDIA_PATH_ERROR)
      }
      chunks.push(step.value)
    }
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function placeIfSigned(url: string): Promise<string> {
  if (!isSignedVendorUrl(url)) return url
  refuseHop(url)
  let downloaded: Response
  try {
    downloaded = await safeFetch(
      url,
      { signal: AbortSignal.timeout(PLACE_TIMEOUT_MS) },
      { maxRedirects: 0, assertHopUrl: refuseHop },
    )
  } catch (error) {
    if (error instanceof Error && error.message === MEDIA_PATH_ERROR) throw error
    throw new Error(MEDIA_PATH_ERROR)
  }
  if (downloaded.status >= 300 && downloaded.status < 400) {
    await downloaded.body?.cancel().catch(() => undefined)
    throw new Error(MEDIA_PATH_ERROR)
  }
  if (!downloaded.ok || !downloaded.body) {
    await downloaded.body?.cancel().catch(() => undefined)
    throw new Error(MEDIA_PATH_ERROR)
  }
  const bytes = await readCapped(
    downloaded.body,
    vendorReadCap(downloaded.headers.get('content-type'), url),
  )
  const prepared = await prepareVendorMediaBytes(bytes, downloaded.headers.get('content-type'), url)
  const upload = await createMediaUpload()
  if (!vendorCanStore(upload.media_url)) throw new Error(MEDIA_PATH_ERROR)
  await uploadToSignedUrl(upload.upload_url, new Uint8Array(prepared.bytes), prepared.contentType)
  return upload.media_url
}

/**
 * Replace each signed storage URL with the public media URL Post for Me returned.
 * A URL that is already public is left as it is. Order is kept.
 */
export async function placeSignedMediaForVendor(items: readonly PostMediaItem[]): Promise<PostMediaItem[]> {
  const placed: PostMediaItem[] = []
  for (const item of items) {
    const url = await placeIfSigned(item.url)
    const thumbnail = item.thumbnail_url ? await placeIfSigned(item.thumbnail_url) : item.thumbnail_url
    placed.push({ ...item, url, ...(thumbnail ? { thumbnail_url: thumbnail } : {}) })
  }
  return placed
}
