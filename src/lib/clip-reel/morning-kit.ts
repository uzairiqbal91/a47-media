/**
 * ENG-1288 (V12 M2) — the morning editorial's videos in the brand's video style (kit). One switch,
 * `MORNING_VIDEO_KITS_ENABLED`, gates the look (and, from M3, the price); off is the rollback.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { KeepClearBand } from './brand-reel-layout'
import type { KitVideoClip } from './kit-video-page'
import { COUNTED_CLUTTER, type ClutterItem, type TimedRows } from './reel-watch'
import { reelEditParts, type EditorialReelRow } from './reel-store'
import { MIN_CLEAN_SHARE } from './styled-clean-area'
import { PIECE_CENTS, REEL_CENTS } from '@/lib/usage/prices'
import { presetIdOf, videoPreset } from './video-kit-presets'
import { resolveVideoKit, type ResolvedVideoKit } from './video-kit-store'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function morningVideoKitsEnabled(): boolean {
  return process.env.MORNING_VIDEO_KITS_ENABLED === 'true'
}

/**
 * ENG-1289 (V12 M3) — a morning reel's price: with the switch on, a video page like chat's (55¢,
 * Andre's written OK 13 Oct); off, the old 4¢. A change to a finished reel is never charged.
 */
export function morningReelCents(): number {
  return morningVideoKitsEnabled() ? PIECE_CENTS.video : REEL_CENTS
}

/** A ref that names a reel video style of this brand (a ready-made reel look, or its own reel kit). */
export async function isReelKitRef(service: SupabaseClient, workspaceId: string, ref: string): Promise<boolean> {
  const preset = presetIdOf(ref)
  if (preset) return videoPreset(preset).format === 'reel'
  if (!UUID.test(ref)) return false
  const { data } = await service.from('brand_reel_styles').select('id').eq('client_workspace_id', workspaceId).eq('id', ref).eq('format', 'reel').not('kit', 'is', null).maybeSingle()
  return Boolean(data)
}

/**
 * The video style a morning reel is drawn in, or null for the reel look: with the switch on, a first
 * make takes the brand's default (else the house reel); an edit keeps the style the reel was stamped
 * with; a style switch to a video style takes that one. A reel made before the switch keeps its look.
 */
export async function morningKitFor(
  service: SupabaseClient,
  reel: Pick<EditorialReelRow, 'client_workspace_id' | 'kit_ref'>,
  edit: EditorialReelRow['edit'],
  /** ENG-1547 — a video style set already matched to this story. Ignored on an edit. */
  matchedSetId?: string | null,
): Promise<ResolvedVideoKit | null> {
  if (!morningVideoKitsEnabled()) return null
  // ENG-1846 — a style switch may come with other changes in one edit.
  const styleRef = reelEditParts(edit).style
  if (styleRef !== undefined) {
    return await isReelKitRef(service, reel.client_workspace_id, styleRef) ? resolveVideoKit(service, reel.client_workspace_id, 'reel', styleRef) : null
  }
  if (edit) return reel.kit_ref ? resolveVideoKit(service, reel.client_workspace_id, 'reel', reel.kit_ref) : null
  if (matchedSetId && await isReelKitRef(service, reel.client_workspace_id, matchedSetId)) {
    return resolveVideoKit(service, reel.client_workspace_id, 'reel', matchedSetId)
  }
  return resolveVideoKit(service, reel.client_workspace_id, 'reel', null)
}

/**
 * The clean area and focus of a morning clip, from what its watch saw: another outlet's logo or a
 * watermark in a band along the top or bottom is cropped off (burned-in captions stay, ENG-1442); a
 * face is kept in view. A band
 * across the middle cannot be cropped around (subtitles skip it as before). With too little left,
 * the whole frame is used.
 * ENG-1442 — the clip's words burned in (its captions in `clutter`, and `ownWordRows`: its own
 * subtitles' rows, null when not known) are what matters too: never framed out of the box. PURE.
 */
