/**
 * ENG-1201 — a stricter second look for text an editor ADDED on top of a clip (a creator's caption,
 * subtitles, a title, a handle, a watermark, another outlet's logo), after the watch.
 *
 * Staging, 9 Oct: a Global Village clip from @thedubailist carried the creator's caption burned in
 * ("Summer is over & Dubai's best season is approaching") and the watch did not report it, so it
 * was neither cropped nor dropped. The watch reads the whole video at once and judges many things;
 * this check looks at three still frames inside the chosen window and asks only this question. What
 * it finds joins the watch's clutter list, so the existing crop-or-drop rule decides (ENG-1173).
 * It only ever ADDS clutter: a failed or unreadable check changes nothing.
 */
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { z } from 'zod'

import { GEMINI_FLASH_MODEL, callOpenRouterVisionWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost, type LedgerLink } from '@/lib/ai/openrouter-cost-ledger'
import { extractClipFrame } from './compose-seventy-thirty'
import { CLUTTER_KINDS, type ClutterItem, type ReelCostRef } from './reel-watch'

export const OVERLAY_CHECK_TAG = 'reel.overlay_check'
/** Where in the window the frames are taken. */
const FRAME_SHARES = [0.15, 0.5, 0.85] as const

const replySchema = z.object({
  overlays: z.array(z.object({
    kind: z.enum(CLUTTER_KINDS),
    top: z.number().min(0).max(1),
    bottom: z.number().min(0).max(1),
    frames: z.array(z.number().int().min(1).max(3)).min(1),
  })).max(8),
})

/**
 * Unlike the watch (which leaves a creator's own title to `has_own_headline`), added WORDS count here
 * whoever added them: Andre, 9 Oct — a creator's caption burned in is cropped off or the clip dropped.
 * The poster's own handle or logo is still not listed: it is their credit (`own_logo_corners`).
 * ENG-1294 (Andre, 14 Oct): nor are subtitles of the spoken words — a clip with its own subtitles is
 * used as it is (the watch reports them separately, and ours are switched off for it).
 */
export function overlayCheckPrompt(account: string | null): string {
  const handle = account ? account.replace(/^@+/, '') : ''
  return [
    'You see three frames of one short social video, in order.',
    'List text and marks an EDITOR ADDED ON TOP of the picture: a caption bar, a title or headline, a',
    'creator\'s caption sentence, another account\'s handle, a platform watermark, another outlet\'s logo, score or news graphics.',
    'NOT text that is part of the filmed scene: signs, shop fronts, clothing, screens, packaging, banners in the scene.',
    'NOT subtitles: the words being SPOKEN, written on screen as they are said (one line or a few words at a time) are never listed.',
    handle ? `NOT the poster's own handle or logo in a corner (the video was posted by @${handle}); their added words ARE listed.` : '',
    'kind is "captions" (any added sentence or words that are not subtitles of the speech), "outlet_logo", "graphic" or "watermark".',
    'top and bottom are where it sits, as fractions of the frame height (0 = top edge, 1 = bottom edge), tight to the text itself.',
    'frames lists which frames (1, 2, 3) show it.',
    'Reply with JSON only: {"overlays": [{"kind": "captions", "top": 0.18, "bottom": 0.27, "frames": [1, 2, 3]}]}. No overlays: {"overlays": []}.',
  ].filter(Boolean).join('\n')
}

/** The frames' times inside the window. PURE. */
export function overlayFrameTimes(window: { startSeconds: number; endSeconds: number }): number[] {
  const length = Math.max(0, window.endSeconds - window.startSeconds)
  return FRAME_SHARES.map((share) => Math.round((window.startSeconds + share * length) * 100) / 100)
}

/** The reply as clutter items, timed across the window by the frames that showed each. PURE. */
export function overlaysAsClutter(reply: unknown, window: { startSeconds: number; endSeconds: number }): ClutterItem[] {
  const parsed = replySchema.safeParse(reply)
  if (!parsed.success) return []
  const times = overlayFrameTimes(window)
  return parsed.data.overlays
    .filter((o) => o.bottom > o.top)
    .map((o) => {
      // It may show any time up to the nearest frame that did NOT show it (or the window's edge):
      // a trim must never start while it could still be on screen.
      const first = Math.min(...o.frames) - 1
      const last = Math.max(...o.frames) - 1
      const from = first === 0 ? window.startSeconds : times[first - 1]
      const to = last === times.length - 1 ? window.endSeconds : times[last + 1]
      return { kind: o.kind, top: o.top, bottom: o.bottom, from_seconds: from, to_seconds: to }
    })
}

/** The watch's clutter plus what the check found that the watch had not (by band and kind). PURE. */
export function mergeClutter(watched: readonly ClutterItem[], found: readonly ClutterItem[]): ClutterItem[] {
  const overlaps = (a: ClutterItem, b: ClutterItem) => {
    const shared = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    return shared > 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top)
  }
  return [...watched, ...found.filter((f) => !watched.some((w) => w.kind === f.kind && overlaps(w, f)))]
}

export interface OverlayCheckParams {
  service: SupabaseClient
  workspaceId: string
  actorUserId: string | null
  /** ENG-1141 — the run / plan item / task this spend served, written on its ledger rows. */
  link?: LedgerLink
  videoPath: string
  window: { startSeconds: number; endSeconds: number }
  workDir: string
  costRefs: ReelCostRef[]
  /** Who posted the clip: their own handle or logo is their credit, never clutter. */
  account?: string | null
  call?: typeof callOpenRouterVisionWithFinishReason
}

/** The added text the frames show inside the window, as clutter. [] when none, or when the check could not run. */
export async function checkOverlayText(params: OverlayCheckParams): Promise<ClutterItem[]> {
  const frames: Buffer[] = []
  try {
    for (const [i, at] of overlayFrameTimes(params.window).entries()) {
      const png = await extractClipFrame(params.videoPath, join(params.workDir, `overlay-${i}.png`), at).catch(() => null)
      if (png) frames.push(await sharp(png).resize({ width: 540, withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer())
    }
  } catch {
    return []
  }
  if (frames.length !== FRAME_SHARES.length) return []
  try {
    const completion = await (params.call ?? callOpenRouterVisionWithFinishReason)(
      overlayCheckPrompt(params.account ?? null),
      frames.map((b, i) => ({ base64: b.toString('base64'), mimeType: 'image/jpeg', label: `Frame ${i + 1}:` })),
      'What did an editor add on top of this video?',
      // `maxRetries` counts attempts: one call, no retry.
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 2_000, responseFormat: { type: 'json_object' }, timeout: 30_000, maxRetries: 1, tag: OVERLAY_CHECK_TAG },
    )
    const recorded = await recordOpenRouterCost(params.service, { workspaceId: params.workspaceId, actorUserId: params.actorUserId, operation: 'reel_overlay_check', completion, ...params.link })
    params.costRefs.push({ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded })
    if (completion.finishReason !== 'stop') return []
    return overlaysAsClutter(parseAIResponse(completion.content), params.window)
  } catch {
    params.costRefs.push({ provider: 'openrouter', externalId: null, costUsd: null, recorded: false })
    return []
  }
}
