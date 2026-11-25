import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'

const mocks = vi.hoisted(() => ({ call: vi.fn(), vision: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: (...args: unknown[]) => mocks.call(...args),
  callOpenRouterVisionWithFinishReason: (...args: unknown[]) => mocks.vision(...args),
}))

import { planCarouselPictures } from '@/lib/content/carousel-picture-plan'
import { findRepeatedCarouselPictures, settleDisputedPictureRepeats } from '@/lib/content/extract-carousel-media-layer'
import { fallbackProductView, PRODUCT_VIEW_PLAN_RULES, productViewClosingNote, shownParts } from '@/lib/content/brand-product-views'

// Staging deck A (variant 6c4593d8, 25 Nov): five slides about one shoe.
const slides = [
  { position: 1, headline: 'Tree Runner in Jet Black starts with eucalyptus', body: 'Its knit upper is made from eucalyptus tree fibre.' },
  { position: 2, headline: 'The upper is breathable' },
  { position: 3, headline: 'SweetFoam sits in the midsole' },
  { position: 4, headline: 'Laces made from recycled polyester' },
  { position: 5, headline: 'Tree Runner in Jet Black' },
]
const product = 'black knit runner with a white sole'
const parts = ['knit upper', 'laces', 'midsole', 'insole']
const products = [1, 2, 3, 4, 5].map((position) => ({ position, product, parts, ...(position === 5 ? { closing: true } : {}) }))
const row = (position: number, part: string, surface: string, more: Record<string, unknown> = {}) => ({ position, part, surface, behind: `${surface} wall`, light: 'soft light', beside: '', distance: 'medium', main: part || 'shoe', ...more })
const answer = (rows: unknown[]) => ({ finishReason: 'stop', content: JSON.stringify({ slides: rows }) })
const ask = (rows: unknown[], again?: unknown[], asked = products) => {
  mocks.call.mockResolvedValueOnce(answer(rows))
  if (again) mocks.call.mockResolvedValueOnce(answer(again))
  return planCarouselPictures({ articleTitle: 't', slides, plan: [1, 2, 3, 4, 5], shown: [], products: asked })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('OPENROUTER_API_KEY', 'test')
})

describe('ENG-2326 / ENG-2241 — views of one exact product, in the deck\'s picture plan', () => {
  const FIVE = [row(1, '', 'stone step'), row(2, 'knit upper', 'oak table'), row(3, 'midsole', 'slate top', { beside: 'cut sugarcane' }), row(4, 'laces', 'linen cloth'), row(5, '', 'dry sand')]

  it('keeps five views of one shoe, each put together from a listed part, its own setting, and the photo\'s own side', async () => {
    const result = await ask(FIVE)
    expect([...result.bySlide.keys()]).toEqual([1, 2, 3, 4, 5])
    expect(result.bySlide.get(1)).toBe('the whole product, all of it in the picture, from the same side as its photo, on stone step, stone step wall behind it, light: soft light')
    expect(result.bySlide.get(3)).toBe('a close-up of its midsole, as its photo shows it, from the same side as its photo, on slate top, slate top wall behind it, cut sugarcane beside it, light: soft light')
    expect(mocks.call).toHaveBeenCalledTimes(1)
    const [system, prompt] = mocks.call.mock.calls[0]
    expect(system).toContain(PRODUCT_VIEW_PLAN_RULES)
    expect(prompt).toContain(`PRODUCT SLIDES: ${JSON.stringify(products)}`)
  })

  it('review 1 — a part the photo does not show, or none can be known of, is the whole product; the cover and the closing slide always are', async () => {
    const result = await ask([row(1, 'laces', 'stone step'), row(2, 'insole', 'oak table'), row(3, 'tread pattern', 'slate top'), row(4, 'laces', 'linen cloth'), row(5, 'midsole', 'dry sand')])
    for (const position of [1, 2, 3, 5]) expect(result.bySlide.get(position)).toContain('the whole product')
    expect(result.bySlide.get(4)).toContain('a close-up of its laces')
    const unknown = await ask(FIVE, undefined, products.map((entry) => ({ ...entry, parts: [] })))
    expect([...unknown.bySlide.values()].every((view) => view.startsWith('the whole product'))).toBe(true)
  })

  it('review 1 — the reviewed views (an unscrewed cap\'s underside, a lining looking down, a side it lies on) never reach the painter', async () => {
    for (const setting of [{ surface: 'table beside its unscrewed cap' }, { behind: 'its copper interior' }, { light: 'light from overhead, looking down into it' }, { beside: 'the underside of the cap' }, { surface: 'grass, lying down' }, { behind: 'its reflection' }]) {
      mocks.call.mockReset()
      const bad = { ...row(2, '', 'oak table'), ...setting }
      const result = await ask([bad], [bad])
      expect(result.bySlide.size).toBe(0)
      // Asked once more, then left to a plain view.
      expect(mocks.call).toHaveBeenCalledTimes(2)
    }
    expect(shownParts(['Lid', 'lid', 'rubber seal', 'inner lining', 'bottom', 'front label', 'midsole'])).toEqual(['lid', 'front label', 'midsole'])
  })

  it('two views on one surface are planned again; one part is close up once', async () => {
    const result = await ask([FIVE[0], FIVE[1], row(3, 'midsole', 'worn stone step'), row(4, 'Knit Upper', 'linen cloth'), FIVE[4]], [FIVE[2]])
    expect(result).toMatchObject({ clashed: 1, replanned: 1 })
    expect(result.bySlide.get(3)).toContain('on slate top')
    expect(result.bySlide.get(4)).toContain('the whole product')
  })

  it('another slide never shows the product its slides do, and a photo of it elsewhere costs them nothing', async () => {
    mocks.call.mockResolvedValueOnce({ finishReason: 'stop', content: JSON.stringify({ shown: [{ position: 4, main: 'shoe' }], slides: [{ position: 2, subject: 'a pair of walking shoes by a door', main: 'shoe' }, FIVE[0], FIVE[4]] }) })
    mocks.call.mockResolvedValueOnce(answer([{ position: 2, subject: 'a eucalyptus branch', main: 'eucalyptus' }]))
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [1, 2, 5], shown: [{ position: 4, shows: 'the shoe' }], products: [products[0], products[4]] })
    expect([...result.bySlide.keys()]).toEqual([1, 2, 5])
    expect(result.bySlide.get(2)).toBe('a eucalyptus branch')
  })

  it('a deck with no product slides is asked exactly as before', async () => {
    mocks.call.mockResolvedValue(answer([]))
    await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [] })
    await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [], products: [] })
    const [first, second] = mocks.call.mock.calls
    for (const [system, prompt] of [first, second]) {
      expect(system).not.toContain('PRODUCT SLIDES')
      expect(prompt).not.toContain('PRODUCT SLIDES')
    }
    expect(second.slice(0, 2)).toEqual(first.slice(0, 2))
  })
})

