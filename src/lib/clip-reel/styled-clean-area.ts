/**
 * ENG-1269 (V5) — where a clip is CLEAN, for a style-matched video page (ENG-1264): the largest part
 * of the frame with nothing an editor added on top (burned-in captions, another outlet's logo or
 * watermark, a broadcast's timing tower, score bug, name banner or ticker), and where the subject is.
 * The compositor (V3, `cropForBox`) crops the page's media box out of that area around the subject.
 *
 * Unlike the reel clutter plan (full-width bands at the top or bottom, ENG-1173), this is a rectangle:
 * a timing tower down the left of a race broadcast or a picture-in-picture box is cropped AROUND, not
 * dropped for (12 Oct sample: the F1 tower took the left 17% of every frame). Three frames of the
 * chosen window, one vision call; a failed or unusable answer gives the whole frame and says so.
 */
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { z } from 'zod'

import { GEMINI_FLASH_MODEL, callOpenRouterVisionWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'

import { extractClipFrame } from './compose-seventy-thirty'
import { overlayFrameTimes } from './overlay-text-check'
import type { ReelCostRef } from './reel-watch'

export const STYLED_CLEAN_AREA_OPERATION = 'styled_video_clean_area'
const TAG = 'styled_video.clean_area'
/** A clean area smaller than this share of the frame is not worth cropping to. */
export const MIN_CLEAN_SHARE = 0.3

const fraction = z.number().min(0).max(1)
const replySchema = z.object({
  clean: z.object({ left: fraction, top: fraction, right: fraction, bottom: fraction }),
  subject: z.object({ x: fraction, y: fraction }),
  clutter: z.array(z.string().max(80)).max(8).default([]),
})

export interface CleanArea {
  /** In source pixels. */
  clean: { x: number; y: number; width: number; height: number }
  focus: { x: number; y: number }
  /** What was cropped around ("timing tower, left"), for the plan card. */
  clutter: string[]
  /** False when the check could not run or answered nonsense: the whole frame is used. */
  checked: boolean
}

export function cleanAreaPrompt(options: { keepGraphics?: boolean } = {}): string {
  return [
    'You see three frames of one video clip, in order. It will be cropped to fill a box on a news page.',
    'Find the LARGEST rectangle that is clean in ALL three frames: no text or marks an editor added on top of the picture.',
    'Added marks are: a caption bar, a title, another outlet\'s or channel\'s logo or watermark, a broadcast\'s timing',
    'tower or leaderboard, a score bug, a name banner (lower third), a news ticker, a picture-in-picture box, a "LIVE" bug.',
    'NOT added: signs, shop fronts, clothing, screens and banners that are part of the filmed scene.',
    'NOT cropped around: subtitles of the words being spoken. They stay in the picture: keep the rectangle wide and tall enough to hold them.',
    // ENG-1294 (Andre, 14 Oct) — a clip the operator pasted keeps its own graphics.
    options.keepGraphics ? 'NOT cropped around either: name banners, tickers, score bugs, on-screen boxes and other graphics. The operator chose this clip with them; only another outlet\'s or channel\'s logo or watermark is cropped around.' : '',
    'Give the rectangle\'s edges as fractions of the frame (0 = left/top edge, 1 = right/bottom edge), and the point where the',
    'main subject (a face, the car, the product) is, as fractions too. List what you cropped around in a few words each.',
    'Reply with JSON only: {"clean": {"left": 0.17, "top": 0.05, "right": 1, "bottom": 0.86}, "subject": {"x": 0.58, "y": 0.45}, "clutter": ["timing tower, left", "name banner, bottom"]}.',
  ].filter(Boolean).join('\n')
}

/** The model's answer as source pixels, or null when it is unusable (inverted, tiny, off the frame). PURE. */
export function cleanAreaFromReply(reply: unknown, width: number, height: number): CleanArea | null {
  const parsed = replySchema.safeParse(reply)
  if (!parsed.success) return null
  const { clean, subject, clutter } = parsed.data
  if (clean.right <= clean.left || clean.bottom <= clean.top) return null
  if ((clean.right - clean.left) * (clean.bottom - clean.top) < MIN_CLEAN_SHARE) return null
  const x = Math.round(clean.left * width)
  const y = Math.round(clean.top * height)
  const rect = { x, y, width: Math.round(clean.right * width) - x, height: Math.round(clean.bottom * height) - y }
  // The subject is kept inside the clean area: a face half under a ticker centres on its clean half.
  const fx = Math.min(rect.x + rect.width, Math.max(rect.x, subject.x * width))
  const fy = Math.min(rect.y + rect.height, Math.max(rect.y, subject.y * height))
  return { clean: rect, focus: { x: Math.round(fx), y: Math.round(fy) }, clutter, checked: true }
}

/** The whole frame, centred: what is used when the check cannot answer. PURE. */
export function wholeFrame(width: number, height: number): CleanArea {
  return { clean: { x: 0, y: 0, width, height }, focus: { x: Math.round(width / 2), y: Math.round(height * 0.45) }, clutter: [], checked: false }
}

export async function findCleanArea(params: {
  service: SupabaseClient
  workspaceId: string
  actorUserId: string
  videoPath: string
  workDir: string
  width: number
  height: number
  window: { startSeconds: number; endSeconds: number }
  costRefs: ReelCostRef[]
  /** ENG-1294 — a clip the operator pasted: its graphics stay in the picture. */
  keepGraphics?: boolean
  call?: typeof callOpenRouterVisionWithFinishReason
}): Promise<CleanArea> {
  const fallback = wholeFrame(params.width, params.height)
  const frames: Buffer[] = []
  try {
    for (const [i, at] of overlayFrameTimes(params.window).entries()) {
      const png = await extractClipFrame(params.videoPath, join(params.workDir, `clean-${i}.png`), at).catch(() => null)
      if (png) frames.push(await sharp(png).resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer())
    }
  } catch {
    return fallback
  }
  if (frames.length !== 3) return fallback
  try {
    const completion = await (params.call ?? callOpenRouterVisionWithFinishReason)(
      cleanAreaPrompt({ keepGraphics: params.keepGraphics }),
      frames.map((b, i) => ({ base64: b.toString('base64'), mimeType: 'image/jpeg', label: `Frame ${i + 1}:` })),
      'Where is this clip clean, and where is its subject?',
      // Gemini Flash spends small token caps on reasoning (ENG-1201): 2,000 keeps the answer whole.
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 2_000, responseFormat: { type: 'json_object' }, timeout: 30_000, maxRetries: 1, tag: TAG },
    )
    const recorded = await recordOpenRouterCost(params.service, { workspaceId: params.workspaceId, actorUserId: params.actorUserId, operation: STYLED_CLEAN_AREA_OPERATION, completion })
    params.costRefs.push({ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded })
    if (completion.finishReason !== 'stop') return fallback
    return cleanAreaFromReply(parseAIResponse(completion.content), params.width, params.height) ?? fallback
  } catch {
    params.costRefs.push({ provider: 'openrouter', externalId: null, costUsd: null, recorded: false })
    return fallback
  }
}
