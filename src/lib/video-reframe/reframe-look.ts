/**
 * ENG-1249 — two cheap looks with the app's vision model (Gemini Flash) for Reframe:
 *
 * 1. `trackSubject` — where the subject is on frames sampled through the clip, for crop and follow:
 *    the biggest face, unless the person's direction names someone else ("the man in red").
 * 2. `writeFillPrompt` — the AI fill prompt Luma needs, written from one frame: what to add on which
 *    sides, and to keep the people and their movement exactly as they are.
 *
 * Neither throws. A failed track is the centre (a still centre crop); a failed prompt is the template.
 */
import sharp from 'sharp'
import { z } from 'zod'
import { GEMINI_FLASH_MODEL, callOpenRouterVisionWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { REFRAME_PROMPT_MAX_CHARS } from './reframe-shape'

export const REFRAME_TRACK_TAG = 'reframe.track_subject'
export const REFRAME_PROMPT_TAG = 'reframe.fill_prompt'

type VisionCall = typeof callOpenRouterVisionWithFinishReason

export interface SampledFrame {
  t: number
  jpeg: Buffer
}

export function trackPrompt(direction: string | null, count: number): string {
  const subject = direction?.trim()
    ? `the subject the editor asked for: "${direction.trim().slice(0, 300)}". If that subject is not on a frame, use the biggest face`
    : 'the biggest human face (the person nearest the camera). With no face, the main subject'
  return [
    `You see ${count} frames of one short video, in order, each labelled with its time.`,
    `On each frame, find ${subject}.`,
    'Give its box as fractions of the frame: left and right of its width, top and bottom of its height (0,0 = top-left).',
    'For a person, box the head and shoulders. If it is not visible on a frame, give null for that frame.',
    'Reply with JSON only: {"frames": [{"t": 0, "box": {"left": 0.4, "top": 0.1, "right": 0.6, "bottom": 0.45}}, {"t": 1, "box": null}]}.',
  ].join('\n')
}

const trackSchema = z.object({ frames: z.array(z.unknown()) })

/** The model's reply as subject centres per time; null when it is not one. PURE. */
export function parseTrack(reply: unknown, times: readonly number[]): Array<{ t: number; x: number | null; y: number | null }> | null {
  const parsed = trackSchema.safeParse(reply)
  if (!parsed.success) return null
  const byTime = new Map<number, { x: number; y: number } | null>()
  parsed.data.frames.forEach((raw, index) => {
    const record = raw as { t?: unknown; box?: unknown } | null
    const t = typeof record?.t === 'number' ? record.t : times[index]
    const box = record?.box as Record<string, unknown> | null | undefined
    const values = [box?.left, box?.top, box?.right, box?.bottom]
    if (t === undefined) return
    if (!values.every(v => typeof v === 'number' && Number.isFinite(v))) {
      byTime.set(t, null)
      return
    }
    const nums = values as number[]
    // Gemini often answers on a 0–1000 scale.
    const scale = nums.some(v => v > 1) ? 1000 : 1
    const [left, top, right, bottom] = nums.map(v => Math.min(Math.max(v / scale, 0), 1))
    byTime.set(t, right > left && bottom > top ? { x: (left + right) / 2, y: (top + bottom) / 2 } : null)
  })
  return times.map(t => {
    // The reply's times are the labels we sent; match to the nearest one.
    let best: { x: number; y: number } | null | undefined
    let bestGap = Infinity
    for (const [key, value] of byTime) {
      const gap = Math.abs(key - t)
      if (gap < bestGap && gap < 0.51) {
        best = value
        bestGap = gap
      }
    }
    return { t, x: best?.x ?? null, y: best?.y ?? null }
  })
}

async function small(jpeg: Buffer): Promise<string> {
  return (await sharp(jpeg).resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString('base64')
}

/** The subject's centre on each sampled frame (null where it was not seen); null when the look failed. */
export async function trackSubject(
  frames: readonly SampledFrame[],
  direction: string | null,
  options: { publisherId?: string; call?: VisionCall } = {},
): Promise<Array<{ t: number; x: number | null; y: number | null }> | null> {
  if (frames.length === 0) return null
  try {
    const images = await Promise.all(
      frames.map(async frame => ({ base64: await small(frame.jpeg), mimeType: 'image/jpeg', label: `Frame at t=${frame.t.toFixed(1)} s:` })),
    )
    const completion = await (options.call ?? callOpenRouterVisionWithFinishReason)(
      trackPrompt(direction, frames.length),
      images,
      'Where is the subject on each frame?',
      {
        model: GEMINI_FLASH_MODEL,
        temperature: 0,
        maxTokens: 4_000,
        responseFormat: { type: 'json_object' },
        timeout: 45_000,
        maxRetries: 1,
        tag: REFRAME_TRACK_TAG,
        attribution: options.publisherId ? { publisherId: options.publisherId } : undefined,
      },
    )
    if (completion.finishReason !== 'stop') {
      console.warn(`[video-reframe] subject track stopped on ${completion.finishReason}; cropping the centre`)
      return null
    }
    return parseTrack(parseAIResponse(completion.content), frames.map(f => f.t))
  } catch (error) {
    console.warn('[video-reframe] subject track failed; cropping the centre:', error instanceof Error ? error.message.slice(0, 160) : error)
    return null
  }
}

/** The prompt used when the look fails. PURE. */
export function fallbackFillPrompt(sides: string): string {
  return [
    `Extend the scene ${sides}, continuing the same background, setting and lighting naturally.`,
    'Keep every person, their face and their movements exactly as in the original video.',
    'No new objects, people, text or logos.',
  ].join(' ')
}

export function fillPromptInstruction(sides: string, direction: string | null): string {
  return [
    'You write the prompt for an AI video reframe. The video keeps every original pixel; the model only generates new picture',
    `${sides} to reach the new shape. Look at the frame and write 2–3 plain sentences that say: what the new area should show`,
    '(continue this exact background, floor, sky, furniture; complete any body or object cut off at the edge), that every person,',
    'face and movement stays exactly as in the original, the lighting and camera stay the same, and no new people, objects, text or logos.',
    direction?.trim() ? `The editor also asked: "${direction.trim().slice(0, 500)}". Honour it when it is about the new area.` : '',
    'Reply with JSON only: {"prompt": "..."}',
  ].filter(Boolean).join('\n')
}

/** The AI fill prompt for this clip. Never throws: a failed look is the template. */
export async function writeFillPrompt(
  frame: Buffer | null,
  sides: string,
  direction: string | null,
  options: { publisherId?: string; call?: VisionCall } = {},
): Promise<string> {
  const fallback = fallbackFillPrompt(sides)
  if (!frame) {
    console.warn('[video-reframe] no frame for the fill prompt; using the template')
    return fallback
  }
  try {
    const completion = await (options.call ?? callOpenRouterVisionWithFinishReason)(
      fillPromptInstruction(sides, direction),
      [{ base64: await small(frame), mimeType: 'image/jpeg' }],
      'Write the reframe prompt for this video.',
      {
        model: GEMINI_FLASH_MODEL,
        temperature: 0.2,
        maxTokens: 2_000,
        responseFormat: { type: 'json_object' },
        timeout: 30_000,
        maxRetries: 1,
        tag: REFRAME_PROMPT_TAG,
        attribution: options.publisherId ? { publisherId: options.publisherId } : undefined,
      },
    )
    if (completion.finishReason !== 'stop') {
      console.warn(`[video-reframe] fill prompt stopped on ${completion.finishReason}; using the template`)
      return fallback
    }
    const parsed = z.object({ prompt: z.string().min(20) }).safeParse(parseAIResponse(completion.content))
    if (!parsed.success) console.warn('[video-reframe] fill prompt reply unreadable; using the template')
    return parsed.success ? parsed.data.prompt.trim().slice(0, REFRAME_PROMPT_MAX_CHARS) : fallback
  } catch (error) {
    console.warn('[video-reframe] fill prompt look failed; using the template:', error instanceof Error ? error.message.slice(0, 160) : error)
    return fallback
  }
}
