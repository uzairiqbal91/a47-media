/**
 * ENG-1036 — the reel style picker's previews: each template, drawn by the REAL compositor (the same
 * layout planner and overlay renderer a morning video uses) over a placeholder clip, in this brand's
 * own colours, logo and font. What the client picks is what their videos look like.
 *
 * Each template is shown twice — an upright clip and a wide one — because the clip's shape decides
 * the layout inside every template (Andre, 5 Oct), and a preview of only one shape would promise the
 * other.
 *
 * Later, not now: "paste example reels you like" (an AI-copied look) would add a fourth, generated
 * style here, beside the three fixed templates.
 */
import { createHash } from 'node:crypto'
import sharp from 'sharp'

import { planReelLayout, REEL_TEMPLATES, type ClipShape, type ReelTemplateId } from './brand-reel-layout'
import { fitReelHeadline, renderReelOverlay, styledHeadline } from './render-brand-reel-overlay'
import { plannerPrefsFor, plannerTemplateFor, type ReelStyleRecipe } from './reel-style-recipe'
import type { ReelBranding } from './reel-brand'
import { REEL_FRAME, REEL_SAFE_RECT, type ReelBox } from './reel-safe-zone'
import { TEXT_PAD } from './brand-reel-layout'

export const PREVIEW_HEADLINE = 'Dubai Metro’s new line opens to passengers this week.'
/** A quarter of the 1080×1920 frame: sharp enough for a 135-pixel-wide tile on a retina screen. */
export const PREVIEW_WIDTH = 270

export interface ReelStylePreview {
  template: ReelTemplateId
  portrait: string
  landscape: string
}

/** A placeholder "clip": a sky-to-street gradient with a simple figure, so the overlay reads as a video. */
async function sampleClip(width: number, height: number): Promise<Buffer> {
  const figureX = width / 2
  const headR = Math.round(Math.min(width, height) * 0.07)
  // Low in the frame, so no tile looks as if the headline covers a face (real videos keep faces clear).
  const headY = Math.round(height * 0.66)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#8fa9c2"/><stop offset="0.6" stop-color="#5d7387"/><stop offset="1" stop-color="#2e3a45"/>
    </linearGradient></defs>
    <rect width="${width}" height="${height}" fill="url(#g)"/>
    <rect x="0" y="${Math.round(height * 0.72)}" width="${width}" height="${Math.round(height * 0.28)}" fill="#25303a" fill-opacity="0.7"/>
    <circle cx="${figureX}" cy="${headY}" r="${headR}" fill="#d9c2a8"/>
    <rect x="${figureX - headR * 1.6}" y="${headY + headR * 1.2}" width="${headR * 3.2}" height="${Math.round(height * 0.3)}" rx="${headR}" fill="#e9e4dc"/>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

const SAMPLE: Record<ClipShape, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1920 },
  landscape: { width: 1920, height: 1080 },
  square: { width: 1080, height: 1080 },
}

