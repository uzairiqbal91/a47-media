import sharp from 'sharp'
import { z } from 'zod'

import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import {
  callOpenRouterVision,
  GEMINI_FLASH_LATEST_MODEL,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import {
  createDeterministicCarouselPatch,
  type CarouselCleanPlateBox,
} from './create-carousel-clean-plate'
import {
  extractCarouselMediaAlpha,
  type CarouselMediaAlphaDiagnostics,
} from './extract-carousel-media-alpha'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'

const WIDTH = 1080
const HEIGHT = 1350
const MIN_MEDIA_AREA = 0.035
const MAX_MEDIA_AREA = 0.82
const MIN_CONFIDENCE = 0.76
const MAX_REQUIRED_OVERLAP = 0.12

const candidateSchema = z.object({
  found: z.boolean(),
  mediaType: z.enum(['editorial_photo', 'generated_illustration', 'chart', 'screenshot', 'decorative']),
  box: z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  }),
  confidence: z.number().min(0).max(1),
  fit: z.enum(['cover', 'contain']),
  evidence: z.string().max(300),
}).strict()

export interface CarouselPrimaryMediaCandidate {
  box: CarouselCleanPlateBox
  confidence: number
  fit: 'cover' | 'contain'
  mediaType: 'editorial_photo' | 'generated_illustration' | 'chart' | 'screenshot' | 'decorative'
  evidence: string
  source: 'existing_analysis' | 'gemini_recovery'
}

export type CarouselPrimaryMediaRecovery =
  | {
      status: 'extracted'
      candidate: CarouselPrimaryMediaCandidate
      mediaBytes: Buffer
      baseBackgroundBytes: Buffer
      baseMethod: 'deterministic_patch' | 'gpt-image-2'
      mediaMethod: 'alpha_matte' | 'rectangular_crop'
      alphaDiagnostics?: CarouselMediaAlphaDiagnostics
      alphaMaskBytes?: Buffer
      alphaHeatmapBytes?: Buffer
      reasonCodes: string[]
    }
  | {
      status: 'fallback'
      candidate?: CarouselPrimaryMediaCandidate
      reasonCodes: string[]
    }

function area(box: CarouselCleanPlateBox): number {
  return box.width * box.height
}

function intersectionArea(left: CarouselCleanPlateBox, right: CarouselCleanPlateBox): number {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x))
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y))
  return width * height
}

function requiredEditableComponents(analysis: ReferenceSlideAnalysis) {
  return analysis.components.filter((component) =>
    component.evidence.confidence >= 0.62
    && (component.role === 'headline'
      || component.role === 'body'
      || component.role === 'logo'
      || component.role === 'progress'
      || component.role === 'footer'
      || (component.role === 'pill' && component.textPresent !== false)),
  )
}

function candidateFromAnalysis(analysis: ReferenceSlideAnalysis): CarouselPrimaryMediaCandidate | null {
  const component = analysis.components
    .filter((item) => ['media', 'figure', 'screenshot', 'document'].includes(item.role))
    .filter((item) => item.evidence.confidence >= MIN_CONFIDENCE)
    .sort((left, right) => area(right.box) - area(left.box))[0]
  if (!component) return null
  const mediaType = component.role === 'figure'
    ? 'chart' as const
    : component.role === 'screenshot' || component.role === 'document'
      ? 'screenshot' as const
      : 'editorial_photo' as const
  return {
    box: component.box,
    confidence: component.evidence.confidence,
    fit: mediaType === 'chart' || mediaType === 'screenshot' ? 'contain' : 'cover',
    mediaType,
    evidence: component.evidence.note ?? `Recovered from the existing ${component.role} component.`,
    source: 'existing_analysis',
  }
}

