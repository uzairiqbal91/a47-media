import sharp from 'sharp'
import { downloadImageAsBase64, MAX_IMAGE_SIZE, safeFetch } from '@/lib/net/safe-fetch'

/**
 * Source-photo validation — decides whether a candidate `og:image` URL downloads to a REAL, hero-usable
 * article photo (versus a logo / share-icon / placeholder). Kept in its own leaf module (only `sharp`
 * + the SSRF-safe downloader) so the lightweight HTML-scraping `source-image.ts` cascade can call it
 * WITHOUT transitively pulling in the heavy hero-render dependencies (Seedream client, satori, supabase)
 * that live in `hero-image.ts`.
 */

/**
 * Smallest source photo we'll accept as a hero. og:image standards are ≥1200×630, but many are
 * 600×315; anything below this is almost certainly a logo, favicon, tracking pixel or sprite — not
 * an article photo — so we skip it and let the cascade/AI fallback take over. Guards against
 * upscaling a tiny image into a blurry 2880×2160 hero.
 */
export const MIN_SOURCE_WIDTH = 600
export const MIN_SOURCE_HEIGHT = 300
/**
 * ENG-2445 — a photo below the minimum but at least this big is still handed back (as `small`, beside its `too_small`
 * refusal): the carousel's fix round may enlarge it to 2K with a face check (Mattar Al Tayer's only portraits are 400–530 px).
 */
export const MIN_FIXABLE_WIDTH = 400
export const MIN_FIXABLE_HEIGHT = 300

/**
 * Minimum encoded bytes-per-pixel for a source asset to count as a PHOTO rather than a flat graphic.
 * A real compressed news photo runs ~0.3–1.5 bytes/px (JPEG); modern WebP/AVIF share photos compress
 * further (~0.04–0.1 B/px), while logos, placeholders and other flat graphics compress an order of
 * magnitude smaller still (ESPNcricinfo's `cricinfo-og.png` logo is 900×473 at 8 KB = 0.019 B/px).
 * The threshold sits above the flat-graphic band but below well-compressed WebP/AVIF photos, so it
 * catches the site-default logos the URL denylist misses without rejecting genuine modern-format
 * photos.
 */
export const MIN_PHOTO_BYTES_PER_PIXEL = 0.04

/**
 * Download a candidate source-image URL and decide whether it's a REAL article photo we'd accept as
 * a hero, applying the same guards as the render: SSRF-safe download (5 MB cap), not SVG, at least
 * MIN_SOURCE_WIDTH×MIN_SOURCE_HEIGHT, and photo-grade byte density (rejects flat logos / tiny
 * `social-share` icons like the 150×150 World Bank share graphic). Returns the decoded buffer on
 * success, null otherwise. Never throws.
 *
 * The source cascade (`resolveSourceImageUrl`) calls this on each source so it keeps walking to the
 * NEXT source when a candidate isn't a usable photo — instead of committing the story to the first
 * og:image it finds, which is often a share icon several sources before the one with a real picture.
 */
export async function fetchUsableSourcePhoto(imageUrl: string): Promise<Buffer | null> {
  try {
    const downloaded = await downloadImageAsBase64(imageUrl)
    if (!downloaded) return null
    // Vector art is almost always a logo, and sharp can't reliably raster arbitrary SVG here.
    if (downloaded.mime.includes('svg')) return null

    const raw = Buffer.from(downloaded.base64, 'base64')
    return (await photoRefusal(raw)) ? null : raw
  } catch {
    return null
  }
}

/** Why decoded bytes are not a usable photo (too small, a flat graphic, undecodable), or null. */
async function photoRefusal(raw: Buffer): Promise<string | null> {
  const meta = await sharp(raw).metadata().catch(() => null)
  if (!meta?.width || !meta.height) return 'undecodable'
  if (meta.width < MIN_SOURCE_WIDTH || meta.height < MIN_SOURCE_HEIGHT) return 'too_small'
  // Reject a dimensionally-large-but-flat graphic (a masthead logo/placeholder the URL denylist
  // missed): too few encoded bytes per pixel to be a real photo.
  if (raw.length / (meta.width * meta.height) < MIN_PHOTO_BYTES_PER_PIXEL) return 'flat_graphic'
  return null
}

/**
 * ENG-891 — {@link fetchUsableSourcePhoto} that says WHY a photo was refused, and whether trying
 * again could help: a timeout, a network error, a 429 or a 5xx may pass on a retry; a 4xx, a page
 * that is not an image (an HTML block page), an SVG, an oversize file, or a photo too small or flat
 * will not (review, 1 Oct: the desk retried those too). Same guards, same SSRF-safe fetch. Never throws.
 */
export async function fetchSourcePhotoDetailed(imageUrl: string): Promise<{ bytes: Buffer } | { failure: string; retryable: boolean; small?: Buffer }> {
  let res: Response
  try {
    res = await safeFetch(imageUrl, { signal: AbortSignal.timeout(12_000) })
  } catch (error) {
    // An unsafe URL is refused for good; anything else (DNS, reset, timeout) may pass next time.
    const message = error instanceof Error ? error.message : String(error)
    return { failure: 'network', retryable: !/blocked|not allowed|private|invalid url|unsafe/i.test(message) }
  }
  if (!res.ok) return { failure: `http_${res.status}`, retryable: res.status === 408 || res.status === 429 || res.status >= 500 }
  const type = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (type.startsWith('text/') || type.includes('json') || type.includes('xml') || type.includes('svg')) {
    return { failure: 'not_a_photo', retryable: false }
  }
  const reader = res.body?.getReader()
  if (!reader) return { failure: 'empty_body', retryable: true }
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_IMAGE_SIZE) { await reader.cancel(); return { failure: 'too_large', retryable: false } }
      chunks.push(value)
    }
  } catch {
    return { failure: 'network', retryable: true }
  }
  const raw = Buffer.concat(chunks)
  const refusal = await photoRefusal(raw)
  if (refusal === 'too_small' && await fixableSmallPhoto(raw)) return { failure: refusal, retryable: false, small: raw }
  return refusal ? { failure: refusal, retryable: false } : { bytes: raw }
}

/** ENG-2445 — a too-small photo still big enough to enlarge, and dense enough to be a photo rather than a graphic. */
async function fixableSmallPhoto(raw: Buffer): Promise<boolean> {
  const meta = await sharp(raw).metadata().catch(() => null)
  if (!meta?.width || !meta.height) return false
  return meta.width >= MIN_FIXABLE_WIDTH && meta.height >= MIN_FIXABLE_HEIGHT
    && raw.length / (meta.width * meta.height) >= MIN_PHOTO_BYTES_PER_PIXEL
}

/** True when the candidate URL downloads to a real, hero-usable article photo (see fetchUsableSourcePhoto). */
export async function isUsableSourcePhoto(imageUrl: string): Promise<boolean> {
  return (await fetchUsableSourcePhoto(imageUrl)) !== null
}
