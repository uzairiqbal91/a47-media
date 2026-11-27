import { describe, expect, it } from 'vitest'
import { pickLikenessReference } from '@/lib/content/carousel-likeness-reference'
import type { CarouselImageMatchResult } from '@/lib/content/carousel-image-matcher'
import type { CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'

const requirement = {
  position: 2, kind: 'named_person', protectedEntities: ['Rupa Biswas Sen'], identityEntities: ['Rupa Biswas Sen'], personEntities: ['Rupa Biswas Sen'],
  entityKinds: { 'rupa biswas sen': 'person' }, storyEntities: [], requiresExactEvent: false, reasonCodes: [],
} as unknown as CarouselSubjectRequirement
const measurement = (width: number) => ({ measurement: { width, height: width, dhash: '0', sharpness: 200, window: { width: 1080, height: 950 }, coverScale: 1 } })
const candidate = (id: string) => ({ id, imageUrl: `https://img.example/${id}.jpg`, sourceUrl: `https://news.example/${id}`, outlet: 'News Example', pageText: 'Rupa Biswas Sen' })
const analysis = (id: string, extra: Record<string, unknown> = {}) => ({
  candidateId: id, visualSummary: '', subjects: ['woman'], entities: ['Rupa Biswas Sen'], depictsIdentifiablePeople: true, prominentPeople: 1,
  textDensity: 0, editorialPhoto: true, cropSuitability: 0.9, watermarked: false, ...extra,
})
const score = (id: string, totalScore: number, reasonCodes: string[] = []) => ({ slidePosition: 2, candidateId: id, totalScore, semanticRelevance: totalScore, entityMatch: 0.95, reasonCodes })
const gate = (id: string, passed: boolean) => ({ slidePosition: 2, candidateId: id, kind: 'named_person', passed, reasonCodes: [] })

const pick = (match: Partial<CarouselImageMatchResult>, ids: string[]) => pickLikenessReference({
  position: 2,
  match: { scores: [], gateResults: [], analyses: [], ...match } as CarouselImageMatchResult,
  candidates: ids.map(candidate),
  measured: new Map(ids.map((id) => [id, measurement(id === 'small' ? 420 : 1200)])),
  requirement,
  window: { width: 1080, height: 950 },
  minScore: 0.5,
  isOperatorCandidate: (c) => c.id.startsWith('operator-photo-'),
})

describe('ENG-2446 — the real photo a drawn likeness is drawn from', () => {
  it('the best photo the gate passed, of one person, that the desk passes but for size and sharpness (a reference is never placed)', () => {
    const got = pick({
      scores: [score('a', 0.7), score('small', 0.9), score('two', 0.95)],
      gateResults: [gate('a', true), gate('small', true), gate('two', true)],
      analyses: [analysis('a'), analysis('small'), analysis('two', { prominentPeople: 2 })],
    } as never, ['a', 'small', 'two'])
    // `small` (420 px) fails only the size check: still the best reference. `two` shows two people.
    expect(got?.id).toBe('small')
  })

  it("never a pair the gate refused, a page portrait nobody recognised, a watermarked photo, the operator's own or none of a person", () => {
    expect(pick({ scores: [score('a', 0.9)], gateResults: [gate('a', false)], analyses: [analysis('a')] } as never, ['a'])).toBeNull()
    expect(pick({ scores: [score('a', 0.9, ['named_person_page_portrait'])], gateResults: [gate('a', true)], analyses: [analysis('a')] } as never, ['a'])).toBeNull()
    // Review of #2885 — found under a short form of the name (a namesake), an unconfirmed still, no head count.
    expect(pick({ scores: [score('a', 0.9, ['person_named_by_short_name'])], gateResults: [gate('a', true)], analyses: [analysis('a')] } as never, ['a'])).toBeNull()
    expect(pick({ scores: [score('a', 0.9, ['source_video_frame_unconfirmed'])], gateResults: [gate('a', true)], analyses: [analysis('a')] } as never, ['a'])).toBeNull()
    expect(pick({ scores: [score('a', 0.9)], gateResults: [gate('a', true)], analyses: [analysis('a', { prominentPeople: undefined })] } as never, ['a'])).toBeNull()
    // A recognised portrait standing in for an event's photo is them: a fine reference.
    expect(pick({ scores: [score('a', 0.9, ['named_person_portrait'])], gateResults: [gate('a', true)], analyses: [analysis('a')] } as never, ['a'])?.id).toBe('a')
    expect(pick({ scores: [score('a', 0.9)], gateResults: [gate('a', true)], analyses: [analysis('a', { watermarked: true })] } as never, ['a'])).toBeNull()
    expect(pick({ scores: [score('operator-photo-1', 0.9)], gateResults: [gate('operator-photo-1', true)], analyses: [analysis('operator-photo-1')] } as never, ['operator-photo-1'])).toBeNull()
    expect(pick({ scores: [score('a', 0.9)], gateResults: [gate('a', true)], analyses: [analysis('a', { depictsIdentifiablePeople: false, prominentPeople: 0 })] } as never, ['a'])).toBeNull()
  })
})
