/**
 * ENG-848 — the photo search's second matcher call scores only the web search's NEW photos. The
 * story's own photos keep the scores the first call gave them; the two sets are merged and gated
 * and assigned exactly as one call's answer is.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const visionMock = vi.fn()
const photoMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVisionWithFinishReason: async (...args: unknown[]) => ({
      content: await visionMock(...args),
      finishReason: 'stop',
      model: 'stub',
    }),
  }
})
vi.mock('@/lib/content/source-photo-validation', () => ({
  fetchUsableSourcePhoto: (...args: unknown[]) => photoMock(...args),
}))

import {
  extendCarouselImageMatch,
  matchCarouselImages,
  type CarouselImageCandidate,
} from './carousel-image-matcher'
import type { CarouselSubjectRequirement } from './carousel-subject-requirement'

type Reading = {
  slides: Record<number, { relevance: number; entity?: number; sameEvent?: boolean }>
  watermarked?: boolean
  entities?: string[]
  people?: boolean
  prominent?: number
}

/** What the model "sees" in each photo, by source URL — the same answer in whichever call it is sent. */
const READINGS: Record<string, Reading> = {
  'https://news/source-a': { slides: { 1: { relevance: 0.9, entity: 0.8, sameEvent: true }, 2: { relevance: 0.3 } } },
  'https://news/source-b': { slides: { 1: { relevance: 0.4 }, 2: { relevance: 0.8, entity: 0.5 } } },
  'https://web-1.example/': { slides: { 1: { relevance: 0.7 }, 2: { relevance: 0.95, entity: 0.8, sameEvent: true } } },
  'https://web-2.example/': { slides: { 3: { relevance: 0.9, sameEvent: true } }, watermarked: true },
}

function answer(userText: string): string {
  const provenance = JSON.parse(userText.slice(userText.indexOf('Candidate provenance:') + 'Candidate provenance:'.length, userText.indexOf('Return:')).trim()) as Array<{ candidate_index: number; source_url: string }>
  return JSON.stringify({
    candidates: provenance.map(({ candidate_index, source_url }) => {
      const reading = READINGS[source_url]
      return {
        candidate_index,
        visual_summary: `photo from ${source_url}`,
        subjects: [],
        entities: reading.entities ?? [],
        depicts_identifiable_people: reading.people ?? false,
        ...(reading.prominent !== undefined ? { prominent_people: reading.prominent } : {}),
        text_density: 0.02,
        editorial_photo: true,
        crop_suitability: 0.9,
        watermarked: reading.watermarked ?? false,
        embedded_text: reading.watermarked ? 'Example Wire' : '',
        slide_scores: Object.entries(reading.slides).map(([position, score]) => ({
          slide_position: Number(position),
          semantic_relevance: score.relevance,
          entity_match: score.entity ?? 0.2,
          same_event: score.sameEvent ?? false,
          rationale: `score for slide ${position}`,
        })),
      }
    }),
  })
}

const candidate = (id: string, sourceUrl: string): CarouselImageCandidate => ({ id, imageUrl: `${sourceUrl}.jpg`, sourceUrl })
const SOURCE = [candidate('verified-source-image-1', 'https://news/source-a'), candidate('verified-source-image-2', 'https://news/source-b')]
const WEB = [candidate('visual-search-image-1', 'https://web-1.example/'), candidate('visual-search-image-2', 'https://web-2.example/')]
const SLIDES = [
  { position: 1, headline: 'The court rules' },
  { position: 2, headline: 'The minister responds' },
  { position: 3, headline: 'What happens next' },
]
const generic = (position: number): CarouselSubjectRequirement => ({
  position,
  kind: 'generic',
  protectedEntities: [],
  storyEntities: [],
  requiresExactEvent: false,
  reasonCodes: [],
} as unknown as CarouselSubjectRequirement)
const REQUIREMENTS = SLIDES.map((slide) => generic(slide.position))

const sentUrls = (call: number) => {
  const userText = visionMock.mock.calls[call][2] as string
  return (JSON.parse(userText.slice(userText.indexOf('Candidate provenance:') + 21, userText.indexOf('Return:')).trim()) as Array<{ source_url: string }>)
    .map((row) => row.source_url)
}

