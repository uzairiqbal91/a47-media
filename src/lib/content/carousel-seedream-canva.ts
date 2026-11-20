import { z } from 'zod'
import { SEEDREAM_EDIT_CENTS, SEEDREAM_LAYER_RESERVE_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import {
  editableCarouselManifestSchema,
  type EditableCarouselManifest,
} from './editable-carousel-manifest'
import { deckLayoutManifestFor } from './carousel-deck-layout-record'

/**
 * ENG-698 — per-slide "Prepare for Canva" state for the Seedream layer method.
 *
 * Lives beside `editable_reconstruction` (the GPT Image 2.5 Flare five-step scan) on the selected
 * variant's render metadata. Every slide moves on its own so an operator can prepare, fix, and
 * download one slide without waiting for the carousel.
 *
 * Nothing that changes a slide's pixels happens without the operator: a Gemini copyright flag
 * stops at `flagged`, and a Seedream auto-fix stops at `fix_review` until it is approved.
 */
export const SEEDREAM_CANVA_METADATA_KEY = 'seedream_canva'
export const SEEDREAM_CANVA_VERSION = 1
export const SEEDREAM_CANVA_STALE_MS = 15 * 60_000
/** A normal step finishes in 2–4 minutes; past this the operator may start it again. */
export const SEEDREAM_CANVA_OVERDUE_MS = 7 * 60_000

export const SEEDREAM_CANVA_ACTIVE_STATUSES = ['checking', 'fixing', 'layering', 'scanning'] as const
export type SeedreamCanvaActiveStatus = (typeof SEEDREAM_CANVA_ACTIVE_STATUSES)[number]

const boxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
}).strict()

export const carouselCopyrightFlagSchema = z.object({
  label: z.string().min(1).max(160),
  reason: z.string().max(300).default(''),
  box: boxSchema,
}).strict()
export type CarouselCopyrightFlag = z.infer<typeof carouselCopyrightFlagSchema>

/** Why Seedream edited the slide: to remove copyright risk, or to redraw a picture it couldn't split. */
export const seedreamCanvaFixReasonSchema = z.enum(['copyright', 'unprocessable'])
export type SeedreamCanvaFixReason = z.infer<typeof seedreamCanvaFixReasonSchema>

const fixSchema = z.object({
  imageUrl: z.string().min(1),
  beforeImageUrl: z.string().min(1),
  changes: z.array(z.string().min(1)).max(16),
  reason: seedreamCanvaFixReasonSchema.optional(),
}).strict()

/**
 * Why a layer that shows words still went to Canva as a picture. `not_checked` means the text pass
 * itself failed, so nothing on the slide was converted.
 */
export const SEEDREAM_TEXT_KEPT_AS_IMAGE_REASONS = [
  'text_on_shape',
  'stylised_text',
  'no_matching_copy',
  'not_measurable',
  'not_checked',
] as const
export type SeedreamTextKeptAsImageReason = typeof SEEDREAM_TEXT_KEPT_AS_IMAGE_REASONS[number]

