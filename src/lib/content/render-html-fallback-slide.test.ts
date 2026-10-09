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

/**
 * ENG-1132 (8 Oct, berita ks, content_output d06dc6e9 slide 3) — a set with only a COVER reference:
 * a middle slide has no reference layout at all, so the page layout (which keyed on the reference
 * layout's picture area) never ran, and the slide's archetype drew its small text boxes under an
 * empty picture card: bare text at the foot of a black page.
 */
describe('composeHtmlFallbackSlide — a slide with no picture takes the page (ENG-1132)', () => {
  const archetype = (id: string, role: string, mediaMode: string, headlineY: number, bodyY: number) => ({
    id,
    role,
    mediaMode,
    slots: {
      headline: { box: { x: 0.07, y: headlineY, width: 0.86, height: 0.11 }, align: 'left', maxLines: 3, maxWords: 14, minLines: 1, minWords: 4, overflow: 'rewrite', presence: 'required', targetLines: 2, verticalAlign: 'top' },
      body: { box: { x: 0.07, y: bodyY, width: 0.86, height: 0.11 }, align: 'left', maxLines: 6, maxWords: 42, minLines: 0, minWords: 12, overflow: 'rewrite', presence: 'optional', targetLines: 4, verticalAlign: 'top' },
    },
    colors: { accent: '#d3222a', background: '#000000', foreground: '#ffffff' },
    textAlign: 'left', bodyWeight: 500, imageInsetPx: 56, headingFamily: 'body_sans', headingSizePx: 54, headingWeight: 700,
    imageRadiusPx: 22, contentTopGapPx: 52, gradientOpacity: 0.52, headingUppercase: false, headingLineHeight: 1.04,
    imageHeightPercent: mediaMode === 'none' ? 0 : 38, backgroundTreatment: 'soft_gradient',
    gradientRadiusPercent: 62, gradientAnchorXPercent: 58, gradientAnchorYPercent: 100,
  })
  /** The berita ks set, cut down: one cover reference (with its picture), no middle reference. */
  const coverOnlySet = {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceCount: 1,
    referenceSequence: [{
      position: 1,
      slideClass: 'cover',
      archetypeId: 'cover_news_headline',
      layout: {
        source: 'reconciled_component_analysis',
        confidence: 0.95,
        mediaBox: { x: 0, y: 0, width: 1, height: 0.74 },
        logoSlot: { box: { x: 0.81, y: 0.06, width: 0.12, height: 0.08 }, confidence: 0.95 },
        headlineSlot: { box: { x: 0.1, y: 0.79, width: 0.8, height: 0.17 }, align: 'center', maxLines: 4, maxWords: 14, minLines: 2, minWords: 4, overflow: 'fit', presence: 'required', targetLines: 3, verticalAlign: 'bottom' },
        bodySlot: { box: { x: 0, y: 0, width: 0.02, height: 0.02 }, align: 'center', maxLines: 0, maxWords: 0, minLines: 0, minWords: 0, overflow: 'hide_optional', presence: 'forbidden', targetLines: 0, verticalAlign: 'bottom' },
        warnings: [],
        overlayTreatments: [],
      },
    }],
    slideArchetypes: [
      archetype('photo-explainer', 'photo_explainer', 'inset_card', 0.72, 0.84),
      archetype('text-editorial', 'text_editorial', 'none', 0.08, 0.25),
    ],
  }
  const coverOnlyContext = () => {
    const base = context()
    return { input: { ...base.input, styleProfile: coverOnlySet } } as never
  }
  const middleSlide = (styleArchetypeId: string) => ({
    position: 3, kind: 'news', styleArchetypeId,
    headline: 'Belanjawan Sarawak 2027 dalam agenda sidang',
    body: 'Persidangan DUN pada Oktober dijadual merangkumi pembentangan Belanjawan Sarawak 2027.',
    asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' },
  }) as unknown as CarouselRenderSlide

  it('lays the words over the page when the slide\'s archetype keeps room for a picture and none is drawn', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: coverOnlyContext(), slide: middleSlide('photo-explainer') })
    const call = composeMock.mock.calls[0][0]
    // The page's boxes (`textOnlyPageSlots`), not the archetype's foot-of-the-page ones (0.72 / 0.84).
    expect(call.headlineSlot.box).toMatchObject({ x: 0.08, y: 0.16, width: 0.84 })
    expect(call.bodySlot.box).toMatchObject({ x: 0.08, y: 0.5 })
    expect(call.background).toBeUndefined()
    expect(call.slide.eyebrow).toBeUndefined()
  })

  it('keeps a text-only archetype\'s own layout: it was designed with no picture', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: coverOnlyContext(), slide: middleSlide('text-editorial') })
    expect(composeMock.mock.calls[0][0].headlineSlot.box).toMatchObject({ y: 0.08 })
  })

  it('keeps the archetype\'s layout when the slide has its picture', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({
      context: coverOnlyContext(),
      slide: { ...middleSlide('photo-explainer'), resolvedImageUrl: `data:image/png;base64,${Buffer.from('photo').toString('base64')}` } as CarouselRenderSlide,
    })
    const call = composeMock.mock.calls[0][0]
    expect(call.headlineSlot.box).toMatchObject({ y: 0.72 })
    expect(call.background).toBeDefined()
  })
})