beforeEach(() => {
  visionMock.mockReset()
  photoMock.mockReset()
  photoMock.mockResolvedValue(Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="63"><rect width="120" height="63" fill="#777"/></svg>',
  ))
  visionMock.mockImplementation(async (_system: string, _images: unknown, userText: string) => answer(userText))
})

async function callOne() {
  return matchCarouselImages(SLIDES, SOURCE, REQUIREMENTS)
}

describe('extendCarouselImageMatch', () => {
  it('sends only the web photos to the second call — the source photos are not re-sent', async () => {
    const first = await callOne()
    await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS })

    expect(visionMock).toHaveBeenCalledTimes(2)
    expect(sentUrls(0)).toEqual(['https://news/source-a', 'https://news/source-b'])
    expect(sentUrls(1)).toEqual(['https://web-1.example/', 'https://web-2.example/'])
    expect((visionMock.mock.calls[1][1] as unknown[]).length).toBe(2)
    // The source photos were fetched once, for call 1 only.
    expect(photoMock.mock.calls.map(([url]) => url).filter((url) => String(url).startsWith('https://news/'))).toHaveLength(2)
  })

  it('merges the two score sets and assigns over them as one call would', async () => {
    const first = await callOne()
    // Call 1 alone: source-a takes slide 1, source-b takes slide 2.
    expect(first.assignments.map((row) => [row.slidePosition, row.candidateId])).toEqual([
      [1, 'verified-source-image-1'],
      [2, 'verified-source-image-2'],
    ])

    const merged = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS })

    // web-1 beats source-b on slide 2; source-a keeps slide 1 (it scores above web-1 there); the
    // watermarked web-2 is refused for slide 3 whatever its relevance.
    expect(merged.status).toBe('matched')
    expect(merged.assignments.map((row) => [row.slidePosition, row.candidateId])).toEqual([
      [1, 'verified-source-image-1'],
      [2, 'visual-search-image-1'],
    ])
    expect(merged.analyses.map((row) => row.candidateId)).toEqual([...SOURCE, ...WEB].map((row) => row.id))
    expect(merged.scores).toHaveLength(first.scores.length + 3)
    expect(merged.gateResults.find((gate) => gate.candidateId === 'visual-search-image-2')).toMatchObject({ passed: false, reasonCodes: ['source_photo_watermarked'] })
    expect(merged.webPhotoMatch).toEqual({ status: 'matched', candidateCount: 2 })
  })

  it('gives the same verdict one joint call over every photo would, when the readings agree', async () => {
    const first = await callOne()
    const merged = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS })
    const joint = await matchCarouselImages(SLIDES, [...SOURCE, ...WEB], REQUIREMENTS)

    const pairs = (result: typeof joint) => result.assignments.map((row) => [row.slidePosition, row.candidateId, row.totalScore])
    expect(pairs(merged)).toEqual(pairs(joint))
    const byPair = (result: typeof joint) => Object.fromEntries(result.scores.map((row) => [`${row.slidePosition}:${row.candidateId}`, row.reasonCodes]))
    // Re-gating call 1's scores does not stack the gate's codes a second time.
    expect(byPair(merged)).toEqual(byPair(joint))
    expect(merged.gateResults).toHaveLength(joint.gateResults.length)
  })

  it('ENG-891 — after a failed call 1, every photo is scored again IN BATCHES, not in one call (review, 1 Oct)', async () => {
    visionMock.mockRejectedValueOnce(new Error('timeout'))
    const failed = await callOne()
    expect(failed.status).toBe('vision_unavailable')
    visionMock.mockClear()
    const merged = await extendCarouselImageMatch({ slides: SLIDES, previous: failed, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS, batchSize: 1 })
    // Four photos, one per call — never one call of all of them.
    expect(visionMock).toHaveBeenCalledTimes(SOURCE.length + WEB.length)
    for (const call of visionMock.mock.calls) expect((call[1] as unknown[]).length).toBe(1)
    expect(merged.status).toBe('matched')
    expect(merged.analyses).toHaveLength(SOURCE.length + WEB.length)

    // Every batch failing leaves call 1's failure standing.
    visionMock.mockReset()
    visionMock.mockRejectedValue(new Error('timeout'))
    const still = await extendCarouselImageMatch({ slides: SLIDES, previous: failed, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS, batchSize: 1 })
    expect(still.status).toBe('vision_unavailable')
    expect(still.webPhotoMatch).toMatchObject({ status: 'vision_unavailable' })
  })

  it('a failed second call leaves call 1’s match whole, assignments included, and records the failure', async () => {
    const first = await callOne()
    visionMock.mockRejectedValueOnce(new Error('OpenRouter 502'))

    const merged = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS })

    expect(merged.status).toBe('matched')
    expect(merged.assignments).toEqual(first.assignments)
    expect(merged.scores).toEqual(first.scores)
    expect(merged.webPhotoMatch).toEqual({ status: 'vision_unavailable', candidateCount: 2, error: 'OpenRouter 502' })
  })

  it('when call 1 failed there is nothing to reuse: every photo is scored together, as before', async () => {
    visionMock.mockRejectedValueOnce(new Error('OpenRouter 502'))
    const first = await callOne()
    expect(first.status).toBe('vision_unavailable')

    const merged = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS })

    expect(visionMock).toHaveBeenCalledTimes(2)
    expect(sentUrls(1)).toEqual([...SOURCE, ...WEB].map((row) => row.sourceUrl))
    expect(merged.status).toBe('matched')
    expect(merged.webPhotoMatch).toBeUndefined()
  })

  it('ENG-891 — scores the new photos in parallel batches; a failed batch drops only its own photos', async () => {
    const first = await callOne()
    const batched = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS, batchSize: 1 })
    const single = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS })
    expect(batched.assignments).toEqual(single.assignments)
    expect(batched.webPhotoMatch).toEqual({ status: 'matched', candidateCount: 2 })

    visionMock.mockClear()
    // The batches run in parallel, so which calls the model first is not fixed: the failure is
    // tied to web-2's batch by its content, never by call order.
    visionMock.mockImplementation(async (_system: string, _images: unknown, userText: string) => {
      if (userText.includes('https://web-2.example/')) throw new Error('timeout')
      return answer(userText)
    })
    const partial = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: WEB, requirements: REQUIREMENTS, batchSize: 1 })
    expect(visionMock).toHaveBeenCalledTimes(2)
    expect(partial.webPhotoMatch).toEqual({ status: 'matched', candidateCount: 1, error: '1 of 2 batches failed: timeout' })
    expect(partial.analyses.map((row) => row.candidateId)).toEqual([...SOURCE.map((row) => row.id), 'visual-search-image-1'])
  })

  it('no new photos → no second call', async () => {
    const first = await callOne()
    const merged = await extendCarouselImageMatch({ slides: SLIDES, previous: first, previousCandidates: SOURCE, newCandidates: [SOURCE[0]], requirements: REQUIREMENTS })
    expect(visionMock).toHaveBeenCalledTimes(1)
    expect(merged).toBe(first)
  })

  it('the named-person gate runs over the merged set: a web photo of someone else is refused', async () => {
    READINGS['https://web-3.example/'] = { slides: { 2: { relevance: 0.99, entity: 0.9, sameEvent: true } }, entities: ['Rafizi Ramli'], people: true }
    const requirements = [
      generic(1),
      {
        position: 2,
        kind: 'named_person',
        protectedEntities: ['Anthony Loke'],
        storyEntities: ['Anthony Loke'],
        requiresExactEvent: false,
        reasonCodes: [],
      } as unknown as CarouselSubjectRequirement,
      generic(3),
    ]
    const first = await matchCarouselImages(SLIDES, SOURCE, requirements)
    const merged = await extendCarouselImageMatch({
      slides: SLIDES,
      previous: first,
      previousCandidates: SOURCE,
      newCandidates: [candidate('visual-search-image-3', 'https://web-3.example/')],
      requirements,
    })
    expect(merged.assignments.find((row) => row.slidePosition === 2)?.candidateId).not.toBe('visual-search-image-3')
    expect(merged.gateResults.find((gate) => gate.candidateId === 'visual-search-image-3' && gate.slidePosition === 2)?.passed).toBe(false)
    delete READINGS['https://web-3.example/']
  })
})

