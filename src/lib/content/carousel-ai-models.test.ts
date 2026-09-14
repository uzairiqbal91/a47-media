import { describe, expect, it } from 'vitest'
import {
  CAROUSEL_AI_IMAGE_MODEL_OPTIONS,
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiPerSlideBudgetMs,
} from '@/lib/content/carousel-ai-models'

describe('carousel AI model defaults', () => {
  it('uses Seedream 5.0 Pro for reference-guided carousel generation', () => {
    expect(DEFAULT_CAROUSEL_AI_IMAGE_MODEL).toBe('seedream-pro')
  })

  it('keeps raw and automatic defaults unchanged while exposing both GPT Image 2.5 choices', () => {
    expect(DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL).toBe('gpt-image-2')
    expect(CAROUSEL_AI_IMAGE_MODEL_OPTIONS[0].value).toBe('auto')
    expect(CAROUSEL_AI_IMAGE_MODEL_OPTIONS.map(option => option.value)).toEqual(expect.arrayContaining([
      'gpt-image-2.5-flare',
      'gpt-image-2.5-sunburst',
    ]))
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

  it('gives both selected GPT Image 2.5 models the same bounded foreground window', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2.5-flare')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2.5-sunburst')).toBe(180_000)
  })

  it('divides the foreground provider window across five-slide waves', () => {
    expect(carouselAiPerSlideBudgetMs(6, 'gpt-image-2')).toBe(120_000)
    expect(carouselAiPerSlideBudgetMs(11, 'gpt-image-2')).toBe(80_000)
    expect(carouselAiPerSlideBudgetMs(20, 'gpt-image-2')).toBe(60_000)
  })

  it('uses provider-specific caps for explicit alternatives', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'nano-banana-pro')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(1, 'seedream')).toBe(150_000)
    expect(carouselAiPerSlideBudgetMs(20, 'seedream')).toBe(60_000)
  })

  // The two halves of a per-model window live in different files, and only the SMALLER one binds:
  // `rungBudget` in generate-graphic-image.ts takes min(its own ceiling, the caller's budget). When
  // Nano moved to a direct Google call its ladder ceiling was raised and this cap was not, so the
  // new ceiling was unreachable and direct Gemini stayed on OpenRouter-era headroom — a config
  // change that read as a behaviour change and was neither.
  it('does not let a per-model carousel cap sit below the ladder ceiling it feeds', async () => {
    const source = await import('node:fs').then(fs =>
      fs.readFileSync('src/lib/ai/generate-graphic-image.ts', 'utf8'))
    const ladderCeiling = Number(
      /const MAX_SELECTED_NANO_RUNG_MS = ([\d_]+)/.exec(source)?.[1].replace(/_/g, ''))

    expect(ladderCeiling).toBeGreaterThan(0)
    expect(carouselAiPerSlideBudgetMs(1, 'nano-banana-pro')).toBe(ladderCeiling)
  })
})
