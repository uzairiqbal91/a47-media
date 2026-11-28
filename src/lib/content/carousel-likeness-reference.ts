/**
 * ENG-2446 (carousel pictures, phase 4; Andre, 27 Nov: "Paint from a real photo") — a deck with no photo spot (its style
 * set paints its pictures) still looks for a real photo of each person a slide would show as a likeness, so a drawn set
 * can draw them from it and the drawing looks like them. Google Images only, the slide's own picture brief, the cited
 * sources' photos first; every check the photo desk makes still applies (the gate, the one person check, right person,
 * watermark, collage, violence). Nothing found here is ever PLACED as a photo: it is the painter's reference, used only
 * where the painter reads the set as drawn (`render-ai-reference-carousel.ts`).
 */
import {
  checkPhotoForSlide,
  type MeasuredCandidate,
  type PhotoDeskCheck,
} from '@/lib/content/carousel-photo-desk'
import { runPhotoDeskSearch } from '@/lib/content/carousel-photo-desk-search'
import {
  type CarouselImageCandidate,
  type CarouselImageMatchResult,
  type CarouselImageMatchSlide,
} from '@/lib/content/carousel-image-matcher'
import { NAMED_PERSON_PAGE_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, SOURCE_VIDEO_FRAME_UNCONFIRMED, type CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'
import type { PictureBriefKind } from '@/lib/content/carousel-picture-brief'
import type { PictureBrief } from '@/lib/content/carousel-picture-brief'
import type { CostAttribution } from '@/lib/ai/usage-meter'

/** ENG-2446 — the real photo a likeness is drawn from: stored under the run, with where it came from for the credit. */
export interface LikenessPhoto {
  /** Its stored address (the `A47` bucket, read with the service client: the bucket is private). */
  url: string
  /** Its path in the `A47` bucket, for a signed address the painter can hand the image model. */
  path: string
  /** The page it was found on. */
  sourceUrl: string
  /** "Photo: outlet", as a placed photo's would be. */
  credit: string
  candidateId: string
}

/**
 * Review of #2885 — the codes that leave WHO a photo shows to a person to check: a page portrait nobody recognised, a
 * photo found under a short form of the name (a namesake), an unconfirmed still. Never a reference: the drawing copies
 * its face and is not held. (A recognised portrait standing in for an event's photo is them: it may be.)
 */
const IDENTITY_IN_DOUBT: ReadonlySet<string> = new Set([NAMED_PERSON_PAGE_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, SOURCE_VIDEO_FRAME_UNCONFIRMED])

/** The checks a reference may fail: it is never placed, so its size and sharpness on a slide do not matter. */
const REFERENCE_MAY_FAIL: ReadonlySet<PhotoDeskCheck> = new Set(['size', 'sharpness'])

/**
 * ENG-2446 — the photo to draw `position`'s person from, or null: a pair the subject gate PASSED, never one whose person
 * is in doubt ({@link IDENTITY_IN_DOUBT}), of exactly one person, that the desk's checks pass but for its size and
 * sharpness; the best scored. PURE.
 */
export function pickLikenessReference(params: {
  position: number
  match: Pick<CarouselImageMatchResult, 'scores' | 'gateResults' | 'analyses'>
  candidates: CarouselImageCandidate[]
  measured: ReadonlyMap<string, Pick<MeasuredCandidate, 'measurement'>>
  requirement: CarouselSubjectRequirement | undefined
  window: { width: number; height: number }
  minScore: number
  isOperatorCandidate: (candidate: CarouselImageCandidate) => boolean
  /** The brand allows game and film violence in carousel photos (the desk's own rule). */
  allowViolence?: boolean
  briefKind?: PictureBriefKind
}): CarouselImageCandidate | null {
  const byId = new Map(params.candidates.map((candidate) => [candidate.id, candidate]))
  const analysisById = new Map(params.match.analyses.map((analysis) => [analysis.candidateId, analysis]))
  const passed = new Set(params.match.gateResults
    .filter((gate) => gate.slidePosition === params.position && gate.passed)
    .map((gate) => gate.candidateId))
  const options = params.match.scores
    .filter((score) => score.slidePosition === params.position && passed.has(score.candidateId))
    .filter((score) => !score.reasonCodes.some((code) => IDENTITY_IN_DOUBT.has(code)))
    .flatMap((score) => {
      const candidate = byId.get(score.candidateId)
      const analysis = analysisById.get(score.candidateId)
      if (!candidate || params.isOperatorCandidate(candidate) || !analysis) return []
      // One person, so the drawing knows whose face to draw.
      if (!analysis.depictsIdentifiablePeople || analysis.prominentPeople !== 1) return []
      const verdict = checkPhotoForSlide({
        slidePosition: params.position,
        candidate,
        score,
        analysis,
        measurement: params.measured.get(score.candidateId)?.measurement,
        window: params.window,
        requirement: params.requirement,
        minScore: params.minScore,
        ...(params.briefKind ? { briefKind: params.briefKind } : {}),
        ...(params.allowViolence ? { allowViolence: true } : {}),
      })
      if (IDENTITY_IN_DOUBT.has(String(verdict.checks.right_person))) return []
      return verdict.failed.every((check) => REFERENCE_MAY_FAIL.has(check)) ? [{ candidate, score: score.totalScore }] : []
    })
    .sort((a, b) => b.score - a.score)
  return options[0]?.candidate ?? null
}

/**
 * ENG-2446 — for each of `positions`, the reference photo picked from a pool already searched and read (the photo
 * desk's, or this module's own round), stored under the run. One photo is the reference of one slide.
 */
export async function referencesFromPool(params: {
  positions: number[]
  pool: { match: Pick<CarouselImageMatchResult, 'scores' | 'gateResults' | 'analyses'>; candidates: CarouselImageCandidate[]; measured: ReadonlyMap<string, MeasuredCandidate> }
  requirements: CarouselSubjectRequirement[]
  window: { width: number; height: number }
  isOperatorCandidate: (candidate: CarouselImageCandidate) => boolean
  minScore: number
  credit: (candidate: CarouselImageCandidate) => string
  store: (bytes: Buffer, position: number) => Promise<{ url: string; path: string } | null>
  allowViolence?: boolean
  briefKindFor?: (position: number) => PictureBriefKind | undefined
}): Promise<Map<number, LikenessPhoto>> {
  const photos = new Map<number, LikenessPhoto>()
  const used = new Set<string>()
  for (const position of params.positions) {
    const pick = pickLikenessReference({
      position,
      match: params.pool.match,
      candidates: params.pool.candidates.filter((candidate) => !used.has(candidate.id)),
      measured: params.pool.measured,
      requirement: params.requirements.find((requirement) => requirement.position === position),
      window: params.window,
      minScore: params.minScore,
      isOperatorCandidate: params.isOperatorCandidate,
      ...(params.allowViolence ? { allowViolence: true } : {}),
      ...(params.briefKindFor?.(position) ? { briefKind: params.briefKindFor(position) } : {}),
    })
    const bytes = pick ? params.pool.measured.get(pick.id)?.bytes : undefined
    if (!pick || !bytes) continue
    const stored = await params.store(bytes, position).catch(() => null)
    if (!stored) continue
    used.add(pick.id)
    photos.set(position, { ...stored, sourceUrl: pick.sourceUrl, credit: params.credit(pick), candidateId: pick.id })
  }
  return photos
}

export interface LikenessReferenceRecord {
  status: 'searched' | 'failed'
  slides: number[]
  found: Record<string, string>
  ms: number
  error?: string
}

/**
 * ENG-2446 — finds and stores a real photo for each of `positions` (slides that will show a likeness), within one
 * Google Images round. Never throws: a failure finds nothing, and the slides keep today's likeness.
 */
export async function findLikenessReferences(params: {
  positions: number[]
  articleTitle: string
  slides: CarouselImageMatchSlide[]
  verifiedCandidates: CarouselImageCandidate[]
  requirements: CarouselSubjectRequirement[]
  briefs: ReadonlyMap<number, PictureBrief>
  sourceOutlets: string[]
  window: { width: number; height: number }
  webIdPrefix: string
  isOperatorCandidate: (candidate: CarouselImageCandidate) => boolean
  minScore: number
  credit: (candidate: CarouselImageCandidate) => string
  store: (bytes: Buffer, position: number) => Promise<{ url: string; path: string } | null>
  attribution?: CostAttribution
  allowViolence?: boolean
  briefKindFor?: (position: number) => PictureBriefKind | undefined
}): Promise<{ photos: Map<number, LikenessPhoto>; record: LikenessReferenceRecord }> {
  const startedAt = Date.now()
  const photos = new Map<number, LikenessPhoto>()
  const wanted = new Set(params.positions)
  try {
    const result = await runPhotoDeskSearch({
      articleTitle: params.articleTitle,
      slides: params.slides.filter((slide) => wanted.has(slide.position)),
      verifiedCandidates: params.verifiedCandidates,
      requirements: params.requirements.filter((requirement) => wanted.has(requirement.position)),
      sourceOutlets: params.sourceOutlets,
      largestWindow: params.window,
      webIdPrefix: params.webIdPrefix,
      isOperatorCandidate: params.isOperatorCandidate,
      portraits: true,
      googleOnly: true,
      // Every likeness slide is searched: a cited photo of the person is a reference, never a reason to skip.
      coveredSlides: () => new Set(),
      briefs: new Map([...params.briefs].filter(([position]) => wanted.has(position))),
      ...(params.attribution ? { attribution: params.attribution } : {}),
    })
    for (const [position, photo] of await referencesFromPool({ ...params, pool: { match: result.imageMatch, candidates: result.candidates, measured: result.measured } })) {
      photos.set(position, photo)
    }
    return {
      photos,
      record: { status: 'searched', slides: params.positions, found: Object.fromEntries([...photos].map(([position, photo]) => [String(position), photo.candidateId])), ms: Date.now() - startedAt },
    }
  } catch (error) {
    return {
      photos,
      record: { status: 'failed', slides: params.positions, found: {}, ms: Date.now() - startedAt, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) },
    }
  }
}
