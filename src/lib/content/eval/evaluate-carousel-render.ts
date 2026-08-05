import type {
  CarouselRenderInput,
  RenderedCarouselSlide,
} from '@/lib/content/carousel-render-contract'

export type CarouselEvalStage =
  | 'style_contract'
  | 'archetype_routing'
  | 'image_assignment'
  | 'html_render'
  | 'copy_fit'

export type CarouselEvalReasonCode =
  | 'slide_count_mismatch'
  | 'missing_positional_mapping'
  | 'assigned_image_not_rendered'
  | 'render_not_ready'
  | 'render_dimension_mismatch'
  | 'copy_overflow'

export interface CarouselEvalFailure {
  stage: CarouselEvalStage
  reasonCode: CarouselEvalReasonCode
  position?: number
  expected?: unknown
  actual?: unknown
}

export interface CarouselRenderVerdict {
  passed: boolean
  expectedSlideCount: number
  actualSlideCount: number
  failures: CarouselEvalFailure[]
  slides: Array<{
    position: number
    fitScale: number
    archetypeId?: string
    archetypeRole?: string
    imageAssigned: boolean
    imageRendered: boolean
    contentOverflow: boolean
  }>
}

export function evaluateCarouselRender(params: {
  input: CarouselRenderInput
  rendered: RenderedCarouselSlide[]
  expectedSlideCount: number
  requirePositionalMapping?: boolean
}): CarouselRenderVerdict {
  const failures: CarouselEvalFailure[] = []
  const { input, rendered, expectedSlideCount } = params

  if (input.slides.length !== expectedSlideCount || rendered.length !== expectedSlideCount) {
    failures.push({
      stage: 'style_contract',
      reasonCode: 'slide_count_mismatch',
      expected: expectedSlideCount,
      actual: { input: input.slides.length, rendered: rendered.length },
    })
  }

  for (const result of rendered) {
    const slide = input.slides.find((candidate) => candidate.position === result.position)
    if (!result.renderReady) {
      failures.push({ stage: 'html_render', reasonCode: 'render_not_ready', position: result.position })
    }
    if (result.width !== input.width || result.height !== input.height) {
      failures.push({
        stage: 'html_render',
        reasonCode: 'render_dimension_mismatch',
        position: result.position,
        expected: { width: input.width, height: input.height },
        actual: { width: result.width, height: result.height },
      })
    }
    if (slide?.resolvedImageUrl && !result.imageRendered) {
      failures.push({
        stage: 'image_assignment',
        reasonCode: 'assigned_image_not_rendered',
        position: result.position,
      })
    }
    if (result.contentOverflow) {
      failures.push({
        stage: 'copy_fit',
        reasonCode: 'copy_overflow',
        position: result.position,
        actual: result.contentBottom,
      })
    }
    if (
      params.requirePositionalMapping &&
      slide?.styleArchetypeReason !== 'reference_position_match'
    ) {
      failures.push({
        stage: 'archetype_routing',
        reasonCode: 'missing_positional_mapping',
        position: result.position,
        expected: 'reference_position_match',
        actual: slide?.styleArchetypeReason,
      })
    }
  }

  return {
    passed: failures.length === 0,
    expectedSlideCount,
    actualSlideCount: rendered.length,
    failures,
    slides: rendered.map((result) => ({
      position: result.position,
      fitScale: result.fitScale,
      archetypeId: result.styleArchetypeId,
      archetypeRole: result.styleArchetypeRole,
      imageAssigned: Boolean(result.imageAssigned),
      imageRendered: Boolean(result.imageRendered),
      contentOverflow: Boolean(result.contentOverflow),
    })),
  }
}
