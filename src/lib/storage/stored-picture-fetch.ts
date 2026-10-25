import type { SupabaseClient } from '@supabase/supabase-js'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { createServiceClient } from '@/lib/supabase/service'
import { fitPictureUnder } from '@/lib/storage/compact-picture'
import { mcImageLinksDisabled, mcImageObjectOf, type McImageObject } from '@/lib/storage/mc-image-object'

/**
 * ENG-588 step 1b — our own server reading a Mission Control picture (`A47`, `hero-images`) by the
 * link stored on its row. The buckets are still public, but they are going private, and then the
 * stored `/object/public/` link answers 400. So the object is read with the service client
 * (`download()`): no link leaves the server, and nothing is stored.
 *
 * Use these ONLY for links our pipeline wrote to our own rows (a slide, a deck anchor, a clean
 * background, a hero picture). They are not run-scoped (ENG-588 step 1a scopes what a RESPONSE may
 * sign): the path was written by our own render, so reading it on the server's behalf is what the
 * server already did over the public link. A link a web page served goes through the plain SSRF-safe
 * fetch and dies at the flip like any copied link. A link pasted into chat (`read_image_url`) is read
 * with `downloadMcImage` only after `viewerMayReadMcImage` says that person may see it.
 *
 * Any other link (another host, another bucket, a legacy path) is fetched exactly as before.
 * `MC_IMAGE_SIGNED_LINKS=0` turns the service read off.
 */

/** As `downloadImageAsBase64`, whose 12 s budget and 5 MB cap (`MAX_IMAGE_SIZE`) it keeps. */
export const STORED_PICTURE_TIMEOUT_MS = 12_000
export const STORED_PICTURE_MAX_BYTES = 5 * 1024 * 1024
/**
 * ENG-1660 — how much of one of our own stored pictures is read before it is made to fit a reader's
 * cap. The largest stored picture on production (25 Oct) was a 59 MB content reference.
 */
export const STORED_PICTURE_READ_MAX_BYTES = 64 * 1024 * 1024

const EXTENSION_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  heic: 'image/heic',
}

/** The type its extension names, or null for one we do not know. */
function extensionMime(object: McImageObject): string | null {
  return EXTENSION_MIME[object.path.split('.').pop()?.toLowerCase() ?? ''] ?? null
}

function mimeOf(object: McImageObject, declared: string | undefined): string {
  const type = declared?.split(';')[0]?.trim()
  if (type && type !== 'application/octet-stream') return type
  return extensionMime(object) ?? 'image/jpeg'
}

/** A streamed object's type has no storage header: what it is when neither its bytes nor its extension say. */
const UNKNOWN_MIME = 'application/octet-stream'

