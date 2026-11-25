import { describe, expect, it, vi } from 'vitest'
import { closingLineAllowed, closingProductName, quotedFrom, readEndingRequest, statedTotal, wantedEnding, type EndingRequest } from '@/lib/content/carousel-ending'
import { readCarouselCopyMeaning, serializeCarouselCopyMeaning, type CarouselCopyMeaningPolicy } from '@/lib/content/carousel-copy-meaning'
import { carouselStorySlideWordsRule, compileCarouselGenerationCopyContracts, evaluateCarouselCopyContract } from '@/lib/content/carousel-copy-fit'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { AURUM_PROFILE } from '@/lib/content/__tests__/fixtures/eng890-style-profiles'
import { buildRawCarouselReferenceManifests } from '@/lib/content/carousel-reference-manifest'
import { deckClosesOnCallToAction } from '@/lib/content/carousel-slide-change'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

/** The automations' own words (production, 25 Nov). */
const KETTLE = 'Make one Instagram carousel of 5 slides, 3:4, for Kettle & Co specialty cold brew.\nExactly 5 slides with one end card. No "Follow for more" slide.'
const SOLE = 'Make one Instagram carousel for Sole Press sneakers. 3:4 slides. One point per slide.'

interface Reply { ending?: Record<string, unknown>; no_follow?: Record<string, unknown>; no_product?: Record<string, unknown>; slides?: Record<string, unknown>; product?: string | null }
const read = async (request: string, reply: Reply | string, finishReason = 'stop') => readEndingRequest({
  request,
  call: (async () => ({ content: typeof reply === 'string' ? reply : JSON.stringify({ ending: { is: 'none', quote: null, sure: true }, ...reply }), finishReason })) as never,
})

describe('ENG-2330 — the request is read by one call, and believed only where it is quoted', () => {
  it('an ending, a count and a product, each in the request\'s own words', async () => {
    expect(await read(KETTLE, {
      ending: { is: 'card', quote: 'with one end card', marker: 'end card', sure: true },
      no_follow: { quote: 'No "Follow for more" slide' },
      slides: { total: 5, quote: 'Exactly 5 slides with one end card', sure: true },
      product: 'kettle & co specialty cold brew',
    })).toEqual({ ending: 'card', noFollow: true, slides: 5, product: 'Kettle & Co specialty cold brew' })
  })

  it.each<[string, Reply]>([
    ['a quote that is not there', { ending: { is: 'follow', quote: 'end on a follow card', marker: 'end', sure: true } }],
    ['no words for the end of the carousel', { ending: { is: 'last_point', quote: 'One point per slide', marker: 'last slide', sure: true } }],
    ['a reading it is not sure of', { ending: { is: 'as_written', quote: 'One point per slide', marker: 'slide', sure: false } }],
    ['a product that is not there', { product: 'Hydro Flask' }],
    ['a rule against the product that is not there', { no_product: { quote: 'do not end on the product' } }],
    // Production: "3:4 slides" was read as four slides (8 of 42 requests).
    ['a shape read as a count', { slides: { total: 4, quote: '4 slides', sure: true } }],
    ['a shape quoted whole', { slides: { total: 4, quote: '3:4 slides', sure: true } }],
    ['a count worked out, not written', { slides: { total: 4, quote: 'One point per slide', sure: true } }],
  ])('%s is nothing said', async (_name, reply) => {
    expect(await read(SOLE, reply)).toEqual({ ending: 'none' })
  })

  it('an unreadable, unfinished or failed answer is nothing said, and no request makes no call', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await read(KETTLE, 'not json')).toEqual({ ending: 'none' })
    expect(await read(KETTLE, { slides: { total: 5, quote: 'of 5 slides', sure: true } }, 'length')).toEqual({ ending: 'none' })
    expect(await readEndingRequest({ request: KETTLE, call: (async () => { throw new Error('down') }) as never })).toEqual({ ending: 'none' })
    const call = vi.fn()
    expect(await readEndingRequest({ request: '  ', call })).toEqual({ ending: 'none' })
    expect(call).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a rule against ending on the product', async () => {
    expect(await read('Six slides. Do not end on the product.', { no_product: { quote: 'Do not end on the product' } })).toEqual({ ending: 'none', noProduct: true })
  })

  it('any language', async () => {
    expect(await read('做一个五页的轮播。最后一页放产品盒子。', { ending: { is: 'product', quote: '最后一页放产品盒子', marker: '最后一页', sure: true }, slides: { total: 5, quote: '五页', sure: true } })).toEqual({ ending: 'product', slides: 5 })
    expect(await read('اصنع منشورًا من ٥ شرائح.', { slides: { total: 5, quote: '٥ شرائح', sure: true } })).toEqual({ ending: 'none', slides: 5 })
  })

  it('a quote stands unbroken, on whole words', () => {
    expect(quotedFrom('End on the  “Trail Bottle”.', 'trail bottle')).toBe('Trail Bottle')
    expect(quotedFrom('Forest Trail Bottles', 'Trail Bottle')).toBeNull()
    expect(quotedFrom('Rose Soap and Oat Candle', 'Rose Candle')).toBeNull()
    expect(quotedFrom('anything', '')).toBeNull()
  })

  it.each([['5 to 7 slides', 5], ['5 or 6 slides', 5], ['25 slides', 25], ['five slides', 4]])('"%s" does not state %i', (quote, total) => {
    expect(statedTotal(total, quote)).toBeUndefined()
  })
  it.each([['Five slides', 5], ['lima halaman', 5], ['a 7-slide deck', 7]])('"%s" states %i', (quote, total) => {
    expect(statedTotal(total, quote)).toBe(total)
  })
})

