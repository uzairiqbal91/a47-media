export const CAROUSEL_TYPOGRAPHY_MODES = [
  'adapt_brand_to_reference',
  'force_brand',
  'match_reference',
] as const

export type CarouselTypographyMode = typeof CAROUSEL_TYPOGRAPHY_MODES[number]
export const DEFAULT_CAROUSEL_TYPOGRAPHY_MODE: CarouselTypographyMode = 'adapt_brand_to_reference'

export function isCarouselTypographyMode(value: unknown): value is CarouselTypographyMode {
  return typeof value === 'string' && CAROUSEL_TYPOGRAPHY_MODES.includes(value as CarouselTypographyMode)
}

export function carouselTypographyModeLabel(mode: CarouselTypographyMode): string {
  if (mode === 'force_brand') return 'Use brand fonts'
  if (mode === 'match_reference') return 'Match reference typography'
  return 'Adapt brand fonts to reference'
}
