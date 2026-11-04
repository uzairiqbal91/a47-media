/**
 * ENG-1877 (prod, 4 Nov, piece b03121a3: a Fix-slides repaint of slide 2 under a kept cover with no body
 * text set its body in the cover's condensed all-caps headline face) — the repaint is handed a kept slide
 * that shows a body, as its BODY TYPE reference.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/content/eval/carousel-ocr-worker', () => ({ createLazyCarouselOcrSession: vi.fn() }))

import { keptBodyTypeSlide } from '@/lib/content/render-ai-reference-carousel'

const urls = [1, 2, 3, 4, 5].map((n) => `https://store.example/v-old/slide-${n}.png`)

describe('the kept slide a repaint copies its body face from', () => {
  it('prod shape: a cover with no body, slides 2–3 repainted, 4–5 kept with body text → slide 4', () => {
    const slides = [{ body: '' }, { body: 'Researchers, lawyers…' }, { body: 'Risk factors…' }, { body: 'Dennis Tan\'s rule…' }, { body: 'Ask what is happening now…' }]
    expect(keptBodyTypeSlide({ keptFrom: [1, null, null, 4, 5], imageUrls: urls, slides: [] }, slides)).toEqual({ url: urls[3], position: 4 })
  })

  it('a cover with a body is the anchor for the body too: none is added', () => {
    const slides = [{ body: 'A cover body.' }, { body: 'x' }, { body: 'y' }]
    expect(keptBodyTypeSlide({ keptFrom: [1, null, 3], imageUrls: urls, slides: [] }, slides)).toBeUndefined()
  })

  it('a kept slide with no body, or a slide painted now, is never the reference', () => {
    const slides = [{ body: null }, { body: 'x' }, { body: '' }, { body: 'kept body' }]
    // Slide 2 is painted now (null), slide 3 is kept but has no body: slide 4, kept from the source's slide 4.
    expect(keptBodyTypeSlide({ keptFrom: [1, null, 3, 4], imageUrls: urls, slides: [] }, slides)).toEqual({ url: urls[3], position: 4 })
    expect(keptBodyTypeSlide({ keptFrom: [1, null, 3], imageUrls: urls, slides: [] }, slides.slice(0, 3))).toBeUndefined()
  })

  it('a deck with slides added keeps a slide from its place in the source render', () => {
    // The new deck's slide 3 is the source's slide 2.
    const slides = [{ body: '' }, { body: 'new' }, { body: 'kept body' }]
    expect(keptBodyTypeSlide({ keptFrom: [1, null, 2], imageUrls: urls, slides: [] }, slides)).toEqual({ url: urls[1], position: 3 })
  })

  it('review of #2276 — a kept slide carrying a real photo is skipped (its photo would reach the painter sharp)', () => {
    const slides = [{ body: '' }, { body: 'x' }, { body: 'photo slide body' }, { body: 'plain slide body' }]
    const source = { keptFrom: [1, null, 3, 4], imageUrls: urls }
    // Source slide 3 had a desk-placed photo; source slide 4 a photo placed off the desk.
    expect(keptBodyTypeSlide({ ...source, slides: [{ position: 3, photo_desk: { outcome: 'placed', image_url: 'https://news.example/p.jpg' } }] }, slides)).toEqual({ url: urls[3], position: 4 })
    expect(keptBodyTypeSlide({ ...source, slides: [{ position: 3, photo_desk: { outcome: 'placed', image_url: 'https://news.example/p.jpg' } }], photoUrls: [{ position: 4, imageUrl: 'https://news.example/q.jpg' }] }, slides)).toBeUndefined()
  })
})
