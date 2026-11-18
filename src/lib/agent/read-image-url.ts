/**
 * read_image_url (plan 2026-07-22-004, U7/R18) — the re-host half.
 *
 * The agent can point at an image on the open web and get it read. The external URL is NEVER
 * handed to the vision model directly: hotlink-protected hosts (Pinterest & co.) 403 a
 * datacenter fetch, and an attacker-influenced URL must cross our SSRF boundary before anything
 * trusts it. So the image is fetched HERE (defeating the 403), validated as a real raster, and
 * re-hosted into the workspace's transient own-storage bucket — which the native generation
 * path already trusts (`isAllowedImageHost`) and the workspace reference guard accepts, so the
 * same re-hosted image can steer a later `generate_full_pipeline` as a reference.
 *
 * ─── The 403 defeat (the plan's open question, settled) ───
 *
 * Hotlink protection keys on the request, not the URL: no Referer + a datacenter UA is what
 * gets the 403. Attempt 1 replays a browser request (real UA, `Referer` of the image's own
 * origin, an image Accept). Attempt 2 falls back to the Googlebot UA, which image hosts
 * whitelist because they want the indexing. Both attempts go through `safeFetch` — the
 * private-IP denylist + per-redirect re-validation apply to every hop, so the spoofed headers
 * never widen the SSRF surface. (The Apify route was rejected: a whole scraping run to fetch
 * one image is latency + a vendor dependency for a problem two header sets solve.)
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { isFacebookCdnHost } from '@/lib/net/social-hosts'
import { safeFetch } from '@/lib/net/safe-fetch'
import { viewerMayReadMcImage } from '@/lib/storage/authorize-mc-image'
import type { McImageObject } from '@/lib/storage/mc-image-object'
import { downloadMcImage, storedPictureObject } from '@/lib/storage/stored-picture-fetch'
import { MAX_CHAT_ATTACHMENT_BYTES, sniffRasterImage } from './chat-attachments'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  transientAttachmentPath,
} from '@/lib/workspace/workspace-references'
import { READ_IMAGE_URL_CREDIT_COST } from './tool-costs'

/** Metered per call, before the vision request (KTD4). */
export { READ_IMAGE_URL_CREDIT_COST }

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const GOOGLEBOT_UA = 'Googlebot-Image/1.0'

export type RehostErrorCode =
  | 'invalid_url'
  | 'blocked' // SSRF denylist (private/reserved target)
  | 'fetch_failed' // non-ok from the origin, both header sets
  | 'not_an_image' // fetched, but not a raster we accept (HTML error page, SVG, …)
  | 'too_large'
  | 'store_failed'
  | 'not_allowed' // a Mission Control picture the acting person may not see

export class RehostError extends Error {
  constructor(
    public readonly code: RehostErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RehostError'
  }
}

export interface RehostedImage {
  /** Normalized `{bucket}/{path}` — the durable reference token. */
  path: string
  /** Object path inside the bucket. */
  objectPath: string
  mime: string
  bytes: number
}

const IMAGE_ACCEPT = 'image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5'

