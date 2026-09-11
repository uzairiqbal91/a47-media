import { describe, expect, it, vi } from 'vitest'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

// Keep every real helper except the satori compose itself, which needs fonts and is exercised
// elsewhere — this test is about the fallback's ASSEMBLY, not the pixels.
const composeMock = vi.fn()
vi.mock('@/lib/content/carousel-satori-compositor', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/content/carousel-satori-compositor')>()
  return { ...actual, composeSatoriCarouselSlide: (...args: unknown[]) => composeMock(...args) }
})

import { composeHtmlFallbackSlide } from '@/lib/content/render-html-carousel'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

function context(): { input: CarouselRenderInput } {
  return {
    input: {
      runId: 'run-fallback',
      contentOutputId: 'output-fallback',
      width: 1080,
      height: 1350,
      theme: {
        background: '#000', surface: '#111', foreground: '#fff', muted: '#888',
        accent: '#0a8', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides: [],
    } as unknown as CarouselRenderInput,
  } as { input: CarouselRenderInput }
}

const png = Buffer.from('composite')
const bg = Buffer.from('background')

describe('composeHtmlFallbackSlide (ENG-615)', () => {
  it('composes the slide at the render dimensions and returns composite + clean background', async () => {
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const slide: CarouselRenderSlide = {
      position: 2, kind: 'body', headline: 'A court ruling', body: 'The appeal was dismissed.',
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as unknown as CarouselRenderSlide

    const result = await composeHtmlFallbackSlide({ context: context() as never, slide })

    expect(result.composite).toBe(png)
    expect(result.background).toBe(bg)
    expect(composeMock).toHaveBeenCalledTimes(1)
    expect(composeMock.mock.calls[0][0]).toMatchObject({ width: 1080, height: 1350 })
  })

  it('does NOT mutate the caller’s slide — five workers share one slides array', async () => {
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    // Frozen: if the fallback normalized copy onto THIS object instead of a clone, the mutation
    // would throw. It must work on a copy.
    const slide = Object.freeze({
      position: 1, kind: 'cover', headline: 'Headline', body: 'Body.',
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    }) as unknown as CarouselRenderSlide

    await expect(composeHtmlFallbackSlide({ context: context() as never, slide })).resolves.toBeDefined()
    expect(slide.headline).toBe('Headline')
  })
})