describe('ENG-2330 — how a product brand\'s deck is to end', () => {
  it.each<['product' | 'last_point' | 'follow', EndingRequest, ReturnType<typeof wantedEnding>]>([
    ['product', { ending: 'none' }, 'product'],
    ['last_point', { ending: 'none' }, 'last_point'],
    ['follow', { ending: 'none' }, 'follow'],
    ['follow', { ending: 'none', noFollow: true }, 'last_point'],
    ['product', { ending: 'follow' }, 'follow'],
    ['product', { ending: 'follow', noFollow: true }, 'last_point'],
    ['follow', { ending: 'product' }, 'product'],
    ['follow', { ending: 'last_point' }, 'last_point'],
    ['product', { ending: 'card' }, 'product'],
    ['last_point', { ending: 'card' }, 'product'],
    ['follow', { ending: 'card' }, 'follow'],
    ['follow', { ending: 'card', noFollow: true }, 'product'],
    ['follow', { ending: 'as_written', asWritten: 'care card as the last slide' }, 'as_written'],
    ['follow', { ending: 'as_written' }, 'last_point'],
    ['product', { ending: 'none', noProduct: true }, 'last_point'],
    ['product', { ending: 'card', noProduct: true }, 'last_point'],
    ['follow', { ending: 'none', noProduct: true }, 'follow'],
  ])('%s + %o → %s', (setting, request, expected) => {
    expect(wantedEnding(setting, request)).toBe(expected)
  })

  it.each([['Forest Trail Bottle', 'Forest Trail Bottle'], ['Country Sourdough.', 'Country Sourdough'], ['Cures anxiety', null], ['Cold For 24 Hours', null], ['XT-6', 'XT-6'], ['Last Light', 'Last Light'], ['Trail Bottle 750ml', 'Trail Bottle 750ml'], ['Pain Relief Balm', null], ['best cold brew', null], ['better than Hydro Flask', null], ['a product name that is really a whole sentence of words', null], ['', null], [undefined, null]])('"%s" is the closing slide\'s name: %s', (product, name) => {
    expect(closingProductName(product)).toBe(name)
  })

  it.each(['Baked fresh every morning', 'From the trail, for the trail', 'Made in small batches'])('the short line "%s" may stand', (line) => {
    expect(closingLineAllowed(line)).toBe(true)
  })
  it.each(['Cures acne', 'Kills germs', 'Safe for babies', 'Pain relief', 'The softest loaf', 'Keeps cold 24 hours', 'Better than Costa', 'Roti segar setiap pagi', '每天早上新鲜烘焙', 'Sugar-free', 'Our best yet', 'Made to last', 'Clears breakouts', 'Whitens skin'])('the short line "%s" may not', (line) => {
    expect(closingLineAllowed(line)).toBe(false)
  })
})

