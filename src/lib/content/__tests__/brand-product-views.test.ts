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
import { fallbackProductView, PRODUCT_VIEW_PLAN_RULES, productViewClosingNote } from '@/lib/content/brand-product-views'

// Staging deck A (variant 6c4593d8, 25 Nov): five slides about one shoe.
const slides = [
  { position: 1, headline: 'Tree Runner in Jet Black starts with eucalyptus', body: 'Its knit upper is made from eucalyptus tree fibre.' },
  { position: 2, headline: 'The upper is breathable' },
  { position: 3, headline: 'SweetFoam sits in the midsole' },
  { position: 4, headline: 'Laces made from recycled polyester' },
  { position: 5, headline: 'Tree Runner in Jet Black' },
]
const product = 'black knit runner with a white sole'
const products = [1, 2, 3, 4, 5].map((position) => ({ position, product, ...(position === 5 ? { closing: true } : {}) }))
const row = (position: number, subject: string, main: string, whole: boolean, setting = '') => ({ position, subject, main, whole, setting })
const answer = (rows: unknown[]) => ({ finishReason: 'stop', content: JSON.stringify({ slides: rows }) })
const ask = (rows: unknown[], again?: unknown[], shown: Array<{ position: number; shows: string }> = []) => {
  mocks.call.mockResolvedValueOnce(answer(rows))
  if (again) mocks.call.mockResolvedValueOnce(answer(again))
  return planCarouselPictures({ articleTitle: 't', slides, plan: [1, 2, 3, 4, 5], shown, products })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('OPENROUTER_API_KEY', 'test')
})

describe('ENG-2326 / ENG-2241 — views of one exact product, in the deck\'s picture plan', () => {
  const FIVE = [
    row(1, 'the whole black knit runner at a three-quarter angle on a stone step', 'shoe', true, 'stone step'),
    row(2, 'a close-up of the knit upper filling the picture', 'upper', false),
    row(3, 'the white midsole seen close from the side beside cut sugarcane', 'midsole', false, 'sugarcane'),
    row(4, 'a close-up of the laces from above', 'laces', false),
    row(5, 'the whole black knit runner straight on against a pale wall', 'shoe', true, 'pale wall'),
  ]

  it('keeps five views of one shoe, whole on the cover and the closing slide', async () => {
    const result = await ask(FIVE)
    expect([...result.bySlide.keys()]).toEqual([1, 2, 3, 4, 5])
    expect(mocks.call).toHaveBeenCalledTimes(1)
    const [system, prompt] = mocks.call.mock.calls[0]
    expect(system).toContain(PRODUCT_VIEW_PLAN_RULES)
    expect(prompt).toContain(`PRODUCT SLIDES: ${JSON.stringify(products)}`)
  })

  it('two views in one setting, or of one part close up, are the same picture: planned again', async () => {
    const result = await ask(
      [FIVE[0], FIVE[1], row(3, 'the upper again, from the toe', 'knit upper', false), FIVE[3], row(5, 'the whole shoe from the front on the stone step', 'shoe', true, 'stone step')],
      [FIVE[2], FIVE[4]],
    )
    expect(result).toMatchObject({ clashed: 2, replanned: 2 })
    expect(result.bySlide.get(5)).toBe(FIVE[4].subject)
  })

  it('the cover and the closing slide show all of it, and nobody is in any of them', async () => {
    const result = await ask(
      [row(1, 'a close-up of the heel tab', 'heel tab', false), FIVE[1], FIVE[2], row(4, 'the laces tied by two hands', 'laces', false), row(5, 'a close-up of the toe', 'toe', false)],
      [FIVE[0], FIVE[4]],
    )
    expect([...result.bySlide.keys()]).toEqual([1, 2, 3, 5])
  })

  it('another slide never shows the product its slides do, and a photo of it elsewhere costs them nothing', async () => {
    mocks.call.mockResolvedValueOnce({ finishReason: 'stop', content: JSON.stringify({ shown: [{ position: 4, main: 'shoe' }], slides: [{ position: 2, subject: 'a pair of walking shoes by a door', main: 'shoe' }, FIVE[0], FIVE[4]] }) })
    mocks.call.mockResolvedValueOnce(answer([{ position: 2, subject: 'a eucalyptus branch', main: 'eucalyptus' }]))
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [1, 2, 5], shown: [{ position: 4, shows: 'the shoe' }], products: [products[0], products[4]] })
    expect([...result.bySlide]).toEqual([[1, FIVE[0].subject], [2, 'a eucalyptus branch'], [5, FIVE[4].subject]])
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
    expect(asked[0]).toContain('another VIEW of that same product')
    expect(asked[1]).not.toContain('ON PURPOSE (the brand')
    expect(asked[2]).toBe(asked[1])
    expect(asked[0].replace(/\nSlides 1, 3 show ONE PRODUCT[\s\S]*?fits its words\./, '')).toBe(asked[1])
    expect(asked[3]).toContain('only when the VIEW is: ')
    expect(asked[4]).not.toContain('only when the VIEW is: ')
  })
})

describe('ENG-2326 / ENG-2241 — the painter\'s last word on a product slide', () => {
  it('says its view, the others\', and that only the product comes from CONTENT', () => {
    const note = productViewClosingNote('a close-up of the laces.', ['the whole shoe on a step', 'the whole shoe on a step'], ['shoe on stone'])
    expect(note).toContain('THIS SLIDE\'S OWN VIEW OF THE PRODUCT: a close-up of the laces.')
    expect(note).toContain('The other slides show: the whole shoe on a step. This picture is none of those.')
    expect(note).toContain('The slides now show: shoe on stone.')
    expect(note).toContain('CONTENT says only what the product IS')
    expect(note).toContain('Nobody in it')
    expect(productViewClosingNote('x', [])).not.toContain('The other slides show')
  })

  it('the views used without a plan differ by place and by redraw; the cover and the closing slide show all of it', () => {
    const views = [0, 1, 2, 3, 4].map((place) => fallbackProductView(place, place === 4 ? { closing: true } : {}))
    expect(new Set(views).size).toBe(5)
    expect(views[0]).toContain('the whole product')
    expect(views[4]).toContain('the whole product')
    expect(fallbackProductView(2, { attempt: 1 })).not.toBe(views[2])
  })
})