async function renderOne(branding: ReelBranding, template: ReelTemplateId, shape: 'portrait' | 'landscape', recipe: ReelStyleRecipe | null = null): Promise<Buffer> {
  const { width, height } = SAMPLE[shape]
  const showLogo = recipe ? recipe.logo.show : true
  let fits = recipe && !recipe.headline.show ? [] : fitReelHeadline(styledHeadline(PREVIEW_HEADLINE, recipe), REEL_SAFE_RECT.width - 2 * TEXT_PAD)
  for (;;) {
    const layout = planReelLayout({
      template: recipe ? plannerTemplateFor(recipe) : template,
      sourceWidth: width,
      sourceHeight: height,
      headlineHeights: fits.map((fit) => fit.blockHeight),
      logo: branding.logo && showLogo ? { width: branding.logo.width, height: branding.logo.height, clearSpace: branding.logo.clearSpace } : null,
      ...(recipe ? { prefer: plannerPrefsFor(recipe) } : {}),
    })
    const fit = layout.headline ? fits[layout.headline.sizeIndex] : null
    const overlay = await renderReelOverlay({ layout, fit, colors: branding.colors, fontFamily: branding.fontFamily, logoPng: showLogo ? branding.logo?.png ?? null : null, recipe })
    if (!overlay.ok) {
      fits = fits.slice((layout.headline?.sizeIndex ?? 0) + 1)
      continue
    }
    const clip = await sampleClip(width, height)
    const base = layout.mode === 'full'
      ? await sharp(clip).resize(REEL_FRAME.width, REEL_FRAME.height, { fit: 'cover' }).png().toBuffer()
      : await placeInBox(clip, layout.video, branding.colors.groundHex)
    // Composited at full size first: sharp resizes before it composites within one pipeline.
    const full = await sharp(base).composite([{ input: overlay.png, top: 0, left: 0 }]).png().toBuffer()
    return sharp(full)
      .resize(PREVIEW_WIDTH, Math.round((PREVIEW_WIDTH * REEL_FRAME.height) / REEL_FRAME.width))
      .png()
      .toBuffer()
  }
}

/** A boxed clip: the brand's ground colour, with the clip scaled into the layout's video box. */
async function placeInBox(clip: Buffer, box: ReelBox, groundHex: string): Promise<Buffer> {
  const scaled = await sharp(clip).resize(box.width, box.height, { fit: 'cover' }).png().toBuffer()
  return sharp({ create: { width: REEL_FRAME.width, height: REEL_FRAME.height, channels: 4, background: groundHex } })
    .composite([{ input: scaled, top: box.y, left: box.x }])
    .png()
    .toBuffer()
}

const dataUrl = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`

/**
 * The previews depend only on the branding, so they are drawn once per look and kept in memory
 * (review of ENG-1036): a page view must not queue six full-size renders ahead of real carousel work.
 */
const PREVIEW_CACHE = new Map<string, Promise<ReelStylePreview[]>>()
const PREVIEW_CACHE_MAX = 50

export function brandingFingerprint(branding: ReelBranding): string {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({ colors: branding.colors, font: branding.fontFamily ?? null }))
  if (branding.logo) hash.update(branding.logo.png)
  return hash.digest('hex')
}

/** All three templates, both shapes, as data URLs — cached by the brand's look. */
export function renderReelStylePreviews(branding: ReelBranding): Promise<ReelStylePreview[]> {
  const key = brandingFingerprint(branding)
  const cached = PREVIEW_CACHE.get(key)
  if (cached) return cached
  const drawing = drawReelStylePreviews(branding).catch((error: unknown) => {
    PREVIEW_CACHE.delete(key) // a failure is never remembered
    throw error
  })
  if (PREVIEW_CACHE.size >= PREVIEW_CACHE_MAX) PREVIEW_CACHE.delete(PREVIEW_CACHE.keys().next().value as string)
  PREVIEW_CACHE.set(key, drawing)
  return drawing
}

async function drawReelStylePreviews(branding: ReelBranding): Promise<ReelStylePreview[]> {
  return Promise.all(
    REEL_TEMPLATES.map(async (template) => {
      const [portrait, landscape] = await Promise.all([renderOne(branding, template, 'portrait'), renderOne(branding, template, 'landscape')])
      return { template, portrait: dataUrl(portrait), landscape: dataUrl(landscape) }
    }),
  )
}

/** ENG-1174 — a learned style drawn the same way, upright and wide, for the person confirming it. */
export async function renderRecipePreview(branding: ReelBranding, recipe: ReelStyleRecipe): Promise<{ portrait: string; landscape: string }> {
  const [portrait, landscape] = await Promise.all([
    renderOne(branding, plannerTemplateFor(recipe), 'portrait', recipe),
    renderOne(branding, plannerTemplateFor(recipe), 'landscape', recipe),
  ])
  return { portrait: dataUrl(portrait), landscape: dataUrl(landscape) }
}