export function cleanFromBands(
  width: number,
  height: number,
  clutter: readonly (Pick<ClutterItem, 'top' | 'bottom'> & { kind?: ClutterItem['kind'] })[],
  keepClear: readonly KeepClearBand[],
  ownWordRows?: ReadonlyArray<{ top: number; bottom: number }> | null,
): Pick<KitVideoClip, 'clean' | 'focus' | 'content'> {
  let top = 0
  let bottom = 1
  for (const band of clutter) {
    if (band.bottom <= band.top) continue
    // ENG-1322 — the creator's own graphics are never cropped around (stored before 15 Oct as "graphic").
    if (band.kind && !COUNTED_CLUTTER.has(band.kind)) continue
    // A band touching the upper third crops the top; one touching the lower third, the bottom.
    if (band.top <= 1 / 3 && band.bottom <= 0.5) top = Math.max(top, band.bottom)
    else if (band.bottom >= 2 / 3 && band.top >= 0.5) bottom = Math.min(bottom, band.top)
  }
  // ENG-1442 — a crop never reaches into the clip's words: a logo or watermark band beside a caption
  // is left partly in rather than cutting the caption.
  const said = [...clutter.filter((band) => band.kind === 'captions'), ...(ownWordRows ?? [])].filter((band) => band.bottom > band.top)
  // Its own subtitles at rows not known may be anywhere: nothing is cropped off.
  if (ownWordRows === null) { top = 0; bottom = 1 } else if (said.length > 0) {
    top = Math.min(top, ...said.map((band) => band.top))
    bottom = Math.max(bottom, ...said.map((band) => band.bottom))
  }
  if (bottom - top < MIN_CLEAN_SHARE) { top = 0; bottom = 1 }
  const y = Math.round(top * height)
  const clean = { x: 0, y, width, height: Math.round(bottom * height) - y }
  const face = keepClear.find((band) => band.kind === 'face' && band.bottom > band.top)
  const fy = face ? ((face.top + face.bottom) / 2) * height : clean.y + clean.height * 0.45
  // ENG-1322 (Andre, 15 Oct) — a WIDE clip is shown whole: a box that cannot hold it (a tall reel)
  // shows it on a blurred copy instead of cutting its sides. A tall clip fills its box as before
  // (review of #1727: marking it whole put blurred sides on every phone video).
  const focus = { x: Math.round(width / 2), y: Math.round(Math.min(clean.y + clean.height, Math.max(clean.y, fy))) }
  if (clean.width > clean.height) return { clean, focus, content: clean }
  // ENG-1442 (staging, 19 Oct: a @lovindubai reel showed only a band around the faces, its captions
  // above and below cut off) — a tall clip showing words burned in keeps them, and its faces, in view:
  // a box that cannot hold them shows the whole clip on a blurred copy of itself.
  const words = wordsContent(clean, clutter, keepClear, ownWordRows, height)
  return words ? { clean, focus, content: words } : { clean, focus }
}

/**
 * ENG-1442 — the part of the clean area holding the clip's burned-in words and its faces, full width;
 * the whole clean area when its own subtitles' rows are not known; null when it shows no words. PURE.
 */
export function wordsContent(
  clean: { x: number; y: number; width: number; height: number },
  clutter: readonly (Pick<ClutterItem, 'top' | 'bottom'> & { kind?: ClutterItem['kind'] })[],
  keepClear: readonly KeepClearBand[],
  ownWordRows: ReadonlyArray<{ top: number; bottom: number }> | null | undefined,
  height: number,
): { x: number; y: number; width: number; height: number } | null {
  if (ownWordRows === null) return clean
  const words = [...clutter.filter((band) => band.kind === 'captions'), ...(ownWordRows ?? [])].filter((band) => band.bottom > band.top)
  if (words.length === 0) return null
  const rows = [...words, ...keepClear.filter((band) => band.kind === 'face' && band.bottom > band.top)]
  const top = Math.max(clean.y, Math.round(Math.min(...rows.map((r) => r.top)) * height))
  const bottom = Math.min(clean.y + clean.height, Math.round(Math.max(...rows.map((r) => r.bottom)) * height))
  return bottom > top ? { x: clean.x, y: top, width: clean.width, height: bottom - top } : clean
}

/**
 * ENG-1338 — the rows (source pixels) where a morning clip shows its own words, from its watch's
 * keep-clear text bands (a face is not words) and its `own_text` showing in the window (a headline
 * card, a name banner: `ownTextShowing`, with the seconds they show), for our subtitles to stay off
 * them (Andre, 15 Oct). Production, 16 Oct: berita ks 652c7bf7, our subtitle over the clip's own
 * one-second headline card, which keep-clear never held. PURE.
 */
export function ownTextRows(height: number, keepClear: unknown, showing: TimedRows = []): Pick<KitVideoClip, 'textBands'> {
  const rows = ownTextBandShares(keepClear, showing).map((band) => ({ ...band, top: band.top * height, bottom: band.bottom * height }))
  return rows.length ? { textBands: rows } : {}
}

/**
 * The one rule for which rows are a clip's own words (shares of the frame height):
 * every keep-clear band but a face (shown all the time: kept first), then the `own_text` rows showing in
 * the window (with their seconds); clamped, at most `MAX_TEXT_BANDS`. Chat plans (`withTextBands`) and the morning path both use it. PURE.
 */
export function ownTextBandShares(keepClear: unknown, showing: TimedRows = []): TimedRows {
  return [...(Array.isArray(keepClear) ? keepClear : []), ...showing]
    .filter((b): b is TimedRows[number] & { kind?: string } => typeof b?.top === 'number' && typeof b?.bottom === 'number' && b.kind !== 'face')
    .map((b) => ({
      top: Math.max(0, Math.min(1, b.top)),
      bottom: Math.max(0, Math.min(1, b.bottom)),
      ...(b.from != null ? { from: b.from } : {}),
      ...(b.to != null ? { to: b.to } : {}),
    }))
    .filter((b) => b.bottom > b.top)
    .slice(0, MAX_TEXT_BANDS)
}

/** Rows of a clip's own words kept per clip: eight keep-clear rows and eight `own_text` rows fit. */
export const MAX_TEXT_BANDS = 16
