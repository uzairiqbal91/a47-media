import { z } from 'zod'

import type { CarouselStyleProfile } from '@/lib/content/carousel-style-profile'

const boxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
})

const componentSchema = z.object({
  role: z.enum([
    'media',
    'headline',
    'body',
    'figure',
    'screenshot',
    'document',
    'logo',
    'pill',
    'divider',
    'progress',
    'footer',
    'background_panel',
    'gradient',
    'decoration',
  ]),
  box: boxSchema,
  presence: z.enum(['required', 'optional']).default('required'),
  align: z.enum(['left', 'center', 'right']).optional(),
  uppercase: z.boolean().optional(),
})

export const carouselAnalysisGroundTruthSchema = z.object({
  version: z.literal(1),
  accountId: z.string().min(1),
  slides: z.array(z.object({
    position: z.number().int().positive(),
    evaluation: z.enum(['score', 'classifier_only', 'exclude']).default('score'),
    slideType: z.string().min(1),
    components: z.array(componentSchema),
    notes: z.string().optional(),
  })),
})

export type CarouselAnalysisGroundTruth = z.infer<typeof carouselAnalysisGroundTruthSchema>
export type AnalysisBox = z.infer<typeof boxSchema>

export interface DetectedAnalysisComponent {
  role: z.infer<typeof componentSchema>['role']
  box: AnalysisBox
  presence: 'required' | 'optional'
  align?: 'left' | 'center' | 'right'
  uppercase?: boolean
}

export interface DetectedSlideAnalysis {
  position: number
  slideType: string
  components: DetectedAnalysisComponent[]
}

export interface CarouselAnalysisVerdict {
  accountId: string
  scoredSlides: number
  passedSlides: number
  meanComponentF1: number
  meanBoxIou: number
  slideTypeAccuracy: number
  slides: Array<{
    position: number
    evaluation: 'score' | 'classifier_only' | 'exclude'
    passed: boolean
    expectedType: string
    detectedType?: string
    componentF1: number
    meanBoxIou: number
    failures: string[]
  }>
}

function clampBox(box: AnalysisBox): AnalysisBox {
  const x = Math.max(0, Math.min(1, box.x))
  const y = Math.max(0, Math.min(1, box.y))
  return {
    x,
    y,
    width: Math.max(0.001, Math.min(1 - x, box.width)),
    height: Math.max(0.001, Math.min(1 - y, box.height)),
  }
}

export function boxIou(a: AnalysisBox, b: AnalysisBox): number {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  const union = a.width * a.height + b.width * b.height - intersection
  return union > 0 ? intersection / union : 0
}

function detectedMediaBox(archetype: CarouselStyleProfile['slideArchetypes'][number]): AnalysisBox | null {
  if (archetype.mediaMode === 'none') return null
  if (archetype.mediaMode === 'full_bleed') {
    return { x: 0, y: 0, width: 1, height: 1 }
  }
  const insetX = archetype.imageInsetPx / 1080
  const insetY = archetype.imageInsetPx / 1350
  return clampBox({
    x: archetype.mediaMode === 'inset_card' ? insetX : 0,
    y: archetype.mediaMode === 'inset_card' ? insetY : 0,
    width: archetype.mediaMode === 'inset_card' ? 1 - insetX * 2 : 1,
    height: Math.max(0.001, archetype.imageHeightPercent / 100 - insetY),
  })
}

export function extractDetectedSlideAnalysis(
  profile: CarouselStyleProfile,
): DetectedSlideAnalysis[] {
  return profile.referenceSequence.map((entry) => {
    const archetype = profile.slideArchetypes.find((candidate) => candidate.id === entry.archetypeId)
    if (!archetype) {
      return { position: entry.position, slideType: 'missing_archetype', components: [] }
    }
    const components: DetectedAnalysisComponent[] = []
    const media = entry.layout?.mediaBox ?? detectedMediaBox(archetype)
    if (media) components.push({ role: 'media', box: media, presence: 'required' })
    for (const role of ['headline', 'body'] as const) {
      const slot =
        role === 'headline'
          ? entry.layout?.headlineSlot ?? archetype.slots.headline
          : entry.layout?.bodySlot ?? archetype.slots.body
      if (slot.presence === 'forbidden') continue
      components.push({
        role,
        box: slot.box,
        presence: slot.presence,
        align: slot.align,
        uppercase: role === 'headline' ? archetype.headingUppercase : undefined,
      })
    }
    return {
      position: entry.position,
      slideType: archetype.role,
      components,
    }
  })
}