describe('ENG-1893 — the matcher hands its own video\'s still to the gate as one, and the slide carries the review code', () => {
  it('a podcast still (two people, no name read) passes on the guest\'s slide, flagged; a web photo read the same is refused', async () => {
    READINGS['https://youtu.be/pod?t=12'] = { slides: { 1: { relevance: 0.95, entity: 0.3, sameEvent: true } }, people: true }
    READINGS['https://two-people.example/'] = { slides: { 1: { relevance: 0.95, entity: 0.3, sameEvent: true } }, people: true }
    const still: CarouselImageCandidate = { id: 'video-still-1', imageUrl: 'https://storage/still-12.jpg', sourceUrl: 'https://youtu.be/pod?t=12', sourceName: 'Still from Aurum Story (YouTube)', pageText: 'Why gold is back — Aurum Story — Daniel Ng' }
    const web = candidate('visual-search-image-9', 'https://two-people.example/')
    const guest: CarouselSubjectRequirement = {
      position: 1, kind: 'named_person', protectedEntities: ['Daniel Ng'], identityEntities: ['Daniel Ng'], storyEntities: ['Daniel Ng'], requiresExactEvent: false, reasonCodes: [],
    }
    const match = await matchCarouselImages([SLIDES[0]], [still, web], [guest])
    expect(match.gateResults.find((gate) => gate.candidateId === 'video-still-1')).toMatchObject({ passed: true, reasonCodes: ['source_video_frame_unconfirmed'] })
    expect(match.gateResults.find((gate) => gate.candidateId === 'visual-search-image-9')).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
    expect(match.assignments).toEqual([expect.objectContaining({ slidePosition: 1, candidateId: 'video-still-1', reasonCodes: expect.arrayContaining(['source_video_frame_unconfirmed']) })])
    // The same still with a video page that does not name the guest is refused.
    const unnamed = await matchCarouselImages([SLIDES[0]], [{ ...still, pageText: 'Why gold is back — Aurum Story' }], [guest])
    expect(unnamed.assignments).toEqual([])
    delete READINGS['https://youtu.be/pod?t=12']
    delete READINGS['https://two-people.example/']
  })

  it('a still cut at the guest\'s own quote carries the gate\'s quoted-speaker code to the photo desk (staging 6b882550)', async () => {
    READINGS['https://youtu.be/pod?t=460'] = { slides: { 1: { relevance: 0.95, entity: 0.3, sameEvent: true } }, people: true, prominent: 1 }
    const still: CarouselImageCandidate = { id: 'video-still-4', imageUrl: 'https://storage/still-460.jpg', sourceUrl: 'https://youtu.be/pod?t=460', sourceName: 'Still from Aurum Story (YouTube)', pageText: 'Why gold is back — Aurum Story — Daniel Ng', quotedSpeaker: 'Daniel Ng' }
    const guest: CarouselSubjectRequirement = {
      position: 1, kind: 'named_person', protectedEntities: ['Daniel Ng'], identityEntities: ['Daniel Ng'], storyEntities: ['Daniel Ng'], requiresExactEvent: false, reasonCodes: [],
    }
    const match = await matchCarouselImages([SLIDES[0]], [still], [guest])
    expect(match.gateResults[0]).toMatchObject({ passed: true, reasonCodes: ['quoted_speaker_at_this_moment'] })
    const score = match.scores.find((row) => row.candidateId === 'video-still-4' && row.slidePosition === 1)
    expect(score?.reasonCodes).toContain('quoted_speaker_at_this_moment')
    expect(score?.reasonCodes).not.toContain('source_video_frame_unconfirmed')
    delete READINGS['https://youtu.be/pod?t=460']
  })
})
