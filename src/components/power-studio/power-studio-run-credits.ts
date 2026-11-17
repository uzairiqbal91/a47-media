/**
 * Usage estimates for Power Studio Run — same sources as AI Images / AI Videos.
 * ENG-1142: every figure is US cents of usage, shown as dollars ("$1.84").
 */

import { imageCreditsPerImage, isExactCostImageModel, isGptImageModelId } from '@/lib/ai/ai-image-models'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import { formatUsageDollars } from '@/lib/usage/prices'
import {
  AI_VIDEO_MODELS,
  calculateVideoCreditCost,
  getModelDurationBounds,
  isSeedance2,
  klingMotionCapSeconds,
  seedanceReferenceVideoHoldSeconds,
  WAN3_REFERENCE_VIDEO_HOLD_SECONDS,
  type ModelId,
} from '@/lib/ai/ai-video-models'
import { calculateSeedance25ReservationCredits, isSeedance25Model, seedance25BillableResolution } from '@/lib/ai/seedance-2-5-pricing'
import {
  genjutsuBillableSeconds,
  genjutsuClipTooLong,
  genjutsuClipTooLongMessage,
  genjutsuCreditCost,
  genjutsuMaxSourceSeconds,
  genjutsuRateCopy,
  isGenjutsuModel,
} from '@/lib/ai/genjutsu-rules'
import { seedanceExtendCredits } from '@/lib/power-studio/video-extend'
import { CHARACTER_LOCK_MODEL, CHARACTER_LOCK_QUALITY, CHARACTER_LOCK_TAKES } from '@/lib/studio/character-lock'
import {
  CHARACTER_LOCK_CATALOG_ID,
  SCALE_CHART_CATALOG_ID,
  SCALE_CHART_MODEL,
  SCALE_CHART_QUALITY,
  SCALE_CHART_TAKES,
} from '@/lib/studio/scale-chart'
import type { PowerNodeData } from './power-studio-graph'
import { isSeedance25DraftResolution } from './power-studio-run-video'

export type RunCreditEstimate = {
  /** Usage cents held / charged for one Run. (Field name kept for callers.) */
  credits: number
  /** Short button suffix, e.g. "$0.27" */
  label: string
  /** Plain-English line for the inspector */
  detail: string
}

function creditLabel(cents: number): string {
  return formatUsageDollars(cents)
}


/** Blocks that write their own prompt and make several takes per Run, on a fixed model. */
const TWO_TAKE_BLOCKS: Record<string, { model: string; quality: string; count: number }> = {
  [SCALE_CHART_CATALOG_ID]: { model: SCALE_CHART_MODEL, quality: SCALE_CHART_QUALITY, count: SCALE_CHART_TAKES },
  [CHARACTER_LOCK_CATALOG_ID]: { model: CHARACTER_LOCK_MODEL, quality: CHARACTER_LOCK_QUALITY, count: CHARACTER_LOCK_TAKES },
}

/** Image Run = AI Images: one output on canvas, priced by its GPT quality (ENG-1140). */
export function estimateImageRunCredits(
  data?: Pick<PowerNodeData, 'modelId' | 'options'> & Partial<Pick<PowerNodeData, 'catalogId'>>,
): RunCreditEstimate {
  // ENG-1191 / ENG-1190 — a Scale chart or Character lock is 2 standard images per Run, priced on the
  // model its run uses (a block saved before the Sunburst switch still stores Seedream Pro). No new price.
  const takes = TWO_TAKE_BLOCKS[data?.catalogId ?? '']
  if (takes) {
    const perImage = imageCreditsPerImage(takes.model, takes.quality)
    const credits = perImage * takes.count
    return {
      credits,
      label: creditLabel(credits),
      detail: isExactCostImageModel(takes.model)
        ? `${takes.count} takes, up to ${creditLabel(perImage)} held each. You pay the exact cost and the rest comes back. You keep one take.`
        : `${takes.count} takes at ${creditLabel(perImage)} each. You keep one. Charged when you press Run.`,
    }
  }
  const model = data?.modelId ?? DEFAULT_GPT_IMAGE_MODEL
  const quality = isGptImageModelId(model) ? data?.options.quality : null
  const perImage = imageCreditsPerImage(model, typeof quality === 'string' ? quality : null)
  const credits = perImage
  return {
    credits,
    label: creditLabel(credits),
    detail: isExactCostImageModel(model)
      ? `Up to ${creditLabel(credits)} held per image. You pay the exact cost and the rest comes back.`
      : `${creditLabel(credits)} per image. Charged when you press Run.`,
  }
}

