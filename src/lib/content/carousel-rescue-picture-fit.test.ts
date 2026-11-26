import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/content/render-html-carousel', () => ({ resolveAiAsset: vi.fn() }))
vi.mock('@/lib/content/pexels-photos', () => ({ searchPexelsPhotos: vi.fn() }))
vi.mock('@/lib/content/source-photo-validation', () => ({ fetchSourcePhotoDetailed: vi.fn() }))

import { searchPexelsPhotos } from '@/lib/content/pexels-photos'
import { fetchSourcePhotoDetailed } from '@/lib/content/source-photo-validation'
import { RESCUE_STOCK_UNFIT_CODE, rescueSlidePicture, type RescueStockFit } from './carousel-rescue-picture'
import type { CarouselRenderSlide } from './carousel-render-contract'

/**
 * ENG-2433 (production berita ks `5cead40d`, 27 Nov) — the rescue placed a Pexels photo of a Ghanaian chief on a
 * Malaysian school-aid story: the first photo that downloaded won, and nothing checked it fitted. Andre: a stock photo
 * must fit the story's country or setting; if none does, the slide gets drawn artwork.
 */
const slide = {
  position: 2,
  kind: 'body',
  headline: 'Pupils get new uniforms and books',
  body: 'The fund covers 300 pupils this term.',
  asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image', reasonCodes: [], subjectKind: 'generic' },
} as unknown as CarouselRenderSlide

const PHOTOS = [
  { imageUrl: 'https://images.pexels.com/chief.jpg', sourceUrl: 'https://pexels.com/photo/chief', outlet: 'Pexels' },
  { imageUrl: 'https://images.pexels.com/classroom.jpg', sourceUrl: 'https://pexels.com/photo/classroom', outlet: 'Pexels' },
]

const fitWith = (placed: string | null, status: 'matched' | 'vision_unavailable' = 'matched') => {
  const match = vi.fn(async (_slides: unknown, candidates: Array<{ id: string; sourceUrl: string }>) => ({
    model: 'm', status, analyses: [], scores: [], gateResults: [],
    assignments: placed ? candidates.filter((candidate) => candidate.sourceUrl === placed).map((candidate) => ({ slidePosition: 2, candidate })) : [],
  }))
  const fit: RescueStockFit = { story: 'Sabah school-aid fund reaches 300 pupils in Kota Kinabalu', requirements: [], match: match as never }
  return Object.assign(fit, { calls: match })
}

const drawn = vi.fn(async () => ({ resolvedImageUrl: 'data:image/png;base64,BB', asset: { assetType: 'ai_fallback' as const, reasonCode: 'no_eligible_real_image' as const, imageRegister: 'illustration' as const } }))

describe('a rescue stock photo must fit where the story is set (ENG-2433)', () => {
  beforeEach(() => {
    vi.mocked(searchPexelsPhotos).mockResolvedValue({ status: 'ok', queries: [], photos: PHOTOS } as never)
    vi.mocked(fetchSourcePhotoDetailed).mockImplementation(async (url: string) => ({ bytes: Buffer.from(url) }) as never)
    drawn.mockClear()
  })

  it('places the photo the matcher fits to the slide, read beside the story, not the first one that downloaded', async () => {
    const fit = fitWith('https://pexels.com/photo/classroom')
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, stockFit: fit, deps: { ai: drawn as never } })
    expect(result?.kind).toBe('stock')
    expect(result?.asset.sourceUrl).toBe('https://pexels.com/photo/classroom')
    const [slides] = fit.calls.mock.calls[0] as unknown as [Array<{ body: string }>]
    expect(slides[0].body).toContain('Kota Kinabalu')
    expect(drawn).not.toHaveBeenCalled()
  })

  it.each([
    ['none fits', fitWith(null)],
    ['the check could not run', fitWith('https://pexels.com/photo/classroom', 'vision_unavailable')],
  ])('%s: no stock photo, the slide is drawn as artwork, and says why', async (_why, fit) => {
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, stockFit: fit, deps: { ai: drawn as never } })
    expect(result?.kind).toBe('ai')
    expect(drawn).toHaveBeenCalledWith(expect.objectContaining({ pictureRegister: 'illustration' }))
    expect(result?.asset.reasonCodes).toContain(RESCUE_STOCK_UNFIT_CODE)
  })

  it('without a fit check the first usable photo is placed, as before', async () => {
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, deps: { ai: drawn as never } })
    expect(result?.asset.sourceUrl).toBe('https://pexels.com/photo/chief')
  })
})
