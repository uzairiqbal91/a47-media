import { isGenjutsuRestyleStyleId } from '@/lib/ai/genjutsu-restyle-styles'
import { GENJUTSU_COST_USD_PER_SECOND, genjutsuCents, usageCents } from '@/lib/usage/prices'

/**
 * Browser-safe Genjutsu rules: which tool, how many pictures, and the usage price (US cents).
 *
 * The clip reader and the Higgsfield send live in `genjutsu-video.ts`. That file downloads
 * the upload and reuses the Kling duration helper, which loads the server image tool `sharp`.
 * AI Videos and Power Studio import this file only. Importing the server file from a browser
 * page pulls `sharp` into the preview build, and the build stops because it cannot find `fs`.
 */
export const GENJUTSU_BILLING_POLICY = 'genjutsu-list-v1'
export const GENJUTSU_MIN_SOURCE_SECONDS = 4
export const GENJUTSU_MAX_SOURCE_SECONDS = 30
/** ENG-1142: usage cents per source second (Higgsfield list price incl. tax × 2.25), for display. */
export const GENJUTSU_CREDITS_PER_SECOND = {
  '480p': usageCents(GENJUTSU_COST_USD_PER_SECOND['480p']),
  '720p': usageCents(GENJUTSU_COST_USD_PER_SECOND['720p']),
  '1080p': usageCents(GENJUTSU_COST_USD_PER_SECOND['1080p']),
} as const

export type GenjutsuTool = 'motion-transfer' | 'object-swap' | 'restyle'
export type GenjutsuModelId = 'genjutsu-motion-transfer' | 'genjutsu-object-swap' | 'genjutsu-restyle'

const MODEL_TOOLS: Record<GenjutsuModelId, GenjutsuTool> = {
  'genjutsu-motion-transfer': 'motion-transfer',
  'genjutsu-object-swap': 'object-swap',
  'genjutsu-restyle': 'restyle',
}

export function isGenjutsuModel(modelId: string): modelId is GenjutsuModelId {
  return modelId in MODEL_TOOLS
}

export function genjutsuToolOf(modelId: string): GenjutsuTool | null {
  return isGenjutsuModel(modelId) ? MODEL_TOOLS[modelId] : null
}

export function genjutsuImageBounds(tool: GenjutsuTool): { min: number; max: number } {
  if (tool === 'restyle') return { min: 0, max: 5 }
  return { min: 1, max: 8 }
}

/** Higgsfield fails clips over 30 seconds, so we refuse them before charging (ENG-1331). */
export const GENJUTSU_CLIP_TOO_LONG_MESSAGE = 'Clips must be 4 to 30 seconds. Trim this clip to 30 seconds or less and upload it again.'

/** Half a second of slack for how players and files round a 30-second clip. */
export function genjutsuClipTooLong(sourceSeconds: number): boolean {
  return Number.isFinite(sourceSeconds) && sourceSeconds > GENJUTSU_MAX_SOURCE_SECONDS + 0.5
}

/** Round the clip up to a whole second, cap at 30, and refuse anything under 4 seconds. */
export function genjutsuBillableSeconds(sourceSeconds: number): number | null {
  if (!Number.isFinite(sourceSeconds) || sourceSeconds < GENJUTSU_MIN_SOURCE_SECONDS) return null
  return Math.min(GENJUTSU_MAX_SOURCE_SECONDS, Math.ceil(sourceSeconds))
}

/** ENG-1142: usage, in US cents, for the billed source seconds. */
export function genjutsuCreditCost(resolution: string, billedSeconds: number): number {
  return genjutsuCents(resolution, billedSeconds)
}

export interface GenjutsuNormalizedInput {
  videoUrl: string
  imageUrls: string[]
  presetId?: string
  sourceDurationSec: number
  billedSeconds: number
  prompt?: string
}

export function normalizeGenjutsuInput(
  modelId: string,
  options: Record<string, unknown>,
  prompt: string,
): { ok: true; value: GenjutsuNormalizedInput } | { ok: false; message: string } {
  const tool = genjutsuToolOf(modelId)
  if (!tool) return { ok: false, message: 'Not a Genjutsu tool' }
  const videoUrl = typeof options.videoUrl === 'string' ? options.videoUrl.trim() : ''
  if (!videoUrl) return { ok: false, message: 'Add a video clip first.' }
  const imageUrls = Array.isArray(options.imageUrls)
    ? options.imageUrls.filter((url): url is string => typeof url === 'string' && url.length > 0)
    : []
  const bounds = genjutsuImageBounds(tool)
  if (imageUrls.length < bounds.min || imageUrls.length > bounds.max) {
    return {
      ok: false,
      message: tool === 'restyle'
        ? 'Restyle takes up to 5 extra pictures.'
        : 'Add between 1 and 8 pictures.',
    }
  }
  let presetId: string | undefined
  if (tool === 'restyle') {
    presetId = typeof options.presetId === 'string' ? options.presetId : ''
    if (!presetId || !isGenjutsuRestyleStyleId(presetId)) {
      return { ok: false, message: 'Pick a style.' }
    }
  }
  const sourceDurationSec = Number(options.sourceDurationSec)
  const billedSeconds = genjutsuBillableSeconds(sourceDurationSec)
  if (billedSeconds == null) {
    return { ok: false, message: 'The clip must be at least 4 seconds.' }
  }
  if (genjutsuClipTooLong(sourceDurationSec)) {
    return { ok: false, message: GENJUTSU_CLIP_TOO_LONG_MESSAGE }
  }
  const trimmed = prompt.trim()
  return {
    ok: true,
    value: {
      videoUrl,
      imageUrls,
      ...(presetId ? { presetId } : {}),
      sourceDurationSec,
      billedSeconds,
      ...(trimmed && trimmed !== '.' ? { prompt: trimmed } : {}),
    },
  }
}

export function genjutsuSubmitBody(
  input: GenjutsuNormalizedInput,
  resolution: string,
  fetchable: { videoUrl: string; imageUrls: string[] },
): Record<string, unknown> {
  return {
    video_url: fetchable.videoUrl,
    resolution,
    ...(fetchable.imageUrls.length > 0 ? { image_urls: fetchable.imageUrls } : {}),
    ...(input.presetId ? { preset_id: input.presetId } : {}),
    ...(input.prompt ? { prompt: input.prompt } : {}),
  }
}
