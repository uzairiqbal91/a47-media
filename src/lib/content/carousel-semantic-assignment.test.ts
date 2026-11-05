import { describe, expect, it } from 'vitest'
import {
  assignedPhotoForPosition,
  inspectCarouselSemanticAssignments,
  readCarouselSemanticAssignments,
  replayAssignedPhoto,
  serializeCarouselSemanticAssignments,
  type CarouselSemanticAssignmentInspection,
  type CarouselSemanticAssignmentRecord,
} from './carousel-semantic-assignment'

const record = (
  overrides: Partial<CarouselSemanticAssignmentRecord> & { position: number },
): CarouselSemanticAssignmentRecord => ({
  assetType: 'real_photo',
  reasonCode: 'verified_source_relevant_image',
  requirement: {
    kind: 'named_person',
    protectedEntities: ['Anthony Loke'],
    requiresExactEvent: false,
  },
  imageUrl: `https://cdn.example/${overrides.position}.jpg`,
  sourceUrl: `https://news.example/${overrides.position}`,
  credit: 'The Star',
  gate: { passed: true, reasonCodes: ['named_entity_confirmed'] },
  ...overrides,
})

const LEGACY_ROWS = [
  { imageUrl: 'https://cdn.example/first.jpg', sourceUrl: 'https://news.example/first', sourceName: 'First' },
  { imageUrl: 'https://cdn.example/second.jpg', sourceUrl: 'https://news.example/second', sourceName: 'Second' },
]

const present = (
  assignments: CarouselSemanticAssignmentRecord[],
): CarouselSemanticAssignmentInspection => ({ status: 'present', assignments })

const absent: CarouselSemanticAssignmentInspection = { status: 'absent', assignments: [] }
const unreadable: CarouselSemanticAssignmentInspection = { status: 'unreadable', assignments: [] }

describe('readCarouselSemanticAssignments', () => {
  it('round-trips what the render persisted', () => {
    const assignments = [record({ position: 1 }), record({ position: 3, matchScore: 0.81 })]
    const restored = readCarouselSemanticAssignments({
      semantic_image_assignments: serializeCarouselSemanticAssignments(assignments),
    })
    expect(restored).toHaveLength(2)
    expect(restored[1]).toMatchObject({
      position: 3,
      imageUrl: 'https://cdn.example/3.jpg',
      credit: 'The Star',
      matchScore: 0.81,
    })
    expect(restored[0].requirement.protectedEntities).toEqual(['Anthony Loke'])
  })

  it('round-trips dropped content-reference observations', () => {
    const assignments = [record({
      position: 1,
      assetType: 'ai_fallback',
      imageUrl: undefined,
      contentReferencesSent: [{
        role: 'content',
        host: 'cdn.example',
        status: 'dropped',
        reason: 'unsupported',
      }],
    })]
    const restored = readCarouselSemanticAssignments({
      semantic_image_assignments: serializeCarouselSemanticAssignments(assignments),
    })
    expect(restored[0]?.contentReferencesSent).toEqual([{
      role: 'content',
      host: 'cdn.example',
      status: 'dropped',
      reason: 'unsupported',
    }])
  })

  it('returns nothing for a variant rendered before the manifest existed', () => {
    expect(readCarouselSemanticAssignments({ renderer: 'html_css' })).toEqual([])
    expect(readCarouselSemanticAssignments(undefined)).toEqual([])
    expect(inspectCarouselSemanticAssignments({ renderer: 'html_css' }).status).toBe('absent')
    expect(inspectCarouselSemanticAssignments(undefined).status).toBe('absent')
  })

  it('marks a foreign-version manifest unreadable rather than absent', () => {
    expect(inspectCarouselSemanticAssignments({
      semantic_image_assignments: { version: 99, assignments: [record({ position: 1 })] },
    }).status).toBe('unreadable')
    expect(readCarouselSemanticAssignments({
      semantic_image_assignments: { version: 99, assignments: [record({ position: 1 })] },
    })).toEqual([])
  })
})

describe('assignedPhotoForPosition', () => {
  it('withholds a photo whose subject gate failed', () => {
    const assignments = [record({
      position: 1,
      gate: { passed: false, reasonCodes: ['depicts_different_person_than_named'] },
    })]
    expect(assignedPhotoForPosition(assignments, 1)).toBeUndefined()
  })

  it('withholds a real photo that never recorded a passing gate', () => {
    const assignments = [record({ position: 1, gate: undefined })]
    expect(assignedPhotoForPosition(assignments, 1)).toBeUndefined()
  })

  it('withholds an AI-generated slide', () => {
    const assignments = [record({ position: 1, assetType: 'ai_fallback', imageUrl: undefined })]
    expect(assignedPhotoForPosition(assignments, 1)).toBeUndefined()
  })
})

