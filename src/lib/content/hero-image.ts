import sharp from 'sharp'
import { createServiceClient } from '@/lib/supabase/server'
import { generateSingleImage } from '@/lib/ai/seedream'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'

/** Hero images are 4:3 landscape (matches the prior Gemini output shape). */
const HERO_WIDTH = 2880
const HERO_HEIGHT = 2160

/** Model label stored on a hero that came from a source photo (not AI-generated). */
export const SOURCE_HERO_MODEL = 'source-photo'

/**
 * Watermark settings for a source-photo hero — ported from NewsroomOS's "Show watermark on source
 * images" (a solid branded bar at the bottom with the client's name/URL). Configurable per client so
 * a masthead controls its own credit bar. Text renders through A47's embedded-Noto satori path
 * (`renderAbsoluteTextLayer`), which covers Latin + CJK + Bengali/Devanagari/Tamil/Arabic with no
 * tofu and no font download — so a non-Latin masthead name renders correctly.
 */
export interface WatermarkConfig {
  enabled: boolean
  /** Bar text — the masthead name or URL. Empty → bar renders without text. */
  text: string
  /** Bar fill hex (e.g. `#ffffff`). */
  barColor: string
  /** Bar opacity 0–1 (e.g. `0.85`) so the photo faintly shows through. */
  barOpacity: number
  /** Text hex (e.g. `#626060`). */
  textColor: string
}

/** Defaults mirror the NewsroomOS client-settings defaults (white bar, 0.85 opacity, grey text). */
export const DEFAULT_WATERMARK: Omit<WatermarkConfig, 'text'> = {
  enabled: true,
  barColor: '#FFFFFF',
  barOpacity: 0.85,
  textColor: '#626060',
}

/** Build a WatermarkConfig from a brand name + optional per-client overrides. */
export function watermarkConfigFor(
  brandName: string,
  overrides?: Partial<WatermarkConfig>,
): WatermarkConfig {
  return {
    ...DEFAULT_WATERMARK,
    text: brandName,
    ...overrides,
  }
}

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

/** Parse a `#rrggbb` hex into an `{r,g,b}` triple; falls back to the given default on bad input. */
function hexToRgb(hex: string, fallback: { r: number; g: number; b: number }) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return fallback
  const n = parseInt(m[1], 16)
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff }
}

/**
 * Paint the branded watermark bar onto a finished 2880×2160 hero — a solid bar across the bottom
 * (colour + opacity) with the masthead text centred inside it. Mirrors NewsroomOS's source-image
 * watermark. The bar is an SVG rect composited via sharp; the text rides A47's satori/embedded-Noto
 * path so non-Latin mastheads render without tofu. Best-effort: returns the un-watermarked bytes if
 * anything fails (never blocks the hero).
 *
 * Applied centrally to EVERY hero — both real source photos and AI-generated illustrations — so the
 * client's credit bar is present on every story image, not only the rare stories with a usable
 * source photo. Disabled (`enabled: false`) → returns the bytes unchanged.
 */
export async function applyHeroWatermark(
  hero: Buffer | Uint8Array,
  watermark: WatermarkConfig,
): Promise<Uint8Array> {
  if (!watermark.enabled) return hero instanceof Uint8Array ? hero : new Uint8Array(hero)
  try {
    const barHeight = Math.max(40, Math.round(HERO_HEIGHT * 0.075))
    const barY = HERO_HEIGHT - barHeight
    const bar = hexToRgb(watermark.barColor, { r: 255, g: 255, b: 255 })
    const opacity = Math.min(1, Math.max(0, watermark.barOpacity))

    const barSvg = Buffer.from(
      `<svg width="${HERO_WIDTH}" height="${HERO_HEIGHT}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect x="0" y="${barY}" width="${HERO_WIDTH}" height="${barHeight}" ` +
        `fill="rgb(${bar.r},${bar.g},${bar.b})" fill-opacity="${opacity}"/></svg>`,
    )

    let composited = await sharp(hero)
      .composite([{ input: barSvg, top: 0, left: 0 }])
      .png()
      .toBuffer()

    const text = watermark.text.trim()
    if (text) {
      const fontSize = Math.max(14, Math.round(barHeight * 0.42))
      const item: AbsoluteTextItem = {
        text,
        x: HERO_WIDTH / 2,
        baseline: barY + Math.round(barHeight / 2 + fontSize * 0.34),
        boxWidth: HERO_WIDTH,
        fontSize,
        color: watermark.textColor,
        align: 'center',
        fontWeight: 600,
      }
      const textLayer = await renderAbsoluteTextLayer(HERO_WIDTH, HERO_HEIGHT, [item])
      if (textLayer) {
        composited = await sharp(composited)
          .composite([{ input: textLayer, top: 0, left: 0 }])
          .png()
          .toBuffer()
      }
    }

    return composited
  } catch (err) {
    console.warn('[Hero Image] Watermark render failed, using un-watermarked hero:', err)
    return hero
  }
}

/**
 * Render a hero FROM A SOURCE ARTICLE'S PHOTO (the `image_scrape_url` captured during research) —
 * the preferred hero when a real source photo exists, with `renderHeroImageBytes` (Seedream) as the
 * fallback. The caller applies the client watermark centrally (via `applyHeroWatermark`) so both this
 * and the AI hero carry the branded bar — this function only crops.
 *
 * Best-effort by contract: returns null (never throws) on any problem — download/SSRF failure, a
 * non-image or too-small asset (logo/pixel), or a decode error — so the caller falls back to AI
 * generation. `downloadImageAsBase64` is SSRF-safe and caps the download at 5 MB.
 */
export async function renderSourceHeroBytes(
  imageUrl: string,
): Promise<{ bytes: Uint8Array; mimeType: 'image/png' } | null> {
  try {
    const raw = await fetchUsableSourcePhoto(imageUrl)
    if (!raw) return null
    return { bytes: await cropSourceBufferToHero(raw), mimeType: 'image/png' }
  } catch (err) {
    console.warn('[Hero Image] Source photo render failed, will fall back to AI:', err)
    return null
  }
}

/**
 * Crop an already-downloaded source photo buffer to the hero canvas (2880×2160, attention-centred).
 * Split out from `renderSourceHeroBytes` so the body-image path can reuse a buffer it has ALREADY
 * validated via `fetchUsableSourcePhoto` — cropping it directly instead of re-downloading the URL.
 */
export async function cropSourceBufferToHero(raw: Buffer): Promise<Uint8Array> {
  const cropped = await sharp(raw)
    .resize(HERO_WIDTH, HERO_HEIGHT, { fit: 'cover', position: 'attention' })
    .png()
    .toBuffer()
  return new Uint8Array(cropped)
}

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