async function fetchWithHeaderSets(
  url: string,
  connectTimeIpCheck: boolean,
  pageReferer?: string,
): Promise<Response> {
  const origin = new URL(url).origin
  const facebookCdn = isFacebookCdnHost(url)
  const firstReferer = facebookCdn
    ? (pageReferer || 'https://www.facebook.com/')
    : `${origin}/`
  const attempts: HeadersInit[] = [
    {
      'user-agent': BROWSER_UA,
      referer: firstReferer,
      // No `image/avif`: the byte check below cannot read AVIF, and a CDN that picks the format from
      // this header (Cloudinary f_auto, imgix auto=format) would otherwise send nothing usable.
      accept: IMAGE_ACCEPT,
    },
  ]
  if (facebookCdn && pageReferer && pageReferer !== 'https://www.facebook.com/') {
    attempts.push({
      'user-agent': BROWSER_UA,
      referer: 'https://www.facebook.com/',
      accept: IMAGE_ACCEPT,
    })
  }
  attempts.push({ 'user-agent': GOOGLEBOT_UA, accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8' })
  let lastResponse: Response | null = null
  for (const headers of attempts) {
    const res = await safeFetch(url, { headers, signal: AbortSignal.timeout(15_000) }, { connectTimeIpCheck })
    if (res.ok) return res
    lastResponse = res
    // Only a 403/401 earns the next header set; a 404 is a 404 however you ask.
    // ENG-1118 — Facebook CDN often answers a CDN-origin Referer with HTTP 400, not 403.
    if (res.status !== 403 && res.status !== 401 && !(facebookCdn && res.status === 400)) break
  }
  throw new RehostError(
    'fetch_failed',
    `The image host refused the fetch (HTTP ${lastResponse?.status ?? 'unknown'})`,
  )
}

/**
 * Fetch an external image, defeating hotlink 403s, with a hard size cap, and prove by its bytes that
 * it is a raster image. Throws {@link RehostError} with a typed code. Shared by the chat's
 * `read_image_url` and Studio's link reader (ENG-829), which store the bytes in different buckets.
 */
export async function fetchExternalImageBytes(
  url: string,
  /** `connectTimeIpCheck`: for an address a web page supplied (see `SafeFetchOptions`). */
  opts: { connectTimeIpCheck?: boolean; referer?: string } = {},
): Promise<{ buffer: Buffer; mime: string; ext: string }> {
  let parsed: URL
  try {
    parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad protocol')
  } catch {
    throw new RehostError('invalid_url', 'That is not a valid http(s) image URL')
  }

  let res: Response
  try {
    res = await fetchWithHeaderSets(url, opts.connectTimeIpCheck ?? false, opts.referer)
  } catch (e) {
    if (e instanceof RehostError) throw e
    // safeFetch throws on an SSRF rejection — that is a REFUSAL, not a crash.
    throw new RehostError('blocked', (e as Error).message)
  }

  // Stream the body with a HARD running cap. Buffering `res.arrayBuffer()` first and checking the
  // size after would let a hostile host (a multi-hundred-MB body inside the 15s window, or a small
  // `Content-Encoding: gzip` bomb that undici auto-inflates) OOM the function BEFORE the check ever
  // runs. Mirror `downloadImageAsBase64` (safe-fetch.ts): accumulate, cancel the instant we exceed
  // the cap. `read_image_url` is a default-enabled tool, so any authenticated actor can point it here.
  const reader = res.body?.getReader()
  if (!reader) throw new RehostError('fetch_failed', 'The image host returned an empty body')
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.length
    if (total > MAX_CHAT_ATTACHMENT_BYTES) {
      await reader.cancel()
      throw new RehostError('too_large', 'That image is over 10MB')
    }
    chunks.push(value)
  }
  const buffer = Buffer.concat(chunks)
  if (buffer.byteLength === 0) throw new RehostError('fetch_failed', 'The image host returned an empty body')

  // The BYTES decide. Hotlink protection often answers a "successful" fetch with an HTML
  // interstitial — content-type lies, magic bytes don't. SVG stays rejected here too.
  const sniffed = sniffRasterImage(buffer)
  if (!sniffed) {
    throw new RehostError('not_an_image', 'That URL did not return a supported image (PNG, JPEG, WebP, or GIF)')
  }
  return { buffer, mime: sniffed.mime, ext: sniffed.ext }
}

/**
 * A picture link a person gave, read for that person: one of our own stored Mission Control pictures
 * (public or signed link) privately with the service client, only if they may see it; any other link
 * through the SSRF-safe fetch. Either way the bytes must be a PNG, JPEG, GIF or WebP (never SVG or a
 * page) and at most 10 MB. Throws `RehostError`. ENG-2131: also my_brand's logo reader.
 */
export async function readPictureForActor(
  client: SupabaseClient,
  url: string,
  actorUserId: string,
  opts: { referer?: string } = {},
): Promise<{ buffer: Buffer; mime: string; ext: string }> {
  const stored = storedPictureObject(url)
  return stored
    ? readStoredMcImage(client, stored, actorUserId)
    : fetchExternalImageBytes(url, { referer: opts.referer })
}

/**
 * ENG-588 — a Mission Control picture (`A47`, `hero-images`) of our own project, pasted into chat.
 * Its stored `/object/public/` link dies when the buckets go private, so it is read with the service
 * client instead, and only for a person who may see the picture's run (the same rule as the piece
 * detail and `/api/media/download`). The bytes still pass the raster check and the size cap.
 */
async function readStoredMcImage(
  client: SupabaseClient,
  object: McImageObject,
  actorUserId: string,
): Promise<{ buffer: Buffer; mime: string; ext: string }> {
  if (!(await viewerMayReadMcImage(client, actorUserId, object))) {
    throw new RehostError('not_allowed', 'That picture belongs to a piece you cannot open')
  }
  const downloaded = await downloadMcImage(object, { client, timeoutMs: 15_000 })
  if (!downloaded) throw new RehostError('fetch_failed', 'The stored picture could not be read')
  if (downloaded.bytes.byteLength > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new RehostError('too_large', 'That image is over 10MB')
  }
  const sniffed = sniffRasterImage(downloaded.bytes)
  if (!sniffed) {
    throw new RehostError('not_an_image', 'That URL did not return a supported image (PNG, JPEG, WebP, or GIF)')
  }
  return { buffer: downloaded.bytes, mime: sniffed.mime, ext: sniffed.ext }
}

/**
 * Fetch an external image (defeating hotlink 403s) and store it workspace-scoped in the
 * transient bucket. Throws {@link RehostError} with a typed code — the tool maps those to
 * operator-readable refusals (a `blocked` URL is a refusal, never a crash).
 *
 * With `actorUserId`, a link to one of our own Mission Control pictures is read privately for that
 * person instead of being fetched by its public link (ENG-588).
 */
export async function rehostExternalImage(
  client: SupabaseClient,
  url: string,
  workspaceId: string,
  opts: { referer?: string; actorUserId?: string } = {},
): Promise<RehostedImage> {
  const { buffer, mime, ext } = opts.actorUserId
    ? await readPictureForActor(client, url, opts.actorUserId, { referer: opts.referer })
    : await fetchExternalImageBytes(url, { referer: opts.referer })
  const objectPath = transientAttachmentPath(workspaceId, ext)
  const { error: uploadError } = await client.storage
    .from(TRANSIENT_ATTACHMENT_BUCKET)
    .upload(objectPath, buffer, { contentType: mime, upsert: false })
  if (uploadError) {
    throw new RehostError('store_failed', uploadError.message)
  }

  return {
    path: `${TRANSIENT_ATTACHMENT_BUCKET}/${objectPath}`,
    objectPath,
    mime,
    bytes: buffer.byteLength,
  }
}
