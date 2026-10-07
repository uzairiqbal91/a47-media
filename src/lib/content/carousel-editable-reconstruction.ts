import type { GraphicModel } from '@/lib/ai/graphic-ladder-limits'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'
import type { EditableCarouselManifest } from './editable-carousel-manifest'
import type { CarouselMediaAlphaDiagnostics } from './extract-carousel-media-alpha'

export const CAROUSEL_EDITABLE_RECONSTRUCTION_VERSION = 2 as const

export type CarouselEditableReconstructionStatus =
  | 'queued'
  | 'analysing'
  | 'cleaning'
  | 'reconstructing'
  | 'ready'
  | 'partial'
  | 'failed'

export type CarouselEditableSourceField =
  | 'headline'
  | 'body'
  | 'eyebrow'
  | 'dateLabel'
  | 'sourceLine'
  | 'attribution'
  | 'progress'
  | 'logo'

export interface CarouselEditableSourceBinding {
  componentIndex: number
  sourceField: CarouselEditableSourceField
  confidence: number
}

export interface CarouselEditableReconstructionSlide {
  position: number
  status: 'ready' | 'partial' | 'failed'
  sourceImageUrl: string
  cleanBackgroundUrl?: string
  primaryMediaUrl?: string
  primaryMediaMethod?: 'alpha_matte' | 'rectangular_crop'
  primaryMediaBaseMethod?: 'deterministic_patch' | GraphicModel
  primaryMediaDiagnostics?: CarouselMediaAlphaDiagnostics
  previewUrl?: string
  analysis?: ReferenceSlideAnalysis
  cleanPlateAnalysis?: ReferenceSlideAnalysis
  sourceBindings: CarouselEditableSourceBinding[]
  manifest?: EditableCarouselManifest
  reasonCodes: string[]
  cleanPlateMethod?: 'deterministic_patch' | GraphicModel
}

export interface CarouselEditableReconstruction {
  version: typeof CAROUSEL_EDITABLE_RECONSTRUCTION_VERSION
  status: CarouselEditableReconstructionStatus
  requestedAt: string
  updatedAt: string
  completedAt?: string
  workflowRunId?: string
  completedSlides: number
  expectedSlides: number
  error?: string
  slides: CarouselEditableReconstructionSlide[]
}

const STATUSES = new Set<CarouselEditableReconstructionStatus>([
  'queued', 'analysing', 'cleaning', 'reconstructing', 'ready', 'partial', 'failed',
])

export function readCarouselEditableReconstruction(
  metadata: Record<string, unknown> | undefined,
): CarouselEditableReconstruction | null {
  const value = metadata?.editable_reconstruction
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.version !== CAROUSEL_EDITABLE_RECONSTRUCTION_VERSION) return null
  if (typeof record.status !== 'string' || !STATUSES.has(record.status as CarouselEditableReconstructionStatus)) return null
  if (!Array.isArray(record.slides)) return null
  return value as CarouselEditableReconstruction
}

export function carouselEditableReconstructionIsActive(
  reconstruction: CarouselEditableReconstruction | null,
): boolean {
  return reconstruction != null && ['queued', 'analysing', 'cleaning', 'reconstructing'].includes(reconstruction.status)
}
