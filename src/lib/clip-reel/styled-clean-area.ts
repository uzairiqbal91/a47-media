/**
 * ENG-1269 (V5) — how a clip is framed in a style-matched video page (ENG-1264). ENG-1322 (Andre,
 * 15 Oct) — one vision call over three frames of the window says what MATTERS in the picture (people,
 * the product, on-screen text and boxes, subtitles, the creator's own banners) and what is CLUTTER
 * (only another outlet's logo or a platform watermark; ENG-1442: captions burned in are content). Clutter
 * outside what matters is cropped off; clutter inside it is blurred where it is. The compositor
 * (`cropForBox`) fills the page's box when that keeps everything that matters, and otherwise shows
 * the whole clean area on a blurred copy of itself. A failed or unusable answer keeps the whole frame.
 */
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { z } from 'zod'

import { GEMINI_FLASH_MODEL, callOpenRouterVisionWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'

import { extractClipFrame } from './compose-seventy-thirty'
import { overlayFrameTimes } from './overlay-text-check'
import { outletLogoRule, type ReelCostRef } from './reel-watch'

export const STYLED_CLEAN_AREA_OPERATION = 'styled_video_clean_area'
const TAG = 'styled_video.clean_area'
/** A crop that would keep less than this share of the frame is not made: the clutter is blurred instead. */
export const MIN_CLEAN_SHARE = 0.3
/** Room left around a piece of clutter, as a share of the frame, so its edge never shows. */
const CLUTTER_MARGIN = 0.01
/**
 * The most of the frame a blur may cover. Andre (15 Oct): blur just the logo. A bigger piece the
 * crop cannot take is left as it is (when unsure, keep it), never a blurred slab over the picture.
 */
export const MAX_PATCH_SHARE = 0.12

// A model's edge a hair past the frame ("right": 1.01) is the frame's edge, not a reason to lose the piece.
const fraction = z.number().transform((v) => Math.min(1, Math.max(0, v)))
const edges = z.object({ left: fraction, top: fraction, right: fraction, bottom: fraction })
const replySchema = z.object({
  content: edges,
  subject: z.object({ x: fraction, y: fraction }),
  clutter: z.array(z.unknown()).catch([]).transform((items) => items.flatMap((raw) => {
    const item = edges.extend({ kind: z.enum(['outlet_logo', 'watermark', 'captions']), what: z.string().max(80).catch('') }).safeParse(raw)
    return item.success && item.data.right > item.data.left && item.data.bottom > item.data.top ? [item.data] : []
  }).slice(0, 8)).default([]),
})

/** A rectangle of the source frame, in its pixels. */
type Rect = { x: number; y: number; width: number; height: number }

export interface CleanArea {
  /** In source pixels: the part of the frame that may be shown (clutter at its edges cropped off). */
  clean: Rect
  focus: { x: number; y: number }
  /** What was cropped off or blurred ("TikTok watermark, bottom right"), for the plan card. */
  clutter: string[]
  /** False when the check could not run or answered nonsense: the whole frame is used. */
  checked: boolean
  /**
   * ENG-1322 — everything that matters in the picture (people, the product, on-screen text and boxes,
   * subtitles, the creator's own banners), in source pixels. Never cut: a box that cannot hold it shows
   * the whole clean area on a blurred copy of itself.
   */
  content: Rect
  /** ENG-1322 — clutter inside what matters: blurred where it is, never cropped (source pixels). */
  patches: Rect[]
  /**
   * ENG-1442 — captions burned in that the check saw (source pixels): never cropped or blurred, and our
   * subtitles are switched off for the clip. Empty when none were seen or the check did not run.
   */
  captions?: Rect[]
}

/**
 * ENG-1322 (Andre, 15 Oct) — what the check looks for. Clutter is ONLY another outlet's logo, a
 * platform watermark, or captions another creator added; the poster's own logo, banners, titles,
 * subtitles and on-screen boxes are content (staging, 15 Oct: the Videoclaw prompt box was called
 * clutter and the top third of every slide was cut; a16z's own logo was cut off a16z's reel).
 * ENG-1502 (Andre, 21 Oct) — except a news outlet's or aggregator's logo, which is clutter on its own
 * posts too (`outletLogoRule`); a company's own (a16z's) stays.
 */
export function cleanAreaPrompt(options: { account?: string | null } = {}): string {
  const handle = options.account ? options.account.replace(/^@+/, '') : ''
  return [
    `You see three frames of one video clip, in order${handle ? `. It was posted by @${handle}` : ''}. It will be shown in a box on a news page.`,
    '1. "content": the SMALLEST rectangle that holds EVERYTHING that matters in all three frames: people and faces, the product,',
    'the action, and every piece of text or graphics that is part of the video: on-screen text, app screens, chat or prompt boxes,',
    'subtitles, captions or headlines written over the footage, the creator\'s own titles, name banners, graphics and animations.',
    'When unsure whether something matters, include it.',
    '2. "clutter": ONLY marks someone OTHER than the creator put on top (a news outlet\'s or aggregator\'s own mark counts, even on a video it posted). Exactly two kinds:',
    `${outletLogoRule(handle)};`,
    '"watermark": a platform\'s watermark (TikTok, CapCut, Instagram, a reposting app).',
    'Anything else is NOT clutter. When unsure, it is not clutter. Give each piece\'s rectangle and a few words saying what it is.',
    '3. "subject": the point the eye should follow (a face, the product).',
    'All positions are fractions of the frame (0 = left/top edge, 1 = right/bottom edge).',
    'Reply with JSON only: {"content": {"left": 0, "top": 0.05, "right": 0.92, "bottom": 1}, "subject": {"x": 0.58, "y": 0.45}, "clutter": [{"kind": "watermark", "what": "TikTok watermark", "left": 0.7, "top": 0.88, "right": 0.97, "bottom": 0.96}]}. No clutter: "clutter": [].',
  ].join('\n')
}

const area = (r: Rect) => r.width * r.height
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/**
 * ENG-1322 — crop off the clutter that sits outside what matters; blur the clutter inside it. Each
 * piece is cut from the side that keeps the most picture, never into the content, and never below
 * MIN_CLEAN_SHARE of the frame (a piece that cannot go that way is blurred). PURE.
 */
export function frameAroundClutter(content: Rect, clutter: readonly Rect[], width: number, height: number): { clean: Rect; patches: Rect[] } {
  let clean: Rect = { x: 0, y: 0, width, height }
  const blurred: Rect[] = []
  for (const piece of clutter) {
    if (!overlaps(piece, clean)) continue
    const right = clean.x + clean.width
    const bottom = clean.y + clean.height
    const options: Rect[] = []
    if (piece.x + piece.width <= content.x) options.push({ ...clean, x: piece.x + piece.width, width: right - (piece.x + piece.width) })
    if (piece.x >= content.x + content.width) options.push({ ...clean, width: piece.x - clean.x })
    if (piece.y + piece.height <= content.y) options.push({ ...clean, y: piece.y + piece.height, height: bottom - (piece.y + piece.height) })
    if (piece.y >= content.y + content.height) options.push({ ...clean, height: piece.y - clean.y })
    const best = options.filter((o) => o.width > 0 && o.height > 0 && area(o) >= MIN_CLEAN_SHARE * width * height).sort((a, b) => area(b) - area(a))[0]
    if (best) clean = best
    else if (area(piece) <= MAX_PATCH_SHARE * width * height) blurred.push(piece)
  }
  return { clean, patches: blurred.filter((p) => overlaps(p, clean)) }
}

/** The model's answer as source pixels, or null when it is unusable (inverted, off the frame). PURE. */
export function cleanAreaFromReply(reply: unknown, width: number, height: number): CleanArea | null {
  const parsed = replySchema.safeParse(reply)
  if (!parsed.success) return null
  const { content: c, subject } = parsed.data
  // ENG-1442 (Andre, 19 Oct) — captions burned in are used as they are: never cropped or blurred, even
  // when the model still lists them.
  const clutter = parsed.data.clutter.filter((item) => item.kind !== 'captions')
  const captions = parsed.data.clutter.filter((item) => item.kind === 'captions')
  if (c.right <= c.left || c.bottom <= c.top) return null
  const px = (e: { left: number; top: number; right: number; bottom: number }, margin = 0): Rect => {
    const x = Math.max(0, Math.round((e.left - margin) * width))
    const y = Math.max(0, Math.round((e.top - margin) * height))
    return { x, y, width: Math.min(width, Math.round((e.right + margin) * width)) - x, height: Math.min(height, Math.round((e.bottom + margin) * height)) - y }
  }
  const content = px(c)
  const pieces = clutter.map((item) => px(item, CLUTTER_MARGIN))
  const { clean, patches } = frameAroundClutter(content, pieces, width, height)
  const blurredSet = new Set(patches)
  const croppedOff = (r: Rect) => !overlaps(r, clean)
  // Only what was cropped off or blurred is named on the plan card; a piece left in is not.
  const labels = clutter.flatMap((item, i) => {
    const what = item.what || item.kind.replace('_', ' ')
    return blurredSet.has(pieces[i]) ? [`${what} (blurred)`] : croppedOff(pieces[i]) ? [what] : []
  })
  // The subject is kept inside what may be shown.
  const fx = Math.min(clean.x + clean.width, Math.max(clean.x, subject.x * width))
  const fy = Math.min(clean.y + clean.height, Math.max(clean.y, subject.y * height))
  // Content never reaches past what may be shown (a cut never enters it, but rounding may).
  const cx = Math.max(content.x, clean.x)
  const cy = Math.max(content.y, clean.y)
  const shown = { x: cx, y: cy, width: Math.min(content.x + content.width, clean.x + clean.width) - cx, height: Math.min(content.y + content.height, clean.y + clean.height) - cy }
  return { clean, focus: { x: Math.round(fx), y: Math.round(fy) }, clutter: labels, checked: true, content: shown, patches, captions: captions.map((item) => px(item)) }
}

/** The whole frame, centred, all of it content: what is used when the check cannot answer (when unsure, keep it). PURE. */
export function wholeFrame(width: number, height: number): CleanArea {
  const all = { x: 0, y: 0, width, height }
  return { clean: all, focus: { x: Math.round(width / 2), y: Math.round(height * 0.45) }, clutter: [], checked: false, content: all, patches: [] }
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
  /** ENG-1322 — who posted the clip: their own logo and handle are never clutter. */
  account?: string | null
  /** The vision call's own limit, and its retries (a slide framed late in a slot gets one short try). */
  timeoutMs?: number
  retries?: number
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
      cleanAreaPrompt({ account: params.account }),
      frames.map((b, i) => ({ base64: b.toString('base64'), mimeType: 'image/jpeg', label: `Frame ${i + 1}:` })),
      'What matters in this clip, what is clutter, and where is its subject?',
      // Gemini Flash spends small token caps on reasoning (ENG-1201): 2,000 keeps the answer whole.
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 2_000, responseFormat: { type: 'json_object' }, timeout: params.timeoutMs ?? 30_000, maxRetries: params.retries ?? 1, tag: TAG },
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