function videoDurationSec(data: PowerNodeData, modelId: ModelId): number {
  const model = AI_VIDEO_MODELS[modelId]
  const motion = 'motionControl' in model && model.motionControl === true
  if (motion) {
    return klingMotionCapSeconds(data.options.characterOrientation ?? 'video')
  }
  if (modelId.startsWith('gemini-')) return 10
  const raw = typeof data.options.duration === 'number' ? data.options.duration : 5
  return raw === -1 ? getModelDurationBounds(modelId).max : raw
}

/**
 * Video Run estimate = AI Videos pricing.
 * Seedance 2.5 uses token reservation (480p draft vs 720p), matching AI Videos.
 */
export function estimateVideoRunCredits(
  data: PowerNodeData,
  opts?: { hasWiredVideo?: boolean; sourceSeconds?: number | null; editing?: boolean },
): RunCreditEstimate | null {
  const modelId = data.modelId
  if (!modelId || !(modelId in AI_VIDEO_MODELS)) return null

  const quantityRaw =
    typeof data.options.quantity === 'number' && Number.isFinite(data.options.quantity)
      ? Math.floor(data.options.quantity)
      : 1
  const quantityMax =
    typeof (AI_VIDEO_MODELS[modelId as ModelId].options as { quantity?: { max?: number } }).quantity
      ?.max === 'number'
      ? (AI_VIDEO_MODELS[modelId as ModelId].options as { quantity: { max: number } }).quantity.max
      : 1
  const quantity = Math.min(Math.max(quantityRaw, 1), quantityMax)
  const hasWiredVideo = opts?.hasWiredVideo === true
  const durationSec = videoDurationSec(data, modelId as ModelId)

  // ENG-2134: Flash bills on its own token rate and has no 480p draft; 480p is a finished clip.
  const seedance25 = isSeedance25Model(modelId) ? modelId : null
  const draftCapable = modelId === 'seedance-2-5'

  if (seedance25 && data.options.extendTask === true) {
    const sourceSeconds = opts?.sourceSeconds
    if (typeof sourceSeconds !== 'number' || sourceSeconds <= 0) return null
    const resolution = seedance25BillableResolution(data.options.resolution)
    const holdSeconds = seedanceReferenceVideoHoldSeconds(modelId, true)
    const credits = seedanceExtendCredits(durationSec, holdSeconds, resolution, seedance25) * quantity
    const clip = Math.round(sourceSeconds)
    return {
      credits,
      label: creditLabel(credits),
      detail: `About ${creditLabel(credits)} held for ${durationSec} new seconds at ${resolution}, plus ${holdSeconds} s for your ${clip} s clip. Unused usage comes back when the job settles.`,
    }
  }

  if (seedance25 && opts?.editing === true) {
    // An edit sends -1 (the clip's length): held at the 30 s maximum and the clip at its 30 s
    // cap, the same hold the server takes (ENG-1193); both settle on real tokens.
    const draft = draftCapable && isSeedance25DraftResolution(data.options.resolution)
    const resolution = seedance25BillableResolution(draft ? '480p' : data.options.resolution)
    const credits = calculateSeedance25ReservationCredits(
      getModelDurationBounds(seedance25).max,
      'with-reference-video',
      seedanceReferenceVideoHoldSeconds(modelId, true),
      resolution,
      seedance25,
    ) * quantity
    return {
      credits,
      label: creditLabel(credits),
      detail: `Up to ${creditLabel(credits)} held for an edit at ${draft ? '480p draft' : resolution}. The edit is as long as your clip, and you pay for that length when the job settles.`,
    }
  }

  if (seedance25) {
    const draft = draftCapable && isSeedance25DraftResolution(data.options.resolution)
    const tier = hasWiredVideo ? 'with-reference-video' : 'without-reference-video'
    const referenceSeconds = hasWiredVideo ? seedanceReferenceVideoHoldSeconds(modelId) : 0
    const billableResolution = seedance25BillableResolution(draft ? '480p' : data.options.resolution)
    const perVideo = calculateSeedance25ReservationCredits(
      durationSec,
      tier,
      referenceSeconds,
      billableResolution,
      seedance25,
    )
    const credits = perVideo * quantity
    return {
      credits,
      label: creditLabel(credits),
      detail: draft
        ? `About ${creditLabel(credits)} held for ${quantity === 1 ? 'a 480p draft' : `${quantity} 480p drafts`}. You can turn a draft into 1080p later and keep the same take.`
        : `About ${creditLabel(credits)} for ${quantity === 1 ? billableResolution : `${quantity}× ${billableResolution}`}. Held while it runs. Unused usage comes back when the job settles.`,
    }
  }

  if (isGenjutsuModel(modelId)) {
    const resolution = typeof data.options.resolution === 'string' ? data.options.resolution : '720p'
    if (typeof opts?.sourceSeconds === 'number' && genjutsuClipTooLong(modelId, opts.sourceSeconds)) {
      return {
        credits: 0,
        label: 'Clip too long',
        detail: genjutsuClipTooLongMessage(modelId),
      }
    }
    const billed = typeof opts?.sourceSeconds === 'number' ? genjutsuBillableSeconds(modelId, opts.sourceSeconds) : null
    if (billed == null) {
      return {
        credits: 0,
        label: 'Add a clip',
        detail: `Usage follows the clip. 4 to ${genjutsuMaxSourceSeconds(modelId)} seconds. ${genjutsuRateCopy(modelId)} a second at 480p, 720p, and 1080p.`,
      }
    }
    const credits = genjutsuCreditCost(modelId, resolution, billed) * quantity
    return {
      credits,
      label: creditLabel(credits),
      detail: `${creditLabel(credits)} for the first ${billed}s at ${resolution}.`,
    }
  }

  const resolution = typeof data.options.resolution === 'string' ? data.options.resolution : '720p'
  let inputVideoHold = 0
  if (hasWiredVideo) {
    if (isSeedance2(modelId)) inputVideoHold = seedanceReferenceVideoHoldSeconds(modelId)
    else if (modelId === 'wan3.0-r2v') inputVideoHold = WAN3_REFERENCE_VIDEO_HOLD_SECONDS
  }

  const generateAudio = typeof data.options.generateAudio === 'boolean' ? data.options.generateAudio : undefined
  const perVideo = calculateVideoCreditCost(modelId, durationSec, resolution, inputVideoHold, generateAudio)
  const credits = perVideo * quantity
  return {
    credits,
    label: creditLabel(credits),
    detail: `About ${creditLabel(credits)}${quantity > 1 ? ` for ${quantity} videos` : ''}. Held while it runs. Unused usage comes back when the job settles.`,
  }
}

/** @deprecated Prefer estimateVideoRunCredits — kept for callers that want an explicit draft estimate. */
export function estimateSeedance25DraftPreviewCredits(
  data: PowerNodeData,
  opts?: { hasWiredVideo?: boolean },
): RunCreditEstimate | null {
  if (data.kind !== 'videoGen' || data.modelId !== 'seedance-2-5') return null
  return estimateVideoRunCredits(
    { ...data, options: { ...data.options, resolution: '480p' } },
    opts,
  )
}

export function estimateRunCredits(
  data: PowerNodeData,
  opts?: { hasWiredVideo?: boolean; sourceSeconds?: number | null; editing?: boolean },
): RunCreditEstimate | null {
  if (data.kind === 'imageGen') return estimateImageRunCredits(data)
  if (data.kind === 'videoGen') return estimateVideoRunCredits(data, opts)
  return null
}
