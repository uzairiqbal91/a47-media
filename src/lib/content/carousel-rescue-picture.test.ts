import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/content/render-html-carousel', () => ({ resolveAiAsset: vi.fn() }))

import { rescueQueriesFor, rescueSlidePicture, searchPhraseFrom } from './carousel-rescue-picture'
import type { CarouselRenderSlide } from './carousel-render-contract'

const slide = {
  position: 2,
  kind: 'body',
  headline: "Who's behind the island project?",
  body: 'Maserati unveiled the project with Samana Collecta.',
  asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image', reasonCodes: ['photo_desk_no_photo_artwork'], figureBan: 'slide' },
} as unknown as CarouselRenderSlide

describe('ENG-2038 — a picture for a slide the template would draw with none', () => {
  it('search words from the slide, the reviewer\'s note first', () => {
    expect(searchPhraseFrom("Who's behind the island project?")).toBe('behind island project')
    expect(rescueQueriesFor(slide, ['aerial island resort'])).toEqual(['aerial island resort', 'behind island project', 'Maserati unveiled project Samana Collecta'])
  })

  const placeSlide = { ...slide, asset: { ...slide.asset, figureBan: undefined, subjectKind: 'named_organization_or_place' } } as unknown as CarouselRenderSlide

  it('a Pexels photo first: no AI picture is made', async () => {
    const ai = vi.fn()
    const stock = vi.fn(async () => ({ kind: 'stock' as const, resolvedImageUrl: 'data:image/jpeg;base64,AA', asset: { ...slide.asset, assetType: 'real_photo' as const } }))
    const result = await rescueSlidePicture({ slide: placeSlide, total: 8, articleTitle: 't', deps: { stock, ai: ai as never } })
    expect(result?.kind).toBe('stock')
    expect(ai).not.toHaveBeenCalled()
  })

  it('a slide that names a person never gets a stock photo (nothing checked it is them), nor with no time left', async () => {
    const stock = vi.fn(async () => null)
    const ai = vi.fn(async () => null)
    await rescueSlidePicture({ slide, total: 8, articleTitle: 't', deadlineAt: Date.now() + 120_000, deps: { stock, ai: ai as never } })
    expect(stock).not.toHaveBeenCalled()
    await rescueSlidePicture({ slide: placeSlide, total: 8, articleTitle: 't', deadlineAt: Date.now() + 5_000, deps: { stock, ai: ai as never } })
    expect(stock).not.toHaveBeenCalled()
  })

  it('no Pexels photo: a photo-style AI picture under the slide\'s figure ban', async () => {
    const ai = vi.fn(async () => ({ resolvedImageUrl: 'data:image/png;base64,BB', asset: { assetType: 'ai_fallback' as const, reasonCode: 'no_eligible_real_image' as const, imageRegister: 'photographic' as const } }))
    const result = await rescueSlidePicture({ slide, total: 8, articleTitle: 't', deadlineAt: Date.now() + 120_000, deps: { stock: async () => null, ai: ai as never } })
    expect(result?.kind).toBe('ai')
    expect(result?.asset.reasonCodes).toContain('rescue_ai_picture')
    expect(ai).toHaveBeenCalledWith(expect.objectContaining({ pictureRegister: 'photographic', personConfirmed: true, deckNamesPeople: true }))
  })

  it('no Pexels photo and no time left: nothing (the slide is drawn as before)', async () => {
    const ai = vi.fn()
    const result = await rescueSlidePicture({ slide, total: 8, articleTitle: 't', deadlineAt: Date.now() + 10_000, deps: { stock: async () => null, ai: ai as never } })
    expect(result).toBeNull()
    expect(ai).not.toHaveBeenCalled()
  })
})
