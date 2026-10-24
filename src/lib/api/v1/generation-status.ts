import type { createServiceClient } from '@/lib/supabase/server'
import { STORY_STUDIO_SOURCE } from '@/types/story-studio'
import {
  listCarouselRenderVariants,
  type CarouselRenderVariant,
  type CarouselRenderVariantStatus,
} from '@/lib/content/carousel-render-variants'
import { deriveFeedRenderState, type FeedRenderState } from '@/lib/content/feed-image-status'
import { GRAPHIC_SPEC_NAME } from '@/lib/content/format-intent'
import {
  IN_FLIGHT_RUN_STATUSES,
  RUN_STATUS_AWAITING_IMAGE,
} from '@/lib/content/graphics-queue-status'
import { CAROUSEL_FORMATS } from '@/lib/wizard/format-config'
import type { DeskReadResult } from '@/lib/api/v1/desk-read-schemas'
import {
  contentRenderStatusSchema,
  publisherGenerationKindSchema,
  publisherGenerationSchema,
  type ContentRenderStatus,
  type ObservableStatus,
  type PublisherGeneration,
  type PublisherGenerationKind,
} from '@/lib/api/v1/generation-status-schemas'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

type Nested<T> = T | T[] | null | undefined

function firstRel<T>(value: Nested<T>): T | null {
  if (!value) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Publisher rows keep their own words (`pending`, `downloading`, `cancelled`).
 * The cookie poll returns those words unchanged and, for video, also calls the
 * provider. This map is the four-state contract. `cancelled` has no observable
 * twin, so a stopped video or reading is `failed`.
 */
function mapImageStatus(status: string): ObservableStatus | null {
  switch (status) {
    case 'pending':
      return 'queued'
    case 'processing':
      return 'running'
    case 'completed':
      return 'ready'
    case 'failed':
      return 'failed'
    default:
      return null
  }
}

function mapVideoStatus(status: string): ObservableStatus | null {
  switch (status) {
    case 'pending':
      return 'queued'
    case 'processing':
    case 'downloading':
      return 'running'
    case 'completed':
      return 'ready'
    case 'failed':
    case 'cancelled':
      return 'failed'
    default:
      return null
  }
}

function mapVoiceStatus(status: string): ObservableStatus | null {
  switch (status) {
    case 'pending':
      return 'queued'
    case 'processing':
      return 'running'
    case 'completed':
      return 'ready'
    case 'failed':
    case 'cancelled':
      return 'failed'
    default:
      return null
  }
}

function mapPublisherStatus(kind: PublisherGenerationKind, status: string): ObservableStatus | null {
  switch (kind) {
    case 'image':
      return mapImageStatus(status)
    case 'video':
      return mapVideoStatus(status)
    case 'voice':
      return mapVoiceStatus(status)
    default: {
      const _exhaustive: never = kind
      return _exhaustive
    }
  }
}

/**
 * Variant rows use `pass` and `needs_review`. A finished row with pictures is
 * `ready`. A finished row with none is `failed` — the same call the feed makes
 * when a variant reports success and still has nothing to show.
 */
function mapVariantStatus(
  status: CarouselRenderVariantStatus,
  imageCount: number,
): ObservableStatus {
  switch (status) {
    case 'queued':
      return 'queued'
    case 'rendering':
      return 'running'
    case 'failed':
      return 'failed'
    case 'pass':
    case 'needs_review':
      return imageCount > 0 ? 'ready' : 'failed'
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

function isVariantStatus(status: string): status is CarouselRenderVariantStatus {
  switch (status) {
    case 'queued':
    case 'rendering':
    case 'pass':
    case 'needs_review':
    case 'failed':
      return true
    default:
      return false
  }
}

/**
 * The feed collapses `queued` and `rendering` into one `rendering` word.
 * `awaiting_image` / `generating` and a `queued` variant are `queued`.
 * An active paint, including the grace window before the first variant row,
 * is `running`.
 */
function observableFromFeed(
  state: FeedRenderState,
  variants: readonly { status: string }[],
  runStatus: string | null,
): ObservableStatus | null {
  switch (state) {
    case 'ready':
      return 'ready'
    case 'failed':
      return 'failed'
    case 'unknown':
      return 'queued'
    case 'rendering': {
      if (variants.some((variant) => variant.status === 'rendering')) return 'running'
      if (variants.some((variant) => variant.status === 'queued')) return 'queued'
      if (variants.length === 0) {
        if (runStatus === 'generating' || runStatus === RUN_STATUS_AWAITING_IMAGE) return 'queued'
        return 'running'
      }
      return 'running'
    }
    default: {
      const _exhaustive: never = state
      return _exhaustive
    }
  }
}

function declaredSlideCount(carouselStructure: unknown): number | null {
  const total = (carouselStructure as { total_slides?: unknown } | null)?.total_slides
  return typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : null
}

/**
 * `format_specs.format` is the family, not the product: Carousel 5/7/10, Quote Card,
 * Infographic and Graphic are all stored as `graphic`. The spec name decides, as in the
 * pipeline; any other visual spec is not a render this route reports on.
 */
function renderKind(specName: string): 'carousel' | 'graphic' | null {
  if (specName === GRAPHIC_SPEC_NAME) return 'graphic'
  if (CAROUSEL_FORMATS.includes(specName)) return 'carousel'
  return null
}

function generationResult(
  kind: PublisherGenerationKind,
  row: {
    id: unknown
    status: unknown
    publisher_id: unknown
    created_at: unknown
    completed_at?: unknown
    error_message: unknown
    output_url: unknown
  },
): DeskReadResult<PublisherGeneration> {
  if (typeof row.status !== 'string') {
    console.error('[api/v1] publisher generation status missing', { kind })
    return { ok: false, reason: 'server_error' }
  }
  const status = mapPublisherStatus(kind, row.status)
  if (!status) {
    console.error('[api/v1] unmapped publisher generation status', { kind, status: row.status })
    return { ok: false, reason: 'server_error' }
  }
  const parsed = publisherGenerationSchema.safeParse({
    id: row.id,
    kind,
    status,
    publisher_id: row.publisher_id,
    created_at: row.created_at,
    completed_at: nullableText(row.completed_at),
    error_message: nullableText(row.error_message),
    output_url: nullableText(row.output_url),
  })
  if (!parsed.success) {
    console.error('[api/v1] publisher generation failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}

const STORY_STUDIO_FILTER = `source.is.null,source.neq.${STORY_STUDIO_SOURCE}`

async function readImageGeneration(
  supabase: ServiceClient,
  id: string,
): Promise<DeskReadResult<PublisherGeneration>> {
  const { data, error } = await supabase
    .from('ai_image_generations')
    .select('id, status, publisher_id, image_url, created_at, error_message')
    .eq('id', id)
    .is('deleted_at', null)
    .or(STORY_STUDIO_FILTER)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] image generation lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  return generationResult('image', {
    id: data.id,
    status: data.status,
    publisher_id: data.publisher_id,
    created_at: data.created_at,
    error_message: data.error_message,
    output_url: data.image_url,
  })
}

async function readVideoGeneration(
  supabase: ServiceClient,
  id: string,
): Promise<DeskReadResult<PublisherGeneration>> {
  const { data, error } = await supabase
    .from('ai_video_generations')
    .select('id, status, publisher_id, video_url, created_at, completed_at, error_message')
    .eq('id', id)
    .or(STORY_STUDIO_FILTER)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] video generation lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  return generationResult('video', {
    id: data.id,
    status: data.status,
    publisher_id: data.publisher_id,
    created_at: data.created_at,
    completed_at: data.completed_at,
    error_message: data.error_message,
    output_url: data.video_url,
  })
}

async function readVoiceGeneration(
  supabase: ServiceClient,
  id: string,
): Promise<DeskReadResult<PublisherGeneration>> {
  const { data, error } = await supabase
    .from('ai_voice_generations')
    .select('id, status, publisher_id, audio_url, created_at, completed_at, error_message')
    .eq('id', id)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] voice generation lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  return generationResult('voice', {
    id: data.id,
    status: data.status,
    publisher_id: data.publisher_id,
    created_at: data.created_at,
    completed_at: data.completed_at,
    error_message: data.error_message,
    output_url: data.audio_url,
  })
}

export async function readPublisherGeneration(
  supabase: ServiceClient,
  kind: string,
  id: string,
): Promise<DeskReadResult<PublisherGeneration>> {
  const parsedKind = publisherGenerationKindSchema.safeParse(kind)
  if (!parsedKind.success) return { ok: false, reason: 'not_found' }

  const generationKind = parsedKind.data
  switch (generationKind) {
    case 'image':
      return readImageGeneration(supabase, id)
    case 'video':
      return readVideoGeneration(supabase, id)
    case 'voice':
      return readVoiceGeneration(supabase, id)
    default: {
      const _exhaustive: never = generationKind
      return _exhaustive
    }
  }
}

function newestVariant(variants: readonly CarouselRenderVariant[]): CarouselRenderVariant | null {
  let best: CarouselRenderVariant | null = null
  let bestMs = Number.NEGATIVE_INFINITY
  for (const variant of variants) {
    const ms = Date.parse(variant.updatedAt)
    const stamp = Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms
    if (!best || stamp >= bestMs) {
      best = variant
      bestMs = stamp
    }
  }
  return best
}

export async function readContentRenderStatus(
  supabase: ServiceClient,
  contentOutputId: string,
): Promise<DeskReadResult<ContentRenderStatus>> {
  const { data, error } = await supabase
    .from('content_outputs')
    .select(
      'id, created_at, generated_image_urls, carousel_structure, runs!inner(status, format_specs!runs_format_spec_id_fkey(spec_name))',
    )
    .eq('id', contentOutputId)
    .eq('is_current', true)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] content render lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  const run = firstRel(
    data.runs as Nested<{ status?: unknown; format_specs?: Nested<{ spec_name?: unknown }> }>,
  )
  const spec = firstRel(run?.format_specs)
  const specName = typeof spec?.spec_name === 'string' ? spec.spec_name : ''
  const kind = renderKind(specName)
  if (!kind) return { ok: false, reason: 'not_found' }

  let variants: CarouselRenderVariant[]
  try {
    variants = await listCarouselRenderVariants(supabase, contentOutputId)
  } catch (variantError) {
    console.error('[api/v1] render variants lookup failed', variantError)
    return { ok: false, reason: 'server_error' }
  }

  const variantFacts: { status: CarouselRenderVariantStatus; imageCount: number; isSelected: boolean }[] = []
  const mappedVariants = []
  for (const variant of variants) {
    if (!isVariantStatus(variant.status)) {
      console.error('[api/v1] unmapped render variant status', { status: variant.status })
      return { ok: false, reason: 'server_error' }
    }
    const imageCount = variant.imageUrls.length
    variantFacts.push({
      status: variant.status,
      imageCount,
      isSelected: variant.isSelected,
    })
    mappedVariants.push({
      id: variant.id,
      status: mapVariantStatus(variant.status, imageCount),
      is_selected: variant.isSelected,
      image_count: imageCount,
      attempt_number: variant.attemptNumber,
      updated_at: variant.updatedAt,
    })
  }

  const publishedImages = Array.isArray(data.generated_image_urls) ? data.generated_image_urls : []
  const runStatus = typeof run?.status === 'string' ? run.status : null
  const createdAtMs = typeof data.created_at === 'string' ? Date.parse(data.created_at) : Number.NaN
  const derived = deriveFeedRenderState(
    variantFacts,
    declaredSlideCount(data.carousel_structure),
    {
      inFlight: runStatus !== null && IN_FLIGHT_RUN_STATUSES.has(runStatus),
      rowAgeMs: Number.isNaN(createdAtMs) ? null : Date.now() - createdAtMs,
    },
    publishedImages.length,
  )
  const status = observableFromFeed(derived.state, variantFacts, runStatus)
  if (!status) {
    console.error('[api/v1] unmapped content render state', { state: derived.state })
    return { ok: false, reason: 'server_error' }
  }

  // POST regenerate-slide writes no job row. The newest variant is the attempt
  // a slide regen belongs to; with none yet, regen status is the piece status.
  const newest = newestVariant(variants)
  const slideRegenStatus = newest && isVariantStatus(newest.status)
    ? mapVariantStatus(newest.status, newest.imageUrls.length)
    : status
  const slideRegenVariantId = newest && isVariantStatus(newest.status) ? newest.id : null

  const parsed = contentRenderStatusSchema.safeParse({
    id: data.id,
    kind,
    spec_name: specName,
    status,
    rendered_slides: derived.renderedSlides,
    expected_slides: derived.expectedSlides,
    variants: mappedVariants,
    slide_regen: {
      status: slideRegenStatus,
      variant_id: slideRegenVariantId,
    },
  })
  if (!parsed.success) {
    console.error('[api/v1] content render failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}
