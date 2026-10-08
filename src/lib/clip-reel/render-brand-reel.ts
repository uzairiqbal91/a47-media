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
import { composeBrandReel, type ComposeBrandReelResult } from './compose-brand-reel'
import { fitReelHeadline, renderReelOverlay, sanitizeReelHeadline, type ReelHeadlineFit } from './render-brand-reel-overlay'
import type { ReelBranding } from './reel-brand'
import { REEL_SAFE_RECT } from './reel-safe-zone'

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
  let fits = fitReelHeadline(params.headline, HEADLINE_TEXT_WIDTH)
  // A headline that was only emoji has nothing to draw; that is not "too long".
  const offered = sanitizeReelHeadline(params.headline).length > 0
  let leftOut: RenderBrandReelResult['headlineLeftOut'] = offered && fits.length === 0 ? 'too_long' : null

  for (;;) {
    const layout = planReelLayout({
      template: params.template,
      sourceWidth: params.sourceWidth,
      sourceHeight: params.sourceHeight,
      headlineHeights: fits.map((fit) => fit.blockHeight),
      logo: params.branding.logo ? { width: params.branding.logo.width, height: params.branding.logo.height, clearSpace: params.branding.logo.clearSpace } : null,
      keepClear: params.keepClear,
      ownLogoCorners: params.ownLogoCorners,
    })
    const fit = layout.headline ? fits[layout.headline.sizeIndex] : null
    const overlay = await renderReelOverlay({
      layout,
      fit,
      colors: params.branding.colors,
      fontFamily: params.branding.fontFamily,
      logoPng: params.branding.logo?.png ?? null,
    })
    if (!overlay.ok) {
      // Drop this size and every larger one, then lay out again.
      fits = fits.slice((layout.headline?.sizeIndex ?? 0) + 1)
      if (fits.length === 0) leftOut = 'too_long'
      continue
    }
    const composed = await composeBrandReel({
      clipPath: params.clipPath,
      outPath: params.outPath,
      workDir: params.workDir,
      startSeconds: params.startSeconds,
      durationSeconds: params.durationSeconds,
      layout,
      overlayPng: overlay.png,
      groundHex: params.branding.colors.groundHex,
      ...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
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
