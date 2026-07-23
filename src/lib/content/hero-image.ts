import sharp from 'sharp'
import { createServiceClient } from '@/lib/supabase/server'
import { generateSingleImage } from '@/lib/ai/seedream'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'

/** Hero images are 4:3 landscape (matches the prior Gemini output shape). */
const HERO_WIDTH = 2880
const HERO_HEIGHT = 2160

/** Model label stored on a hero that came from a source photo (not AI-generated). */
export const SOURCE_HERO_MODEL = 'source-photo'

/**
 * Smallest source photo we'll accept as a hero. og:image standards are ≥1200×630, but many are
 * 600×315; anything below this is almost certainly a logo, favicon, tracking pixel or sprite — not
 * an article photo — so we skip it and let the cascade/AI fallback take over. Guards against
 * upscaling a tiny image into a blurry 2880×2160 hero.
 */
const MIN_SOURCE_WIDTH = 600
const MIN_SOURCE_HEIGHT = 300

/**
 * Minimum encoded bytes-per-pixel for a source asset to count as a PHOTO rather than a flat graphic.
 * A real compressed news photo runs ~0.3–1.5 bytes/px (JPEG); logos, placeholders and other flat
 * graphics compress an order of magnitude smaller (ESPNcricinfo's `cricinfo-og.png` logo is 900×473
 * at 8 KB = 0.019 B/px). This catches the site-default logos the URL denylist misses — they're
 * dimensionally photo-sized but visually flat — so the hero falls back to AI instead of a logo. The
 * threshold sits well below any genuine photo, so it won't reject real source pictures.
 */
const MIN_PHOTO_BYTES_PER_PIXEL = 0.06

/**
 * Render a hero illustration via Seedream 5.0 and cover-crop it to 4:3.
 *
 * Seedream only accepts size '2K' (aspect ratio is not an API parameter), so — like
 * the native carousel path — we generate at 2K and crop to the hero's 4:3 frame with
 * sharp. Returns finished PNG bytes ready to upload; throws on generation/download
 * failure so each caller's existing catch marks the row failed.
 */
export async function renderHeroImageBytes(
  prompt: string
): Promise<{ bytes: Uint8Array; mimeType: 'image/png' }> {
  const { tempUrl } = await generateSingleImage(prompt, '2K', false)
  const res = await fetch(tempUrl, { signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`hero image download failed: ${res.status}`)
  const raw = Buffer.from(await res.arrayBuffer())
  const cropped = await sharp(raw)
    .resize(HERO_WIDTH, HERO_HEIGHT, { fit: 'cover' })
    .png()
    .toBuffer()
  return { bytes: new Uint8Array(cropped), mimeType: 'image/png' }
}

/**
 * Render a hero FROM A SOURCE ARTICLE'S PHOTO (the `image_scrape_url` captured during research) —
 * the preferred hero when a real source photo exists, with `renderHeroImageBytes` (Seedream) as the
 * fallback.
 *
 * Best-effort by contract: returns null (never throws) on any problem — download/SSRF failure, a
 * non-image or too-small asset (logo/pixel), or a decode error — so the caller falls back to AI
 * generation. `downloadImageAsBase64` is SSRF-safe and caps the download at 5 MB.
 */
export async function renderSourceHeroBytes(
  imageUrl: string,
): Promise<{ bytes: Uint8Array; mimeType: 'image/png' } | null> {
  try {
    const downloaded = await downloadImageAsBase64(imageUrl)
    if (!downloaded) return null
    // Vector art is almost always a logo, and sharp can't reliably raster arbitrary SVG here —
    // skip it and let the cascade/AI fallback win.
    if (downloaded.mime.includes('svg')) return null

    const raw = Buffer.from(downloaded.base64, 'base64')
    const meta = await sharp(raw).metadata()
    if (!meta.width || !meta.height) return null
    if (meta.width < MIN_SOURCE_WIDTH || meta.height < MIN_SOURCE_HEIGHT) return null

    // Reject a dimensionally-large-but-flat graphic (a masthead logo/placeholder the URL denylist
    // missed): too few encoded bytes per pixel to be a real photo → fall back to AI.
    if (raw.length / (meta.width * meta.height) < MIN_PHOTO_BYTES_PER_PIXEL) return null

    const cropped = await sharp(raw)
      .resize(HERO_WIDTH, HERO_HEIGHT, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer()
    return { bytes: new Uint8Array(cropped), mimeType: 'image/png' }
  } catch (err) {
    console.warn('[Hero Image] Source photo render failed, will fall back to AI:', err)
    return null
  }
}

/**
 * Fire-and-forget hero image generation for text content outputs.
 * Generates an editorial illustration and updates the content_outputs row.
 * Targets row by specific ID to avoid race conditions with version changes.
 */
export async function generateHeroImageBackground(
  contentOutputId: string,
  runId: string,
  prompt: string,
  versionNumber: number
): Promise<void> {
  try {
    const { bytes: imageBytes, mimeType } = await renderHeroImageBytes(prompt)

    const storagePath = `${runId}/hero-v${versionNumber}.png`

    const serviceClient = await createServiceClient()

    const { error: uploadError } = await serviceClient.storage
      .from('hero-images')
      .upload(storagePath, imageBytes, {
        contentType: mimeType,
        upsert: false,
      })

    if (uploadError) {
      console.error('[Hero Image] Upload failed:', uploadError)
      await serviceClient
        .from('content_outputs')
        .update({ hero_image: { status: 'failed', error: 'Upload failed' } })
        .eq('id', contentOutputId)
      return
    }

    const { data: urlData } = serviceClient.storage
      .from('hero-images')
      .getPublicUrl(storagePath)

    await serviceClient
      .from('content_outputs')
      .update({
        hero_image: {
          status: 'completed',
          image_url: urlData.publicUrl,
          storage_path: storagePath,
          prompt_used: prompt,
          model: SEEDREAM_MODEL,
          mime_type: mimeType,
          generated_at: new Date().toISOString(),
        },
      })
      .eq('id', contentOutputId)

    console.log('[Hero Image] Generated successfully for content_output:', contentOutputId)
  } catch (error) {
    console.error('[Hero Image] Generation failed:', error)
    try {
      const serviceClient = await createServiceClient()
      await serviceClient
        .from('content_outputs')
        .update({
          hero_image: {
            status: 'failed',
            error: error instanceof Error ? error.message : 'Image generation failed',
          },
        })
        .eq('id', contentOutputId)
    } catch (updateErr) {
      console.error('[Hero Image] Failed to update status to failed:', updateErr)
    }
  }
}
