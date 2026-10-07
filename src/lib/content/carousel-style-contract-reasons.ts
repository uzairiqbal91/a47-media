/**
 * Closed list of carousel style-contract reason codes.
 *
 * Zero imports on purpose: `tool-output-contracts.ts` is compiled into the
 * Workflow bundle, so it must `z.enum` this list without pulling
 * `carousel-style-contract` → `format-intent` → `text-prompts`. Same split as
 * `SOURCE_DROP_REASONS`.
 */
export const CAROUSEL_STYLE_CONTRACT_REASONS = [
  'selected_style_slide_count_enforced',
  'selected_style_count_defaulted',
  'selected_style_count_matches',
  'selected_style_count_override_confirmed',
  'brand_adapted_acknowledgement_missing',
  'partial_style_reference_adapted',
  'single_image_seed_adapted',
  'requested_count_exceeded_supported_max',
  'no_selected_style_count',
  'selected_style_stretched_to_story',
] as const

export type CarouselStyleContractReason = (typeof CAROUSEL_STYLE_CONTRACT_REASONS)[number]

export function isCarouselStyleContractReason(
  value: unknown,
): value is CarouselStyleContractReason {
  return typeof value === 'string'
    && (CAROUSEL_STYLE_CONTRACT_REASONS as readonly string[]).includes(value)
}
