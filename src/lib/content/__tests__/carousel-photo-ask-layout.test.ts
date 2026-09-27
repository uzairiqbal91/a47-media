/**
 * ENG-846 — "use real photos" in a workspace whose chosen style is a reference SET with no picture
 * anywhere (Torchlight 10's Rest of World deck: a magenta cover, black text cards). On staging
 * (`c9e89ff3`, `0e2b418f`) every slide recorded `layout_has_no_picture` and the cover was withheld
 * (`body_required`). The fixture below carries that profile's measured boxes.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  RECOVERED_COVER_HEADLINE_WARNING,
  carouselStyleProfileSchema,
  referenceBodyIsMisreadHeadline,
  referenceSlideHasPictureBox,
  resolveCarouselSlideTextSlots,
  type CarouselReferenceLayout,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'
import { photoAskPictureBox, withPhotoAskPictureBoxes, PHOTO_ASK_MIN_BOX_HEIGHT } from '@/lib/content/carousel-photo-ask-layout'
import { carouselCopyBlockingReasons, evaluateCarouselCopyContract } from '@/lib/content/carousel-copy-fit'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

type Box = { x: number; y: number; width: number; height: number }

const slot = (box: Box, presence: 'required' | 'optional' | 'forbidden', range: { min: number; max: number; lines: number }) => ({
  box,
  presence,
  align: 'left' as const,
  verticalAlign: 'top' as const,
  minWords: range.min,
  maxWords: range.max,
  minLines: 0,
  targetLines: presence === 'forbidden' ? 0 : Math.min(1, range.lines),
  maxLines: range.lines,
  overflow: 'fit' as const,
})
const FORBIDDEN = slot({ x: 0, y: 0, width: 0.02, height: 0.02 }, 'forbidden', { min: 0, max: 0, lines: 0 })

const layout = (fields: Partial<CarouselReferenceLayout>): CarouselReferenceLayout => ({
  source: 'reconciled_component_analysis',
  confidence: 0.95,
  warnings: [],
  overlayTreatments: [],
  ...fields,
})

// Torchlight 10 (staging brand kit 551c8c27), `referenceSequence[*].layout`, boxes as stored.
const coverLayout = layout({
  headlineSlot: slot({ x: 0.1, y: 0.08, width: 0.8, height: 0.25 }, 'required', { min: 6, max: 15, lines: 4 }),
  // The headline TEXT, read as body: inside the headline box, with a 0–0 word range.
  bodySlot: slot({ x: 0.10166, y: 0.09466, width: 0.71833, height: 0.16666 }, 'required', { min: 0, max: 0, lines: 0 }),
  secondaryBodySlot: slot({ x: 0.1125, y: 0.44733, width: 0.4325, height: 0.02933 }, 'optional', { min: 0, max: 0, lines: 1 }),
  warnings: ['invalid_components_dropped:2', RECOVERED_COVER_HEADLINE_WARNING],
})
const textCard = (body: Box, secondary: Box) => layout({
  headlineSlot: FORBIDDEN,
  bodySlot: slot(body, 'required', { min: 25, max: 80, lines: 12 }),
  secondaryBodySlot: slot(secondary, 'optional', { min: 25, max: 80, lines: 6 }),
  logoSlot: { box: { x: 0.755, y: 0.941, width: 0.208, height: 0.03 }, confidence: 0.95 },
})
const quoteCard = layout({
  headlineSlot: slot({ x: 0.102, y: 0.178, width: 0.796, height: 0.261 }, 'required', { min: 10, max: 35, lines: 7 }),
  bodySlot: slot({ x: 0.102, y: 0.851, width: 0.742, height: 0.067 }, 'required', { min: 5, max: 20, lines: 3 }),
  logoSlot: { box: { x: 0.762, y: 0.946, width: 0.201, height: 0.026 }, confidence: 0.97 },
})
const closingLayout = layout({
  headlineSlot: FORBIDDEN,
  bodySlot: slot({ x: 0.2866, y: 0.5193, width: 0.4283, height: 0.066 }, 'required', { min: 5, max: 18, lines: 3 }),
})

function restOfWorldSet(overrides: Partial<CarouselStyleProfile> = {}): CarouselStyleProfile {
  return carouselStyleProfileSchema.parse({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'reference_set',
    referenceCount: 5,
    referenceSequence: [
      { position: 1, archetypeId: 'cover', slideClass: 'cover', layout: coverLayout },
      { position: 2, archetypeId: 'text-editorial', slideClass: 'content', layout: textCard(
        { x: 0.10166, y: 0.324, width: 0.72, height: 0.13266 },
        { x: 0.10166, y: 0.50933, width: 0.765, height: 0.17466 },
      ) },
      { position: 3, archetypeId: 'text-editorial', slideClass: 'content', layout: textCard(
        { x: 0.10083, y: 0.324, width: 0.75416, height: 0.20666 },
        { x: 0.10166, y: 0.58333, width: 0.73, height: 0.10066 },
      ) },
      { position: 4, archetypeId: 'text-editorial', slideClass: 'content', layout: quoteCard },
      { position: 5, archetypeId: 'close-cta', slideClass: 'closing', layout: closingLayout },
    ],
    ...overrides,
  })
}

const deck = [
  { position: 1, kind: 'cover' },
  { position: 2, kind: 'news' },
  { position: 3, kind: 'news' },
  { position: 4, kind: 'news' },
]

function intersects(left: Box, right: Box): boolean {
  return left.x < right.x + right.width && right.x < left.x + left.width
    && left.y < right.y + right.height && right.y < left.y + left.height
}

describe('ENG-846 — a real-photos ask on a set with no picture box', () => {
  it('reproduces the bug: as saved, no slide of the deck has anywhere to put a photo', () => {
    const profile = restOfWorldSet()
    expect(deck.map((slide) => referenceSlideHasPictureBox(profile, slide))).toEqual([false, false, false, false])
  })

  it('under the ask, every cover and content slide gets a picture box clear of its text and logo', () => {
    const profile = withPhotoAskPictureBoxes(restOfWorldSet())
    expect(deck.map((slide) => referenceSlideHasPictureBox(profile, slide))).toEqual([true, true, true, true])
    for (const entry of profile.referenceSequence.filter((candidate) => candidate.slideClass !== 'closing')) {
      const media = entry.layout!.mediaBox!
      expect(entry.layout!.mediaBoxOrigin).toBe('photo_ask')
      expect(media.height).toBeGreaterThanOrEqual(PHOTO_ASK_MIN_BOX_HEIGHT)
      expect(media.x + media.width).toBeLessThanOrEqual(1)
      expect(media.y + media.height).toBeLessThanOrEqual(1)
      const occupied = [
        entry.layout!.headlineSlot,
        entry.layout!.bodySlot,
        entry.layout!.secondaryBodySlot,
      ].filter((text) => text && text.presence !== 'forbidden').map((text) => text!.box)
      if (entry.layout!.logoSlot) occupied.push(entry.layout!.logoSlot.box)
      for (const box of occupied) expect(intersects(media, box)).toBe(false)
    }
    // The cover's picture sits under its title line, where the reference has its illustrated card.
    expect(profile.referenceSequence[0].layout!.mediaBox!.y).toBeGreaterThan(0.47)
  })

  it('leaves the text contract, the closing slide and the saved profile untouched', () => {
    const saved = restOfWorldSet()
    const profile = withPhotoAskPictureBoxes(saved)
    for (const slide of deck) {
      const before = resolveCarouselSlideTextSlots(saved, slide)
      const after = resolveCarouselSlideTextSlots(profile, slide)
      expect(after.headline).toEqual(before.headline)
      expect(after.body).toEqual(before.body)
    }
    expect(profile.referenceSequence[4]).toEqual(saved.referenceSequence[4])
    expect(saved.referenceSequence.every((entry) => !entry.layout?.mediaBox)).toBe(true)
    // The render-local profile still satisfies the schema (a re-parse does not strip the box).
    expect(carouselStyleProfileSchema.parse(profile).referenceSequence[1].layout?.mediaBoxOrigin).toBe('photo_ask')
  })

  it('a set that already places a picture somewhere is returned as saved (ENG-762: the text card stays plain)', () => {
    const saved = restOfWorldSet()
    const withOnePicture = {
      ...saved,
      referenceSequence: saved.referenceSequence.map((entry) => entry.position === 2
        ? { ...entry, layout: { ...entry.layout!, mediaBox: { x: 0, y: 0, width: 1, height: 0.3 } } }
        : entry),
    }
    expect(withPhotoAskPictureBoxes(withOnePicture)).toBe(withOnePicture)
    expect(referenceSlideHasPictureBox(withOnePicture, { position: 3, kind: 'news' })).toBe(false)
  })

  it('a complete-carousel style and the house default are never touched', () => {
    const complete = restOfWorldSet({ referenceKind: 'complete_carousel' })
    expect(withPhotoAskPictureBoxes(complete)).toBe(complete)
    expect(withPhotoAskPictureBoxes(DEFAULT_CAROUSEL_STYLE_PROFILE)).toBe(DEFAULT_CAROUSEL_STYLE_PROFILE)
  })

  it('a layout with no free band tall enough keeps no picture', () => {
    const crowded = layout({
      headlineSlot: slot({ x: 0.1, y: 0.05, width: 0.8, height: 0.4 }, 'required', { min: 6, max: 15, lines: 4 }),
      bodySlot: slot({ x: 0.1, y: 0.5, width: 0.8, height: 0.35 }, 'required', { min: 20, max: 60, lines: 8 }),
      logoSlot: { box: { x: 0.8, y: 0.9, width: 0.15, height: 0.05 }, confidence: 0.9 },
    })
    expect(photoAskPictureBox(crowded)).toBeUndefined()
  })
})

describe('ENG-846 — the cover whose headline was read twice', () => {
  const cover = { position: 1, kind: 'cover' }
  const coverSlide = (headline: string, body = '') =>
    ({ ...cover, headline, body } as unknown as CarouselRenderSlide)

  it('the misread body is no body: the cover asks for its headline only, and its copy passes', () => {
    const profile = restOfWorldSet()
    expect(referenceBodyIsMisreadHeadline(coverLayout)).toBe(true)
    const slots = resolveCarouselSlideTextSlots(profile, cover)
    expect(slots.headline.presence).toBe('required')
    expect(slots.body.presence).toBe('forbidden')
    // The staging cover's own copy: withheld as `body_required` before this change.
    const verdict = evaluateCarouselCopyContract(coverSlide('What Digital Transformation Champion Actually Means'), profile)
    expect(verdict.reasons).not.toContain('body_required')
  })

  it('a recovered headline with a real body elsewhere (a byline under the picture) keeps that body', () => {
    const byline = layout({
      ...coverLayout,
      bodySlot: slot({ x: 0.06, y: 0.82, width: 0.88, height: 0.06 }, 'required', { min: 3, max: 12, lines: 1 }),
    })
    expect(referenceBodyIsMisreadHeadline(byline)).toBe(false)
  })

  it('an overlap the compiler did not flag as a recovered headline is left alone', () => {
    const unflagged = layout({ ...coverLayout, warnings: [] })
    expect(referenceBodyIsMisreadHeadline(unflagged)).toBe(false)
    // …and keeps its body required. (ENG-847: a body given room — a 0–0 required slot with
    // nothing measured is now optional on read, so the fixture's body is widened here to test
    // only the ENG-846 scoping.)
    const withRoom = layout({
      ...unflagged,
      bodySlot: { ...coverLayout.bodySlot!, minWords: 5, maxWords: 20, minLines: 1, targetLines: 1, maxLines: 2 },
    })
    expect(referenceBodyIsMisreadHeadline(withRoom)).toBe(false)
    const profile = restOfWorldSet()
    const old = {
      ...profile,
      referenceSequence: profile.referenceSequence.map((entry) => entry.position === 1 ? { ...entry, layout: withRoom } : entry),
    }
    const verdict = evaluateCarouselCopyContract(coverSlide('What Digital Transformation Champion Actually Means'), old)
    expect(verdict.reasons).toContain('body_required')
  })
})

describe('ENG-846 — a cover is never withheld for an empty body', () => {
  it('a cover with its headline ships for review instead of being dropped', () => {
    expect(carouselCopyBlockingReasons({ kind: 'cover', headline: 'Safaricom CEO named champion' }, ['body_required'])).toEqual([])
  })

  it('every other case keeps the old rule', () => {
    expect(carouselCopyBlockingReasons({ kind: 'news', headline: 'A headline' }, ['body_required'])).toEqual(['body_required'])
    expect(carouselCopyBlockingReasons({ kind: 'cover', headline: '' }, ['headline_required', 'body_required']))
      .toEqual(['headline_required', 'body_required'])
    expect(carouselCopyBlockingReasons({ kind: 'cover', headline: 'A headline' }, ['body_forbidden'])).toEqual(['body_forbidden'])
  })
})