async function recoverCandidateWithGemini(
  source: Buffer,
): Promise<CarouselPrimaryMediaCandidate | null> {
  if (!process.env.OPENROUTER_API_KEY?.trim()) return null
  const image = await sharp(source)
    .resize({ width: 768, height: 960, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer()
  const raw = await callOpenRouterVision(
    `You inspect a finished 4:5 social carousel slide. Find at most one primary visual asset that
could be separated as a rectangular movable image layer: an editorial photo, generated illustration,
chart, screenshot, or document. Ignore the full-slide background, texture, grid, logo, typography,
dividers, badges, and tiny decorative marks. Return normalized full-slide coordinates. Do not select a
region whose main purpose is readable headline or body copy. Return one compact JSON object only.`,
    [{ base64: image.toString('base64'), mimeType: 'image/jpeg' }],
    `Return exactly:
{"found":true,"mediaType":"editorial_photo|generated_illustration|chart|screenshot|decorative","box":{"x":0,"y":0,"width":1,"height":1},"confidence":0.0,"fit":"cover|contain","evidence":"short pixel-grounded reason"}
If there is no separable primary visual, return found=false with a valid zero-confidence placeholder box.`,
    {
      model: GEMINI_FLASH_LATEST_MODEL,
      temperature: 0,
      maxTokens: 800,
      timeout: 60_000,
      responseFormat: { type: 'json_object' },
    },
  )
  const parsed = candidateSchema.safeParse(parseAIResponse(raw))
  if (!parsed.success || !parsed.data.found) return null
  return {
    box: parsed.data.box,
    confidence: parsed.data.confidence,
    fit: parsed.data.fit,
    mediaType: parsed.data.mediaType,
    evidence: parsed.data.evidence,
    source: 'gemini_recovery',
  }
}

function rejectionReason(
  candidate: CarouselPrimaryMediaCandidate,
  analysis: ReferenceSlideAnalysis,
): string | null {
  const candidateArea = area(candidate.box)
  if (candidate.confidence < MIN_CONFIDENCE) return 'media_confidence_low'
  if (candidateArea < MIN_MEDIA_AREA) return 'media_region_too_small'
  if (candidateArea > MAX_MEDIA_AREA) return 'media_region_too_large'
  if (candidate.box.x + candidate.box.width > 1 || candidate.box.y + candidate.box.height > 1) {
    return 'media_region_out_of_bounds'
  }
  const overlapsRequiredCopy = requiredEditableComponents(analysis).some((component) => {
    const overlap = intersectionArea(candidate.box, component.box)
    return overlap / Math.max(0.000001, area(component.box)) > MAX_REQUIRED_OVERLAP
  })
  return overlapsRequiredCopy ? 'media_overlaps_editable_copy' : null
}

async function cropMedia(source: Buffer, box: CarouselCleanPlateBox): Promise<Buffer> {
  const normalized = await sharp(source).resize(WIDTH, HEIGHT, { fit: 'fill' }).png().toBuffer()
  const left = Math.max(0, Math.floor(box.x * WIDTH))
  const top = Math.max(0, Math.floor(box.y * HEIGHT))
  const width = Math.min(WIDTH - left, Math.max(1, Math.ceil(box.width * WIDTH)))
  const height = Math.min(HEIGHT - top, Math.max(1, Math.ceil(box.height * HEIGHT)))
  return sharp(normalized).extract({ left, top, width, height }).png({ compressionLevel: 9 }).toBuffer()
}

async function generatedBaseWithoutMedia(params: {
  sourceImageUrl: string
  candidate: CarouselPrimaryMediaCandidate
  headline: string
}): Promise<Buffer> {
  const { box } = params.candidate
  const generated = await generateGraphicImage({
    model: 'gpt-image-2',
    prompt: `Reconstruct a clean editable 4:5 carousel background from this finished slide.

Remove every readable word, number, logo, watermark, badge label, and slide counter. Also remove the single primary visual asset inside normalized box x=${box.x.toFixed(4)}, y=${box.y.toFixed(4)}, width=${box.width.toFixed(4)}, height=${box.height.toFixed(4)}. Continue the surrounding background, grid, panel, texture, palette, lighting, and borders naturally through that rectangle. Do not add replacement copy, logos, charts, photos, people, icons, or new objects. Preserve everything outside the removed regions.

The original headline begins "${params.headline.slice(0, 120)}"; it is removal context only and must not appear.`,
    aspectRatio: '4:5',
    resolution: '1K',
    quality: 'medium',
    referenceImageUrls: [params.sourceImageUrl],
    referenceLabels: ['finished_slide_to_media_free_base'],
    budgetMs: 150_000,
  })
  return sharp(generated.bytes).resize(WIDTH, HEIGHT, { fit: 'cover' }).png().toBuffer()
}

export async function recoverPrimaryCarouselMediaLayer(params: {
  source: Buffer
  cleanBackground: Buffer
  sourceImageUrl: string
  headline: string
  analysis: ReferenceSlideAnalysis
}): Promise<CarouselPrimaryMediaRecovery> {
  let candidate = candidateFromAnalysis(params.analysis)
  const initialRejection = candidate ? rejectionReason(candidate, params.analysis) : null
  let detectorFailed = false
  if (!candidate || initialRejection) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let focusedCandidate: CarouselPrimaryMediaCandidate | null
      try {
        focusedCandidate = await recoverCandidateWithGemini(params.source)
      } catch (error) {
        detectorFailed = true
        const message = error instanceof Error ? error.message.toLocaleLowerCase() : String(error).toLocaleLowerCase()
        const transient = ['timeout', 'timed out', 'rate limit', '429', '503', 'temporar'].some((token) => message.includes(token))
        if (!transient) break
        continue
      }
      if (focusedCandidate && !rejectionReason(focusedCandidate, params.analysis)) {
        candidate = focusedCandidate
        break
      }
      break
    }
  }
  if (!candidate) return {
    status: 'fallback',
    reasonCodes: detectorFailed ? ['media_detector_failed'] : ['media_not_detected'],
  }

  const rejected = rejectionReason(candidate, params.analysis)
  if (rejected) return {
    status: 'fallback', candidate,
    reasonCodes: detectorFailed ? [rejected, 'media_detector_failed'] : [rejected],
  }

  const deterministic = await createDeterministicCarouselPatch(params.cleanBackground, [candidate.box])
  if (deterministic) {
    const opaqueMedia = await cropMedia(params.cleanBackground, candidate.box)
    const alpha = await extractCarouselMediaAlpha({
      mediaPresent: params.cleanBackground,
      mediaAbsent: deterministic,
      box: candidate.box,
    })
    return {
      status: 'extracted',
      candidate: alpha.status === 'masked' ? { ...candidate, fit: 'contain' } : candidate,
      mediaBytes: alpha.status === 'masked' ? alpha.mediaBytes : opaqueMedia,
      baseBackgroundBytes: deterministic,
      baseMethod: 'deterministic_patch',
      mediaMethod: alpha.status === 'masked' ? 'alpha_matte' : 'rectangular_crop',
      alphaDiagnostics: alpha.diagnostics,
      alphaMaskBytes: alpha.status === 'masked' ? alpha.maskBytes : undefined,
      alphaHeatmapBytes: alpha.status === 'masked' ? alpha.heatmapBytes : undefined,
      reasonCodes: alpha.status === 'fallback' ? [alpha.reasonCode] : [],
    }
  }

  try {
    const generated = await generatedBaseWithoutMedia({
      sourceImageUrl: params.sourceImageUrl,
      candidate,
      headline: params.headline,
    })
    const opaqueMedia = await cropMedia(params.cleanBackground, candidate.box)
    const alpha = await extractCarouselMediaAlpha({
      mediaPresent: params.cleanBackground,
      mediaAbsent: generated,
      box: candidate.box,
    })
    return {
      status: 'extracted',
      candidate: alpha.status === 'masked' ? { ...candidate, fit: 'contain' } : candidate,
      mediaBytes: alpha.status === 'masked' ? alpha.mediaBytes : opaqueMedia,
      baseBackgroundBytes: generated,
      baseMethod: 'gpt-image-2',
      mediaMethod: alpha.status === 'masked' ? 'alpha_matte' : 'rectangular_crop',
      alphaDiagnostics: alpha.diagnostics,
      alphaMaskBytes: alpha.status === 'masked' ? alpha.maskBytes : undefined,
      alphaHeatmapBytes: alpha.status === 'masked' ? alpha.heatmapBytes : undefined,
      reasonCodes: alpha.status === 'fallback' ? [alpha.reasonCode] : [],
    }
  } catch {
    return { status: 'fallback', candidate, reasonCodes: ['media_reconstruction_rejected'] }
  }
}
