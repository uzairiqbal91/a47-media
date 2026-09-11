export const CAROUSEL_AI_IMAGE_MODEL_OPTIONS = [
  {
    value: 'auto',
    label: 'Automatic fallback',
    description: 'GPT Image 2, then Nano Banana Pro, then Seedream 5.0.',
  },
  {
    value: 'gpt-image-2',
    label: 'GPT Image 2',
    description: 'Strong lettering and prompt following. No provider fallback.',
  },
  {
    value: 'gpt-image-2.5-flare',
    label: 'GPT Image 2.5 Flare',
    description: 'Fast GPT Image 2.5 generation through OpenRouter. No provider fallback.',
  },
  {
    value: 'gpt-image-2.5-sunburst',
    label: 'GPT Image 2.5 Sunburst',
    description: 'Higher-quality GPT Image 2.5 generation through OpenRouter. No provider fallback.',
  },
  {
    value: 'nano-banana-pro',
    label: 'Nano Banana Pro',
    description: 'Reference-guided Google Gemini generation, direct. No provider fallback.',
  },
  {
    value: 'seedream',
    label: 'Seedream 5.0',
    description: 'Direct BytePlus generation with reference URLs. No provider fallback.',
  },
  {
    value: 'seedream-pro',
    label: 'Seedream 5.0 Pro',
    description: 'Reference-faithful BytePlus generation with up to 10 references and targeted editing. No provider fallback.',
  },
] as const

export type CarouselAiImageModel = typeof CAROUSEL_AI_IMAGE_MODEL_OPTIONS[number]['value']
export type ExplicitCarouselAiImageModel = Exclude<CarouselAiImageModel, 'auto'>

/**
 * Reference-guided carousel generation defaults to the most reference-faithful provider.
 * Operators can still choose another explicit model or the shared automatic fallback ladder.
 */
export const DEFAULT_CAROUSEL_AI_IMAGE_MODEL: CarouselAiImageModel = 'seedream-pro'

/**
 * Raw whole-slide generation is intentionally carousel-scoped. Do not reuse the shared `auto`
 * ladder here: the comparison needs to prove GPT Image 2's behaviour and record any operator-
 * chosen retry explicitly instead of silently changing visual engines between slides.
 */
export const DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL: CarouselAiImageModel = 'gpt-image-2'

export const CAROUSEL_AI_REFERENCE_MODES = ['structured', 'raw'] as const
export type CarouselAiReferenceMode = typeof CAROUSEL_AI_REFERENCE_MODES[number]
export const DEFAULT_CAROUSEL_AI_REFERENCE_MODE: CarouselAiReferenceMode = 'raw'

export function isCarouselAiReferenceMode(value: unknown): value is CarouselAiReferenceMode {
  return CAROUSEL_AI_REFERENCE_MODES.includes(value as CarouselAiReferenceMode)
}

/**
 * The render route has a 300s ceiling. Keep the provider portion within 240s so reference loading,
 * storage uploads, variant selection, and the final response retain roughly one minute of headroom.
 * Five slides render concurrently, so larger carousels divide this window across processing waves.
 */
export const CAROUSEL_AI_MAX_CONCURRENCY = 5
const CAROUSEL_AI_PROVIDER_WINDOW_MS = 240_000
const AUTO_PER_SLIDE_BUDGET_MS = 65_000
const EXPLICIT_MODEL_BUDGET_CAP_MS: Record<ExplicitCarouselAiImageModel, number> = {
  'gpt-image-2': 180_000,
  'gpt-image-2.5-flare': 180_000,
  'gpt-image-2.5-sunburst': 180_000,
  // Matches MAX_SELECTED_NANO_RUNG_MS in generate-graphic-image.ts. These two move together: this
  // is the smaller of the pair for the carousel, so leaving it at 90s made the ladder's ceiling
  // unreachable and silently held direct Gemini to OpenRouter-era headroom.
  'nano-banana-pro': 180_000,
  seedream: 150_000,
  'seedream-pro': 210_000,
}

export function carouselAiPerSlideBudgetMs(
  slideCount: number,
  model: CarouselAiImageModel,
): number {
  if (model === 'auto') return AUTO_PER_SLIDE_BUDGET_MS

  const normalizedSlideCount = Math.max(1, Math.ceil(slideCount))
  const waves = Math.ceil(normalizedSlideCount / CAROUSEL_AI_MAX_CONCURRENCY)
  const waveBudget = Math.floor(CAROUSEL_AI_PROVIDER_WINDOW_MS / waves)
  return Math.min(EXPLICIT_MODEL_BUDGET_CAP_MS[model], waveBudget)
}

export function isCarouselAiImageModel(value: unknown): value is CarouselAiImageModel {
  return CAROUSEL_AI_IMAGE_MODEL_OPTIONS.some((option) => option.value === value)
}

export function carouselAiImageModelLabel(value: CarouselAiImageModel): string {
  return CAROUSEL_AI_IMAGE_MODEL_OPTIONS.find((option) => option.value === value)?.label ?? value
}
