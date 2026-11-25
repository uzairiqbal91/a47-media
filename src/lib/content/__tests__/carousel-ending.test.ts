import { describe, expect, it } from 'vitest'
import { planProductDeck, productCloseCopy, readNamedEnding, resolveDeckEnding, statedSlideCount } from '@/lib/content/carousel-ending'
import { ownCopyEndsOnCard } from '@/lib/content/own-copy'
import { readCarouselCopyMeaning, serializeCarouselCopyMeaning } from '@/lib/content/carousel-copy-meaning'
import { compileCarouselGenerationCopyContracts } from '@/lib/content/carousel-copy-fit'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { buildRawCarouselReferenceManifests } from '@/lib/content/carousel-reference-manifest'
import { deckClosesOnCallToAction } from '@/lib/content/carousel-slide-change'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'

/** The automations' own words (production, 25 Nov). */
const KETTLE = 'Make one Instagram carousel of 5 slides, 3:4, for Kettle & Co.\nCaption: first line is the hook. Then "Save it or send it to someone."\nExactly 5 slides with one end card. No "Follow for more" slide.'
const EVERFLASK = 'Make one Instagram carousel of 5 slides.\nLook: trail-sign cover, one lid per slide, end card with the diamond. The bottle is the Forest Trail Bottle.\nExactly 5 slides with one end card. No "Follow for more" slide.'
const SLOW_GREEN = 'Make one Instagram carousel for Slow Green matcha. 3:4 slides. Oat cover, one slide per step (sift, pour, whisk), then an end slide with the box. Hands only. Write the Instagram caption and save it on the piece: the bowl, one sensory word. End with: Save it or send it to someone. No hashtags.'
const VALE = 'Make one Instagram carousel for Vale & Loom. One garment colour per slide. Close with the full wordmark Vale & Loom. No prices. Write the Instagram caption: the garment. End with: Save it or send it to someone.'
const STEM = 'Make one Instagram carousel for Stem & Sunday. Tag cover, one stem per slide on ivory, then the care card as the last slide. No faces.'
const SOLE = 'Make one Instagram carousel for Sole Press sneakers. One point per slide. Write the Instagram caption: one detail, then where it goes. End with: Save it or send it to someone. No hashtags.'

describe('ENG-2330 — what an instruction says about the last slide', () => {
  it.each<[string, string, ReturnType<typeof readNamedEnding>]>([
    ['one end card, no follow slide', KETTLE, { card: true, noFollow: true }],
    ['an end card with a mark on it names no ending', EVERFLASK, { card: true, noFollow: true }],
    ['an end slide with the box is the product', SLOW_GREEN, { kind: 'product', card: true }],
    ['a wordmark slide is theirs to describe', VALE, { kind: 'as_asked' }],
    ['a care card is theirs to describe', STEM, { kind: 'as_asked' }],
    ['what the CAPTION ends with is not the last slide', SOLE, {}],
    ['on the product', 'End the carousel on the product.', { kind: 'product' }],
    ['the last slide is the bottle', 'The last slide is the bottle and its name.', { kind: 'product' }],
    ['on the last point', 'Five tips. End on the last tip.', { kind: 'last_point' }],
    ['no end card', 'Five tips. No end card.', { kind: 'last_point' }],
    ['a follow card', 'Add a follow card at the end.', { kind: 'follow' }],
    ['follow us for more', 'Last slide: "Follow us for more".', { kind: 'follow' }],
    ['a follow line in the caption is no follow card', 'Caption: a hook, then "Follow us for more".', {}],
    ['a product fact is no order', 'The mug closes with a press-on lid. The coat is finished with a hand seam.', {}],
    ['the latest wins', 'End on the last tip.\nActually, end on the product.', { kind: 'product' }],
    ['nothing said', 'Make a carousel about linen.', {}],
  ])('%s', (_name, text, expected) => {
    expect(readNamedEnding(text)).toEqual(expected)
  })

  it('the count stated includes the last slide', () => {
    expect(statedSlideCount(KETTLE)).toBe(5)
    expect(statedSlideCount('5 slides plus an end card')).toBeNull()
    expect(statedSlideCount('5 slides, or maybe 7 slides')).toBeNull()
    expect(statedSlideCount('Slides 2-4: one stem per slide')).toBeNull()
    expect(statedSlideCount(SOLE)).toBeNull()
  })
})