describe('ENG-2326 / ENG-2241 — the repeat check on slides that show one product on purpose', () => {
  const deck = async () => Promise.all([1, 2, 3].map(async (position) => ({ position, png: await sharp({ create: { width: 60, height: 75, channels: 3, background: '#333' } }).png().toBuffer() })))

  it('judges the view between them, and is asked as before when there are none', async () => {
    mocks.vision.mockResolvedValue({ finishReason: 'stop', content: '{"repeats":[],"pairs":[]}' })
    await findRepeatedCarouselPictures(await deck(), { sameProduct: [1, 3] })
    await findRepeatedCarouselPictures(await deck())
    await findRepeatedCarouselPictures(await deck(), { sameProduct: [] })
    await settleDisputedPictureRepeats(await deck(), [[1, 3]], { sameProduct: [1, 3] })
    await settleDisputedPictureRepeats(await deck(), [[1, 3]])
    const asked = mocks.vision.mock.calls.map((call) => String(call[0]))
    expect(asked[0]).toContain('Slides 1, 3 show ONE PRODUCT ON PURPOSE')
    expect(asked[0]).toContain('also when one is a tighter or wider crop of the other')
    expect(asked[1]).not.toContain('ON PURPOSE (the brand')
    expect(asked[2]).toBe(asked[1])
    expect(asked[0].replace(/\nSlides 1, 3 show ONE PRODUCT[\s\S]*?picture always fits its words\./, '')).toBe(asked[1])
    expect(asked[3]).toContain('a tighter or wider crop of one picture is the same')
    expect(asked[4]).not.toContain('a tighter or wider crop')
  })
})

describe('ENG-2326 / ENG-2241 — the painter\'s last word on a product slide', () => {
  it('says its view, the others\' settings, and that only what CONTENT shows of the product may be seen', () => {
    const other = fallbackProductView(0)
    const note = productViewClosingNote('a close-up of its laces.', [other, other], ['shoe on stone'])
    expect(note).toContain('THIS SLIDE\'S OWN VIEW OF THE PRODUCT: a close-up of its laces.')
    expect(note).toContain('The other slides show: on a pale stone slab, a plain light wall behind it, light: soft daylight. This picture has none of those settings.')
    expect(note).toContain('Never again, or close to it: shoe on stone.')
    expect(note).toContain('never turn it, tip it, open it or look at it from above, below or behind')
    expect(note).toContain('A close-up is CONTENT cropped to that part')
    expect(note).toContain('Nobody in it')
    expect(productViewClosingNote('x', [])).not.toContain('The other slides show')
  })

  it('review 5 — the views used without a plan: the whole product from its own side, all different on ten slides, and after each redraw', () => {
    const first = Array.from({ length: 10 }, (_, place) => fallbackProductView(place))
    const second = first.map((view, place) => fallbackProductView(place, [view]))
    const third = first.map((view, place) => fallbackProductView(place, [view, second[place]]))
    expect(new Set([...first, ...second]).size).toBe(20)
    expect(third.every((view, place) => view !== first[place] && view !== second[place])).toBe(true)
    for (const view of [...first, ...second, ...third]) expect(view).toMatch(/^the whole product.*from the same side as its photo/)
  })
})