describe('replayAssignedPhoto', () => {
  it('places the photo the render chose, not the one at the same array index', () => {
    // The render gave slide 3 its photo and left slides 1 and 2 without one. Positional pairing
    // would have put `first.jpg` on slide 1 and mis-credited it.
    const persistedAssignments = [record({ position: 3, imageUrl: 'https://cdn.example/3.jpg' })]
    const slideOne = replayAssignedPhoto({
      position: 1,
      index: 0,
      manifest: present(persistedAssignments),
      legacyRows: LEGACY_ROWS,
    })
    const slideThree = replayAssignedPhoto({
      position: 3,
      index: 2,
      manifest: present(persistedAssignments),
      legacyRows: LEGACY_ROWS,
    })

    expect(slideOne).toBeUndefined()
    expect(slideThree).toMatchObject({
      imageUrl: 'https://cdn.example/3.jpg',
      credit: 'The Star',
      reasonCodes: ['persisted_semantic_assignment_replayed'],
    })
  })

  it('carries the gate verdict and credit into the export', () => {
    const replayed = replayAssignedPhoto({
      position: 1,
      index: 0,
      manifest: present([record({ position: 1 })]),
      legacyRows: [],
    })
    expect(replayed?.subjectGate).toEqual({
      kind: 'named_person',
      passed: true,
      reasonCodes: ['named_entity_confirmed'],
    })
    expect(replayed?.sourceUrl).toBe('https://news.example/1')
  })

  it('keeps a legacy variant exportable and labels the guess as positional', () => {
    const replayed = replayAssignedPhoto({
      position: 2,
      index: 1,
      manifest: absent,
      legacyRows: LEGACY_ROWS,
    })
    expect(replayed).toMatchObject({
      imageUrl: 'https://cdn.example/second.jpg',
      reasonCodes: ['legacy_source_order_assignment'],
    })
  })

  it('does not fall back to positional pairing once a manifest exists', () => {
    const replayed = replayAssignedPhoto({
      position: 2,
      index: 1,
      manifest: present([record({ position: 1 })]),
      legacyRows: LEGACY_ROWS,
    })
    expect(replayed).toBeUndefined()
  })

  it('does not fall back to positional pairing when the manifest is unreadable', () => {
    const replayed = replayAssignedPhoto({
      position: 1,
      index: 0,
      manifest: unreadable,
      legacyRows: LEGACY_ROWS,
    })
    expect(replayed).toBeUndefined()
  })
})

describe('ENG-1893 — a several-panel slide\'s further photos are stored and replayed', () => {
  it('replays them with the main photo; a malformed one is dropped; a record without them replays as before', () => {
    const manifest = inspectCarouselSemanticAssignments({
      semantic_image_assignments: serializeCarouselSemanticAssignments([{
        position: 1,
        assetType: 'real_photo',
        reasonCode: 'verified_source_relevant_image',
        requirement: { kind: 'generic', protectedEntities: [], requiresExactEvent: false },
        imageUrl: 'https://cdn.example/still-1.jpg',
        sourceUrl: 'https://youtu.be/v?t=1',
        candidateId: 'video-still-1',
        gate: { passed: true, reasonCodes: [] },
        extraPhotos: [
          { imageUrl: 'https://cdn.example/still-2.jpg', sourceUrl: 'https://youtu.be/v?t=2', credit: 'Still from Aurum Story (YouTube)', candidateId: 'video-still-2' },
          { imageUrl: '', sourceUrl: 'https://youtu.be/v?t=3', candidateId: 'video-still-3' },
        ],
      }]),
    })
    const replayed = replayAssignedPhoto({ position: 1, index: 0, manifest, legacyRows: [] })
    expect(replayed).toMatchObject({ imageUrl: 'https://cdn.example/still-1.jpg', candidateId: 'video-still-1' })
    expect(replayed?.extraPhotos).toEqual([{ imageUrl: 'https://cdn.example/still-2.jpg', sourceUrl: 'https://youtu.be/v?t=2', credit: 'Still from Aurum Story (YouTube)', candidateId: 'video-still-2' }])
    const plain = inspectCarouselSemanticAssignments({
      semantic_image_assignments: serializeCarouselSemanticAssignments([{
        position: 1, assetType: 'real_photo', reasonCode: 'verified_source_relevant_image',
        requirement: { kind: 'generic', protectedEntities: [], requiresExactEvent: false },
        imageUrl: 'https://cdn.example/a.jpg', gate: { passed: true, reasonCodes: [] },
      }]),
    })
    expect(replayAssignedPhoto({ position: 1, index: 0, manifest: plain, legacyRows: [] })).not.toHaveProperty('extraPhotos')
  })
})
