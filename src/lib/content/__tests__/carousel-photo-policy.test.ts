/**
 * ENG-757 — the operator's real-photos ask, and the safety rules it does and does not move.
 *
 * Absent policy: the matcher failing closed drops every photo (the rule that stopped a Wikipedia
 * schematic) — pinned here for the first time. Under the policy: verified sources in source order,
 * each once, never on a named-person slide, never from the web-search rows.
 */
import { describe, expect, it } from 'vitest'
import {
  carouselRenderMethodForPhotoPolicy,
  isCarouselPhotoPolicy,
  readFormatIntent,
} from '@/lib/content/format-intent'
import {
  OPERATOR_ACCEPTED_UNVERIFIED_PHOTO,
  relaxGateForPhotoPolicy,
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

  it('a real-photos ask renders on the layered path; no ask keeps the AI whole-slide default', () => {
    expect(carouselRenderMethodForPhotoPolicy(undefined)).toBe('ai_reference')
    expect(carouselRenderMethodForPhotoPolicy('real_photos')).toBe('html_css')
    expect(carouselRenderMethodForPhotoPolicy('real_photos_with_people')).toBe('html_css')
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