describe('ENG-2330 — how a product brand\'s deck ends', () => {
  const ends = (setting: 'product' | 'last_point' | 'follow' | undefined, options: Partial<Parameters<typeof resolveDeckEnding>[0]> = {}) =>
    resolveDeckEnding({ setting: setting ? { ending: setting } : {}, intent: null, hasSavedPhoto: true, ...options })

  it('another brand is none of its business', () => {
    expect(ends(undefined, { intent: { endCard: true }, brief: KETTLE })).toBeNull()
  })
  it('the brand\'s choice, when the instruction names nothing', () => {
    expect(ends('product')).toEqual({ kind: 'product', from: 'brand' })
    expect(ends('last_point')).toEqual({ kind: 'last_point', from: 'brand' })
    expect(ends('follow')).toEqual({ kind: 'follow', from: 'brand' })
  })
  it('an instruction that names the ending wins', () => {
    expect(ends('product', { brief: 'End on the last tip.' })).toEqual({ kind: 'last_point', from: 'instruction' })
    expect(ends('last_point', { brief: 'Add a follow card.' })).toEqual({ kind: 'follow', from: 'instruction' })
    expect(ends('follow', { brief: 'End on the product.' })).toEqual({ kind: 'product', from: 'instruction' })
    expect(ends('product', { brief: STEM })).toEqual({ kind: 'as_asked', from: 'instruction' })
  })
  it('the chat agent\'s end_card flag alone is never a follow card (prod 36c56fd3, 24 Nov: "Follow us for more")', () => {
    expect(ends('product', { brief: KETTLE, intent: { endCard: true, description: 'ending with an end card' } })).toEqual({ kind: 'product', from: 'instruction' })
    expect(ends('product', { brief: KETTLE, intent: { endCard: true, description: 'Last slide: Follow for more' } })).toEqual({ kind: 'product', from: 'instruction' })
    expect(ends('last_point', { intent: { endCard: true } })).toEqual({ kind: 'product', from: 'instruction' })
  })
  it('a brand on the follow card keeps its card unless the run says never', () => {
    expect(ends('follow', { intent: { endCard: true } })?.kind).toBe('follow')
    expect(ends('follow', { brief: 'No follow slide.' })?.kind).toBe('last_point')
    expect(ends('follow', { brief: KETTLE })?.kind).toBe('product')
  })
  it('with no saved photo at all, a deck nobody asked to close on a card ends on its last point', () => {
    expect(ends('product', { hasSavedPhoto: false })?.kind).toBe('last_point')
    expect(ends('product', { hasSavedPhoto: false, brief: SLOW_GREEN })?.kind).toBe('product')
    expect(ends('product', { hasSavedPhoto: false, intent: { endCard: true } })?.kind).toBe('product')
  })
  it('a one-slide post stays one', () => {
    expect(ends('product', { oneStorySlide: true })?.kind).toBe('last_point')
  })
})

describe('ENG-2330 — a stated slide count includes the last slide', () => {
  const product = { kind: 'product', from: 'brand' } as const
  it('the agent\'s one more for the card is taken back (Everflask 0265594e: 6 slides on "Exactly 5")', () => {
    expect(planProductDeck({ ending: product, intent: { slides: 6, endCard: true }, brief: EVERFLASK, ownCopySlides: null })).toEqual({ ending: product, slides: 5 })
    expect(planProductDeck({ ending: product, intent: { slides: 6 }, brief: 'A 6-slide carousel', ownCopySlides: null })).toEqual({ ending: product })
  })
  it('own copy that already lays out that many slides gets none on top (Everflask 26bbc079)', () => {
    const copy = 'Slide 1 (Cover): PICK YOUR LID\n\nSlide 2: CHUG LID\nOne thumb opens it\n\nSlide 3: End card with ember diamond\nFollow for more trail gear'
    expect(ownCopyEndsOnCard(copy)).toBe(true)
    expect(planProductDeck({ ending: product, intent: { slides: 3, endCard: true }, operatorCopy: copy, ownCopySlides: 3 })).toEqual({ ending: product, ownCopySlides: 3 })
    const story = 'Slide 1: PICK YOUR LID\n\nSlide 2: CHUG LID\n\nSlide 3: STRAW LID'
    expect(planProductDeck({ ending: product, intent: { slides: 3, endCard: true }, operatorCopy: story, ownCopySlides: 3 })).toEqual({ ending: { kind: 'as_asked', from: 'instruction' }, ownCopySlides: 3 })
    expect(planProductDeck({ ending: product, intent: { slides: 4, endCard: true }, operatorCopy: story, ownCopySlides: 3 })).toEqual({ ending: product, ownCopySlides: 4 })
    // Nobody asked for a card: their laid-out slides are the deck.
    expect(planProductDeck({ ending: product, intent: null, operatorCopy: story, ownCopySlides: 3 })).toEqual({ ending: { kind: 'as_asked', from: 'instruction' }, ownCopySlides: 3 })
  })
  it('a deck of two is a cover and its story', () => {
    expect(planProductDeck({ ending: product, intent: { slides: 2 }, ownCopySlides: null }).ending.kind).toBe('last_point')
    expect(planProductDeck({ ending: product, intent: { slides: 2, endCard: true }, ownCopySlides: null }).ending.kind).toBe('product')
  })
})