describe('ENG-2330 — what the deck stores and every later reader reads', () => {
  const stored = (meaning: CarouselCopyMeaningPolicy, role = 'close_cta') => readCarouselCopyMeaning(serializeCarouselCopyMeaning(meaning), meaning.totalSlides, role)
  const photo = { assetId: 'can', product: 'orange can', why: 'names it', labelWords: ['COLD BREW'] }

  it('round-trips, and another brand\'s deck stores nothing of it', () => {
    expect(stored({ totalSlides: 5, endCard: true, closing: 'product', closingProduct: photo })).toMatchObject({ endCard: true, closing: 'product', closingProduct: photo })
    expect(stored({ totalSlides: 5, closing: 'as_written', closingText: 'care card' })).toMatchObject({ closing: 'as_written', closingText: 'care card', closesOnCallToAction: false })
    const other = serializeCarouselCopyMeaning({ totalSlides: 5, endCard: true })
    expect(JSON.stringify(other)).not.toContain('closing"')
    expect(readCarouselCopyMeaning({ ...other, closing: 'product', closingProduct: 'x' }, 5, 'close_cta')).not.toHaveProperty('closingProduct')
  })

  it('a deck that ends on its last point closes on no call to action, whatever layout its style ends with', () => {
    expect(stored({ totalSlides: 5, endCard: false, closing: 'story' })).toMatchObject({ closesOnCallToAction: false })
    const copy = { copy_meaning: { closing: 'story' }, slides: [1, 2, 3].map((position) => ({ position, copy_policy: { archetype_role: position === 3 ? 'close_cta' : 'text_editorial' } })) }
    expect(deckClosesOnCallToAction(copy)).toBe(false)
  })

  it('the writer is told the closing slide\'s own job', () => {
    const contracts = (meaning: Partial<CarouselCopyMeaningPolicy>, endCard = true) => compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 5, { endCard, meaning: { totalSlides: 5, endCard, closesOnCallToAction: endCard, ...meaning } })
    const product = contracts({ closing: 'product' })
    expect(product[4].narrativeJob).toContain('The closing product slide.')
    expect(product[3].narrativeJob).toContain('The next slide is the product with none of the story.')
    const follow = contracts({ closing: 'follow' })
    expect(follow[4].narrativeJob).toContain('The brand end card.')
    expect(follow[3].narrativeJob).toContain('The next slide is a call to action')
    expect(follow).toEqual(contracts({}))
  })

  it('a last slide the request describes has its few words, and no story contract', () => {
    const meaning: CarouselCopyMeaningPolicy = { totalSlides: 4, endCard: false, closesOnCallToAction: false, painted: true, closing: 'as_written', closingText: 'Close with the full wordmark Vale & Loom' }
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 4, { meaning, beats: ['a', 'b', 'c', 'd'] })
    expect(contracts[3].narrativeJob).toBe('The last slide, as the request describes it: "Close with the full wordmark Vale & Loom". Write only what that describes, in as few words as it needs: no story fact, takeaway or minimum length. No follow line or call to action unless those words ask for one.')
    expect(contracts[3].body.presence).not.toBe('required')
    expect(carouselStorySlideWordsRule(contracts, meaning)).not.toMatch(/\b4\b/)
    const slide = { position: 4, kind: 'decode', headline: 'Vale & Loom', body: '' } as CarouselRenderSlide
    expect(evaluateCarouselCopyContract(slide, DEFAULT_CAROUSEL_STYLE_PROFILE, [], meaning)).toEqual({ status: 'pass', reasons: [] })
    // The story ends on the slide before, which is told to conclude it.
    expect(contracts[2].narrativeJob).toContain('This is the LAST story slide')
    expect(contracts[2].narrativeJob).toContain('The next slide is the closing one, with none of the story.')
    // The same words on a story slide are asked for again.
    expect(evaluateCarouselCopyContract(slide, DEFAULT_CAROUSEL_STYLE_PROFILE, [], { ...meaning, closing: 'story' }).status).toBe('rewrite')
  })

  it.each(['story', 'as_written'] as const)('a set with a closing layout gives a %s last slide a story slide\'s layout, never the closer\'s', (closing) => {
    const meaning: CarouselCopyMeaningPolicy = { totalSlides: 5, endCard: false, closesOnCallToAction: false, painted: true, closing, ...(closing === 'as_written' ? { closingText: 'care card' } : {}) }
    const contracts = compileCarouselGenerationCopyContracts(AURUM_PROFILE, 5, { meaning })
    const before = compileCarouselGenerationCopyContracts(AURUM_PROFILE, 5, { meaning: { totalSlides: 5, endCard: false, painted: true } })
    expect(before[4].archetypeRole).toBe('close_cta')
    expect(contracts[4]).toMatchObject({ kind: 'news' })
    expect(contracts[4].archetypeRole).not.toBe('close_cta')
    expect(contracts[4].body.textMode).not.toBe('cta')
  })

  it('the painter: the product is a picture, a photo gone has none, the follow card is as it was', () => {
    const route = (last: Record<string, unknown>) => buildRawCarouselReferenceManifests({
      input: { theme: {}, styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE, slides: [{ position: 1, kind: 'cover', asset: {} }, { position: 2, kind: 'close', asset: {}, endCard: true, ...last }] } as unknown as CarouselRenderInput,
      styleReferences: [],
    })[1].endCard
    expect(route({ productClose: true, asset: { brandProduct: { assetId: 'can' } } })).toBeUndefined()
    expect(route({ productClose: true })).toBe('cover')
    expect(route({})).toBe('set_ending')
  })
})