export const seedreamCanvaSlideSchema = z.object({
  position: z.number().int().positive(),
  status: z.enum([
    'checking',
    'flagged',
    'fixing',
    'fix_review',
    'layering',
    'scanning',
    'ready',
    'blocked',
    'failed',
    /** Seedream may or may not have done paid work; credits stay held until a person reconciles it. */
    'provider_unknown',
  ]),
  runToken: z.string().min(1),
  updatedAt: z.string().min(1),
  /**
   * Last time the workflow looked at this slide's provider job and found it still running.
   *
   * A queued Seedream job changes nothing about the slide for minutes at a time, so `updatedAt`
   * alone cannot tell "the provider is slow" from "the workflow died". The check step stamps this
   * while it waits, and the staleness and overdue windows measure from whichever is newer.
   */
  heartbeatAt: z.string().min(1).optional(),
  sourceImageUrl: z.string().min(1),
  /** The operator whose credits the Seedream jobs reserve. Never sent to the browser. */
  publisherId: z.string().min(1).optional(),
  /** The billed ENG-450 layer job this slide's layers come from. */
  decompositionId: z.string().uuid().optional(),
  /** The billed Seedream edit job behind the running or pending auto-fix. */
  editJobId: z.string().uuid().optional(),
  /** Edit results the operator discarded; pressing fix again pays for a new attempt. */
  rejectedEditJobIds: z.array(z.string().uuid()).max(20).optional(),
  method: z.enum(['seedream', 'gpt_image_2']).optional(),
  copyrightFlags: z.array(carouselCopyrightFlagSchema).max(16).optional(),
  /** Operator chose to continue although Gemini flagged the slide. */
  copyrightOverride: z.boolean().optional(),
  /** What the running or pending Seedream edit is for; absent means copyright. */
  fixReason: seedreamCanvaFixReasonSchema.optional(),
  /** Auto-fix waiting for approval. */
  pendingFix: fixSchema.optional(),
  /** Auto-fix the operator approved; its image is what gets split into layers. */
  approvedFix: fixSchema.optional(),
  manifest: editableCarouselManifestSchema.optional(),
  layerCount: z.number().int().min(0).optional(),
  textLayerCount: z.number().int().min(0).optional(),
  /** One entry per worded layer that stayed a picture. */
  textKeptAsImage: z.array(z.enum(SEEDREAM_TEXT_KEPT_AS_IMAGE_REASONS)).max(64).optional(),
  /** Operator-facing explanation; never raw provider output. */
  error: z.string().max(1_000).optional(),
  /** Lets the UI pick the right next step for a failure. */
  errorKind: z.enum(['seedream_unprocessable', 'insufficient_credits', 'edit_busy', 'unexpected']).optional(),
  /** Raw error for debugging; stripped from the browser view. */
  errorDetail: z.string().max(1_000).optional(),
}).strict()
export type SeedreamCanvaSlide = z.infer<typeof seedreamCanvaSlideSchema>

export const seedreamCanvaStateSchema = z.object({
  version: z.literal(SEEDREAM_CANVA_VERSION),
  slides: z.array(seedreamCanvaSlideSchema),
}).strict()
export type SeedreamCanvaState = z.infer<typeof seedreamCanvaStateSchema>

export function readSeedreamCanvaState(metadata: Record<string, unknown> | undefined): SeedreamCanvaState {
  const parsed = seedreamCanvaStateSchema.safeParse(metadata?.[SEEDREAM_CANVA_METADATA_KEY])
  return parsed.success ? parsed.data : { version: SEEDREAM_CANVA_VERSION, slides: [] }
}

/**
 * The last sign of life for a slide: a state change, or a check that found its job still running.
 *
 * Returns `null` when neither timestamp can be read, which the callers treat as "assume alive".
 */
export function seedreamCanvaSlideLastSignalAt(slide: SeedreamCanvaSlide): number | null {
  const stamps = [slide.updatedAt, slide.heartbeatAt]
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter((value) => Number.isFinite(value))
  return stamps.length > 0 ? Math.max(...stamps) : null
}

export function seedreamCanvaSlideIsActive(slide: SeedreamCanvaSlide | undefined, now = Date.now()): boolean {
  if (!slide || !(SEEDREAM_CANVA_ACTIVE_STATUSES as readonly string[]).includes(slide.status)) return false
  const lastSignal = seedreamCanvaSlideLastSignalAt(slide)
  // A dev-server restart or a killed workflow must not leave a slide spinning forever.
  return lastSignal === null || now - lastSignal < SEEDREAM_CANVA_STALE_MS
}

export function withSeedreamCanvaSlide(
  state: SeedreamCanvaState,
  slide: SeedreamCanvaSlide,
): SeedreamCanvaState {
  return {
    version: SEEDREAM_CANVA_VERSION,
    slides: [...state.slides.filter((candidate) => candidate.position !== slide.position), slide]
      .sort((left, right) => left.position - right.position),
  }
}

/**
 * Still marked as working, and nothing has looked at it for far longer than a normal run — the
 * workflow behind it is gone (a deploy, a restart, a crashed step).
 *
 * A slow provider is NOT overdue: the check step stamps `heartbeatAt` every time it finds the job
 * still running, so a slide that is merely queued keeps reporting itself as working.
 */
export function seedreamCanvaSlideIsOverdue(slide: SeedreamCanvaSlide | undefined, now = Date.now()): boolean {
  if (!seedreamCanvaSlideIsActive(slide, now)) return false
  const lastSignal = seedreamCanvaSlideLastSignalAt(slide!)
  return lastSignal !== null && now - lastSignal >= SEEDREAM_CANVA_OVERDUE_MS
}