describe('ENG-2330 — the closing product slide\'s words', () => {
  const options = { brandNames: ['Everflask (MCP)'], evidence: 'The bottle is the Forest Trail Bottle.' }
  it('the product\'s name and the brand\'s own line, nothing else', () => {
    expect(productCloseCopy({ headline: 'Forest Trail Bottle.' }, options)).toEqual({ headline: 'Forest Trail Bottle', highlight_phrase: '', body: '', secondary_body: '', eyebrow: '' })
    expect(productCloseCopy({ headline: 'Everflask Trail Bottle' }, { ...options, line: 'Keep the cap on' })).toMatchObject({ headline: 'Everflask Trail Bottle', body: 'Keep the cap on' })
  })
  it.each(['Follow Everflask for more', 'Shop the Trail Bottle', 'Moss Trail Bottle', 'The Trail Bottle: which lid?', 'The Trail Bottle is the bottle the Trail Bottle is the', ''])('"%s" is no name of theirs: the brand\'s name stands', (headline) => {
    expect(productCloseCopy({ headline }, options).headline).toBe('Everflask')
  })
})

describe('ENG-2330 — what the deck stores and every later reader reads', () => {
  const meaning = { totalSlides: 5, endCard: true, closesOnCallToAction: true, closing: 'product' as const }
  it('round-trips, and another brand\'s deck stores nothing of it', () => {
    expect(readCarouselCopyMeaning(serializeCarouselCopyMeaning(meaning), 5, 'close_cta')).toMatchObject({ endCard: true, closing: 'product' })
    const other = serializeCarouselCopyMeaning({ totalSlides: 5, endCard: true })
    expect(other).not.toHaveProperty('closing')
    expect(readCarouselCopyMeaning(other, 5, 'close_cta')).not.toHaveProperty('closing')
  })
  it('a deck that ends on its last point closes on no call to action, whatever layout its style ends with', () => {
    const story = { totalSlides: 5, endCard: false, closesOnCallToAction: false, closing: 'story' as const }
    expect(readCarouselCopyMeaning(serializeCarouselCopyMeaning(story), 5, 'close_cta')).toMatchObject({ closesOnCallToAction: false })
    const copy = { copy_meaning: serializeCarouselCopyMeaning(story), slides: [1, 2, 3].map((position) => ({ position, copy_policy: { archetype_role: position === 3 ? 'close_cta' : 'text_editorial' } })) }
    expect(deckClosesOnCallToAction(copy)).toBe(false)
  })
  it('the writer is told its job, and the slide before is told the product comes next', () => {
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 5, { endCard: true, meaning })
    expect(contracts[4].narrativeJob).toContain('The closing product slide.')
    expect(contracts[4].narrativeJob).not.toContain('Follow <')
    expect(contracts[3].narrativeJob).toContain('The next slide is the product with none of the story.')
    const follow = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 5, { endCard: true, meaning: { ...meaning, closing: 'follow' } })
    expect(follow[4].narrativeJob).toContain('The brand end card.')
    expect(follow[3].narrativeJob).toContain('The next slide is a call to action')
  })
  it('the painter: the product is a picture, the name alone has none, the follow card is as it was', () => {
    const route = (last: Record<string, unknown>) => buildRawCarouselReferenceManifests({
      input: { theme: {}, styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE, slides: [{ position: 1, kind: 'cover', asset: {} }, { position: 2, kind: 'close', asset: {}, endCard: true, ...last }] } as unknown as CarouselRenderInput,
      styleReferences: [],
    })[1].endCard
    expect(route({ productClose: true, asset: { brandProduct: { assetId: 'can' } } })).toBeUndefined()
    expect(route({ productClose: true })).toBe('cover')
    expect(route({})).toBe('set_ending')
  })
})
