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

const CHIEF = 'https://pexels.com/photo/chief'
const CLASSROOM = 'https://pexels.com/photo/classroom'

/** The matcher's reading of each photo: who is in it, and whether it shows another place. */
const fitWith = (read: Record<string, { people?: boolean; elsewhere?: boolean; relevance?: number }>, status: 'matched' | 'vision_unavailable' = 'matched') => {
  const match = vi.fn(async (_slides: unknown, candidates: Array<{ id: string; sourceUrl: string }>) => ({
    model: 'm', status, gateResults: [], assignments: [],
    analyses: candidates.map((candidate) => ({ candidateId: candidate.id, depictsIdentifiablePeople: read[candidate.sourceUrl]?.people ?? false })),
    scores: candidates.map((candidate) => ({
      candidateId: candidate.id, slidePosition: 2, semanticRelevance: read[candidate.sourceUrl]?.relevance ?? 0.7,
      ...(read[candidate.sourceUrl]?.elsewhere ? { placeMismatch: true } : {}),
    })),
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

  it('places the first photo that fits the slide where the story is set: never a stranger standing in for its people', async () => {
    const fit = fitWith({ [CHIEF]: { people: true } })
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, stockFit: fit, deps: { ai: drawn as never } })
    expect(result?.kind).toBe('stock')
    expect(result?.asset.sourceUrl).toBe(CLASSROOM)
    expect(result?.asset.reasonCodes).toContain('rescue_stock_checked')
    const [slides] = fit.calls.mock.calls[0] as unknown as [Array<{ body: string }>]
    expect(slides[0].body).toContain('Kota Kinabalu')
    expect(drawn).not.toHaveBeenCalled()
  })

  it.each([
    ['every photo shows another place or a person', fitWith({ [CHIEF]: { people: true }, [CLASSROOM]: { elsewhere: true } })],
    ['no photo is about the slide', fitWith({ [CHIEF]: { relevance: 0.1 }, [CLASSROOM]: { relevance: 0.2 } })],
    ['the check could not run', fitWith({}, 'vision_unavailable')],
  ])('%s: no stock photo, the slide is drawn as artwork, and says why', async (_why, fit) => {
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, stockFit: fit, deps: { ai: drawn as never } })
    expect(result?.kind).toBe('ai')
    expect(drawn).toHaveBeenCalledWith(expect.objectContaining({ pictureRegister: 'illustration' }))
    expect(result?.asset.reasonCodes).toContain(RESCUE_STOCK_UNFIT_CODE)
  })

  it('without a fit check the first usable photo is placed, as before', async () => {
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, deps: { ai: drawn as never } })
    expect(result?.asset.sourceUrl).toBe(CHIEF)
    expect(result?.asset.reasonCodes).not.toContain('rescue_stock_checked')
  })

  it('review — photos held while they are read: a slide rescued beside this one never takes the same one', async () => {
    const avoid = new Set<string>()
    const fit = fitWith({ [CHIEF]: { people: true } })
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, stockFit: fit, avoidStock: avoid, deps: { ai: drawn as never } })
    expect(result?.asset.sourceUrl).toBe(CLASSROOM)
    // The placed one stays taken; the refused one is let go.
    expect([...avoid]).toEqual([CLASSROOM])
  })
})

describe('ENG-2433 review 2', () => {
  beforeEach(() => {
    vi.mocked(searchPexelsPhotos).mockResolvedValue({ status: 'ok', queries: [], photos: PHOTOS } as never)
    vi.mocked(fetchSourcePhotoDetailed).mockImplementation(async (url: string) => ({ bytes: Buffer.from(url) }) as never)
  })

  it('a photo another slide is reading is never read for this one', async () => {
    const avoid = new Set<string>()
    const fit = fitWith({})
    // The other slide took the classroom photo while this one was downloading.
    vi.mocked(fetchSourcePhotoDetailed).mockImplementation(async (url: string) => {
      avoid.add(CLASSROOM)
      return { bytes: Buffer.from(url) } as never
    })
    const result = await rescueSlidePicture({ slide, total: 6, articleTitle: 't', deadlineAt: Date.now() + 120_000, stockFit: fit, avoidStock: avoid, deps: { ai: drawn as never } })
    expect(result?.asset.sourceUrl).toBe(CHIEF)
    const [, read] = fit.calls.mock.calls[0] as unknown as [unknown, Array<{ sourceUrl: string }>]
    expect(read.map((candidate) => candidate.sourceUrl)).toEqual([CHIEF])
  })
})
