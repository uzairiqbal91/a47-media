/**
 * Usage estimates for Power Studio Run — same sources as AI Images / AI Videos.
 * ENG-1142: every figure is US cents of usage, shown as dollars ("$1.84").
 */

import { imageCreditsPerImage, isExactCostImageModel, isGptImageModelId } from '@/lib/ai/ai-image-models'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import { formatUsageDollars, GENJUTSU_COST_USD_PER_SECOND, usageCents } from '@/lib/usage/prices'
import {
  AI_VIDEO_MODELS,
  calculateVideoCreditCost,
  getModelDurationBounds,
  isSeedance2,
  klingMotionCapSeconds,
  SEEDANCE_REFERENCE_VIDEO_HOLD_SECONDS,
  WAN3_REFERENCE_VIDEO_HOLD_SECONDS,
  type ModelId,
} from '@/lib/ai/ai-video-models'
import { calculateSeedance25ReservationCredits, seedance25BillableResolution } from '@/lib/ai/seedance-2-5-pricing'
import { genjutsuBillableSeconds, genjutsuCreditCost, isGenjutsuModel } from '@/lib/ai/genjutsu-rules'
import { seedanceExtendCredits } from '@/lib/power-studio/video-extend'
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

const GENJUTSU_RATE_COPY = (['480p', '720p', '1080p'] as const)
  .map(res => formatUsageDollars(usageCents(GENJUTSU_COST_USD_PER_SECOND[res])))
  .join(', ')

/** Image Run = AI Images: one output on canvas, priced by its GPT quality (ENG-1140). */
export function estimateImageRunCredits(data?: Pick<PowerNodeData, 'modelId' | 'options'>): RunCreditEstimate {
  const model = data?.modelId ?? DEFAULT_GPT_IMAGE_MODEL
  const quality = isGptImageModelId(model) ? data?.options.quality : null
  const credits = imageCreditsPerImage(model, typeof quality === 'string' ? quality : null)
  return {
    credits,
    label: creditLabel(credits),
    detail: isExactCostImageModel(model)
      ? `Same as AI Images — up to ${creditLabel(credits)} held per image; you pay the exact cost and the rest comes back.`
      : `Same as AI Images — ${creditLabel(credits)} per image (charged when Run starts).`,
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
  opts?: { hasWiredVideo?: boolean; sourceSeconds?: number | null },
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

  if (modelId === 'seedance-2-5' && data.options.extendTask === true) {
    const sourceSeconds = opts?.sourceSeconds
    if (typeof sourceSeconds !== 'number' || sourceSeconds <= 0) return null
    const resolution = seedance25BillableResolution(data.options.resolution)
    const credits = seedanceExtendCredits(durationSec, sourceSeconds, resolution) * quantity
    const clip = Math.round(sourceSeconds)
    return {
      credits,
      label: creditLabel(credits),
      detail: `Extend — ${creditLabel(credits)} for ${durationSec} new seconds at ${resolution}, counting the ${clip}s clip as input. Same Seedance 2.5 reservation as AI Videos.`,
    }
  }

  if (modelId === 'seedance-2-5') {
    const draft = isSeedance25DraftResolution(data.options.resolution)
    const tier = hasWiredVideo ? 'with-reference-video' : 'without-reference-video'
    const referenceSeconds = hasWiredVideo ? SEEDANCE_REFERENCE_VIDEO_HOLD_SECONDS : 0
    const billableResolution = seedance25BillableResolution(draft ? '480p' : data.options.resolution)
    const perVideo = calculateSeedance25ReservationCredits(
      durationSec,
      tier,
      referenceSeconds,
      billableResolution,
    )
    const credits = perVideo * quantity
    return {
      credits,
      label: creditLabel(credits),
      detail: draft
        ? `Same as AI Videos Preview 480p — about ${creditLabel(credits)} held for ${quantity === 1 ? 'a draft look' : `${quantity} draft videos`}. Convert this to 1080p keeps this take.`
        : `Same as AI Videos — about ${creditLabel(credits)} held for ${quantity === 1 ? billableResolution : `${quantity}× ${billableResolution}`} (unused usage comes back after the job finishes when the provider reconciles).`,
    }
  }

  if (isGenjutsuModel(modelId)) {
    const resolution = typeof data.options.resolution === 'string' ? data.options.resolution : '720p'
    const billed = typeof opts?.sourceSeconds === 'number' ? genjutsuBillableSeconds(opts.sourceSeconds) : null
    if (billed == null) {
      return {
        credits: 0,
        label: 'Add a clip',
        detail: `Usage follows the clip. 4 seconds minimum, first 30 seconds. ${GENJUTSU_RATE_COPY} a second at 480p, 720p, and 1080p.`,
      }
    }
    const credits = genjutsuCreditCost(resolution, billed) * quantity
    return {
      credits,
      label: creditLabel(credits),
      detail: `${creditLabel(credits)} for the first ${billed}s at ${resolution}.`,
    }
  }

  const resolution = typeof data.options.resolution === 'string' ? data.options.resolution : '720p'
  let inputVideoHold = 0
  if (hasWiredVideo) {
    if (isSeedance2(modelId)) inputVideoHold = SEEDANCE_REFERENCE_VIDEO_HOLD_SECONDS
    else if (modelId === 'wan3.0-r2v') inputVideoHold = WAN3_REFERENCE_VIDEO_HOLD_SECONDS
  }

  const generateAudio = typeof data.options.generateAudio === 'boolean' ? data.options.generateAudio : undefined
  const perVideo = calculateVideoCreditCost(modelId, durationSec, resolution, inputVideoHold, generateAudio)
  const credits = perVideo * quantity
  return {
    credits,
    label: creditLabel(credits),
    detail: `Same as AI Videos — about ${creditLabel(credits)} held for this settings combo${quantity > 1 ? ` (${quantity} videos)` : ''} (unused usage comes back after the job finishes when the provider reconciles).`,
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
  opts?: { hasWiredVideo?: boolean; sourceSeconds?: number | null },
): RunCreditEstimate | null {
  if (data.kind === 'imageGen') return estimateImageRunCredits(data)
  if (data.kind === 'videoGen') return estimateVideoRunCredits(data, opts)
  return null
}