/** The picture type its first bytes say it is, or null. PURE. */
function sniffedMime(head: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to))
  if (head.length >= 8 && head[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (head.length >= 4 && ascii(0, 4) === 'GIF8') return 'image/gif'
  return null
}

/** The stream read to its end, or null as soon as it passes `maxBytes` (reading stops there). */
async function readCapped(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Buffer | null> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

type StreamedDownload = PromiseLike<{ data: ReadableStream<Uint8Array> | null; error: { message?: string } | null }>

/**
 * The object's bytes through the service client, or null (missing, too large, an error or the timeout). Never throws.
 *
 * With `maxBytes`, the object is streamed and reading stops as soon as it passes the cap (ENG-1660);
 * its type is then read off its first bytes, else its extension. A storage client without streamed
 * downloads is read whole and checked afterwards, as before.
 */
export async function downloadMcImage(
  object: McImageObject,
  options: { client?: SupabaseClient; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal | null } = {},
): Promise<{ bytes: Buffer; mime: string } | null> {
  try {
    const client = options.client ?? await createServiceClient()
    // The caller's own signal is its budget; without one, the downloader's 12 s.
    const signal = options.signal ?? AbortSignal.timeout(options.timeoutMs ?? STORED_PICTURE_TIMEOUT_MS)
    const download = client.storage.from(object.bucket).download(object.path, undefined, { signal })
    const asStream = (download as { asStream?: () => StreamedDownload }).asStream
    if (options.maxBytes !== undefined && typeof asStream === 'function') {
      const { data, error } = await asStream.call(download)
      if (error || !data) {
        console.warn('[stored-picture-fetch] service download failed', { bucket: object.bucket, error: error?.message ?? 'no data' })
        return null
      }
      const bytes = await readCapped(data, options.maxBytes)
      if (!bytes) {
        // Bucket and cap only: never the path or a link.
        console.warn('[stored-picture-fetch] stored picture is over the read cap', { bucket: object.bucket, maxBytes: options.maxBytes })
        return null
      }
      if (bytes.byteLength === 0) return null
      // Not a picture we can name: the callers' "is it a picture" checks (WordPress) refuse it.
      return { bytes, mime: sniffedMime(bytes.subarray(0, 12)) ?? extensionMime(object) ?? UNKNOWN_MIME }
    }
    const { data, error } = await download
    if (error || !data) {
      // Bucket and status only: never the path or a link.
      console.warn('[stored-picture-fetch] service download failed', { bucket: object.bucket, error: error?.message ?? 'no data' })
      return null
    }
    const bytes = Buffer.from(await data.arrayBuffer())
    if (bytes.byteLength === 0) return null
    if (options.maxBytes !== undefined && bytes.byteLength > options.maxBytes) return null
    return { bytes, mime: mimeOf(object, data.type) }
  } catch (error) {
    console.warn('[stored-picture-fetch] service download failed', { bucket: object.bucket, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/**
 * ENG-1660 — one of our own stored pictures for a reader that takes at most `maxBytes` (5 MB by
 * default): streamed up to {@link STORED_PICTURE_READ_MAX_BYTES}, then, when it is over the reader's
 * cap, re-encoded at the same size (scaled down only if that is not enough; `fitPictureUnder`).
 * Before this, a stored cover or content reference over 5 MB came back null, with no error shown, to
 * every reader with the cap. Null when it cannot be read or made to fit.
 */
export async function downloadMcImageWithin(
  object: McImageObject,
  options: { client?: SupabaseClient; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal | null } = {},
): Promise<{ bytes: Buffer; mime: string } | null> {
  const maxBytes = options.maxBytes ?? STORED_PICTURE_MAX_BYTES
  const downloaded = await downloadMcImage(object, { ...options, maxBytes: Math.max(maxBytes, STORED_PICTURE_READ_MAX_BYTES) })
  if (!downloaded) return null
  if (downloaded.bytes.byteLength <= maxBytes) return downloaded
  const fitted = await fitPictureUnder(downloaded.bytes, downloaded.mime, maxBytes)
  // Bucket and size only: never the path or a link.
  if (!fitted) console.warn('[stored-picture-fetch] stored picture could not be made to fit', { bucket: object.bucket, bytes: downloaded.bytes.byteLength })
  return fitted
}

/** The stored Mission Control object behind `url`, unless ENG-588 is switched off. */
export function storedPictureObject(url: string): McImageObject | null {
  return mcImageLinksDisabled() ? null : mcImageObjectOf(url)
}

/**
 * {@link downloadImageAsBase64} for a link from our own stored rows: an `A47` / `hero-images` object
 * is read with the service client and comes back within the same 5 MB (a larger one re-encoded to
 * fit, ENG-1660; null only when it cannot be read or fitted); anything else is the SSRF-safe download
 * as before. Never falls back to the public link of a stored object.
 */
export async function downloadStoredImageAsBase64(url: string): Promise<{ base64: string; mime: string } | null> {
  const object = storedPictureObject(url)
  if (!object) return downloadImageAsBase64(url)
  const downloaded = await downloadMcImageWithin(object, { maxBytes: STORED_PICTURE_MAX_BYTES })
  return downloaded ? { base64: downloaded.bytes.toString('base64'), mime: downloaded.mime } : null
}

/**
 * `fetcher(url, init)` for a link from our own stored rows, as a `Response`: an `A47` / `hero-images`
 * object comes from the service client (a 200 with its bytes, or a 502 when it cannot be read — never
 * the public link); anything else is `fetcher` as before. `init.signal` bounds the service read too.
 */
export async function fetchStoredPicture(
  url: string,
  init: RequestInit,
  fetcher: (url: string, init: RequestInit) => Promise<Response>,
): Promise<Response> {
  const object = storedPictureObject(url)
  if (!object) return fetcher(url, init)
  const downloaded = await downloadMcImage(object, { signal: init.signal })
  if (!downloaded) return new Response(null, { status: 502, statusText: 'Stored picture could not be read' })
  return new Response(new Uint8Array(downloaded.bytes), {
    status: 200,
    headers: { 'content-type': downloaded.mime, 'content-length': String(downloaded.bytes.byteLength) },
  })
}
