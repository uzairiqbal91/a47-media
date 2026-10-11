/**
 * ENG-1177 — two cheap looks at the reel cover with the app's vision model (Gemini Flash, as the
 * ENG-1201 overlay check uses):
 *
 * 1. `lookAtCover` boxes what is still on a frame that the clean-up must remove — text or graphics
 *    added on top of the video, and the venue's advertising boards — and the faces that must never
 *    change. It runs on the plain frame (what to clean: the watch missed both the creator's "to be
 *    continued……" and the LED boards on reel 4cca57f0, 10 Oct) and again on the cleaned frame (is it
 *    really clean?). A cover is called clean only when this look finds nothing left.
 * 2. `pickActionFrame` picks, among frames of the reel, the one showing the main action itself, for
 *    when the watch's moment cannot be used (on 4cca57f0 it named 350 s of a 285 s clip).
 *
 * Neither ever throws: a failed look is `null` (the caller decides what that means), with the
 * completion returned so its cost is recorded either way.
 */
import sharp from 'sharp'
import { z } from 'zod'

import { GEMINI_FLASH_MODEL, callOpenRouterVisionWithFinishReason, parseAIResponse, type OpenRouterCompletion } from '@/lib/ai/openrouter'
import type { CoverBox } from './reel-cover-clean'

export const COVER_LOOK_TAG = 'reel.cover_look'
export const COVER_PICK_TAG = 'reel.cover_pick'

export const COVER_MARK_KINDS = ['overlay_text', 'overlay_logo', 'score_graphic', 'ad_board'] as const
export type CoverMarkKind = (typeof COVER_MARK_KINDS)[number]
export interface CoverMark extends CoverBox { kind: CoverMarkKind }
export interface CoverLook {
  marks: CoverMark[]
  faces: CoverBox[]
  /** Marks the reply named that could not be read (a bad kind or box): never "nothing left". */
  unreadable: number
}

export const COVER_LOOK_PROMPT = [
  'You see one still frame of a video. It will be the cover image of a social media post.',
  'List every mark on it that must be removed. A mark counts whenever any letters, words or a logo show on it, even blurred,',
  'out of focus, partly hidden behind a person or cut off at the edge of the frame. Only a plain, blank surface is not listed.',
  '- "overlay_text": words added ON TOP of the video by an editor or broadcaster: captions, subtitles, titles, a creator\'s caption such as "to be continued", account handles, any added text;',
  '- "overlay_logo": a broadcaster\'s, channel\'s, app\'s or account\'s logo or watermark added on top;',
  '- "score_graphic": a score bug, score bar, ticker or other broadcast graphic added on top;',
  '- "ad_board": advertising in the venue: stadium, LED, perimeter or pitch-side advertising boards and hoardings, sponsor banners on walls or fences.',
  '  Look hard behind the people: a coloured board with large blurred letters or a logo behind a player IS an "ad_board". Box each board\'s lettered part.',
  'NEVER list what people wear or hold: kits, shirts, team crests, shirt sponsors, names and numbers on clothing, caps, bats, equipment. Those stay.',
  'Also list every visible human face, even small or partly hidden, as "faces".',
  'Each position is a box as fractions of the frame: left and right of its width, top and bottom of its height (0,0 = top-left corner), tight around the mark or face.',
  'Reply with JSON only: {"marks": [{"kind": "ad_board", "left": 0.0, "top": 0.31, "right": 0.62, "bottom": 0.44}], "faces": [{"left": 0.42, "top": 0.2, "right": 0.5, "bottom": 0.33}]}.',
  'Nothing to list: {"marks": [], "faces": []}.',
].join('\n')

const boxSchema = z.object({
  left: z.number().min(0).max(1),
  top: z.number().min(0).max(1),
  right: z.number().min(0).max(1),
  bottom: z.number().min(0).max(1),
})
/** Item by item: one malformed box must not throw away a real one beside it. */
const lookSchema = z.object({ marks: z.array(z.unknown()), faces: z.array(z.unknown()).catch([]).default([]) })

/** A box, read as fractions — or as 0–1000, the scale Gemini often answers in. Null when unreadable. PURE. */
function readBox(raw: unknown): CoverBox | null {
  const r = raw as Record<string, unknown> | null
  const values = [r?.left, r?.top, r?.right, r?.bottom]
  if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) return null
  const nums = values as number[]
  const scale = nums.some((v) => v > 1) && nums.every((v) => v >= 0 && v <= 1000) ? 1000 : 1
  const box = boxSchema.safeParse({ left: nums[0] / scale, top: nums[1] / scale, right: nums[2] / scale, bottom: nums[3] / scale })
  return box.success && box.data.right > box.data.left && box.data.bottom > box.data.top ? box.data : null
}

/** The model's reply as a look; null when it is not one. PURE. */
export function parseCoverLook(reply: unknown): CoverLook | null {
  const parsed = lookSchema.safeParse(reply)
  if (!parsed.success) return null
  let unreadable = 0
  const marks = parsed.data.marks.flatMap((raw) => {
    const kind = (raw as { kind?: unknown } | null)?.kind
    const box = readBox(raw)
    if (!(COVER_MARK_KINDS as readonly unknown[]).includes(kind) || !box) {
      unreadable += 1
      return []
    }
    return [{ kind: kind as CoverMarkKind, ...box }]
  })
  // Every face is kept (a crowd behind the boards has many).
  const faces = parsed.data.faces.flatMap((raw) => { const box = readBox(raw); return box ? [box] : [] })
  return { marks: marks.slice(0, 24), faces: faces.slice(0, 80), unreadable }
}