function bestRoleMatches(
  expected: DetectedAnalysisComponent[],
  detected: DetectedAnalysisComponent[],
): Array<{ expected: DetectedAnalysisComponent; detected?: DetectedAnalysisComponent; iou: number }> {
  const unused = new Set(detected.map((_, index) => index))
  return expected.map((component) => {
    let bestIndex = -1
    let bestIou = -1
    detected.forEach((candidate, index) => {
      if (!unused.has(index) || candidate.role !== component.role) return
      const iou = boxIou(component.box, candidate.box)
      if (iou > bestIou) {
        bestIndex = index
        bestIou = iou
      }
    })
    if (bestIndex < 0) return { expected: component, iou: 0 }
    unused.delete(bestIndex)
    return { expected: component, detected: detected[bestIndex], iou: bestIou }
  })
}

export function evaluateCarouselAnalysis(params: {
  profile: CarouselStyleProfile
  groundTruth: CarouselAnalysisGroundTruth
  detectedSlides?: DetectedSlideAnalysis[]
  minimumBoxIou?: number
}): CarouselAnalysisVerdict {
  const detectedSlides = params.detectedSlides ?? extractDetectedSlideAnalysis(params.profile)
  const minimumBoxIou = params.minimumBoxIou ?? 0.75
  const slides = params.groundTruth.slides.map((expectedSlide) => {
    const detected = detectedSlides.find((slide) => slide.position === expectedSlide.position)
    const expectedComponents = expectedSlide.components as DetectedAnalysisComponent[]
    const matches = bestRoleMatches(expectedComponents, detected?.components ?? [])
    const matched = matches.filter((match) => match.detected)
    const precision = (detected?.components.length ?? 0) > 0
      ? matched.length / (detected?.components.length ?? 1)
      : expectedComponents.length === 0 ? 1 : 0
    const recall = expectedComponents.length > 0
      ? matched.length / expectedComponents.length
      : (detected?.components.length ?? 0) === 0 ? 1 : 0
    const componentF1 = precision + recall > 0 ? 2 * precision * recall / (precision + recall) : 0
    const meanBoxIou = matches.length > 0
      ? matches.reduce((sum, match) => sum + match.iou, 0) / matches.length
      : 1
    const failures: string[] = []
    if (!detected) failures.push('missing_slide_analysis')
    if (detected?.slideType !== expectedSlide.slideType) failures.push('slide_type_mismatch')
    if (componentF1 < 0.9) failures.push('component_presence_mismatch')
    if (matches.some((match) => match.iou < minimumBoxIou)) failures.push('component_box_mismatch')
    for (const match of matches) {
      if (!match.detected) continue
      if (match.expected.align && match.expected.align !== match.detected.align) {
        failures.push(`${match.expected.role}_alignment_mismatch`)
      }
      if (
        match.expected.uppercase !== undefined &&
        match.expected.uppercase !== match.detected.uppercase
      ) {
        failures.push(`${match.expected.role}_case_mismatch`)
      }
    }
    const scored = expectedSlide.evaluation !== 'exclude'
    return {
      position: expectedSlide.position,
      evaluation: expectedSlide.evaluation,
      passed: !scored || failures.length === 0,
      expectedType: expectedSlide.slideType,
      detectedType: detected?.slideType,
      componentF1,
      meanBoxIou,
      failures: [...new Set(failures)],
    }
  })
  const scored = slides.filter((slide) => slide.evaluation !== 'exclude')
  return {
    accountId: params.groundTruth.accountId,
    scoredSlides: scored.length,
    passedSlides: scored.filter((slide) => slide.passed).length,
    meanComponentF1: scored.length
      ? scored.reduce((sum, slide) => sum + slide.componentF1, 0) / scored.length
      : 0,
    meanBoxIou: scored.length
      ? scored.reduce((sum, slide) => sum + slide.meanBoxIou, 0) / scored.length
      : 0,
    slideTypeAccuracy: scored.length
      ? scored.filter((slide) => slide.expectedType === slide.detectedType).length / scored.length
      : 0,
    slides,
  }
}
