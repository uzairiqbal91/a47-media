import sharp from 'sharp'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'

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
    const meta = await sharp(raw).metadata()
    if (!meta.width || !meta.height) return null
    if (meta.width < MIN_SOURCE_WIDTH || meta.height < MIN_SOURCE_HEIGHT) return null

    // Reject a dimensionally-large-but-flat graphic (a masthead logo/placeholder the URL denylist
    // missed): too few encoded bytes per pixel to be a real photo.
    if (raw.length / (meta.width * meta.height) < MIN_PHOTO_BYTES_PER_PIXEL) return null

    return raw
  } catch {
    return null
  }
}

/** True when the candidate URL downloads to a real, hero-usable article photo (see fetchUsableSourcePhoto). */
export async function isUsableSourcePhoto(imageUrl: string): Promise<boolean> {
  return (await fetchUsableSourcePhoto(imageUrl)) !== null
}
