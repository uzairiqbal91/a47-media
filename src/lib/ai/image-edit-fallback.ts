/**
 * ENG-2027 — the editors a slide or picture edit falls back to when Seedream refuses it on content
 * grounds (production, 11 Nov: a copyright filter on a slide holding real news photos of a famous
 * person ended the edit with nothing changed).
 *
 * ── A written exception to "a refusal is never shopped to another vendor" ──
 * `generate-graphic-image.ts` stops its ladder on a moderation refusal. Andre chose, knowing that rule,
 * to override it for EDITS ONLY (11 Nov): the person already has the picture, and the edit is a
 * targeted change to it, so a refusal here mostly blocks legitimate news slides. New pictures keep the
 * rule. Only a Seedream CONTENT refusal comes here (`SeedreamTargetedEditError.contentRefused`); an
 * outage or an unknown outcome never does.
 *
 * Order is Andre's picture order with the refusing Seedream skipped: GPT Image 2.5 Flare, then Nano
 * Banana Pro. Grok (Higgsfield) is not here: it only runs as a queued Studio job with its own charge,
 * not as a call an edit step can wait on.
 *
 * The person pays the edit's quoted price either way; A47 absorbs a dearer fallback (Andre, 11 Nov).
 * Each vendor call records its own cost row through its client.
 */

import sharp from 'sharp'

import { callGeminiImageGen } from './gemini-image'
import { GPT_IMAGE_25_FLARE_OPENROUTER_MODEL, callOpenRouterImageGen } from './openrouter'
import type { CostAttribution } from './usage-meter'
import { seedreamEditAreas, seedreamEditInstruction, textBlockPointTarget, type SeedreamAreaSelection, type SeedreamBoundingBoxSelection, type SeedreamEditSelection } from '@/lib/content/carousel-seedream-edit'

export interface ImageEditFallbackModel {
  /** Stored on the edit row and the result's metadata: the model that ACTUALLY made the edit. */
  id: 'gpt-image-2.5-flare' | 'nano-banana-pro'
  label: string
}