/** What remains, in plain words for the card ("text and board advertising"). PURE. */
export function describeMarks(marks: readonly CoverMark[]): string {
  const words: Record<CoverMarkKind, string> = { overlay_text: 'text', overlay_logo: 'a logo', score_graphic: 'a score graphic', ad_board: 'board advertising' }
  const named = [...new Set(marks.map((mark) => words[mark.kind]))]
  if (named.length === 0) return 'nothing'
  return named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`
}

export interface LookResult<T> {
  value: T | null
  /** The call's completion, for its cost; null when no call was made or it threw. */
  completion: OpenRouterCompletion | null
  /** A call was made (its cost is owed, even when it is unknown). */
  called: boolean
}

type VisionCall = typeof callOpenRouterVisionWithFinishReason

/** Boxes the marks still on the frame, and its faces. `value` null = the look could not be made. */
export async function lookAtCover(png: Buffer, options: { timeoutMs?: number; call?: VisionCall } = {}): Promise<LookResult<CoverLook>> {
  let image: Buffer
  try {
    // Large enough to read a board's lettering.
    image = await sharp(png).resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()
  } catch {
    return { value: null, completion: null, called: false }
  }
  try {
    const completion = await (options.call ?? callOpenRouterVisionWithFinishReason)(
      COVER_LOOK_PROMPT,
      [{ base64: image.toString('base64'), mimeType: 'image/jpeg' }],
      'What on this frame must be removed, and where are the faces?',
      // `maxRetries` counts attempts: one call, no retry.
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 2_000, responseFormat: { type: 'json_object' }, timeout: options.timeoutMs ?? 30_000, maxRetries: 1, tag: COVER_LOOK_TAG },
    )
    const value = completion.finishReason === 'stop' ? parseCoverLook(parseAIResponse(completion.content)) : null
    return { value, completion, called: true }
  } catch {
    return { value: null, completion: null, called: true }
  }
}

export function actionPickPrompt(storyPoint: string, count: number): string {
  return [
    `You see ${count} frames of one short news video, in order, numbered 1 to ${count}.`,
    `What the video is about: ${storyPoint.trim() || 'unknown'}`,
    'Pick the ONE frame that shows the main action itself, as it happens: for sport, the shot, goal, catch, wicket or six',
    '(the hit, the kick or the ball in play), not the celebration, the replay graphic, the crowd or a player resting afterwards;',
    'otherwise, a clear view of who or what the story is about. Ignore any headline card or text drawn on the frames.',
    // ENG-1231 — frames placed between subtitle cues often land on a pause: on staging reel 1914e143 (10 Oct)
    // the look picked the speaker mid-blink.
    'A frame where the main person\'s eyes are closed or half-closed (a blink), their face is turned away or their mouth is caught',
    'in an awkward half-word is a poor cover: prefer a frame of the same moment where their face is clear and their eyes are open.',
    'When two frames show it equally well, pick the sharper one.',
    'Reply with JSON only: {"frame": 3}. If no frame shows it: {"frame": null}.',
  ].join('\n')
}

const pickSchema = z.object({ frame: z.union([z.null(), z.number().int()]) })

/** The chosen frame's index (0-based) among `count`; null for none or a reply out of range. PURE. */
export function parseActionPick(reply: unknown, count: number): number | null {
  const parsed = pickSchema.safeParse(reply)
  if (!parsed.success || parsed.data.frame === null) return null
  const index = parsed.data.frame - 1
  return index >= 0 && index < count ? index : null
}

/** The frame (0-based) that shows the main action. `value` null = none picked, or the look failed. */
export async function pickActionFrame(frames: readonly Buffer[], storyPoint: string, options: { timeoutMs?: number; call?: VisionCall } = {}): Promise<LookResult<number>> {
  if (frames.length < 2) return { value: null, completion: null, called: false }
  let images: Array<{ base64: string; mimeType: string; label: string }>
  try {
    images = await Promise.all(frames.map(async (png, i) => ({
      base64: (await sharp(png).jpeg({ quality: 80 }).toBuffer()).toString('base64'),
      mimeType: 'image/jpeg',
      label: `Frame ${i + 1}:`,
    })))
  } catch {
    return { value: null, completion: null, called: false }
  }
  try {
    const completion = await (options.call ?? callOpenRouterVisionWithFinishReason)(
      actionPickPrompt(storyPoint, frames.length),
      images,
      'Which frame shows the main action?',
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 500, responseFormat: { type: 'json_object' }, timeout: options.timeoutMs ?? 20_000, maxRetries: 1, tag: COVER_PICK_TAG },
    )
    const value = completion.finishReason === 'stop' ? parseActionPick(parseAIResponse(completion.content), frames.length) : null
    return { value, completion, called: true }
  } catch {
    return { value: null, completion: null, called: true }
  }
}
