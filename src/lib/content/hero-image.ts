import sharp from 'sharp'
import { createServiceClient } from '@/lib/supabase/server'
import { generateGraphicImage, type GraphicModel } from '@/lib/ai/generate-graphic-image'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { fetchUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import type { WatermarkConfig } from '@/lib/brand/watermark-defaults'
import { compactPng } from '@/lib/storage/compact-picture'

/** Hero images are 4:3 landscape (matches the prior Gemini output shape). */
const HERO_WIDTH = 2880
const HERO_HEIGHT = 2160
/**
 * Decoded-pixel ceiling for a third-party source photo (~40 MP — comfortably above any real editorial
 * press image, far below a decompression bomb). sharp's own default is 268 MP, which a 5 MB download
 * can still reach.
 */
const MAX_SOURCE_INPUT_PIXELS = 40_000_000

/** Model label stored on a hero that came from a source photo (not AI-generated). */
export const SOURCE_HERO_MODEL = 'source-photo'

// Watermark bar geometry, expressed as ratios of the hero frame so the bar scales with the image.
// Tuned against the 2880×2160 hero: ~7.5% of frame height reads as a credit bar without dominating
// the photo; text at ~42% of the bar height leaves comfortable padding; the baseline nudge centres
// the cap-height inside the bar. The px floors keep the bar/text legible on any smaller input.
const BAR_HEIGHT_RATIO = 0.075
const MIN_BAR_HEIGHT_PX = 40
const TEXT_TO_BAR_RATIO = 0.42
const MIN_FONT_SIZE_PX = 14
const TEXT_BASELINE_RATIO = 0.34
/** Cap on the satori text render so an uncovered-glyph slow-path can't consume the caller's budget. */
const TEXT_RENDER_TIMEOUT_MS = 8_000

/**
 * Render a hero illustration via Seedream 5.0 and cover-crop it to 4:3.
 *
 * Seedream only accepts size '2K' (aspect ratio is not an API parameter), so — like
 * the native carousel path — we generate at 2K and crop to the hero's 4:3 frame with
 * sharp. Returns finished PNG bytes ready to upload; throws on generation/download
 * failure so each caller's existing catch marks the row failed.
 */
export async function renderHeroImageBytes(
  prompt: string,
  /**
   * Optional wall-clock ceiling for the generation ladder. Omitted, `generateGraphicImage` applies
   * its own `DEFAULT_BUDGET_MS` (150s) — far longer than a caller working to a shorter deadline can
   * afford, so the in-body pass passes its REMAINING budget here. Without it a caller can only check
   * the clock BEFORE the call and then block well past its own limit.
   */
  budgetMs?: number,
): Promise<{ bytes: Uint8Array; mimeType: 'image/png'; model: GraphicModel }> {
  // ENG-176 C1: GPT Image 2 -> Nano Banana Pro -> Seedream. The entry point returns bytes, so the
  // download the Seedream-only path needed is now internal to the rung that still needs it.
  const { bytes: raw, model } = await generateGraphicImage({
    prompt,
    aspectRatio: '4:3',
    seedreamSize: '2K',
    usageTag: 'content.hero-image',
    ...(budgetMs !== undefined ? { budgetMs } : {}),
  })
  const cropped = await sharp(raw)
    .resize(HERO_WIDTH, HERO_HEIGHT, { fit: 'cover' })
    .png()
    .toBuffer()
  return { bytes: new Uint8Array(cropped), mimeType: 'image/png', model }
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
 * source photo. Returns the bytes UNCHANGED when disabled (`enabled: false`) OR when there is no
 * text to credit (empty/blank `text`) — a bar with no text is pointless and would just occlude the
 * bottom of the photo (e.g. a personal/null workspace whose brand name is empty).
 */
export async function applyHeroWatermark(
  hero: Buffer | Uint8Array,
  watermark: WatermarkConfig,
): Promise<Uint8Array> {
  const asBytes = (b: Buffer | Uint8Array) => (b instanceof Uint8Array ? b : new Uint8Array(b))
  const text = watermark.text.trim()
  // Nothing to paint: disabled, or no masthead text to credit (an empty bar just hides the photo).
  if (!watermark.enabled || !text) return asBytes(hero)
  try {
    const barHeight = Math.max(MIN_BAR_HEIGHT_PX, Math.round(HERO_HEIGHT * BAR_HEIGHT_RATIO))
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

    const fontSize = Math.max(MIN_FONT_SIZE_PX, Math.round(barHeight * TEXT_TO_BAR_RATIO))
    const item: AbsoluteTextItem = {
      text,
      x: HERO_WIDTH / 2,
      baseline: barY + Math.round(barHeight / 2 + fontSize * TEXT_BASELINE_RATIO),
      boxWidth: HERO_WIDTH,
      fontSize,
      color: watermark.textColor,
      align: 'center',
      fontWeight: 600,
    }
    // Bound the satori render: a masthead name with a glyph outside the embedded font stack can send
    // next/og down an uncovered-glyph slow-path; cap it so it can't hang the hero step's budget.
    const textLayer = await Promise.race([
      renderAbsoluteTextLayer(HERO_WIDTH, HERO_HEIGHT, [item]),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), TEXT_RENDER_TIMEOUT_MS)),
    ])
    if (textLayer) {
      composited = await sharp(composited)
        .composite([{ input: textLayer, top: 0, left: 0 }])
        .png()
        .toBuffer()
    } else {
      // Text render failed or timed out — the bar still shipped, but the credit text didn't. Make the
      // silent degradation observable rather than shipping an unexplained blank bar unnoticed.
      console.error('[Hero Image] Watermark text render returned no layer (timeout or uncovered glyph); bar shipped without text')
    }

    return asBytes(composited)
  } catch (err) {
    console.error('[Hero Image] Watermark render failed, using un-watermarked hero:', err)
    return asBytes(hero)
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
  // Bound the DECODED pixel count, not just the compressed bytes. The download cap is on the wire
  // size, and a highly-compressible image (a "decompression bomb") stays tiny on the wire while
  // expanding to gigabytes in memory — with up to RENDER_CONCURRENCY of these decoding at once.
  // Both callers already catch and degrade, so exceeding the bound throws into their fallback.
  const cropped = await sharp(raw, { limitInputPixels: MAX_SOURCE_INPUT_PIXELS })
    .resize(HERO_WIDTH, HERO_HEIGHT, { fit: 'cover', position: 'attention' })
    .png()
    .toBuffer()
  return new Uint8Array(cropped)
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
    const { bytes: rendered, mimeType, model: imageModel } = await renderHeroImageBytes(prompt)
    // ENG-1660 — the same PNG, losslessly smaller (7–12 MB covers were past every 5 MB reader).
    const imageBytes = await compactPng(rendered)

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
          // The model that ACTUALLY produced these bytes (ENG-176 C1). Recording the primary here
          // would make a fallback invisible, which is how an unexplainable image reaches a client.
          model: imageModel,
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