/**
 * The ready manifest for a slide, if the Seedream (or per-slide GPT) preparation finished. ENG-2229 — else the
 * layers a deck-layout version saved as it drew the slide: they need no preparation at all.
 */
export function seedreamCanvaManifestFor(
  metadata: Record<string, unknown> | undefined,
  position: number,
): EditableCarouselManifest | null {
  const slide = readSeedreamCanvaState(metadata).slides.find((candidate) => candidate.position === position)
  return slide?.status === 'ready' && slide.manifest ? slide.manifest : deckLayoutManifestFor(metadata, position)
}

/** Browser-safe view: drops the manifest, which the UI never needs. */
export function publicSeedreamCanvaSlide(slide: SeedreamCanvaSlide, now = Date.now()) {
  const {
    manifest: _manifest,
    runToken: _runToken,
    errorDetail: _errorDetail,
    publisherId: _publisherId,
    decompositionId: _decompositionId,
    editJobId: _editJobId,
    rejectedEditJobIds: _rejectedEditJobIds,
    ...rest
  } = slide
  const stale = (SEEDREAM_CANVA_ACTIVE_STATUSES as readonly string[]).includes(slide.status)
    && !seedreamCanvaSlideIsActive(slide, now)
  if (stale) return { ...rest, status: 'failed' as const, error: 'This step stopped before it finished. Try again; work already paid for is reused.' }
  if (seedreamCanvaSlideIsOverdue(slide, now)) return { ...rest, overdue: true as const }
  // Slides that failed before failures were translated still carry the raw provider text.
  if (slide.status === 'failed' && !slide.errorKind && slide.error) {
    return isSeedreamUnprocessableImage(slide.error)
      ? { ...rest, error: SEEDREAM_CANVA_UNPROCESSABLE_MESSAGE, errorKind: 'seedream_unprocessable' as const }
      : { ...rest, error: SEEDREAM_CANVA_UNEXPECTED_MESSAGE, errorKind: 'unexpected' as const }
  }
  return rest
}

const COPYRIGHT_REFUSAL = /OutputImageSensitiveContentDetected|PolicyViolation|copyright/i

const UNPROCESSABLE_IMAGE = /InvalidParameter[\s\S]*image content could not be processed for layer decomposition/i

/** Seedream accepted the request but could not find layers in this picture; a retry rarely helps. */
export function isSeedreamUnprocessableImage(error: unknown): boolean {
  return UNPROCESSABLE_IMAGE.test(error instanceof Error ? error.message : String(error))
}

export const SEEDREAM_CANVA_UNPROCESSABLE_MESSAGE =
  "Seedream couldn't split this picture into layers, and trying again usually fails the same way. Regenerate it with Seedream, or export it with GPT Image 2.5 Flare."
export const SEEDREAM_CANVA_UNEXPECTED_MESSAGE =
  'Something went wrong while preparing this slide. Try again (you are not charged twice), or export it with GPT Image 2.5 Flare.'
export const SEEDREAM_CANVA_UNKNOWN_MESSAGE =
  "We couldn't confirm whether Seedream finished this slide. Its usage stays on hold until the team checks it, so don't start it again. You can still export it with GPT Image 2.5 Flare."
export const SEEDREAM_CANVA_INSUFFICIENT_CREDITS_MESSAGE =
  `Not enough usage left for this step. Seedream layers hold up to ${formatUsageDollars(SEEDREAM_LAYER_RESERVE_CENTS)} per slide; an automatic fix costs ${formatUsageDollars(SEEDREAM_EDIT_CENTS)}.`
export const SEEDREAM_CANVA_EDIT_BUSY_MESSAGE =
  'Another Seedream edit is still running on this slide. Wait for it to finish, then try again.'

export function isSeedreamCopyrightRefusal(error: unknown): boolean {
  return COPYRIGHT_REFUSAL.test(error instanceof Error ? error.message : String(error))
}

export function describeCopyrightFlags(flags: CarouselCopyrightFlag[] | undefined): string {
  return (flags ?? []).map((flag) => flag.label).join(', ')
}
