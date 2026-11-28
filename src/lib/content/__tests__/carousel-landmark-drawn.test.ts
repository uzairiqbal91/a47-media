/**
 * ENG-2431 (Andre, 27 Nov) — production test carousels showed AI photo-style pictures of Anfield (with the club crest) and a
 * stadium standing in for Zayed Sports City Stadium: a realistic AI picture of a real, named place reads as a real photo of
 * it. A slide naming a real venue or landmark is drawn instead (cities and countries are not landmarks), a drawing among
 * photos waits for a person, and every photo-style AI picture carries the "AI-generated image" label.
 */
import { describe, expect, it, vi } from 'vitest'

import { likenessLabelApplies, photoStyleLabelApplies } from '../ai-image-label'
import { classifyCarouselEntities } from '../carousel-entity-classifier'
import { landmarksNamedIn } from '../carousel-landmarks'
import { buildCarouselQaSnapshot, landmarkDrawnAmongPhotos, LANDMARK_DRAWN_AMONG_PHOTOS_CODE, LANDMARK_DRAWN_CODE, noPhotoPictureRegister } from '../carousel-qa-snapshot'

const reply = (content: string) => ({ content, finishReason: 'stop', model: 'google/gemini-3.6-flash', usage: {} })

describe('the classifier says which places are landmarks', () => {
  it('keeps a place\'s landmark answer, never a country\'s, a city\'s or a non-place\'s', async () => {
    const call = vi.fn().mockResolvedValue(reply(JSON.stringify({ entities: [
      { phrase: 'Anfield', kind: 'place', landmark: true },
      { phrase: 'Liverpool', kind: 'place', landmark: false },
      { phrase: 'Liverpool FC', kind: 'organization', landmark: true },
      { phrase: 'Zayed Sports City Stadium', kind: 'place', landmark: true },
    ] })))
    const result = await classifyCarouselEntities({ articleTitle: 'Liverpool beat Brighton', phrases: ['Anfield', 'Liverpool', 'Liverpool FC', 'Zayed Sports City Stadium'], call })
    expect(result).toMatchObject({ status: 'classified', landmarks: ['anfield', 'zayed sports city stadium'] })
    expect((call.mock.calls[0] as [string])[0]).toContain('"landmark"')
  })

  it('no landmark answered: no landmarks field (answers stored before it read the same)', async () => {
    const call = vi.fn().mockResolvedValue(reply(JSON.stringify({ entities: [{ phrase: 'Dubai', kind: 'place' }] })))
    expect(await classifyCarouselEntities({ articleTitle: 't', phrases: ['Dubai'], call })).toEqual({ status: 'classified', kinds: { dubai: 'place' } })
  })
})

describe('landmarksNamedIn', () => {
  const classified = { status: 'classified' as const, kinds: { anfield: 'place' as const, dubai: 'place' as const, 'stuart hall': 'person' as const }, landmarks: ['anfield'] }

  it('a classified landmark the slide names, punctuation and case aside', () => {
    expect(landmarksNamedIn('Liverpool won 2-0 at Anfield.', classified)).toEqual(['anfield'])
  })

  it('a city or country is not a landmark', () => {
    expect(landmarksNamedIn('Fans packed Dubai for the final', classified)).toEqual([])
  })

  it('with no answer for it, a named place with a venue word is one; a person with one is not', () => {
    expect(landmarksNamedIn('Kanye plays Zayed Sports City Stadium on January 2', undefined)).toEqual(['Zayed Sports City Stadium'])
    expect(landmarksNamedIn('Stuart Hall spoke on Monday', classified)).toEqual([])
    // Review — words that are as often a club, a surname or a city are never read as a venue on their own.
    expect(landmarksNamedIn('Crystal Palace beat Arsenal', undefined)).toEqual([])
    expect(landmarksNamedIn('Fort Worth hosts the final', undefined)).toEqual([])
  })
})

describe('the picture register', () => {
  it('a slide naming a landmark is drawn; "no illustrations" keeps it photo-style', () => {
    expect(noPhotoPictureRegister({ namesLandmark: true })).toBe('illustration')
    expect(noPhotoPictureRegister({ reasonCodes: [LANDMARK_DRAWN_CODE] })).toBe('illustration')
    expect(noPhotoPictureRegister({ namesLandmark: true, noIllustrations: true })).toBe('photographic')
    expect(noPhotoPictureRegister({})).toBe('photographic')
  })

  it('held among photos only: not in a drawn style set, nor an "illustrations only" deck', () => {
    expect(landmarkDrawnAmongPhotos({ namesLandmark: true })).toBe(true)
    expect(landmarkDrawnAmongPhotos({ namesLandmark: true, styleSetDrawn: true })).toBe(false)
    expect(landmarkDrawnAmongPhotos({ namesLandmark: true, photoPolicy: 'illustrations_only' })).toBe(false)
    expect(landmarkDrawnAmongPhotos({ namesLandmark: false })).toBe(false)
  })

  const drawn = { position: 1, asset_type: 'ai_fallback', image_register: 'illustration', reason_codes: [LANDMARK_DRAWN_CODE, LANDMARK_DRAWN_AMONG_PHOTOS_CODE] }
  const snapshotOf = (decisions: object[]) => buildCarouselQaSnapshot({
    runId: 'r', contentOutputId: 'o', phase: 'complete', expectedSlideCount: decisions.length, imageUrls: decisions.map(() => 'u'),
    renderMetadata: { asset_decisions: decisions },
  } as never)

  it('a layered deck\'s landmark drawing among photos is a review code on its slide', () => {
    expect(snapshotOf([drawn, { position: 2, asset_type: 'real_photo' }]).slides[0].reasonCodes).toContain(LANDMARK_DRAWN_AMONG_PHOTOS_CODE)
    expect(snapshotOf([drawn, { position: 2, asset_type: 'ai_fallback', image_register: 'photographic' }]).slides[0].reasonCodes).toContain(LANDMARK_DRAWN_AMONG_PHOTOS_CODE)
  })

  it('review — not in a deck with no photos, nor when the drawing did not ship', () => {
    expect(snapshotOf([drawn, { ...drawn, position: 2 }]).slides[0].reasonCodes).not.toContain(LANDMARK_DRAWN_AMONG_PHOTOS_CODE)
    expect(snapshotOf([{ ...drawn, image_rendered: false }, { position: 2, asset_type: 'real_photo' }]).slides[0].reasonCodes).not.toContain(LANDMARK_DRAWN_AMONG_PHOTOS_CODE)
  })
})

describe('the "AI-generated image" label', () => {
  const url = 'data:image/png;base64,AA'
  it('goes on a photo-style AI picture, never on a drawn one or a real photo', () => {
    expect(photoStyleLabelApplies({ resolvedImageUrl: url, asset: { assetType: 'ai_fallback', imageRegister: 'photographic' } })).toBe(true)
    expect(photoStyleLabelApplies({ resolvedImageUrl: url, asset: { assetType: 'ai_fallback', imageRegister: 'illustration' } })).toBe(false)
    expect(photoStyleLabelApplies({ resolvedImageUrl: url, asset: { assetType: 'real_photo' } })).toBe(false)
    expect(photoStyleLabelApplies({ resolvedImageUrl: url, asset: { assetType: 'ai_fallback', imageRegister: 'photographic' }, photoDropped: true })).toBe(false)
  })

  it('a drawn likeness keeps its label (ENG-2231)', () => {
    expect(likenessLabelApplies({ resolvedImageUrl: url, personLikeness: { names: ['A'], depiction: 'drawn' } })).toBe(true)
  })
})
