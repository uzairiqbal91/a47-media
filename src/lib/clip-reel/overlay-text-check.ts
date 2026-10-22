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
 *
 * ENG-1442 (Andre, 19 Oct) — "captions" it finds no longer crop or drop a clip (`COUNTED_CLUTTER`):
 * they only switch our subtitles off for it. Another outlet's logo and a watermark still count.
 * ENG-1502 (Andre, 21 Oct) — a news outlet's or aggregator's logo counts on its own posts too (`outletLogoRule`).
 */
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { z } from 'zod'

import { GEMINI_FLASH_MODEL, callOpenRouterVisionWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost, type LedgerLink } from '@/lib/ai/openrouter-cost-ledger'
import { extractClipFrame } from './compose-seventy-thirty'
import { CLUTTER_KINDS, outletLogoRule, type ClutterItem, type ReelCostRef } from './reel-watch'

export const OVERLAY_CHECK_TAG = 'reel.overlay_check'
/** Where in the window the frames are taken. */
const FRAME_SHARES = [0.15, 0.5, 0.85] as const

const replySchema = z.object({
  overlays: z.array(z.object({
    kind: z.enum(CLUTTER_KINDS),
    left: z.number().catch(0).transform((v) => Math.min(1, Math.max(0, v))).default(0),
    right: z.number().catch(1).transform((v) => Math.min(1, Math.max(0, v))).default(1),
    top: z.number().min(0).max(1),
    bottom: z.number().min(0).max(1),
    frames: z.array(z.number().int().min(1).max(3)).min(1),
  })).max(8),
})

/**
 * ENG-1322 (Andre, 15 Oct, replacing the 9 Oct rule that a creator's own caption is clutter) — only
 * what someone OTHER than the creator put on top: a reposter's captions, another outlet's logo, a
 * platform watermark. The creator's own titles, banners, graphics and on-screen text are content, and
 * so are subtitles of the spoken words (ENG-1294). When unsure, nothing is listed.
 */
export function overlayCheckPrompt(account: string | null): string {
  const handle = account ? account.replace(/^@+/, '') : ''
  return [
    `You see three frames of one short social video, in order${handle ? `, posted by @${handle}` : ''}.`,
    'List ONLY marks someone OTHER than the video\'s creator put on top of the picture (a news outlet\'s or aggregator\'s own mark counts, even on a video it posted). Exactly three kinds:',
    '"captions": a caption, headline or reaction line written ON TOP of the footage in a social-post style (a text block above or',
    'below the picture, a headline bar, big text over it), WHOEVER posted it;',
    `${outletLogoRule(handle)};`,
    '"watermark": a platform or app watermark (TikTok, CapCut, a reposting app).',
    'NOT listed: the produced video\'s own titles, name banners, lower thirds, graphics, score bars, tickers, on-screen text, app',
    'screens or chat boxes; text that is part of the filmed scene (signs, screens, clothing); subtitles of the words being spoken.',
    'When unsure, do not list it.',
    'top and bottom (fractions of the height) and left and right (fractions of the width) are where it sits, tight to it.',
    'frames lists which frames (1, 2, 3) show it.',
    'Reply with JSON only: {"overlays": [{"kind": "watermark", "top": 0.86, "bottom": 0.95, "left": 0.62, "right": 0.97, "frames": [1, 2, 3]}]}. No overlays: {"overlays": []}.',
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
      return { kind: o.kind, top: o.top, bottom: o.bottom, left: o.left, right: o.right, from_seconds: from, to_seconds: to }
    })
}

/** The watch's clutter plus what the check found that the watch had not (by band and kind). PURE. */
export function mergeClutter(watched: readonly ClutterItem[], found: readonly ClutterItem[]): ClutterItem[] {
  const overlaps = (a: ClutterItem, b: ClutterItem) => {
    const shared = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    // ENG-1322 — and across: a handle top-right is not the logo top-left at the same height.
    const across = Math.min(a.right ?? 1, b.right ?? 1) - Math.max(a.left ?? 0, b.left ?? 0)
    return shared > 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top) && across > 0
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
