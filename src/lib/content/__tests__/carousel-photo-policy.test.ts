/**
 * ENG-757 — the operator's real-photos ask, and the safety rules it does and does not move.
 *
 * Absent policy: the matcher failing closed drops every photo (the rule that stopped a Wikipedia
 * schematic) — pinned here for the first time. Under the policy: verified sources in source order,
 * each once, never on a named-person slide, never from the web-search rows.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_CAROUSEL_STYLE_PROFILE, referenceSlideHasPictureBox } from '@/lib/content/carousel-style-profile'
import {
  carouselRenderMethodForPhotoPolicy,
  isCarouselPhotoPolicy,
  photoPolicyPlacesPhotos,
  readFormatIntent,
  resolveArticlePictureAsk,
  resolveCarouselPhotoAsk,
  textAsksForIllustrations,
  textAsksForNoIllustrations,
  textAsksForNoPhotos,
} from '@/lib/content/format-intent'
import { resolveOperatorSlidePhotos } from '@/lib/agent/operator-slide-photos'
import {
  OPERATOR_ACCEPTED_UNVERIFIED_PHOTO,
  OPERATOR_SUPPLIED_PHOTO,
  UNVERIFIED_WEB_PHOTO_ADMITTED,
  operatorPhotoAssignments,
  relaxGateForPhotoPolicy,
  screenedOutPairs,
  webPhotoCreditLine,
  selectContentReferenceUrls,
  sourceOrderAssignments,
} from '@/lib/content/render-html-carousel'
import type { CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'

const candidates = [
  { id: 'verified-source-image-1', imageUrl: 'https://cdn/a.jpg', sourceUrl: 'https://news/a' },
  { id: 'verified-source-image-2', imageUrl: 'https://cdn/b.jpg', sourceUrl: 'https://news/b' },
]
const slides = [
  { position: 1, headline: 'Cover' },
  { position: 2, headline: 'The minister' },
  { position: 3, headline: 'The bridge' },
  { position: 4, headline: 'What next' },
]
function requirement(position: number, kind: CarouselSubjectRequirement['kind']): CarouselSubjectRequirement {
  return { position, kind, protectedEntities: [], storyEntities: [], requiresExactEvent: false, reasonCodes: [] } as CarouselSubjectRequirement
}

describe('the intent field', () => {
  it('is carousel-only and validated', () => {
    const base = { description: 'a deck', photoPolicy: 'real_photos' }
    expect(readFormatIntent({ format_intent: { ...base, modality: 'carousel' } })?.photoPolicy).toBe('real_photos')
    expect(readFormatIntent({ format_intent: { ...base, modality: 'image' } })?.photoPolicy).toBeUndefined()
    expect(readFormatIntent({ format_intent: { ...base, modality: 'carousel', photoPolicy: 'anything' } })?.photoPolicy).toBeUndefined()
    expect(isCarouselPhotoPolicy('real_photos_with_people')).toBe(true)
    expect(isCarouselPhotoPolicy('faces')).toBe(false)
  })

  it('ENG-891 — a real-photos ask is painted (photo windows), like every other carousel', () => {
    expect(carouselRenderMethodForPhotoPolicy(undefined)).toBe('ai_reference')
    expect(carouselRenderMethodForPhotoPolicy('real_photos')).toBe('ai_reference')
    expect(carouselRenderMethodForPhotoPolicy('real_photos_with_people')).toBe('ai_reference')
  })

  it('ENG-761 — illustrations only is a valid ask, keeps the painted default, and is not a photo-placing policy', () => {
    expect(isCarouselPhotoPolicy('illustrations_only')).toBe(true)
    expect(readFormatIntent({ format_intent: { description: 'a deck', modality: 'carousel', photoPolicy: 'illustrations_only' } })?.photoPolicy).toBe('illustrations_only')
    expect(carouselRenderMethodForPhotoPolicy('illustrations_only')).toBe('ai_reference')
    expect(photoPolicyPlacesPhotos('illustrations_only')).toBe(false)
    expect(photoPolicyPlacesPhotos('real_photos')).toBe(true)
    expect(photoPolicyPlacesPhotos(undefined)).toBe(false)
  })

  it('ENG-761 — the operator\'s own photos and an illustrations-only ask contradict each other; the guard refuses with the remedy', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const ws = '50000000-0000-4000-8000-000000000005'
    const refs = [`agent-chat-attachments/${ws}/one.jpg`]
    expect(resolveOperatorSlidePhotos(refs, ws, 'real_photos')).toEqual(refs)
    expect(resolveOperatorSlidePhotos(undefined, ws, 'illustrations_only')).toBeUndefined()
    expect(() => resolveOperatorSlidePhotos(refs, ws, 'illustrations_only')).toThrow(/contradict each other[\s\S]*NOT generated[\s\S]*Do NOT pick for them/)
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
  })
})

describe('ENG-856 — "no illustrations" on the intent', () => {
  it.each([
    'Use real photos, no illustrations.',
    'no AI images please',
    'No AI-generated pictures',
    'real photos only',
    'Only use real photographs',
    'without any illustrations',
    'no drawings or artwork',
  ])('the words count: %s', (text) => {
    expect(textAsksForNoIllustrations(text)).toBe(true)
  })

  it.each([
    'Illustrations only, no real photos',
    'Do not use any real photographs, illustrations only.',
    'drawings and artwork please',
    'A 5-slide carousel about the merger',
    'use real photos',
    'no photos',
  ])('the opposite ask, or no ask, does not: %s', (text) => {
    expect(textAsksForNoIllustrations(text)).toBe(false)
  })

  it('rides a photo-placing policy: real_photos when none was named, the named one kept', () => {
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'real_photos', noIllustrations: true }))
      .toEqual({ photoPolicy: 'real_photos', noIllustrations: true })
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'real_photos_with_people', noIllustrations: true }))
      .toEqual({ photoPolicy: 'real_photos_with_people', noIllustrations: true })
    expect(resolveCarouselPhotoAsk({ photoPolicy: undefined, noIllustrations: true }))
      .toEqual({ photoPolicy: 'real_photos', noIllustrations: true })
    // The model forgot the flag but wrote the words: the words count (QA-022).
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'real_photos', noIllustrations: undefined, instructions: 'Real photos, no illustrations.' }))
      .toEqual({ photoPolicy: 'real_photos', noIllustrations: true })
  })

  it('without the ask the result is exactly today\'s', () => {
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'real_photos', noIllustrations: undefined, description: 'A carousel' }))
      .toEqual({ photoPolicy: 'real_photos' })
    expect(resolveCarouselPhotoAsk({ photoPolicy: undefined, noIllustrations: false })).toEqual({})
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'illustrations_only', noIllustrations: undefined }))
      .toEqual({ photoPolicy: 'illustrations_only' })
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'bogus', noIllustrations: 'yes' })).toEqual({})
  })

  it('illustrations only + the explicit flag is refused; the words never outvote an explicit illustrations_only', () => {
    expect(() => resolveCarouselPhotoAsk({ photoPolicy: 'illustrations_only', noIllustrations: true }))
      .toThrow(/contradict each other[\s\S]*NOT generated[\s\S]*Do NOT pick for them/)
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'illustrations_only', noIllustrations: undefined, description: 'no AI images' }))
      .toEqual({ photoPolicy: 'illustrations_only' })
  })

  it('readFormatIntent keeps the flag only on a carousel with a photo-placing policy (the metadata is client-writable)', () => {
    const read = (raw: Record<string, unknown>) => readFormatIntent({ format_intent: { description: 'a deck', ...raw } })
    expect(read({ modality: 'carousel', photoPolicy: 'real_photos', noIllustrations: true })?.noIllustrations).toBe(true)
    expect(read({ modality: 'carousel', noIllustrations: true })?.noIllustrations).toBeUndefined()
    expect(read({ modality: 'carousel', photoPolicy: 'illustrations_only', noIllustrations: true })?.noIllustrations).toBeUndefined()
    expect(read({ modality: 'carousel', photoPolicy: 'real_photos', noIllustrations: 'true' })?.noIllustrations).toBeUndefined()
    expect(read({ modality: 'image', photoPolicy: 'real_photos', noIllustrations: true })?.noIllustrations).toBeUndefined()
    // ENG-891 — a no-illustrations deck places photos, in painted photo windows.
    expect(carouselRenderMethodForPhotoPolicy(resolveCarouselPhotoAsk({ photoPolicy: undefined, noIllustrations: true }).photoPolicy))
      .toBe('ai_reference')
  })
})

describe('ENG-2233 PR B — "illustrations_with_people": a drawn deck where the real people may be drawn', () => {
  it('is a policy of its own, refuses "no illustrations" beside it, and is never read from loose words', () => {
    expect(isCarouselPhotoPolicy('illustrations_with_people')).toBe(true)
    expect(photoPolicyPlacesPhotos('illustrations_with_people')).toBe(false)
    expect(() => resolveCarouselPhotoAsk({ photoPolicy: 'illustrations_with_people', noIllustrations: true })).toThrow(/illustrations_with_people|contradict/)
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'illustrations_with_people', noIllustrations: undefined, description: 'no illustrations please' }))
      .toEqual({ photoPolicy: 'illustrations_with_people' })
    expect(() => resolveOperatorSlidePhotos(['workspace/photo.jpg'], 'workspace', 'illustrations_with_people')).toThrow(/illustrations_with_people/)
  })
})

describe('ENG-2233 PR B — "as sketches" in the words, with no policy set', () => {
  it('reads an ask for drawn pictures, and never "no illustrations" or an unrelated "sketch"', () => {
    for (const ask of ['Make it as sketches', 'carousel with hand-drawn pictures', 'use pencil sketches', 'sketch style please', 'illustrations only', 'only illustrations, no photos', 'in line-art style', 'a sketched look', 'as cartoons']) {
      expect(textAsksForIllustrations(ask), ask).toBe(true)
    }
    for (const other of ['no illustrations', 'sketch out the story first', 'the drawing board', 'Nvidia draws a crowd', 'real photos only', 'a sketch of the plan', undefined]) {
      expect(textAsksForIllustrations(other), String(other)).toBe(false)
    }
  })

  it('sets illustrations only when no policy was given; an explicit policy or "no illustrations" always wins', () => {
    expect(resolveCarouselPhotoAsk({ photoPolicy: undefined, noIllustrations: undefined, description: 'Nvidia CEO story as hand-drawn sketches' }))
      .toEqual({ photoPolicy: 'illustrations_only' })
    expect(resolveCarouselPhotoAsk({ photoPolicy: undefined, noIllustrations: undefined, instructions: 'sketch style' }))
      .toEqual({ photoPolicy: 'illustrations_only' })
    expect(resolveCarouselPhotoAsk({ photoPolicy: 'real_photos', noIllustrations: undefined, description: 'as sketches' }))
      .toEqual({ photoPolicy: 'real_photos' })
    expect(resolveCarouselPhotoAsk({ photoPolicy: undefined, noIllustrations: undefined, description: 'a carousel about Nvidia' })).toEqual({})
  })
})

describe('ENG-1116 — "no photos" on an article', () => {
  it.each([
    'Write an article, start now, no photos.',
    'no pictures please',
    'without visual content',
    'no images',
  ])('the words count: %s', (text) => {
    expect(textAsksForNoPhotos(text)).toBe(true)
  })

  it.each([
    'no illustrations',
    'no AI images please',
    'real photos only',
    'Illustrations only, no real photos',
    'A 600-word article',
  ])('carousel photo asks, or no ask, do not: %s', (text) => {
    expect(textAsksForNoPhotos(text)).toBe(false)
  })

  it('the flag or the words skip pictures; explicit false overrules the words', () => {
    expect(resolveArticlePictureAsk({ noPictures: true })).toEqual({ skipPictures: true })
    expect(resolveArticlePictureAsk({ noPictures: undefined, description: 'Without Visual Content, no photos' }))
      .toEqual({ skipPictures: true })
    expect(resolveArticlePictureAsk({ noPictures: false, description: 'no photos' })).toEqual({})
    expect(resolveArticlePictureAsk({ noPictures: undefined, description: 'a 600-word article' })).toEqual({})
  })

  it('survives readFormatIntent for text, not carousel', () => {
    expect(readFormatIntent({
      format_intent: { modality: 'text', description: 'an article', textKind: 'article', skipPictures: true },
    })?.skipPictures).toBe(true)
    expect(readFormatIntent({
      format_intent: { modality: 'carousel', description: 'a deck', skipPictures: true },
    })?.skipPictures).toBeUndefined()
  })
})

describe('sourceOrderAssignments (matcher unavailable + policy)', () => {
  it('hands verified photos to story slides in source order, each once, skipping named-person slides', () => {
    const assignments = sourceOrderAssignments({
      slides,
      candidates,
      requirements: [requirement(1, 'generic'), requirement(2, 'named_person'), requirement(3, 'generic'), requirement(4, 'generic')],
    })
    expect(assignments.map((a) => [a.slidePosition, a.candidateId])).toEqual([
      [1, 'verified-source-image-1'],
      [3, 'verified-source-image-2'],
    ])
    expect(assignments.every((a) => a.reasonCodes.includes('source_order_fallback') && a.totalScore === 0)).toBe(true)
  })

  it('no candidates → no assignments', () => {
    expect(sourceOrderAssignments({ slides, candidates: [], requirements: [] })).toEqual([])
  })

  it('ENG-983 — two verified rows that are the same photo go on one slide between them', () => {
    const sameAs = new Map(candidates.map((candidate, index) => [candidate.id, index < 2 ? candidates[0].id : candidate.id]))
    const assignments = sourceOrderAssignments({ slides, candidates, requirements: [], sameAs })
    expect(assignments.map((a) => a.candidateId)).not.toContain(candidates[1].id)
    expect(assignments.map((a) => a.candidateId)).toContain(candidates[0].id)
  })
})

describe('selectContentReferenceUrls with allowPeople', () => {
  const match = {
    analyses: [
      { candidateId: 'verified-source-image-1', visualSummary: 'a minister at a podium', subjects: ['podium'], entities: ['Anthony Loke'], depictsIdentifiablePeople: true, textDensity: 0, editorialPhoto: true, cropSuitability: 'good' },
      { candidateId: 'verified-source-image-2', visualSummary: 'a bridge', subjects: ['bridge'], entities: [], depictsIdentifiablePeople: false, textDensity: 0, editorialPhoto: true, cropSuitability: 'good' },
    ],
    scores: [
      { slidePosition: 2, candidateId: 'verified-source-image-1', semanticRelevance: 0.9, entityMatch: 1, sameEvent: true, totalScore: 0.9, rationale: '', reasonCodes: [] },
      { slidePosition: 2, candidateId: 'verified-source-image-2', semanticRelevance: 0.7, entityMatch: 0, sameEvent: true, totalScore: 0.7, rationale: '', reasonCodes: [] },
    ],
    gateResults: [
      { slidePosition: 2, candidateId: 'verified-source-image-1', kind: 'named_person' as const, passed: true, reasonCodes: [] },
      { slidePosition: 2, candidateId: 'verified-source-image-2', kind: 'named_person' as const, passed: true, reasonCodes: [] },
    ],
  }

  it('by default a photo of a person never grounds a generated slide', () => {
    const refs = selectContentReferenceUrls({ match: match as never, candidates })
    expect(refs.get(2)).toEqual(['https://cdn/b.jpg'])
  })

  it('with allowPeople a gate-passed photo of the person may ground the slide', () => {
    const refs = selectContentReferenceUrls({ match: match as never, candidates, allowPeople: true })
    expect(refs.get(2)?.[0]).toBe('https://cdn/a.jpg')
  })
})

describe('relaxGateForPhotoPolicy (matcher ran, gate refused — staging f61c81f2)', () => {
  const score = (slidePosition: number, candidateId: string, totalScore: number, reasonCodes: string[] = []) =>
    ({ slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0, sameEvent: false, totalScore, rationale: '', reasonCodes })
  const gate = (slidePosition: number, candidateId: string, kind: 'named_person' | 'specific_event' | 'generic', passed: boolean, reasonCodes: string[]) =>
    ({ slidePosition, candidateId, kind, passed, reasonCodes })
  const match = {
    scores: [
      score(2, 'verified-source-image-1', 0.57),
      score(3, 'verified-source-image-2', 0.94),
      score(4, 'verified-source-image-2', 0.82),
      score(4, 'verified-source-image-1', 0.26),
    ],
    gateResults: [
      gate(2, 'verified-source-image-1', 'specific_event', false, ['exact_event_not_confirmed']),
      gate(3, 'verified-source-image-2', 'named_person', false, ['depicts_different_person_than_named']),
      gate(4, 'verified-source-image-2', 'generic', false, ['depicts_unverified_person']),
      gate(4, 'verified-source-image-1', 'generic', false, ['depicts_unverified_person']),
    ],
  }
  const reqs = [requirement(2, 'specific_event'), requirement(3, 'named_person'), requirement(4, 'generic')]
  const slides3 = [{ position: 2, headline: 'Event' }, { position: 3, headline: 'The CEO' }, { position: 4, headline: 'Market' }]

  it('ENG-891 — with the photo desk\'s near-duplicate groups, one photo on two outlets\' pages goes on one slide only (review, 1 Oct)', () => {
    const twinMatch = {
      scores: [score(2, 'verified-source-image-1', 0.9), score(4, 'verified-source-image-2', 0.9)],
      gateResults: [gate(2, 'verified-source-image-1', 'generic', true, []), gate(4, 'verified-source-image-2', 'generic', true, [])],
    }
    const generic = [requirement(2, 'generic'), requirement(4, 'generic')]
    const slides = [{ position: 2, headline: 'a' }, { position: 4, headline: 'b' }]
    const apart = relaxGateForPhotoPolicy({ match: twinMatch as never, slides, candidates, requirements: generic, policy: 'real_photos' })
    expect(apart).toHaveLength(2)
    const sameAs = new Map([['verified-source-image-1', 'verified-source-image-1'], ['verified-source-image-2', 'verified-source-image-1']])
    const once = relaxGateForPhotoPolicy({ match: twinMatch as never, slides, candidates, requirements: generic, policy: 'real_photos', sameAs })
    expect(once).toHaveLength(1)
  })

  it('real_photos admits an unconfirmed-event photo, never a person, never the wrong named person', () => {
    const out = relaxGateForPhotoPolicy({ match: match as never, slides: slides3, candidates, requirements: reqs, policy: 'real_photos' })
    expect(out.map((a) => [a.slidePosition, a.candidateId])).toEqual([[2, 'verified-source-image-1']])
    expect(out[0].reasonCodes).toContain(OPERATOR_ACCEPTED_UNVERIFIED_PHOTO)
  })

  it('real_photos_with_people also admits an unverified person on a generic slide — still never the wrong named person', () => {
    const out = relaxGateForPhotoPolicy({ match: match as never, slides: slides3, candidates, requirements: reqs, policy: 'real_photos_with_people' })
    expect(out.map((a) => [a.slidePosition, a.candidateId]).sort()).toEqual([[2, 'verified-source-image-1'], [4, 'verified-source-image-2']])
    expect(out.find((a) => a.slidePosition === 3)).toBeUndefined()
  })

  it('a score under the policy floor is not admitted whatever the ask', () => {
    const low = { scores: [score(4, 'verified-source-image-1', 0.26)], gateResults: [gate(4, 'verified-source-image-1', 'generic', false, ['depicts_unverified_person'])] }
    expect(relaxGateForPhotoPolicy({ match: low as never, slides: slides3, candidates, requirements: reqs, policy: 'real_photos_with_people' })).toEqual([])
  })

  it('a gate-passed score still needs the ordinary match threshold', () => {
    const passed = { scores: [score(4, 'verified-source-image-1', 0.5)], gateResults: [gate(4, 'verified-source-image-1', 'generic', true, [])] }
    expect(relaxGateForPhotoPolicy({ match: passed as never, slides: slides3, candidates, requirements: reqs, policy: 'real_photos' })).toEqual([])
  })
})

describe('ENG-757 B — the operator\'s own photos (slide_photos)', () => {
  const operator = [
    { id: 'operator-photo-1', imageUrl: 'https://sign/one', sourceUrl: 'agent-chat-attachments/ws/one.jpg', sourceName: 'Operator-supplied photo' },
    { id: 'operator-photo-2', imageUrl: 'https://sign/two', sourceUrl: 'agent-chat-attachments/ws/two.jpg', sourceName: 'Operator-supplied photo' },
  ]
  const pool = [...operator, ...candidates]
  const score = (slidePosition: number, candidateId: string, totalScore: number) =>
    ({ slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0, sameEvent: false, totalScore, rationale: '', reasonCodes: [] })

  it('the intent carries them, carousel-only, bounded, and they are painted into photo windows (ENG-891)', () => {
    const base = { description: 'a deck', operatorPhotos: ['agent-chat-attachments/ws/one.jpg', '  ', 7, 'brand-kit-assets/ws/two.png'] }
    expect(readFormatIntent({ format_intent: { ...base, modality: 'carousel' } })?.operatorPhotos)
      .toEqual(['agent-chat-attachments/ws/one.jpg', 'brand-kit-assets/ws/two.png'])
    expect(readFormatIntent({ format_intent: { ...base, modality: 'image' } })?.operatorPhotos).toBeUndefined()
    expect(readFormatIntent({ format_intent: { description: 'a deck', modality: 'carousel', operatorPhotos: [] } })?.operatorPhotos).toBeUndefined()
    expect(carouselRenderMethodForPhotoPolicy(undefined, true)).toBe('ai_reference')
    expect(carouselRenderMethodForPhotoPolicy(undefined, false)).toBe('ai_reference')
  })

  it('ENG-979 — the operator\'s logo rides the intent on a carousel only, trimmed and bounded', () => {
    const base = { description: 'a deck', operatorLogo: '  agent-chat-attachments/ws/logo.png ' }
    expect(readFormatIntent({ format_intent: { ...base, modality: 'carousel' } })?.operatorLogo)
      .toBe('agent-chat-attachments/ws/logo.png')
    expect(readFormatIntent({ format_intent: { ...base, modality: 'image' } })?.operatorLogo).toBeUndefined()
    expect(readFormatIntent({ format_intent: { description: 'a deck', modality: 'carousel', operatorLogo: ['x'] } })?.operatorLogo).toBeUndefined()
    expect(readFormatIntent({ format_intent: { description: 'a deck', modality: 'carousel', operatorLogo: 'x'.repeat(2049) } })?.operatorLogo).toBeUndefined()
  })

  it('the matcher decides the slide; the best score wins, each photo once, the gate has no say', () => {
    const match = {
      status: 'matched' as const,
      scores: [
        score(2, 'operator-photo-1', 0.91),
        score(3, 'operator-photo-1', 0.40),
        score(3, 'operator-photo-2', 0.35),
        score(2, 'operator-photo-2', 0.88),
        score(1, 'verified-source-image-1', 0.99),
      ],
    }
    const out = operatorPhotoAssignments({ match, slides, candidates: pool })
    expect(out.map((a) => [a.slidePosition, a.candidateId])).toEqual([[2, 'operator-photo-1'], [3, 'operator-photo-2']])
    expect(out.every((a) => a.reasonCodes.includes(OPERATOR_SUPPLIED_PHOTO))).toBe(true)
    expect(out[0].totalScore).toBe(0.91)
  })

  it('a photo the matcher never scored, or a matcher that is down, places them in the order given', () => {
    const partial = { status: 'matched' as const, scores: [score(4, 'operator-photo-2', 0.7)] }
    expect(operatorPhotoAssignments({ match: partial, slides, candidates: pool }).map((a) => [a.slidePosition, a.candidateId]))
      .toEqual([[1, 'operator-photo-1'], [4, 'operator-photo-2']])
    const down = { status: 'vision_unavailable' as const, scores: [] }
    const out = operatorPhotoAssignments({ match: down, slides, candidates: pool })
    expect(out.map((a) => [a.slidePosition, a.candidateId])).toEqual([[1, 'operator-photo-1'], [2, 'operator-photo-2']])
    expect(out[0].reasonCodes).toEqual([OPERATOR_SUPPLIED_PHOTO, 'source_order_fallback'])
  })

  it('ENG-2061 — an unpinned photo never lands on a picture-note slide it does not show', () => {
    const noted = slides.map((slide) => (slide.position === 2 ? { ...slide, photoWanted: 'an airplane' } : slide))
    const match = { status: 'matched' as const, scores: [{ ...score(2, 'operator-photo-1', 0.3), notPhotoWanted: true }, score(3, 'operator-photo-1', 0.2)] }
    expect(operatorPhotoAssignments({ match, slides: noted, candidates: operator.slice(0, 1) }).map((a) => [a.slidePosition, a.candidateId]))
      .toEqual([[3, 'operator-photo-1']])
    const down = { status: 'vision_unavailable' as const, scores: [] }
    expect(operatorPhotoAssignments({ match: down, slides: noted, candidates: pool }).map((a) => a.slidePosition)).not.toContain(2)
  })

  it('no operator photos in the pool → nothing, whatever the matcher said', () => {
    expect(operatorPhotoAssignments({ match: { status: 'matched', scores: [score(1, 'verified-source-image-1', 0.9)] }, slides, candidates })).toEqual([])
  })
})

describe('ENG-2403 — a photo of another occasion is never admitted past the gate', () => {
  // Staging piece 5dd61d9c, renders 735f0b52 (layered) and 58501de1 (painted), slide 2 "The date is January 2, 2027":
  // each placed a web photo of Kanye West admitted past `exact_event_not_confirmed` (`unverified_web_photo_admitted`).
  const tribeca = { id: 'visual-search-image-more-6', imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/1/10/Kanye_West_at_the_2009_Tribeca_Film_Festival_%28cropped%29.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Kanye_West_at_the_2009_Tribeca_Film_Festival_(cropped).jpg', outlet: 'David Shankbone / Wikimedia Commons, Public domain' }
  const yalla = { id: 'visual-search-image-4', imageUrl: 'https://yallaabudhabi.ae/photo.jpg', sourceUrl: 'https://yallaabudhabi.ae/things-to-do/kanye-west-abu-dhabi-concert/', outlet: 'yallaabudhabi.ae' }
  const score = (candidateId: string, totalScore: number) => ({ slidePosition: 2, candidateId, semanticRelevance: 0.8, entityMatch: 1, sameEvent: false, totalScore, rationale: '', reasonCodes: [] })
  const gate = (candidateId: string, code: string) => ({ slidePosition: 2, candidateId, kind: 'specific_event' as const, passed: false, reasonCodes: [code] })
  const dateSlide = [{ position: 2, headline: 'The date is January 2, 2027', body: 'The National reports that the concert is set to be West\'s first show of the year, opening his 2027 live schedule.' }]
  const reqs = [{ ...requirement(2, 'specific_event'), requiresExactEvent: true, eventLabel: 'concert' }]
  const match = {
    scores: [score(tribeca.id, 0.724), score(yalla.id, 0.596)],
    gateResults: [gate(tribeca.id, 'photo_from_another_occasion'), gate(yalla.id, 'exact_event_not_confirmed')],
  }

  it.each([undefined, 'real_photos', 'real_photos_with_people'] as const)('under %s, the Tribeca photo stays off the slide; an unconfirmed one may still stand', (policy) => {
    const out = relaxGateForPhotoPolicy({ match: match as never, slides: dateSlide, candidates: [tribeca, yalla], requirements: reqs, ...(policy ? { policy } : {}) })
    expect(out.map((a) => a.candidateId)).toEqual([yalla.id])
    expect(out[0].reasonCodes).toContain(UNVERIFIED_WEB_PHOTO_ADMITTED)
    expect(screenedOutPairs({ match: match as never, eligible: out })).toEqual([{ slidePosition: 2, candidateId: tribeca.id, why: ['photo_from_another_occasion'] }])
  })
})

describe('ENG-757 C — web-found photos by default (Andre, 20 Sept)', () => {
  const score = (slidePosition: number, candidateId: string, totalScore: number) =>
    ({ slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0, sameEvent: false, totalScore, rationale: '', reasonCodes: [] })
  const gate = (slidePosition: number, candidateId: string, kind: 'named_person' | 'specific_event' | 'generic', passed: boolean, reasonCodes: string[]) =>
    ({ slidePosition, candidateId, kind, passed, reasonCodes })
  const pool = [
    ...candidates,
    { id: 'visual-search-image-1', imageUrl: 'https://cdn/w.jpg', sourceUrl: 'https://www.reuters.com/x', outlet: 'www.reuters.com' },
  ]
  const reqs = [requirement(2, 'specific_event'), requirement(3, 'named_person'), requirement(4, 'generic')]
  const slides3 = [{ position: 2, headline: 'Event' }, { position: 3, headline: 'The CEO' }, { position: 4, headline: 'Market' }]

  it('with no operator policy, only the WEB rows are admitted past an event/person refusal; a source row still needs a pass; a named-person slide never', () => {
    const match = {
      scores: [
        score(2, 'verified-source-image-1', 0.8),
        score(4, 'visual-search-image-1', 0.7),
        score(3, 'visual-search-image-1', 0.9),
      ],
      gateResults: [
        gate(2, 'verified-source-image-1', 'specific_event', false, ['exact_event_not_confirmed']),
        gate(4, 'visual-search-image-1', 'generic', false, ['depicts_unverified_person']),
        gate(3, 'visual-search-image-1', 'named_person', false, ['identity_evidence_unavailable']),
      ],
    }
    const out = relaxGateForPhotoPolicy({ match: match as never, slides: slides3, candidates: pool, requirements: reqs })
    expect(out.map((a) => [a.slidePosition, a.candidateId])).toEqual([[4, 'visual-search-image-1']])
    expect(out[0].reasonCodes).toContain(UNVERIFIED_WEB_PHOTO_ADMITTED)
    expect(out[0].reasonCodes).not.toContain(OPERATOR_ACCEPTED_UNVERIFIED_PHOTO)

    // Under `real_photos` (no people asked for) the source row's event refusal is the operator's
    // call, the web row with a person is still admitted by the default, and each carries its own note.
    const withPolicy = relaxGateForPhotoPolicy({ match: match as never, slides: slides3, candidates: pool, requirements: reqs, policy: 'real_photos' })
    expect(withPolicy.map((a) => [a.slidePosition, a.candidateId]).sort()).toEqual([[2, 'verified-source-image-1'], [4, 'visual-search-image-1']])
    expect(withPolicy.find((a) => a.slidePosition === 2)!.reasonCodes).toContain(OPERATOR_ACCEPTED_UNVERIFIED_PHOTO)
    expect(withPolicy.find((a) => a.slidePosition === 4)!.reasonCodes).toContain(UNVERIFIED_WEB_PHOTO_ADMITTED)

    // webDefault false: the web row is held to the policy like any other candidate.
    expect(relaxGateForPhotoPolicy({ match: match as never, slides: slides3, candidates: pool, requirements: reqs, webDefault: false })).toEqual([])
  })

  it('the credit line names the publisher host, never the page title', () => {
    expect(webPhotoCreditLine({ outlet: 'www.reuters.com', sourceUrl: 'https://www.reuters.com/x' })).toBe('Photo: reuters.com')
    expect(webPhotoCreditLine({ sourceUrl: 'https://en.wikipedia.org/wiki/Najib' })).toBe('Photo: en.wikipedia.org')
    expect(webPhotoCreditLine({ sourceUrl: 'not a url' })).toBe('Photo: web')
  })
})

describe('ENG-762 (3) — a slide takes a picture only where its layout has a picture box', () => {
  it('reads the reference layout\'s mediaBox first, then the archetype\'s media mode', () => {
    const base = DEFAULT_CAROUSEL_STYLE_PROFILE
    const textCard = base.slideArchetypes.find((archetype) => archetype.mediaMode === 'none')!
    const photoCard = base.slideArchetypes.find((archetype) => archetype.mediaMode !== 'none' && archetype.role !== 'cover')!
    const profile = {
      ...base,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        // A reference layout WITH a picture box on a text archetype: the measurement wins.
        { position: 2, archetypeId: textCard.id, layout: { source: 'reconciled_component_analysis' as const, confidence: 0.9, warnings: [], mediaBox: { x: 0.1, y: 0.2, width: 0.8, height: 0.5 } } },
        // A reference layout WITHOUT a picture box on a photo archetype: the measurement wins.
        { position: 3, archetypeId: photoCard.id, layout: { source: 'reconciled_component_analysis' as const, confidence: 0.9, warnings: [], backgroundTreatment: { type: 'solid_panel' as const, color: '#e4f3f8', source: 'reconciled' as const, opacity: 1, confidence: 0.9 } } },
      ],
    }
    expect(referenceSlideHasPictureBox(profile, { position: 2, kind: 'content' })).toBe(true)
    expect(referenceSlideHasPictureBox(profile, { position: 3, kind: 'content' })).toBe(false)
    // No reference layout at all: the archetype decides.
    expect(referenceSlideHasPictureBox(base, { position: 2, kind: 'content', styleArchetypeId: textCard.id })).toBe(false)
    expect(referenceSlideHasPictureBox(base, { position: 2, kind: 'content', styleArchetypeId: photoCard.id })).toBe(true)
  })
})

describe('ENG-2245 — screenedOutPairs: what the matcher scored and the desk never saw, and why', () => {
  const score = (slidePosition: number, candidateId: string, totalScore: number) =>
    ({ slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0, sameEvent: false, totalScore, rationale: '', reasonCodes: [] })
  it('names the gate refusal, or the score under the bar; an admitted pair is not listed', () => {
    const match = {
      scores: [score(3, 'person', 0.8), score(3, 'weak', 0.314), score(3, 'kept', 0.9)],
      gateResults: [
        { slidePosition: 3, candidateId: 'person', kind: 'generic' as const, passed: false, reasonCodes: ['depicts_unverified_person'] },
        { slidePosition: 3, candidateId: 'weak', kind: 'generic' as const, passed: true, reasonCodes: ['generic_imagery_permitted'] },
      ],
    }
    expect(screenedOutPairs({ match, eligible: [score(3, 'kept', 0.9)] })).toEqual([
      { slidePosition: 3, candidateId: 'person', why: ['depicts_unverified_person'] },
      { slidePosition: 3, candidateId: 'weak', why: ['match_score_below_bar:0.31'] },
    ])
  })
})

describe('ENG-2402 — the deal without a photo desk: a portrait is not held back because another slide could take it', () => {
  // Staging render 8009b849 (26 Nov), Francis Halzen: two real portraits passed for slide 1; slide 2 took nobelprize.org's
  // gallery photo (0.776). The second portrait's address is not on the record.
  const pool = [
    { id: 'visual-search-image-1', imageUrl: 'https://www.nobelprize.org/images/halzen.jpg', sourceUrl: 'https://www.nobelprize.org/prizes/physics/2026/halzen/photo-gallery/', outlet: 'nobelprize.org' },
    { id: 'visual-search-image-2', imageUrl: 'https://news.wisc.edu/halzen.jpg', sourceUrl: 'https://news.wisc.edu/francis-halzen/', outlet: 'news.wisc.edu' },
  ]
  const deck = [{ position: 1, headline: 'Francis Halzen wins the 2026 Nobel Prize in Physics' }, { position: 2, headline: 'Halzen built IceCube' }, { position: 3, headline: 'What it means' }]
  const reqs = [1, 2, 3].map((position) => requirement(position, 'named_person'))
  const pair = (slidePosition: number, candidateId: string, totalScore: number, portrait = false) => ({
    slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 1, sameEvent: false, totalScore, rationale: '',
    reasonCodes: portrait ? ['named_person_portrait'] : ['exact_named_entity_match'],
  })
  const passed = (slidePosition: number, candidateId: string, code: string) => ({ slidePosition, candidateId, kind: 'named_person' as const, passed: true, reasonCodes: [code] })
  const deal = (scores: ReturnType<typeof pair>[]) => relaxGateForPhotoPolicy({
    match: { scores, gateResults: scores.map((score) => passed(score.slidePosition, score.candidateId, score.reasonCodes[0])) } as never,
    slides: deck, candidates: pool, requirements: reqs,
  }).map((entry) => `${entry.slidePosition}:${entry.candidateId}`)

  it('slide 2 keeps the photo it took, slide 1 takes the other portrait', () => {
    expect(deal([pair(1, 'visual-search-image-1', 0.8, true), pair(1, 'visual-search-image-2', 0.78, true), pair(2, 'visual-search-image-1', 0.776), pair(2, 'visual-search-image-2', 0.7)]))
      .toEqual(['1:visual-search-image-2', '2:visual-search-image-1'])
  })

  it('one photo for both: it stays on slide 2, and slide 1 gets none', () => {
    expect(deal([pair(1, 'visual-search-image-1', 0.9, true), pair(2, 'visual-search-image-1', 0.776)])).toEqual(['2:visual-search-image-1'])
  })
})
