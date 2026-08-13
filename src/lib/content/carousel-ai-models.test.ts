import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiPerSlideBudgetMs,
} from '@/lib/content/carousel-ai-models'

describe('carousel AI model defaults', () => {
  it('uses Seedream 5.0 Pro for reference-guided carousel generation', () => {
    expect(DEFAULT_CAROUSEL_AI_IMAGE_MODEL).toBe('seedream-pro')
  })
})

describe('carousel AI per-slide budgets', () => {
  it('keeps automatic fallback on the bounded shared ladder budget', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'auto')).toBe(65_000)
    expect(carouselAiPerSlideBudgetMs(20, 'auto')).toBe(65_000)
  })

  it('gives selected GPT Image 2 more time for small carousels', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(5, 'gpt-image-2')).toBe(180_000)
  })

  it('divides the foreground provider window across five-slide waves', () => {
    expect(carouselAiPerSlideBudgetMs(6, 'gpt-image-2')).toBe(120_000)
    expect(carouselAiPerSlideBudgetMs(11, 'gpt-image-2')).toBe(80_000)
    expect(carouselAiPerSlideBudgetMs(20, 'gpt-image-2')).toBe(60_000)
  })

  it('uses provider-specific caps for explicit alternatives', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'nano-banana-pro')).toBe(90_000)
    expect(carouselAiPerSlideBudgetMs(1, 'seedream')).toBe(150_000)
    expect(carouselAiPerSlideBudgetMs(20, 'seedream')).toBe(60_000)
  })
})
