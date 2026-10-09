/**
 * ENG-1036 / ENG-1037 — one branded reel, end to end on disk: fit the headline, plan the layout,
 * draw the overlay, compose the window. No download, no storage, no database — the caller owns those.
 *
 * The headline is tried at each size the fitter offers. A size whose DRAWN text runs outside its
 * strip (a brand face wider than the house metrics) is dropped and the next size down is tried;
 * if none fits, or no spot is clear of faces and on-screen text, the reel is made without a headline
 * and the result says why — the caption still carries the story, and the reviewer sees the note.
 */
import {
  TEXT_PAD,
  planReelLayout,
  type KeepClearBand,
  type OwnLogoCorner,
  type ReelLayout,
  type ReelTemplateId,
} from './brand-reel-layout'
import sharp from 'sharp'

import { composeBrandReel, type ComposeBrandReelResult } from './compose-brand-reel'
import { fitReelHeadline, renderReelOverlay, sanitizeReelHeadline, styledHeadline, type ReelHeadlineFit } from './render-brand-reel-overlay'
import type { ReelBranding } from './reel-brand'
import { REEL_FRAME, REEL_SAFE_RECT } from './reel-safe-zone'
import { plannerPrefsFor, type ReelStyleRecipe } from './reel-style-recipe'

export interface RenderBrandReelParams {
  clipPath: string
  workDir: string
  outPath: string
  sourceWidth: number
  sourceHeight: number
  startSeconds: number
  durationSeconds: number
  template: ReelTemplateId
  branding: ReelBranding
  headline: string
  keepClear?: KeepClearBand[]
  ownLogoCorners?: OwnLogoCorner[]
  /** ENG-1154 — ffmpeg's limit for this render (default: `FFMPEG_TIMEOUT_MS`). */
  timeoutMs?: number
  /**
   * ENG-1175 — a learned style: its headline box, case and timing, its logo, its end card. Null = the
   * template drawn exactly as Phase 1 drew it.
   */
  recipe?: ReelStyleRecipe | null
}

export interface RenderBrandReelResult extends ComposeBrandReelResult {
  layout: ReelLayout
  headlineFit: ReelHeadlineFit | null
  /** Why the reel carries no headline, when it was given one. */
  headlineLeftOut: 'no_clear_spot' | 'no_room' | 'too_long' | null
  /** The overlay PNG, for the cover frame and the card preview. */
  overlayPng: Buffer
}

const HEADLINE_TEXT_WIDTH = REEL_SAFE_RECT.width - 2 * TEXT_PAD

export async function renderBrandReel(params: RenderBrandReelParams): Promise<RenderBrandReelResult> {
  const recipe = params.recipe ?? null
  // A style with no headline draws none, and that is the style, not a failure to fit one.
  const headlineText = recipe && !recipe.headline.show ? '' : styledHeadline(params.headline, recipe)
  let fits = fitReelHeadline(headlineText, HEADLINE_TEXT_WIDTH)
  // A headline that was only emoji has nothing to draw; that is not "too long".
  const offered = sanitizeReelHeadline(headlineText).length > 0
  let leftOut: RenderBrandReelResult['headlineLeftOut'] = offered && fits.length === 0 ? 'too_long' : null
  const logo = params.branding.logo && (recipe ? recipe.logo.show : true) ? params.branding.logo : null
  const durationSeconds = params.durationSeconds

  for (;;) {
    const layout = planReelLayout({
      template: params.template,
      sourceWidth: params.sourceWidth,
      sourceHeight: params.sourceHeight,
      headlineHeights: fits.map((fit) => fit.blockHeight),
      logo: logo ? { width: logo.width, height: logo.height, clearSpace: logo.clearSpace } : null,
      keepClear: params.keepClear,
      ownLogoCorners: params.ownLogoCorners,
      ...(recipe ? { prefer: plannerPrefsFor(recipe) } : {}),
    })
    const fit = layout.headline ? fits[layout.headline.sizeIndex] : null
    const overlay = await renderReelOverlay({
      layout,
      fit,
      colors: params.branding.colors,
      fontFamily: params.branding.fontFamily,
      logoPng: logo?.png ?? null,
      recipe,
    })
    if (!overlay.ok) {
      // Drop this size and every larger one, then lay out again.
      fits = fits.slice((layout.headline?.sizeIndex ?? 0) + 1)
      if (fits.length === 0) leftOut = 'too_long'
      continue
    }
    // ENG-1175 — a "first seconds" headline: the same layer without it takes over after.
    const timed = recipe && layout.headline && recipe.headline.timing === 'first_seconds' && recipe.headline.seconds < durationSeconds
    const afterOverlay = timed
      ? await renderReelOverlay({ layout: { ...layout, headline: null }, fit: null, colors: params.branding.colors, fontFamily: params.branding.fontFamily, logoPng: logo?.png ?? null, recipe })
      : null
    if (afterOverlay && !afterOverlay.ok) console.warn('[render-brand-reel] the no-headline layer could not be drawn; the headline stays the whole reel')
    const endCard = recipe?.endCard.show && params.branding.logo ? { png: await drawEndCard(params.branding), seconds: recipe.endCard.seconds } : null
    const composed = await composeBrandReel({
      clipPath: params.clipPath,
      outPath: params.outPath,
      workDir: params.workDir,
      startSeconds: params.startSeconds,
      durationSeconds,
      layout,
      overlayPng: overlay.png,
      groundHex: params.branding.colors.groundHex,
      ...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
      ...(afterOverlay?.ok ? { afterOverlay: { png: afterOverlay.png, fromSeconds: recipe!.headline.seconds } } : {}),
      ...(endCard ? { endCard } : {}),
    })
    return {
      ...composed,
      layout,
      headlineFit: fit,
      headlineLeftOut: leftOut ?? layout.headlineLeftOut,
      overlayPng: overlay.png,
    }
  }
}

/**
 * ENG-1175 — the closing card: the brand's ground colour with its logo in the middle, twice the size
 * it sits on the video. A brand with no logo gets no card (a blank card says nothing).
 */
export async function drawEndCard(branding: ReelBranding): Promise<Buffer> {
  const logo = branding.logo
  const ground = sharp({ create: { width: REEL_FRAME.width, height: REEL_FRAME.height, channels: 4, background: branding.colors.groundHex } })
  if (!logo) return ground.png().toBuffer()
  const scaled = await sharp(logo.png).resize({ width: Math.min(REEL_FRAME.width - 240, logo.width * 2) }).png().toBuffer()
  const meta = await sharp(scaled).metadata()
  const left = Math.round((REEL_FRAME.width - (meta.width ?? 0)) / 2)
  const top = Math.round((REEL_FRAME.height - (meta.height ?? 0)) / 2)
  return ground.composite([{ input: scaled, left, top }]).png().toBuffer()
}
