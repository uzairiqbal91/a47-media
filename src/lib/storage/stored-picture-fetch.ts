import type { SupabaseClient } from '@supabase/supabase-js'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { createServiceClient } from '@/lib/supabase/service'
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

const EXTENSION_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

function mimeOf(object: McImageObject, declared: string | undefined): string {
  const type = declared?.split(';')[0]?.trim()
  if (type && type !== 'application/octet-stream') return type
  return EXTENSION_MIME[object.path.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/jpeg'
}

/**
 * The object's bytes through the service client, or null (missing, too large, an error or the timeout). Never throws.
 *
 * `maxBytes` is checked after the download: unlike the link download, which stopped reading at 5 MB,
 * an over-cap object is read whole and then dropped (bounded by the timeout). Carousel slides are
 * ~2.5 MB; stored content references (`references/slide-N-content.png`) and hero pictures are often
 * over 5 MB and are dropped here, as before — see ENG-1660. Streaming with a byte cap
 * (`download().asStream()`) would stop reading them early.
 */
export async function downloadMcImage(
  object: McImageObject,
  options: { client?: SupabaseClient; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal | null } = {},
): Promise<{ bytes: Buffer; mime: string } | null> {
  try {
    const client = options.client ?? await createServiceClient()
    // The caller's own signal is its budget; without one, the downloader's 12 s.
    const signal = options.signal ?? AbortSignal.timeout(options.timeoutMs ?? STORED_PICTURE_TIMEOUT_MS)
    const { data, error } = await client.storage.from(object.bucket).download(object.path, undefined, { signal })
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

/** The stored Mission Control object behind `url`, unless ENG-588 is switched off. */
export function storedPictureObject(url: string): McImageObject | null {
  return mcImageLinksDisabled() ? null : mcImageObjectOf(url)
}

/**
 * {@link downloadImageAsBase64} for a link from our own stored rows: an `A47` / `hero-images` object
 * is read with the service client (same 5 MB cap, same null on failure); anything else is the SSRF-safe
 * download as before. Never falls back to the public link of a stored object.
 */
export async function downloadStoredImageAsBase64(url: string): Promise<{ base64: string; mime: string } | null> {
  const object = storedPictureObject(url)
  if (!object) return downloadImageAsBase64(url)
  const downloaded = await downloadMcImage(object, { maxBytes: STORED_PICTURE_MAX_BYTES })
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
