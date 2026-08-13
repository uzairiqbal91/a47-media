import type { CarouselRenderInput, CarouselRenderSlide } from './carousel-render-contract'
import { resolveCarouselSlideTextSlots } from './carousel-style-profile'
import {
  DEFAULT_CAROUSEL_TYPOGRAPHY_MODE,
  type CarouselTypographyMode,
} from './carousel-typography-mode'
export type { CarouselTypographyMode } from './carousel-typography-mode'

export interface CarouselTypographyResolution {
  mode: CarouselTypographyMode
  role: 'heading'
  detected: {
    familyCategory: 'sans' | 'condensed_sans' | 'serif' | 'monospace'
    sizePx: number
    weight: number
    style: 'normal' | 'italic'
    lineHeight: number
    letterSpacingEm: number
  }
  selected: {
    family: string
    source: 'workspace_upload' | 'system_catalog' | 'bundled' | 'theme'
    weight: number
    style: 'normal' | 'italic'
  }
  compatibility: 'exact' | 'close' | 'poor' | 'forced'
  score: number
  fallbackReason?: string
  enforcement: 'hard' | 'strong'
}

function primaryFamily(value: string | undefined): string {
  return (value ?? '').split(',')[0]?.replace(/["']/g, '').trim() || 'Arial'
}

function traits(family: string): { category: CarouselTypographyResolution['detected']['familyCategory']; decorative: boolean; condensed: boolean } {
  const name = family.toLocaleLowerCase()
  const decorative = /cursive|script|hand|brush|calligraphy|bitcount/.test(name)
  const condensed = /condensed|narrow|bebas|oswald|anton/.test(name)
  const category = /serif/.test(name) && !/sans/.test(name)
    ? 'serif'
    : /mono/.test(name)
      ? 'monospace'
      : condensed
        ? 'condensed_sans'
        : 'sans'
  return { category, decorative, condensed }
}

export function scoreCarouselFontCompatibility(params: {
  detectedCategory: CarouselTypographyResolution['detected']['familyCategory']
  detectedStyle: 'normal' | 'italic'
  candidateFamily: string
  candidateStyle?: string
}): number {
  const candidate = traits(params.candidateFamily)
  if (candidate.decorative && params.detectedCategory !== 'serif') return 35
  let score = 45
  if (candidate.category === params.detectedCategory) score += 25
  else if (params.detectedCategory === 'condensed_sans' && candidate.category === 'sans') score += 12
  if ((params.candidateStyle ?? 'normal').toLocaleLowerCase().includes('italic') === (params.detectedStyle === 'italic')) score += 15
  if (params.detectedCategory !== 'condensed_sans' || candidate.condensed) score += 15
  return Math.min(100, score)
}

function referenceFallback(input: CarouselRenderInput, category: CarouselTypographyResolution['detected']['familyCategory']): {
  family: string
  source: CarouselTypographyResolution['selected']['source']
} {
  if (category === 'condensed_sans') {
    const accent = input.theme.fontProvenance?.accent
    if (accent && scoreCarouselFontCompatibility({ detectedCategory: category, detectedStyle: 'normal', candidateFamily: accent.family, candidateStyle: accent.style }) >= 60) {
      return { family: accent.family, source: accent.source }
    }
    return { family: 'Saira SemiCondensed', source: 'system_catalog' }
  }
  if (category === 'serif') return { family: 'Newsreader', source: 'system_catalog' }
  if (category === 'monospace') return { family: 'Roboto Mono', source: 'system_catalog' }
  return { family: input.theme.fontProvenance?.body?.family ?? primaryFamily(input.theme.bodyFont), source: input.theme.fontProvenance?.body?.source ?? 'theme' }
}

export function resolveCarouselHeadingTypography(params: {
  input: CarouselRenderInput
  slide: CarouselRenderSlide
  mode?: CarouselTypographyMode
}): CarouselTypographyResolution {
  const mode = params.mode ?? DEFAULT_CAROUSEL_TYPOGRAPHY_MODE
  const slot = resolveCarouselSlideTextSlots(params.input.styleProfile, params.slide).headline
  const detected = {
    familyCategory: slot.typography?.family ?? params.input.theme.headingFontCategory ?? 'sans',
    sizePx: slot.typography?.sizePx ?? 64,
    weight: slot.typography?.weight ?? 700,
    style: 'normal' as const,
    lineHeight: slot.typography?.lineHeight ?? 1.05,
    letterSpacingEm: slot.typography?.letterSpacingEm ?? 0,
  }
  const brand = params.input.theme.fontProvenance?.heading
  const brandFamily = brand?.family ?? params.input.theme.headingFontResolvedName ?? primaryFamily(params.input.theme.headingFont)
  const brandScore = scoreCarouselFontCompatibility({
    detectedCategory: detected.familyCategory,
    detectedStyle: detected.style,
    candidateFamily: brandFamily,
    candidateStyle: brand?.style,
  })

  if (mode === 'force_brand') {
    return {
      mode, role: 'heading', detected,
      selected: { family: brandFamily, source: brand?.source ?? 'theme', weight: brand?.weight ?? params.input.theme.headingFontWeight ?? detected.weight, style: brand?.style?.toLocaleLowerCase().includes('italic') ? 'italic' : 'normal' },
      compatibility: brandScore >= 80 ? 'exact' : 'forced', score: brandScore,
      ...(brandScore < 60 ? { fallbackReason: 'brand_font_forced_despite_reference_mismatch' } : {}),
      enforcement: 'hard',
    }
  }

  if (mode === 'adapt_brand_to_reference' && brandScore >= 60) {
    return {
      mode, role: 'heading', detected,
      selected: { family: brandFamily, source: brand?.source ?? 'theme', weight: detected.weight, style: detected.style },
      compatibility: brandScore >= 80 ? 'exact' : 'close', score: brandScore,
      enforcement: 'strong',
    }
  }

  const fallback = referenceFallback(params.input, detected.familyCategory)
  const fallbackScore = scoreCarouselFontCompatibility({ detectedCategory: detected.familyCategory, detectedStyle: detected.style, candidateFamily: fallback.family })
  return {
    mode, role: 'heading', detected,
    selected: { family: fallback.family, source: fallback.source, weight: detected.weight, style: detected.style },
    compatibility: fallbackScore >= 80 ? 'exact' : fallbackScore >= 60 ? 'close' : 'poor',
    score: fallbackScore,
    fallbackReason: mode === 'match_reference' ? 'reference_category_match' : 'brand_font_incompatible_fallback_used',
    enforcement: 'strong',
  }
}