export const IMAGE_EDIT_FALLBACK_MODELS: readonly ImageEditFallbackModel[] = [
  { id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare' },
  { id: 'nano-banana-pro', label: 'Nano Banana Pro' },
]

/** Every fallback editor declined or failed; `reasons` says what each one answered. */
export class ImageEditFallbackExhaustedError extends Error {
  constructor(readonly reasons: ReadonlyArray<{ model: string; reason: string }>) {
    super(`No fallback editor made the edit: ${reasons.map((r) => `${r.model}: ${r.reason}`).join('; ')}`)
    this.name = 'ImageEditFallbackExhaustedError'
  }
}

const REFUSAL_REASON = /moderat|safety|blocked|refus|declin|content.?policy|PolicyViolation|sensitive|content.?filter|copyright|PROHIBITED/i

/** True when at least one fallback editor DECLINED (not just failed): the card may say "refused". PURE. */
export function anyEditorRefused(reasons: ReadonlyArray<{ reason: string }>): boolean {
  return reasons.some((item) => REFUSAL_REASON.test(item.reason))
}

/** GPT Image's 4.5 MB per-reference cap, with room for base64 overhead elsewhere. */
const MAX_REFERENCE_BYTES = 4 * 1024 * 1024
/** Below this much time left there is no point starting another vendor call. */
const MIN_ATTEMPT_MS = 30_000
const GPT_ATTEMPT_MAX_MS = 150_000
const GEMINI_ATTEMPT_MAX_MS = 90_000

/** Ratios GPT Image's Images API takes (`GPT_IMAGE_SUPPORTED_ASPECT_RATIOS`, without auto/21:9). */
export const GPT_EDIT_RATIOS = ['1:1', '3:4', '2:3', '9:16', '4:3', '3:2', '16:9'] as const
/** Gemini 3 Pro Image also takes 4:5 and 5:4, so a 4:5 slide keeps its shape there. */
export const GEMINI_EDIT_RATIOS = ['1:1', '4:5', '3:4', '2:3', '9:16', '5:4', '4:3', '3:2', '16:9'] as const

function ratioValue(label: string): number {
  const [w, h] = label.split(':').map(Number)
  return w / h
}

/**
 * The nearest ratio an editor accepts to the picture's own width ÷ height. The picture decides, not
 * the edit's `size` (an AI Images edit is queued as `2K`, which says nothing about its shape). PURE.
 */
export function nearestAspectRatio(width: number, height: number, options: readonly string[]): string {
  const ratio = width / height
  if (!Number.isFinite(ratio) || ratio <= 0) return '1:1'
  return options.reduce((best, option) =>
    Math.abs(Math.log(ratioValue(option) / ratio)) < Math.abs(Math.log(ratioValue(best) / ratio)) ? option : best,
  )
}

function areaText(area: SeedreamAreaSelection): string {
  return area.type === 'point'
    ? `the spot marked with a red circle at about ${Math.round(area.x / 10)}% across and ${Math.round(area.y / 10)}% down`
    : `the red box from ${Math.round(area.x1 / 10)}% to ${Math.round(area.x2 / 10)}% across and ${Math.round(area.y1 / 10)}% to ${Math.round(area.y2 / 10)}% down`
}

/**
 * The fallback editors' prompt. Unlike Seedream they do not read `<bbox>` coordinates, so Image 2 is
 * the same picture with each area drawn and numbered, and the text says where each one is. PURE.
 */
export function buildFallbackEditPrompt(params: {
  selection: SeedreamEditSelection
  instruction: string
  protectedAreas?: SeedreamBoundingBoxSelection[]
}): string {
  const { selection } = params
  const instruction = seedreamEditInstruction(selection, params.instruction)
  if (!instruction) throw new Error('An edit instruction is required.')
  const keep = (params.protectedAreas ?? []).length > 0
    ? 'Areas outlined in green in Image 2 must stay exactly as they are in Image 1.'
    : ''
  const shared = [
    'Image 1 is a finished social media slide. Edit Image 1 and return the edited picture.',
    'This is an edit of an existing picture, not a new composition: keep the same canvas, crop, layout, people, photos, typography, headline, body copy, logos, dates and colours, except where the instruction changes them.',
    keep,
    'Return one clean, flattened picture. Never draw the red or green marks, numbers, boxes, coordinates or any notes into the result.',
  ]
  if (selection.type === 'whole') {
    return [`Change the whole picture: ${instruction}`, ...shared].filter(Boolean).join('\n')
  }
  // ENG-2133 — a text-size change marked with one point resizes the whole text block, as on Seedream.
  const textBlock = textBlockPointTarget(selection, instruction)
  if (textBlock) {
    return [
      'Image 2 is the same picture with the text block to change marked by a red circle numbered 1.',
      `Change the whole text block (headline or body) at or around ${areaText(textBlock)}: ${instruction}`,
      'The circle only marks which text block. Its font size, line breaks and spacing may change, and the resized text may extend beyond the circle; leave everything else untouched.',
      ...shared,
    ].filter(Boolean).join('\n')
  }
  const notes = selection.type === 'areas'
    ? selection.areas.map((area) => ({ target: area.target, note: area.note.trim().replace(/\s*[\r\n]+\s*/g, ' ') }))
    : [{ target: seedreamEditAreas(selection)[0], note: instruction }]
  return [
    'Image 2 is the same picture with the places to change marked in red and numbered.',
    `Make ${notes.length === 1 ? 'this change' : `these ${notes.length} changes`}, each only in its own marked place, and leave everything else untouched:`,
    ...notes.map((item, index) => `${index + 1}. In ${areaText(item.target)}: ${item.note}`),
    ...shared,
  ].filter(Boolean).join('\n')
}

/**
 * Image 2: the source with each area drawn and numbered (red) and each keep-area outlined (green).
 * Plain SVG colour names: these marks are for the image model, not brand colours.
 */
export async function drawEditMarks(
  source: Buffer,
  selection: SeedreamEditSelection,
  protectedAreas: readonly SeedreamBoundingBoxSelection[] = [],
): Promise<Buffer> {
  const meta = await sharp(source).metadata()
  const width = meta.width ?? 1000
  const height = meta.height ?? 1000
  const sx = (v: number) => Math.round((v / 1000) * width)
  const sy = (v: number) => Math.round((v / 1000) * height)
  const stroke = Math.max(4, Math.round(Math.min(width, height) / 160))
  const font = Math.max(24, Math.round(Math.min(width, height) / 22))
  const shapes: string[] = []
  seedreamEditAreas(selection).forEach((area, index) => {
    const label = index + 1
    if (area.type === 'point') {
      const cx = sx(area.x); const cy = sy(area.y); const r = font * 0.8
      shapes.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="red" stroke-width="${stroke}"/>`)
      shapes.push(`<text x="${cx + r + 6}" y="${cy + font / 3}" font-size="${font}" font-family="sans-serif" font-weight="700" fill="red">${label}</text>`)
    } else {
      const x = sx(area.x1); const y = sy(area.y1)
      shapes.push(`<rect x="${x}" y="${y}" width="${sx(area.x2) - x}" height="${sy(area.y2) - y}" fill="none" stroke="red" stroke-width="${stroke}"/>`)
      shapes.push(`<text x="${x + 6}" y="${Math.max(font, y - 8)}" font-size="${font}" font-family="sans-serif" font-weight="700" fill="red">${label}</text>`)
    }
  })
  for (const area of protectedAreas) {
    const x = sx(area.x1); const y = sy(area.y1)
    shapes.push(`<rect x="${x}" y="${y}" width="${sx(area.x2) - x}" height="${sy(area.y2) - y}" fill="none" stroke="lime" stroke-width="${stroke}" stroke-dasharray="${stroke * 3} ${stroke * 2}"/>`)
  }
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join('')}</svg>`)
  return sharp(source).composite([{ input: svg, top: 0, left: 0 }]).jpeg({ quality: 85 }).toBuffer()
}

/** A reference GPT Image and Gemini both accept: JPEG, shrunk until it is under the size cap. */
async function asReference(bytes: Buffer): Promise<{ base64: string; mimeType: string }> {
  let width: number | undefined
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const jpeg = await sharp(bytes).resize(width ? { width, withoutEnlargement: true } : undefined).jpeg({ quality: 88 }).toBuffer()
    if (jpeg.length <= MAX_REFERENCE_BYTES) return { base64: jpeg.toString('base64'), mimeType: 'image/jpeg' }
    const meta = await sharp(bytes).metadata()
    width = Math.round((width ?? meta.width ?? 2048) * 0.75)
  }
  throw new Error('The picture is too large to send to the fallback editors.')
}

export interface ImageEditFallbackDeps {
  gpt: typeof callOpenRouterImageGen
  gemini: typeof callGeminiImageGen
  now: () => number
}

const defaultDeps: ImageEditFallbackDeps = { gpt: callOpenRouterImageGen, gemini: callGeminiImageGen, now: () => Date.now() }

/**
 * Try each fallback editor in order until one returns a picture. Throws
 * {@link ImageEditFallbackExhaustedError} when none does, so the caller releases the person's hold.
 * Any failure of one editor (refusal, error, timeout) moves to the next: nothing reaches the person
 * unless bytes come back, so a lost answer costs A47 the vendor call and never the person.
 */
export async function runImageEditFallback(input: {
  source: Buffer
  selection: SeedreamEditSelection
  instruction: string
  protectedAreas?: SeedreamBoundingBoxSelection[]
  deadlineAt: number
  attribution?: CostAttribution
}, deps: ImageEditFallbackDeps = defaultDeps): Promise<{ bytes: Buffer; mimeType: string; model: ImageEditFallbackModel }> {
  const prompt = buildFallbackEditPrompt(input)
  const meta = await sharp(input.source).metadata()
  const width = meta.width ?? 1
  const height = meta.height ?? 1
  const references = [
    await asReference(input.source),
    ...(input.selection.type === 'whole' && !(input.protectedAreas?.length)
      ? []
      : [await asReference(await drawEditMarks(input.source, input.selection, input.protectedAreas))]),
  ]
  const reasons: Array<{ model: string; reason: string }> = []
  for (const model of IMAGE_EDIT_FALLBACK_MODELS) {
    const left = input.deadlineAt - deps.now()
    if (left < MIN_ATTEMPT_MS) {
      reasons.push({ model: model.label, reason: 'not tried: out of time' })
      continue
    }
    try {
      const result = model.id === 'gpt-image-2.5-flare'
        ? await deps.gpt(prompt, {
            model: GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
            aspectRatio: nearestAspectRatio(width, height, GPT_EDIT_RATIOS),
            quality: 'medium',
            referenceImageBase64s: references,
            timeoutMs: Math.min(GPT_ATTEMPT_MAX_MS, left - 5_000),
            maxRetries: 1,
            tag: 'image_edit_fallback',
            ...(input.attribution ? { attribution: input.attribution } : {}),
          })
        : await deps.gemini(prompt, {
            model: 'nano-banana-pro',
            aspectRatio: nearestAspectRatio(width, height, GEMINI_EDIT_RATIOS),
            referenceImageBase64s: references,
            timeoutMs: Math.min(GEMINI_ATTEMPT_MAX_MS, left - 5_000),
            maxRetries: 1,
            ...(input.attribution ? { attribution: input.attribution } : {}),
          })
      if (!result.base64Data) throw new Error('returned no picture')
      return { bytes: Buffer.from(result.base64Data, 'base64'), mimeType: result.mimeType || 'image/png', model }
    } catch (error) {
      reasons.push({ model: model.label, reason: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
    }
  }
  throw new ImageEditFallbackExhaustedError(reasons)
}
